/**
 * Studio dev-server lifecycle shared by the scripts that drive the studio in a browser
 * (export-model, export-mesh-buffers).
 *
 * `ensureStudio` reuses a studio already answering at the base URL, otherwise starts one and
 * hands back a `stop()` that only stops what it started. A port held by some other app is an
 * error, not a reuse — otherwise the browser runner would time out waiting for studio globals
 * on a page that can never define them.
 */
import { spawn } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

/** Marker present in studio/index.html's <title>; identifies the studio among other local servers. */
export const STUDIO_MARKER = 'img2threejs';

export const DEFAULT_BASE_URL = 'http://127.0.0.1:5173';

/** Classify what answers at `url`: 'studio', 'other' (something else owns the port) or 'down'. */
export async function probeStudio(url, fetchImpl = fetch) {
  try {
    const response = await fetchImpl(url, { signal: AbortSignal.timeout(2000) });
    if (!response.ok) return 'other';
    const body = await response.text();
    return body.includes(STUDIO_MARKER) ? 'studio' : 'other';
  } catch {
    return 'down';
  }
}

/** Start Vite in `studioDir` bound to baseUrl's host/port; resolves once the studio answers. */
async function startStudio(studioDir, baseUrl, log) {
  const { hostname, port } = new URL(baseUrl);
  const vite = join(studioDir, 'node_modules', '.bin', 'vite');
  if (!existsSync(vite)) throw new Error('studio dependencies missing; run `npm run setup`');
  log.info(`starting studio dev server on ${baseUrl}`);
  const child = spawn(vite, ['--host', hostname, '--port', port || '5173', '--strictPort'], {
    cwd: studioDir,
    stdio: ['ignore', 'ignore', 'pipe'],
  });
  let stderr = '';
  child.stderr.on('data', (chunk) => { stderr += chunk; });

  const deadline = Date.now() + 60_000;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) throw new Error(`studio server exited early:\n${stderr}`);
    if ((await probeStudio(baseUrl)) === 'studio') return child;
    await new Promise((done) => setTimeout(done, 500));
  }
  child.kill('SIGTERM');
  throw new Error('studio server did not answer within 60 s');
}

/**
 * Make sure a studio answers at baseUrl. Returns { stop } — a no-op when an already-running
 * studio was reused, so callers can always `await studio.stop()` in a finally block.
 */
export async function ensureStudio(studioDir, baseUrl, log) {
  const state = await probeStudio(baseUrl);
  if (state === 'studio') {
    log.info(`using running studio at ${baseUrl}`);
    return { stop: async () => {} };
  }
  if (state === 'other') {
    throw new Error(`${baseUrl} is served by something other than the studio; free the port or pass --base-url`);
  }
  const child = await startStudio(studioDir, baseUrl, log);
  return {
    stop: async () => {
      child.kill('SIGTERM');
      log.info('stopped studio dev server');
    },
  };
}

/** Fail early, with the fix, when the studio has no demo registered under `id`. */
export function assertRegistered(registryPath, id) {
  if (!existsSync(registryPath)) throw new Error('studio/ is not set up; run `npm run setup`');
  if (!readFileSync(registryPath, 'utf8').includes(`id: '${id}'`)) {
    throw new Error(`studio has no demo '${id}'; run \`npm run new-model\` first`);
  }
}

/** Resolve a user-supplied --base-url (or $STUDIO_URL) without a trailing slash. */
export function resolveBaseUrl(option, env = process.env) {
  const raw = typeof option === 'string' ? option : env.STUDIO_URL || DEFAULT_BASE_URL;
  return raw.replace(/\/$/, '');
}
