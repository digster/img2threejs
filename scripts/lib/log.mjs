/**
 * Minimal levelled logger for the workspace scripts.
 *
 * The level comes from the LOG_LEVEL environment variable (debug | info | warn | error,
 * default info). Everything goes to stderr so a script's stdout stays clean for piping
 * machine-readable output (for example the export runner's PASS/FAIL lines).
 */

const LEVELS = { debug: 10, info: 20, warn: 30, error: 40 };

function resolveThreshold(raw) {
  const key = String(raw ?? 'info').toLowerCase();
  return LEVELS[key] ?? LEVELS.info;
}

/**
 * Create a logger tagged with a short scope name, e.g. createLogger('export').
 * `env` is injectable so tests can pin the level without touching process.env.
 */
export function createLogger(scope, env = process.env) {
  const threshold = resolveThreshold(env.LOG_LEVEL);
  const emit = (level, message) => {
    if (LEVELS[level] < threshold) return;
    process.stderr.write(`[${scope}] ${level.toUpperCase().padEnd(5)} ${message}\n`);
  };
  return {
    debug: (message) => emit('debug', message),
    info: (message) => emit('info', message),
    warn: (message) => emit('warn', message),
    error: (message) => emit('error', message),
  };
}
