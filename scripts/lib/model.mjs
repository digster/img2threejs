/**
 * Pure helpers shared by the workspace scripts (new-model, export-model).
 *
 * Everything here is side-effect free (no fs writes, no child processes) so it can be unit
 * tested with node:test. The scripts in ../ own the I/O.
 *
 * Workspace layout these helpers encode (see ARCHITECTURE.md):
 *   vendor/img2threejs/              pinned skill checkout (linked as .claude/skills/img2threejs)
 *   studio/                          img2threejs-showcase checkout: renders + exports models
 *   studio/src/demos/<id>/           the live TypeScript factory the studio renders
 *   studio/public/references/<id>.*  reference image shown in the studio card / inspector
 *   models/<id>/                     pipeline workspace: reference, spec, state, renders, exports
 */
import { join } from 'node:path';

/** Formats the studio's in-browser exporters produce (src/exporters.ts in the showcase). */
export const BROWSER_FORMATS = ['glb', 'gltf', 'obj', 'stl', 'ply', 'usdz'];

/** Formats derived after the browser export (FBX goes GLB → Blender, three.js has no FBX writer). */
export const DERIVED_FORMATS = ['fbx'];

export const ALL_FORMATS = [...BROWSER_FORMATS, ...DERIVED_FORMATS];

/** Reference image extensions the showcase catalog accepts. */
export const REFERENCE_EXTENSIONS = ['png', 'jpg', 'jpeg', 'webp'];

export const SUBJECT_CLASSES = ['object', 'character'];

const KEBAB = /^[a-z0-9]+(-[a-z0-9]+)*$/;

/** Model ids double as showcase demo ids and URL hash segments, so they must be kebab-case. */
export function validateModelId(id) {
  if (typeof id !== 'string' || id.length === 0) {
    throw new Error('missing <id>; use a kebab-case id such as "brass-lantern"');
  }
  if (!KEBAB.test(id)) {
    throw new Error(`"${id}" is not kebab-case (lowercase letters, digits and single hyphens only)`);
  }
  return id;
}

/** "brass-lantern" → "BrassLantern" — mirrors studio/scripts/new-showcase.mjs exactly. */
export function toPascalCase(id) {
  return id
    .split('-')
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join('');
}

/** "brass-lantern" → "Brass Lantern" — default display title when none is given. */
export function defaultTitle(id) {
  return id
    .split('-')
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(' ');
}

/** The factory function name the showcase scaffold registers: createBrassLanternModel. */
export function factoryName(id) {
  return `create${toPascalCase(id)}Model`;
}

/** Lower-cased extension without the dot, validated against REFERENCE_EXTENSIONS. */
export function referenceExtension(filePath) {
  const match = /\.([A-Za-z0-9]+)$/.exec(filePath);
  const ext = match ? match[1].toLowerCase() : '';
  if (!REFERENCE_EXTENSIONS.includes(ext)) {
    throw new Error(
      `reference image must be one of ${REFERENCE_EXTENSIONS.map((e) => `.${e}`).join(', ')} (got "${filePath}")`,
    );
  }
  return ext;
}

/** Every path a model touches, resolved from the workspace root. */
export function modelPaths(root, id, ext = 'png') {
  const studio = join(root, 'studio');
  const factory = factoryName(id);
  return {
    root,
    studio,
    registry: join(studio, 'src', 'demos', 'registry.ts'),
    studioDemoDir: join(studio, 'src', 'demos', id),
    studioFactory: join(studio, 'src', 'demos', id, `${factory}.ts`),
    studioReference: join(studio, 'public', 'references', `${id}.${ext}`),
    modelDir: join(root, 'models', id),
    modelReference: join(root, 'models', id, `reference.${ext}`),
    modelManifest: join(root, 'models', id, 'model.json'),
    exportsDir: join(root, 'models', id, 'exports'),
    skillRoot: join(root, 'vendor', 'img2threejs'),
  };
}

/**
 * Rewrite fields of the scaffolded registry entry for `id`.
 *
 * The showcase scaffold always writes `references/<id>.png` and a placeholder
 * `generatedWith`. We patch only inside this id's entry block (from `id: '<id>'` up to its
 * `loadRuntime`) so other demos with similar text can never be touched.
 */
