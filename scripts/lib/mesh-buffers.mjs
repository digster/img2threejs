/**
 * Mesh buffer extraction for the img2threejs rig track and self-intersection gate.
 *
 * Upstream's checklist calls `node runtime/scripts/export_mesh_buffers.mjs` (raw buffers, for
 * the character plugin's rig_mesh_parity.py) and `export_mesh_geometry.mjs` (world space, for
 * forge/stage4_review/self_intersection.py), but img2threejs never published `runtime/`
 * (docs/STAGE_R_BACKLOG.md). This module is the replacement's browser half.
 *
 * `meshBufferPage` runs INSIDE the studio page via Playwright's page.evaluate, which ships only
 * the function's source text: it must stay self-contained (no imports, no module-scope
 * references). Because it only touches duck-typed three.js properties, the same function is
 * unit-tested in Node against plain-object fakes.
 */

export const MESH_BUFFER_KIND = 'img2threejs.mesh-buffers';
export const SPACES = ['local', 'world'];

/**
 * Browser-side worker. Two operations, so huge models can be streamed one mesh at a time:
 *
 *   { op: 'snapshot', space } → copies every mesh's buffers in ONE synchronous call (so an
 *       animating model yields one consistent frame), stashes them on globalThis, and returns a
 *       summary: [{ name, vertexCount, triangleCount, attributes, indexed }].
 *   { op: 'read', index }     → returns mesh #index as plain JSON-ready data, then frees it.
 *
 * Spaces:
 *   local — geometry buffers exactly as stored: every attribute (position, normal, uv, skinIndex,
 *           …) flat, plus `index` beside `attributes`. No matrixWorld, no skinning: parity must
 *           not see posing, and must see any real buffer edit (rig_mesh_parity.py contract).
 *   world — rendered vertex positions (morphs + skinning via getVertexPosition) times
 *           matrixWorld, as [[x,y,z]], with flat triangle `indices`; InstancedMesh instances are
 *           expanded. This is the self_intersection.py input shape. Vertex `normals` ride along
 *           (inverse-transpose of matrixWorld) so the gate steps along the real surface normal;
 *           without them it falls back to (vertex - centroid), which points INTO concave surfaces
 *           and reports false fold-throughs. Skinned meshes omit normals: the bind-pose normal
 *           buffer does not describe the posed surface, and a wrong normal is worse than none.
 *
 * Mesh names are '/'-joined paths of object names from the model root, so they stay stable when
 * rigging adds bones; unnamed objects become 'mesh' / 'node' and repeats get '#2', '#3'… in
 * traversal order. Name your meshes in the factory and the names never depend on order.
 */
