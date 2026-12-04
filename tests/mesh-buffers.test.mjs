/**
 * Unit tests for the browser-side mesh collector (scripts/lib/mesh-buffers.mjs).
 *
 * meshBufferPage only touches duck-typed three.js properties, so a few plain-object fakes stand
 * in for Mesh / BufferAttribute / Vector3 / Matrix4. Matrices here are translation-only, which is
 * enough to prove world space is applied and local space is not.
 */
import assert from 'node:assert/strict';
import { afterEach, describe, it } from 'node:test';
import { defaultOutName, meshBufferPage, payloadHeader } from '../scripts/lib/mesh-buffers.mjs';

class Vec {
  constructor(x = 0, y = 0, z = 0) { this.x = x; this.y = y; this.z = z; }
  applyMatrix4(m) { this.x += m.t[0]; this.y += m.t[1]; this.z += m.t[2]; return this; }
  // Translation-only fakes: a direction ignores translation, so it only renormalises.
  transformDirection() { const l = Math.hypot(this.x, this.y, this.z) || 1; this.x /= l; this.y /= l; this.z /= l; return this; }
  fromBufferAttribute(attr, i) {
    [this.x, this.y, this.z] = [attr.array[i * 3], attr.array[i * 3 + 1], attr.array[i * 3 + 2]];
    return this;
  }
}
class Mat {
  constructor(t = [0, 0, 0]) { this.t = [...t]; }
  premultiply(m) { this.t = this.t.map((v, i) => v + m.t[i]); return this; }
  clone() { return new Mat(this.t); }
  invert() { this.t = this.t.map((v) => -v); return this; }
  transpose() { return this; }
}
const attr = (values, itemSize, Type = Float32Array) => ({ array: Type.from(values), itemSize, count: values.length / itemSize });

/** A one-triangle mesh; `offset` is its world translation. */
function mesh(name, { offset = [0, 0, 0], indexed = true, extra = {} } = {}) {
  return {
    name,
    isMesh: true,
    children: [],
    userData: {},
    position: new Vec(),
    matrixWorld: new Mat(offset),
    geometry: {
      attributes: {
        position: attr([0, 0, 0, 1, 0, 0, 0, 1, 0], 3),
        normal: attr([0, 0, 1, 0, 0, 1, 0, 0, 1], 3),
        uv: attr([0, 0, 1, 0, 0, 1], 2),
        ...extra,
      },
      index: indexed ? attr([0, 1, 2], 1, Uint16Array) : null,
    },
    getVertexPosition(i, target) { return target.fromBufferAttribute(this.geometry.attributes.position, i); },
  };
}
const group = (name, children) => ({ name, children, userData: {}, updateWorldMatrix() {} });
const stage = (root) => { globalThis.__IMG2THREEJS_VIEWER__ = { explodeRoot: root }; };
const readAll = (count) => Array.from({ length: count }, (_, index) => meshBufferPage({ op: 'read', index }));

afterEach(() => {
  delete globalThis.__IMG2THREEJS_VIEWER__;
  delete globalThis.__IMG2THREEJS_MESH_EXPORT__;
});

describe('meshBufferPage local space', () => {
  it('emits the rig_mesh_parity payload shape with index beside attributes', () => {
    stage(group('lantern', [mesh('body', { offset: [5, 5, 5] })]));
    const summary = meshBufferPage({ op: 'snapshot', space: 'local' });
    assert.deepEqual(summary, [{
      name: 'lantern/body', vertexCount: 3, triangleCount: 1, attributes: ['normal', 'position', 'uv'], indexed: true,
    }]);
    const [entry] = readAll(1);
    assert.deepEqual(Object.keys(entry), ['name', 'attributes', 'index']);
    assert.equal('index' in entry.attributes, false, 'index must not sit inside attributes');
    assert.deepEqual(entry.attributes.position, [0, 0, 0, 1, 0, 0, 0, 1, 0], 'no matrixWorld in local space');
    assert.deepEqual(entry.index, [0, 1, 2]);
    assert.ok(Array.isArray(entry.attributes.uv), 'typed arrays become plain arrays for JSON');
  });

  it('keeps extra attributes such as skin weights (legal additions for parity)', () => {
    stage(group('rig', [mesh('arm', { extra: { skinIndex: attr([0, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0], 4), skinWeight: attr([1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0], 4) } })]));
    const [entry] = (meshBufferPage({ op: 'snapshot', space: 'local' }), readAll(1));
    assert.deepEqual(Object.keys(entry.attributes), ['normal', 'position', 'skinIndex', 'skinWeight', 'uv']);
    assert.equal(entry.attributes.skinIndex.length, 12);
  });

  it('reads interleaved attributes through getComponent', () => {
    const m = mesh('strip');
    const backing = [0, 0, 0, 9, 1, 0, 0, 9, 0, 1, 0, 9]; // xyz + padding per vertex
    m.geometry.attributes.position = {
      isInterleavedBufferAttribute: true, itemSize: 3, count: 3,
      getComponent: (i, c) => backing[i * 4 + c],
    };
    stage(group('root', [m]));
    meshBufferPage({ op: 'snapshot', space: 'local' });
    assert.deepEqual(readAll(1)[0].attributes.position, [0, 0, 0, 1, 0, 0, 0, 1, 0]);
  });

  it('builds stable, unique path names and skips non-mesh and studio overlay objects', () => {
    const highlight = mesh('body');
    highlight.userData.isHighlight = true;
    const effect = mesh('spark');
    effect.userData.isRuntimeEffect = true;
    const line = { name: 'guide', isLine: true, children: [], userData: {}, geometry: {} };
    const tree = group('robot', [
      group('arm', [mesh(''), mesh('')]),
      mesh('arm'),
      highlight, effect, line,
      { name: '', children: [mesh('hand')], userData: {} },
    ]);
    stage(tree);
    const names = meshBufferPage({ op: 'snapshot', space: 'local' }).map((m) => m.name);
    assert.deepEqual(names, ['robot/arm/mesh', 'robot/arm/mesh#2', 'robot/arm', 'robot/node/hand']);
  });

  it('skips meshes without a position attribute', () => {
    const empty = mesh('empty');
    delete empty.geometry.attributes.position;
    stage(group('root', [empty, mesh('ok')]));
    assert.deepEqual(meshBufferPage({ op: 'snapshot', space: 'local' }).map((m) => m.name), ['root/ok']);
  });

  it('frees each entry after it is read and refuses reads without a snapshot', () => {
    stage(group('root', [mesh('a')]));
    meshBufferPage({ op: 'snapshot', space: 'local' });
    meshBufferPage({ op: 'read', index: 0 });
    assert.throws(() => meshBufferPage({ op: 'read', index: 0 }), /no snapshot entry/);
    delete globalThis.__IMG2THREEJS_MESH_EXPORT__;
    assert.throws(() => meshBufferPage({ op: 'read', index: 0 }), /call snapshot first/);
  });

  it('fails clearly when the studio has no model root', () => {
    assert.throws(() => meshBufferPage({ op: 'snapshot', space: 'local' }), /no model root/);
    assert.throws(() => meshBufferPage({ op: 'bogus' }), /unknown op/);
  });
});

