#!/usr/bin/env node
/**
 * Export a studio model to standard 3D formats.
 *
 *   npm run export -- <id> [--formats glb,gltf,obj,stl,ply,usdz,fbx] [--base-url http://127.0.0.1:5173]
 *
 * How it works:
 *   - The real exporters live in the showcase (studio/src/exporters.ts) and run in the browser
 *     on the live THREE.Group, so we reuse the showcase's own headless runner
 *     (studio/scripts/qa-export-matrix.mjs). It clicks the same Export-tab buttons a person
 *     would, saves each download, structurally checks it, and writes a manifest.json.
 *   - If no studio dev server answers at --base-url, one is started for the run and stopped after.
 *   - FBX is derived from the GLB with Blender in background mode (three.js has no FBX writer).
 *
 * Output: models/<id>/exports/<id>.<fmt> plus manifest.json (sha256, sizes, triangle counts,
 * exporter warnings). Exit code 1 when any requested format failed.
 *
 * Limits worth knowing: looks produced by custom shader code (onBeforeCompile, ShaderMaterial)
 * do not survive any of these formats; only standard PBR materials and textures do.
 */
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync, renameSync, rmdirSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createLogger } from './lib/log.mjs';
import {
  findBlender,
  flattenManifestPaths,
  modelPaths,
  parseArgs,
  planFormats,
  validateModelId,
} from './lib/model.mjs';
import { assertRegistered, ensureStudio, resolveBaseUrl } from './lib/studio.mjs';

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const log = createLogger('export');
/** Run the showcase's export runner; its stdout (PASS/FAIL lines) is passed straight through. */
function runBrowserExports(paths, id, formats, baseUrl) {
  const runner = join(paths.studio, 'scripts', 'qa-export-matrix.mjs');
  const args = [runner, `--base-url=${baseUrl}`, `--only=${id}`, `--formats=${formats.join(',')}`, `--output=${paths.exportsDir}`];
  log.debug(`node ${args.join(' ')}`);
  // cwd is the workspace root so the runner resolves `playwright` from ./node_modules.
  const result = spawnSync(process.execPath, args, { cwd: ROOT, stdio: 'inherit' });
  return result.status ?? 1;
}

/**
 * The runner nests files as exports/<id>/<id>.<fmt>; lift them to exports/<id>.<fmt> and keep
 * manifest.json consistent with the new locations.
 */
function flattenOutput(paths, id) {
  const nested = join(paths.exportsDir, id);
  if (!existsSync(nested)) return;
  for (const name of readdirSync(nested)) renameSync(join(nested, name), join(paths.exportsDir, name));
  rmdirSync(nested);
  const manifestPath = join(paths.exportsDir, 'manifest.json');
  if (existsSync(manifestPath)) {
    const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
    writeFileSync(manifestPath, `${JSON.stringify(flattenManifestPaths(manifest, nested, paths.exportsDir), null, 2)}\n`);
  }
}

/** GLB → FBX through Blender in background mode; appends the outcome to manifest.json. */
function convertToFbx(paths, id) {
  const glb = join(paths.exportsDir, `${id}.glb`);
  const fbx = join(paths.exportsDir, `${id}.fbx`);
  const result = { showcase: id, format: 'fbx', path: fbx, status: 'failed', derivedFrom: glb };
  try {
    if (!existsSync(glb)) throw new Error('GLB export missing; FBX is converted from it');
    const blender = findBlender({
      env: process.env,
      exists: existsSync,
      which: (name) => {
        const found = spawnSync('which', [name], { encoding: 'utf8' });
        if (found.status !== 0) throw new Error('Blender not found; install it or set BLENDER_BIN');
        return found.stdout.trim();
      },
    });
    log.info(`converting GLB → FBX with ${blender}`);
    const script = join(ROOT, 'scripts', 'blender', 'glb_to_fbx.py');
    // --python-exit-code makes an uncaught Python exception fail the process instead of exiting 0.
    const run = spawnSync(blender, ['--background', '--factory-startup', '--python-exit-code', '1', '--python', script, '--', glb, fbx], {
      encoding: 'utf8',
      timeout: 10 * 60 * 1000,
    });
    log.debug(run.stdout ?? '');
    if (run.status !== 0 || !existsSync(fbx)) {
      throw new Error(`Blender exited ${run.status}: ${(run.stderr || run.stdout || '').trim().split('\n').slice(-5).join(' | ')}`);
    }
    result.status = 'passed';
    result.file = { bytes: statSync(fbx).size };
    process.stdout.write(`  PASS FBX ${result.file.bytes} bytes (via Blender)\n`);
  } catch (error) {
    result.error = error.message;
    process.stdout.write(`  FAIL FBX ${error.message}\n`);
  }

  const manifestPath = join(paths.exportsDir, 'manifest.json');
  if (existsSync(manifestPath)) {
    const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
    manifest.results = [...(manifest.results ?? []).filter((entry) => entry.format !== 'fbx'), result];
    // Keep the runner's totals honest about the derived format too.
    manifest.totals = {
      requested: manifest.results.length,
      passed: manifest.results.filter((entry) => entry.status === 'passed').length,
      failed: manifest.results.filter((entry) => entry.status === 'failed').length,
    };
    manifest.success = manifest.totals.failed === 0;
    writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
  }
  return result.status === 'passed';
}

async function main() {
  const { options, positionals } = parseArgs(process.argv.slice(2));
  const id = validateModelId(positionals[0]);
  const requested = typeof options.formats === 'string' ? options.formats.split(',').map((f) => f.trim().toLowerCase()).filter(Boolean) : [];
  const { browser, derived } = planFormats(requested);
  const baseUrl = resolveBaseUrl(options['base-url']);
  const paths = modelPaths(ROOT, id);

  assertRegistered(paths.registry, id);
  if (!existsSync(join(ROOT, 'node_modules', 'playwright'))) throw new Error('playwright missing; run `npm run setup`');

  const studio = await ensureStudio(paths.studio, baseUrl, log);
  let ok = true;
  try {
    log.info(`exporting '${id}' → ${[...browser, ...derived].join(', ')}`);
    ok = runBrowserExports(paths, id, browser, baseUrl) === 0;
    flattenOutput(paths, id);
    if (derived.includes('fbx')) ok = convertToFbx(paths, id) && ok;
  } finally {
    await studio.stop();
  }
  log.info(`exports in models/${id}/exports/ (${ok ? 'all passed' : 'some formats failed — see manifest.json'})`);
  process.exitCode = ok ? 0 : 1;
}

main().catch((error) => {
  log.error(error.message);
  process.exitCode = 1;
});