export function meshBufferPage(request) {
  const STASH = '__IMG2THREEJS_MESH_EXPORT__';
  const g = globalThis;

  if (request.op === 'read') {
    const stash = g[STASH];
    if (!stash || !stash[request.index]) throw new Error(`no snapshot entry ${request.index}; call snapshot first`);
    const entry = stash[request.index];
    stash[request.index] = null; // free as we go; big models are hundreds of MB of floats
    return entry;
  }
  if (request.op !== 'snapshot') throw new Error(`unknown op ${request.op}`);

  const viewer = g.__IMG2THREEJS_VIEWER__;
  const root = viewer && viewer.explodeRoot;
  if (!root) throw new Error('studio has no model root (window.__IMG2THREEJS_VIEWER__.explodeRoot)');
  if (typeof root.updateWorldMatrix === 'function') root.updateWorldMatrix(true, true);

  // The studio's own definition of a real mesh (scene.ts isRealMesh): skip highlight overlays
  // and runtime effects that the viewer injects into the model tree.
  const isRealMesh = (o) => !!(o.isMesh && o.geometry && !(o.userData && (o.userData.isHighlight || o.userData.isRuntimeEffect)));

  // Depth-first, children in order — deterministic, and independent of Object3D.traverse.
  const found = [];
  const walk = (node, parentPath) => {
    const segment = node.name || (node.isMesh ? 'mesh' : 'node');
    const path = parentPath === null ? segment : `${parentPath}/${segment}`;
    if (isRealMesh(node)) found.push({ node, path });
    for (const child of node.children || []) walk(child, path);
  };
  walk(root, null);

  const seen = new Map();
  const unique = (path) => {
    const n = (seen.get(path) || 0) + 1;
    seen.set(path, n);
    return n === 1 ? path : `${path}#${n}`;
  };

  // Copy n = count * itemSize components into a plain array, honouring interleaved buffers.
  const readAttribute = (attr) => {
    const n = attr.count * attr.itemSize;
    const out = new Array(n);
    if (attr.isInterleavedBufferAttribute) {
      for (let i = 0; i < attr.count; i += 1) {
        for (let c = 0; c < attr.itemSize; c += 1) out[i * attr.itemSize + c] = attr.getComponent(i, c);
      }
    } else {
      for (let k = 0; k < n; k += 1) out[k] = attr.array[k];
    }
    return out;
  };
  const readIndex = (geometry) => (geometry.index ? readAttribute(geometry.index) : null);

  const space = request.space || 'local';
  const entries = [];
  for (const { node, path } of found) {
    const geometry = node.geometry;
    const attributes = geometry.attributes || {};
    const position = attributes.position;
    if (!position) continue; // nothing to freeze or intersect

    if (space === 'local') {
      const copied = {};
      for (const key of Object.keys(attributes).sort()) copied[key] = readAttribute(attributes[key]);
      entries.push({ name: unique(path), attributes: copied, index: readIndex(geometry) });
      continue;
    }

    // World space: what the renderer actually draws, one entry per instance for InstancedMesh.
    let indices = readIndex(geometry);
    if (!indices) indices = Array.from({ length: position.count }, (_, i) => i);
    indices = indices.slice(0, indices.length - (indices.length % 3));
    const Vector = node.position.constructor; // THREE.Vector3 without needing the THREE global
    const v = new Vector();
    const n = new Vector();
    const normal = node.isSkinnedMesh ? null : attributes.normal;
    const instances = node.isInstancedMesh ? node.count : 1;
    const instanceMatrix = node.isInstancedMesh ? new node.matrixWorld.constructor() : null;
    const name = unique(path);
    for (let k = 0; k < instances; k += 1) {
      if (instanceMatrix) {
        node.getMatrixAt(k, instanceMatrix);
        instanceMatrix.premultiply(node.matrixWorld);
      }
      const matrix = instanceMatrix || node.matrixWorld;
      // Normals transform by the inverse-transpose so non-uniform scale keeps them perpendicular.
      const normalMatrix = normal ? matrix.clone().invert().transpose() : null;
      const vertices = new Array(position.count);
      const normals = normal ? new Array(position.count) : null;
      for (let i = 0; i < position.count; i += 1) {
        if (typeof node.getVertexPosition === 'function') node.getVertexPosition(i, v);
        else v.fromBufferAttribute(position, i);
        v.applyMatrix4(matrix);
        vertices[i] = [v.x, v.y, v.z];
        if (normals) {
          n.fromBufferAttribute(normal, i).transformDirection(normalMatrix);
          normals[i] = [n.x, n.y, n.z];
        }
      }
      const entry = { name: instances > 1 ? `${name}@${k}` : name, vertices, indices };
      if (normals) entry.normals = normals;
      entries.push(entry);
    }
  }

  g[STASH] = entries;
  const triangles = (entry) => {
    const index = entry.indices || entry.index;
    return Math.floor(index ? index.length / 3 : entry.attributes.position.length / 9);
  };
  return entries.map((entry) => ({
    name: entry.name,
    vertexCount: entry.vertices ? entry.vertices.length : entry.attributes.position.length / 3,
    triangleCount: triangles(entry),
    attributes: entry.attributes ? Object.keys(entry.attributes) : ['position'],
    indexed: Boolean(entry.index),
  }));
}

/** Envelope written around the streamed meshes; both consumers read only `meshes`. */
export function payloadHeader({ id, space, url, capturedAt }) {
  return {
    kind: MESH_BUFFER_KIND,
    version: 1,
    model: id,
    space,
    source: url,
    capturedAt,
  };
}

/** Default output file per space, matching the names the upstream checklist uses. */
export function defaultOutName(space) {
  return space === 'world' ? 'meshes-world.json' : 'meshes.json';
}
