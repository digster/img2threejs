#!/usr/bin/env node
/**
 * Dump a studio model's mesh buffers to JSON — the stand-in for upstream's unpublished
 * runtime/scripts/export_mesh_buffers.mjs and export_mesh_geometry.mjs.
 *
 *   npm run mesh-buffers -- <id> [--space local|world] [--out meshes.json] [--base-url URL]
 *
 *   --space local (default)  raw geometry buffers, no matrixWorld → character plugin
 *                            rig_mesh_parity.py freeze / verify (rig steps mesh-freeze,
 *                            mesh-parity-verify)
 *   --space world            posed world-space vertices + triangle indices →
 *                            forge/stage4_review/self_intersection.py (base step 7a)
 *   --out                    relative to the directory you ran the command from
 *                            (default models/<id>/meshes.json or meshes-world.json)
 *
 * Loads the studio's capture route headlessly (starting a dev server if none is running), waits
 * for the model's ready flag, snapshots every mesh in one frame, then streams them to disk one
 * at a time so large models never have to fit in a single string.
 */
import { createWriteStream, existsSync, mkdirSync } from 'node:fs';
import { once } from 'node:events';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createLogger } from './lib/log.mjs';
import { SPACES, defaultOutName, meshBufferPage, payloadHeader } from './lib/mesh-buffers.mjs';
import { modelPaths, parseArgs, validateModelId } from './lib/model.mjs';
import { assertRegistered, ensureStudio, resolveBaseUrl } from './lib/studio.mjs';

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const log = createLogger('mesh-buffers');
const READY_TIMEOUT_MS = 120_000;

/** Write one chunk, respecting back-pressure so a 500 MB dump never balloons in memory. */
async function write(stream, chunk) {
  if (!stream.write(chunk)) await once(stream, 'drain');
}

async function capture({ id, space, baseUrl, outPath }) {
  const { chromium } = await import('playwright');
  const url = `${baseUrl}/?capture=1#/demo/${id}`;
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage();
    const pageErrors = [];
    page.on('pageerror', (error) => pageErrors.push(error.message));
    log.info(`loading ${url}`);
    await page.goto(url, { waitUntil: 'domcontentloaded' });
    try {
      // Capture mode raises this once the model is built and has rendered a settled frame.
      await page.waitForFunction(() => window.__IMG2THREEJS_READY__ === true, null, { timeout: READY_TIMEOUT_MS });
    } catch {
      const detail = pageErrors.length ? `; page errors: ${pageErrors.join(' | ')}` : '';
      throw new Error(`model '${id}' never became ready within ${READY_TIMEOUT_MS / 1000} s${detail}`);
    }

    const summary = await page.evaluate(meshBufferPage, { op: 'snapshot', space });
    if (summary.length === 0) throw new Error(`model '${id}' has no meshes with a position attribute`);
    const unnamed = summary.filter((mesh) => /(^|\/)(mesh|node)(#\d+)?(\/|$)/.test(mesh.name)).length;
    if (unnamed) log.warn(`${unnamed} mesh name(s) rely on unnamed objects; name them in the factory so freeze/verify names cannot shift`);

    mkdirSync(dirname(outPath), { recursive: true });
    const stream = createWriteStream(outPath);
    const header = payloadHeader({ id, space, url, capturedAt: new Date().toISOString() });
    await write(stream, `${JSON.stringify(header).slice(0, -1)},"meshes":[\n`);
    for (let i = 0; i < summary.length; i += 1) {
      const mesh = await page.evaluate(meshBufferPage, { op: 'read', index: i });
      await write(stream, `${i ? ',\n' : ''}${JSON.stringify(mesh)}`);
      log.debug(`${mesh.name}: ${summary[i].vertexCount} vertices, ${summary[i].triangleCount} triangles`);
    }
    await write(stream, '\n]}\n');
    stream.end();
    await once(stream, 'finish');

    if (pageErrors.length) log.warn(`page reported errors during capture: ${pageErrors.join(' | ')}`);
    return summary;
  } finally {
    await browser.close();
  }
}

async function main() {
  const { options, positionals } = parseArgs(process.argv.slice(2));
  const id = validateModelId(positionals[0]);
  const space = typeof options.space === 'string' ? options.space : 'local';
  if (!SPACES.includes(space)) throw new Error(`--space must be one of ${SPACES.join(', ')}`);

  const paths = modelPaths(ROOT, id);
  // `npm run` moves cwd to the package root; resolve --out against where the user ran it.
  const callerDir = process.env.INIT_CWD || process.cwd();
  const outPath = typeof options.out === 'string'
    ? resolve(callerDir, options.out)
    : join(paths.modelDir, defaultOutName(space));

  assertRegistered(paths.registry, id);
  if (!existsSync(join(ROOT, 'node_modules', 'playwright'))) throw new Error('playwright missing; run `npm run setup`');

  const baseUrl = resolveBaseUrl(options['base-url']);
  const studio = await ensureStudio(paths.studio, baseUrl, log);
  try {
    const summary = await capture({ id, space, baseUrl, outPath });
    const vertices = summary.reduce((sum, mesh) => sum + mesh.vertexCount, 0);
    const triangles = summary.reduce((sum, mesh) => sum + mesh.triangleCount, 0);
    log.info(`wrote ${relative(callerDir, outPath) || outPath}: ${summary.length} meshes, ${vertices} vertices, ${triangles} triangles (${space} space)`);
    // stdout: the path alone, so callers can capture it.
    process.stdout.write(`${outPath}\n`);
  } finally {
    await studio.stop();
  }
}

main().catch((error) => {
  log.error(error.message);
  process.exitCode = 1;
});
