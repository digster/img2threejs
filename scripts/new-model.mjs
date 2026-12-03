#!/usr/bin/env node
/**
 * Scaffold a new model in this workspace.
 *
 *   npm run new-model -- <id> <reference-image> [--title "Brass Lantern"] [--class object|character]
 *
 * What it does, in order (fails before touching anything if a precondition is not met):
 *   1. validates the id, the image and that neither models/<id>/ nor studio/src/demos/<id>/ exist
 *   2. runs the showcase's own scaffold (`npm run new-demo`) so the registry entry has the exact
 *      shape the studio router, inspector and export runner expect
 *   3. copies the reference image into the studio (gallery card) and into models/<id>/
 *   4. patches the registry entry's image extension and img2threejs version
 *   5. writes models/<id>/model.json, the per-model manifest the make-model skill reads
 *
 * The placeholder factory it leaves in studio/src/demos/<id>/ is a grey cube; the img2threejs
 * pipeline's generate_threejs_factory.py overwrites it pass by pass.
 */
import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createLogger } from './lib/log.mjs';
import {
  SUBJECT_CLASSES,
  defaultTitle,
  factoryName,
  modelPaths,
  parseArgs,
  parseSkillVersion,
  patchRegistryEntry,
  referenceExtension,
  validateModelId,
} from './lib/model.mjs';

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const log = createLogger('new-model');
const USAGE = 'usage: npm run new-model -- <id> <reference-image> [--title "Title"] [--class object|character]';

function fail(message) {
  log.error(message);
  log.info(USAGE);
  process.exit(1);
}

function main() {
  const { options, positionals } = parseArgs(process.argv.slice(2));
  const [rawId, rawImage] = positionals;
  if (options.help || !rawId || !rawImage) fail(options.help ? 'help requested' : 'missing arguments');

  let id;
  let ext;
  try {
    id = validateModelId(rawId);
    ext = referenceExtension(rawImage);
  } catch (error) {
    fail(error.message);
  }

  const subjectClass = typeof options.class === 'string' ? options.class : 'object';
  if (!SUBJECT_CLASSES.includes(subjectClass)) fail(`--class must be one of ${SUBJECT_CLASSES.join(', ')}`);
  const title = typeof options.title === 'string' ? options.title : defaultTitle(id);

  // `npm run` switches cwd to the package root; INIT_CWD is where the user actually typed the command.
  const image = resolve(process.env.INIT_CWD || process.cwd(), rawImage);
  const paths = modelPaths(ROOT, id, ext);
  if (!existsSync(image)) fail(`reference image not found: ${image}`);
  if (!existsSync(paths.registry)) fail('studio/ is not set up; run `npm run setup` first');
  if (existsSync(paths.modelDir)) fail(`models/${id}/ already exists; pick another id or continue that model`);
  if (existsSync(paths.studioDemoDir)) fail(`studio/src/demos/${id}/ already exists; pick another id`);

  // Step 2 — delegate the registry edit to the showcase's scaffold so we never hand-roll its format.
  log.info(`scaffolding studio demo '${id}' (${subjectClass})`);
  const scaffold = spawnSync('npm', ['run', '--silent', 'new-demo', '--', id, title, subjectClass], {
    cwd: paths.studio,
    stdio: ['ignore', 'pipe', 'inherit'],
    encoding: 'utf8',
  });
  if (scaffold.status !== 0) fail(`studio scaffold failed (exit ${scaffold.status})`);
  log.debug(scaffold.stdout.trim());

  // Step 3 — the studio serves public/references/<id>.<ext> as the gallery/inspector image.
  mkdirSync(dirname(paths.studioReference), { recursive: true });
  copyFileSync(image, paths.studioReference);
  mkdirSync(paths.modelDir, { recursive: true });
  copyFileSync(image, paths.modelReference);

  // Step 4 — keep the registry truthful about which image and skill version produced the model.
  const skillVersion = parseSkillVersion(readFileSync(`${paths.skillRoot}/SKILL.md`, 'utf8'));
  const registry = readFileSync(paths.registry, 'utf8');
  writeFileSync(paths.registry, patchRegistryEntry(registry, id, { ext, skillVersion }));

  // Step 5 — machine-readable pointers for the make-model skill and for humans browsing models/.
  const manifest = {
    id,
    title,
    subjectClass,
    createdAt: new Date().toISOString(),
    skillVersion,
    reference: relative(ROOT, paths.modelReference),
    sourceImage: image,
    studioFactory: relative(ROOT, paths.studioFactory),
    factoryFunction: factoryName(id),
    studioUrl: `http://127.0.0.1:5173/#/demo/${id}`,
    exportsDir: relative(ROOT, paths.exportsDir),
  };
  writeFileSync(paths.modelManifest, `${JSON.stringify(manifest, null, 2)}\n`);

  log.info(`created models/${id}/ and studio/src/demos/${id}/`);
  process.stdout.write(`${JSON.stringify(manifest, null, 2)}\n`);
}

main();
