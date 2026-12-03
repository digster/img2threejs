/**
 * CLI guard tests: the scripts must refuse bad input *before* touching studio/ or models/.
 * These spawn the real scripts but never reach the scaffold or the browser.
 */
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const run = (script, args) => spawnSync(process.execPath, [join(ROOT, 'scripts', script), ...args], {
  cwd: ROOT,
  encoding: 'utf8',
  env: { ...process.env, LOG_LEVEL: 'error' },
});

describe('new-model guards', () => {
  it('exits 1 without arguments', () => {
    assert.equal(run('new-model.mjs', []).status, 1);
  });
  it('rejects a non-kebab id and leaves no folder behind', () => {
    const result = run('new-model.mjs', ['Bad_Id', 'ref.png']);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /kebab-case/);
    assert.equal(existsSync(join(ROOT, 'models', 'Bad_Id')), false);
  });
  it('rejects unsupported image types', () => {
    const result = run('new-model.mjs', ['lamp-test', 'ref.gif']);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /reference image must be/);
  });
  it('rejects a missing image file', () => {
    const result = run('new-model.mjs', ['zz-missing-image-test', 'does-not-exist.png']);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /not found/);
    assert.equal(existsSync(join(ROOT, 'models', 'zz-missing-image-test')), false);
  });
  it('rejects an unknown subject class', () => {
    const result = run('new-model.mjs', ['lamp-test', 'ref.png', '--class', 'vehicle']);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /--class/);
  });
});

describe('export-mesh-buffers guards', () => {
  it('rejects an unknown --space before starting anything', () => {
    const result = run('export-mesh-buffers.mjs', ['lamp', '--space', 'screen']);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /--space must be one of local, world/);
  });
  it('rejects a model the studio does not have', () => {
    const result = run('export-mesh-buffers.mjs', ['zz-not-a-registered-model']);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /no demo|not set up/);
  });
  it('rejects a non-kebab id', () => {
    const result = run('export-mesh-buffers.mjs', ['Not_Kebab']);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /kebab-case/);
  });
});

describe('export-model guards', () => {
  it('rejects unknown formats', () => {
    const result = run('export-model.mjs', ['lamp', '--formats', 'glb,blend']);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /unknown format/);
  });
  it('rejects a model the studio does not have', () => {
    const result = run('export-model.mjs', ['zz-not-a-registered-model']);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /no demo|not set up|ENOENT/);
  });
});