describe('meshBufferPage world space', () => {
  it('applies matrixWorld and emits self_intersection vertices + indices', () => {
    stage(group('lantern', [mesh('body', { offset: [10, 0, 0] })]));
    meshBufferPage({ op: 'snapshot', space: 'world' });
    const [entry] = readAll(1);
    assert.deepEqual(entry.vertices, [[10, 0, 0], [11, 0, 0], [10, 1, 0]]);
    assert.deepEqual(entry.indices, [0, 1, 2]);
    assert.equal(entry.attributes, undefined);
  });

  it('emits world-space vertex normals so self_intersection does not fall back to centroids', () => {
    // Regression: without normals the gate steps along (vertex - centroid), which points INTO the
    // mesh on any concave surface (a cupped ear, a curved tube) and reports false fold-throughs.
    stage(group('lantern', [mesh('body', { offset: [10, 0, 0] })]));
    meshBufferPage({ op: 'snapshot', space: 'world' });
    const [entry] = readAll(1);
    assert.deepEqual(entry.normals, [[0, 0, 1], [0, 0, 1], [0, 0, 1]], 'normals ignore translation');
    assert.equal(entry.normals.length, entry.vertices.length);
  });

  it('omits normals for skinned meshes, whose drawn normals the bind-pose buffer does not describe', () => {
    const skinned = Object.assign(mesh('arm'), { isSkinnedMesh: true });
    stage(group('rig', [skinned]));
    meshBufferPage({ op: 'snapshot', space: 'world' });
    assert.equal(readAll(1)[0].normals, undefined);
  });

  it('synthesises indices for non-indexed geometry', () => {
    stage(group('root', [mesh('soup', { indexed: false })]));
    meshBufferPage({ op: 'snapshot', space: 'world' });
    assert.deepEqual(readAll(1)[0].indices, [0, 1, 2]);
  });

  it('expands InstancedMesh instances with their own transforms', () => {
    const inst = mesh('bolt', { offset: [0, 0, 100] });
    Object.assign(inst, { isInstancedMesh: true, count: 2, getMatrixAt: (k, m) => { m.t = [k, 0, 0]; } });
    stage(group('root', [inst]));
    const summary = meshBufferPage({ op: 'snapshot', space: 'world' });
    assert.deepEqual(summary.map((m) => m.name), ['root/bolt@0', 'root/bolt@1']);
    const [first, second] = readAll(2);
    assert.deepEqual(first.vertices[0], [0, 0, 100]);
    assert.deepEqual(second.vertices[0], [1, 0, 100]);
  });
});

describe('payload helpers', () => {
  it('names default outputs after the upstream checklist files', () => {
    assert.equal(defaultOutName('local'), 'meshes.json');
    assert.equal(defaultOutName('world'), 'meshes-world.json');
  });
  it('builds a header that serialises before the meshes array', () => {
    const header = payloadHeader({ id: 'lamp', space: 'local', url: 'u', capturedAt: 't' });
    assert.deepEqual(header, { kind: 'img2threejs.mesh-buffers', version: 1, model: 'lamp', space: 'local', source: 'u', capturedAt: 't' });
    const json = `${JSON.stringify(header).slice(0, -1)},"meshes":[]}`;
    assert.deepEqual(JSON.parse(json).meshes, []);
  });
});
