/**
 * Unit tests for scripts/lib/model.mjs — the pure helpers behind new-model and export-model.
 * Run with `npm test`.
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  ALL_FORMATS,
  defaultTitle,
  factoryName,
  findBlender,
  flattenManifestPaths,
  modelPaths,
  parseArgs,
  parseSkillVersion,
  patchRegistryEntry,
  planFormats,
  referenceExtension,
  toPascalCase,
  validateModelId,
} from '../scripts/lib/model.mjs';

describe('validateModelId', () => {
  it('accepts kebab-case ids', () => {
    for (const id of ['chest', 'brass-lantern', 'robot-v2', 'a1-b2-c3']) assert.equal(validateModelId(id), id);
  });
  it('rejects ids the studio router or scaffold would refuse', () => {
    for (const id of ['', 'Brass', 'brass_lantern', 'brass--lantern', '-brass', 'brass-', 'brass lantern', '../x']) {
      assert.throws(() => validateModelId(id), /kebab-case|missing/);
    }
    assert.throws(() => validateModelId(undefined), /missing/);
  });
});

describe('naming', () => {
  it('matches the showcase scaffold naming exactly', () => {
    assert.equal(toPascalCase('brass-lantern'), 'BrassLantern');
    assert.equal(factoryName('brass-lantern'), 'createBrassLanternModel');
    assert.equal(factoryName('robot-v2'), 'createRobotV2Model');
  });
  it('derives a readable default title', () => {
    assert.equal(defaultTitle('brass-lantern'), 'Brass Lantern');
  });
});

describe('referenceExtension', () => {
  it('normalises accepted extensions', () => {
    assert.equal(referenceExtension('a/b/ref.PNG'), 'png');
    assert.equal(referenceExtension('ref.jpeg'), 'jpeg');
    assert.equal(referenceExtension('ref.webp'), 'webp');
  });
  it('rejects formats the showcase catalog cannot show', () => {
    for (const file of ['ref.gif', 'ref.heic', 'ref', 'ref.png.txt']) {
      assert.throws(() => referenceExtension(file), /reference image must be/);
    }
  });
});

describe('modelPaths', () => {
  it('keeps pipeline files in models/<id> and the factory in the studio demo dir', () => {
    const p = modelPaths('/ws', 'brass-lantern', 'jpg');
    assert.equal(p.modelDir, '/ws/models/brass-lantern');
    assert.equal(p.modelReference, '/ws/models/brass-lantern/reference.jpg');
    assert.equal(p.studioFactory, '/ws/studio/src/demos/brass-lantern/createBrassLanternModel.ts');
    assert.equal(p.studioReference, '/ws/studio/public/references/brass-lantern.jpg');
    assert.equal(p.exportsDir, '/ws/models/brass-lantern/exports');
  });
});

// Shape copied from the showcase scaffold (studio/scripts/new-showcase.mjs entryBlock).
const scaffoldEntry = (id) => `  {
    id: '${id}',
    title: 'X',
    referenceImage: \`\${BASE}references/${id}.png\`,
    generatedWith: 'img2threejs vX.Y', // TODO: fill in the version you used
    status: 'placeholder',
    loadRuntime: async () => ({}),
  },
`;

describe('patchRegistryEntry', () => {
  const registry = `const authored = [\n${scaffoldEntry('lamp')}${scaffoldEntry('lamp-post')}];\n`;

  it('rewrites only the target entry', () => {
    const out = patchRegistryEntry(registry, 'lamp', { ext: 'jpg', skillVersion: '2.0.1' });
    assert.match(out, /references\/lamp\.jpg/);
    assert.match(out, /generatedWith: 'img2threejs v2\.0\.1',\n/);
    // the neighbour with a prefix-sharing id is untouched
    assert.match(out, /references\/lamp-post\.png/);
    assert.equal((out.match(/vX\.Y/g) ?? []).length, 1);
  });

  it('leaves png references alone and is a no-op without options', () => {
    assert.equal(patchRegistryEntry(registry, 'lamp'), registry);
  });

  it('fails loudly when the entry or scaffold anchor is missing', () => {
    assert.throws(() => patchRegistryEntry(registry, 'chair'), /no entry/);
    assert.throws(() => patchRegistryEntry("id: 'chair',\n", 'chair'), /loadRuntime/);
  });
});

describe('parseSkillVersion', () => {
  it('reads version from SKILL.md frontmatter only', () => {
    assert.equal(parseSkillVersion('---\nname: img2threejs\nversion: 2.0.1\n---\n# body\nversion: 9'), '2.0.1');
    assert.equal(parseSkillVersion('# no frontmatter\nversion: 1.0.0'), null);
    assert.equal(parseSkillVersion('---\nname: x\n---\n'), null);
  });
});

describe('planFormats', () => {
  it('defaults to every browser format', () => {
    assert.deepEqual(planFormats([]), { browser: ['glb', 'gltf', 'obj', 'stl', 'ply', 'usdz'], derived: [] });
  });
  it('adds GLB when FBX is requested because FBX is converted from it', () => {
    assert.deepEqual(planFormats(['fbx']), { browser: ['glb'], derived: ['fbx'] });
    assert.deepEqual(planFormats(['obj', 'fbx']), { browser: ['glb', 'obj'], derived: ['fbx'] });
  });
  it('rejects unknown formats', () => {
    assert.throws(() => planFormats(['glb', 'blend']), /unknown format\(s\): blend/);
  });
  it('knows all seven formats', () => {
    assert.equal(ALL_FORMATS.length, 7);
  });
});

describe('flattenManifestPaths', () => {
  it('rewrites nested result paths and keeps others', () => {
    const manifest = {
      success: true,
      results: [
        { format: 'glb', path: '/m/exports/lamp/lamp.glb' },
        { format: 'obj', path: '/elsewhere/lamp.obj' },
        { format: 'stl', status: 'failed' },
      ],
    };
    const out = flattenManifestPaths(manifest, '/m/exports/lamp', '/m/exports');
    assert.equal(out.results[0].path, '/m/exports/lamp.glb');
    assert.equal(out.results[1].path, '/elsewhere/lamp.obj');
    assert.equal(out.results[2].path, undefined);
    assert.equal(out.success, true);
    assert.equal(manifest.results[0].path, '/m/exports/lamp/lamp.glb', 'input is not mutated');
  });
});

describe('parseArgs', () => {
  it('handles positionals, --k=v, --k v and bare flags', () => {
    const { options, positionals } = parseArgs(['lamp', 'ref.png', '--title', 'Brass Lamp', '--formats=glb,fbx', '--resume']);
    assert.deepEqual(positionals, ['lamp', 'ref.png']);
    assert.deepEqual(options, { title: 'Brass Lamp', formats: 'glb,fbx', resume: true });
  });
});

describe('findBlender', () => {
  const never = () => false;
  const noWhich = () => { throw new Error('Blender not found'); };

  it('prefers BLENDER_BIN and validates it', () => {
    assert.equal(findBlender({ env: { BLENDER_BIN: '/b' }, exists: (p) => p === '/b', which: noWhich }), '/b');
    assert.throws(() => findBlender({ env: { BLENDER_BIN: '/missing' }, exists: never, which: noWhich }), /missing file/);
  });
  it('falls back to the macOS bundle, then PATH', () => {
    const mac = '/Applications/Blender.app/Contents/MacOS/Blender';
    assert.equal(findBlender({ env: {}, exists: (p) => p === mac, which: noWhich }), mac);
    assert.equal(findBlender({ env: {}, exists: never, which: () => '/usr/bin/blender' }), '/usr/bin/blender');
    assert.throws(() => findBlender({ env: {}, exists: never, which: noWhich }), /not found/);
  });
});