export function patchRegistryEntry(source, id, { ext = 'png', skillVersion } = {}) {
  const start = source.indexOf(`id: '${id}'`);
  if (start === -1) throw new Error(`registry has no entry with id '${id}'`);
  const end = source.indexOf('loadRuntime:', start);
  if (end === -1) throw new Error(`registry entry '${id}' has no loadRuntime; scaffold format changed`);

  let block = source.slice(start, end);
  if (ext !== 'png') {
    block = block.replace(`references/${id}.png`, `references/${id}.${ext}`);
  }
  if (skillVersion) {
    block = block.replace(/generatedWith: '[^']*',[^\n]*/, `generatedWith: 'img2threejs v${skillVersion}',`);
  }
  return source.slice(0, start) + block + source.slice(end);
}

/** Read `version:` from a SKILL.md YAML frontmatter block; null when absent. */
export function parseSkillVersion(skillMarkdown) {
  const frontmatter = /^---\n([\s\S]*?)\n---/.exec(skillMarkdown);
  if (!frontmatter) return null;
  const version = /^version:\s*(\S+)\s*$/m.exec(frontmatter[1]);
  return version ? version[1] : null;
}

/**
 * Split a requested format list into what the browser exports and what is derived afterwards.
 * FBX is produced from the GLB, so asking for FBX implicitly adds GLB to the browser run.
 */
export function planFormats(requested) {
  const formats = requested.length ? requested : BROWSER_FORMATS;
  const unknown = formats.filter((format) => !ALL_FORMATS.includes(format));
  if (unknown.length) {
    throw new Error(`unknown format(s): ${unknown.join(', ')}; choose from ${ALL_FORMATS.join(', ')}`);
  }
  const derived = formats.filter((format) => DERIVED_FORMATS.includes(format));
  const browser = formats.filter((format) => BROWSER_FORMATS.includes(format));
  if (derived.includes('fbx') && !browser.includes('glb')) browser.unshift('glb');
  return { browser, derived };
}

/**
 * The showcase export runner writes `<output>/<id>/<id>.<fmt>`. We point it at
 * models/<id>/exports and then lift the files one level up; this rewrites the manifest's
 * recorded paths to match the flattened location.
 */
export function flattenManifestPaths(manifest, nestedDir, flatDir) {
  const prefix = nestedDir.endsWith('/') ? nestedDir : `${nestedDir}/`;
  const target = flatDir.endsWith('/') ? flatDir : `${flatDir}/`;
  return {
    ...manifest,
    results: (manifest.results ?? []).map((result) => (
      typeof result.path === 'string' && result.path.startsWith(prefix)
        ? { ...result, path: target + result.path.slice(prefix.length) }
        : result
    )),
  };
}

/** Minimal `--key=value` / `--flag` / positional parser; no dependency needed for 3 scripts. */
export function parseArgs(argv) {
  const options = {};
  const positionals = [];
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (!arg.startsWith('--')) {
      positionals.push(arg);
      continue;
    }
    const eq = arg.indexOf('=');
    if (eq !== -1) {
      options[arg.slice(2, eq)] = arg.slice(eq + 1);
    } else if (i + 1 < argv.length && !argv[i + 1].startsWith('--')) {
      options[arg.slice(2)] = argv[i + 1];
      i += 1;
    } else {
      options[arg.slice(2)] = true;
    }
  }
  return { options, positionals };
}

/**
 * Locate a Blender binary for FBX conversion: $BLENDER_BIN, then the macOS app bundle,
 * then `blender` on PATH. `exists` and `which` are injected so the lookup is testable.
 */
export function findBlender({ env, exists, which }) {
  if (env.BLENDER_BIN) {
    if (!exists(env.BLENDER_BIN)) throw new Error(`BLENDER_BIN points at a missing file: ${env.BLENDER_BIN}`);
    return env.BLENDER_BIN;
  }
  const macBundle = '/Applications/Blender.app/Contents/MacOS/Blender';
  if (exists(macBundle)) return macBundle;
  return which('blender');
}
