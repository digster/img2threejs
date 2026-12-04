# Learnings

Things that bit or nearly bit while building this workspace. Read before changing scripts or the
studio integration.

- **`node --test tests/` fails on Node 24.** A directory argument is treated as a module path
  (`MODULE_NOT_FOUND`). Use a quoted glob: `node --test "tests/**/*.test.mjs"`.
- **Studio query flags must precede the hash.** `scene.ts` reads `mask` and `bg` from
  `location.search`. `#/demo/x?mask=1` is detected as a capture run but silently ignores the mask.
  Use `/?capture=1&mask=1#/demo/x`.
- **`window.__IMG2THREEJS_READY__` is only set in capture mode.** In the interactive inspector it
  stays `false`. Wait on it only for `?capture=1` URLs. The export runner waits on
  `window.__IMG2THREEJS_EXPORT__` instead.
- **The export runner nests output** as `<output>/<id>/<id>.<fmt>` and records absolute paths in
  `manifest.json`. `export-model.mjs` flattens both; keep `flattenManifestPaths` in sync if the
  runner's layout changes.
- **Playwright resolution walks up from the runner's file.** `studio/scripts/qa-export-matrix.mjs`
  does `import('playwright')`, which resolves `studio/node_modules` and then the workspace
  `node_modules`. That is why playwright is a workspace devDependency and not added to the studio
  (where `npm ci` would remove it).
- **Never `npm --prefix studio exec vite`.** `npm exec` keeps the caller's cwd, so Vite serves the
  workspace root instead of the studio. `cd studio` first, as the `studio` npm script does.
- **Blender `--python` exits 0 on uncaught exceptions** unless `--python-exit-code 1` is passed. The
  export script passes it and also checks that the `.fbx` exists.
- **`git describe --tags` in vendor/img2threejs prints `cli-v0.2.0`.** That tag sits on the same
  commit as `v2.0.1`. Check the pin with `git rev-parse HEAD` against `git rev-parse v2.0.1^{commit}`.
- **`img2 install` rewrites all of `~/.claude/settings.json`** (parse, add
  `permissions.additionalDirectories`, `JSON.stringify` with 2-space indent). Content is kept but
  formatting is normalised, and it refuses to run on invalid JSON. Back the file up first;
  `setup.sh` does.
- **`img2 add` links into every agent config folder that exists** (`~/.claude`, `~/.codex`,
  `~/.config/opencode`), whether or not that agent has the base skill. There is no per-host flag.
- **New skills showed up mid-session.** After `img2 add`, `img2-character` was listed in the running
  Claude Code session without a restart, as were the project skills. Still tell users to start a new
  session: that is the documented behaviour.
- **The rig track references `runtime/scripts/*.mjs`, which upstream never published.**
  `npm run mesh-buffers` stands in for both. If upstream ever ships them, compare output shapes
  before switching: parity hashes depend on the exact name and attribute layout.
- **`npm run` changes cwd to the package root.** Any CLI that takes a path from the user must
  resolve it against `process.env.INIT_CWD`, not `process.cwd()`. `new-model` and `mesh-buffers`
  do. Without this, `--out meshes.json` typed in `models/<id>/` lands in the workspace root.
- **`page.evaluate(fn)` ships only `fn.toString()`.** Anything `meshBufferPage` uses must be defined
  inside its body. A helper at module scope works in the Node unit tests and then fails as
  `ReferenceError` in the browser.
- **Mesh names must not depend on traversal order.** `rig_mesh_parity.py` matches by name, and the
  low-poly-humanoid demo really has two `Hand L` meshes under one pivot (exported as `Hand L` and
  `Hand L#2`). Path names survive added bones; `#n` suffixes do not survive reordering.
- **`rig_mesh_parity.py verify` lists `skinIndex`/`skinWeight` as "added (legal)"** even when they
  were already present at freeze time, because the manifest records only position/normal/uv/index.
  That is PASS, not a warning.
- **This shell is zsh: `${PIPESTATUS[0]}` is empty.** Check exit codes without a pipe (or use
  `$pipestatus[1]`), or a failed gate looks like a pass.
- **The upstream installer only targets `~/.claude/skills`.** Project scope comes from our own
  symlink. If someone also runs `npx img2threejs install`, both copies are named `img2threejs`;
  remove one so it is clear which version runs.

## From the first real model (moss-bear, 2026-12-04)

Paths under `models/moss-bear/` below are local working files (model folders are git-ignored).

- **A reference on a coloured backdrop fails admission as 100% foreground.** The intake gates
  segment against near-white. Cut the subject out onto white (`models/moss-bear/tools/isolate_reference.py`:
  border flood fill on a backdrop-colour predicate), give the gates `reference-isolated.png`, and
  keep the original for side-by-side sheets. The flood fill keeps the darker contact shadow as
  "subject", and that shows up in colour statistics.
- **Capture-route canvas screenshots are not square and include UI.** `?capture=1` still lays out
  the demo panel, so `locator('canvas').screenshot()` returned an 846×1254 image with the "Back to
  Showcase" overlay. Render from `window.__IMG2THREEJS_VIEWER__.renderer` at a square size and read
  it back with `toDataURL` in the same task (`models/moss-bear/tools/capture.mjs`).
- **Never run an unbounded replace on `studio/src/demos/registry.ts`.** Values like
  `environmentIntensity: 0.85` and `exposure: 0.9` repeat across demos. A Python `str.replace` and
  a `sed s///` both silently edited other demos' entries. Scope every edit to the slice between
  `id: '<id>'` and the next entry, and check with `git -C studio diff` that only additions remain.
- **`self_intersection.py` needs vertex normals.** Without them it steps along (vertex − centroid),
  which points into the mesh on any concave surface, so cupped ears, curved tubes and fuzz bumps
  became false fold-throughs (576 → 0 once `npm run mesh-buffers --space world` started emitting
  world normals). Skinned meshes omit normals on purpose.
- **Weld normals before displacing lathe or sphere geometry.** Their seam and pole vertices are
  duplicates, and `computeVertexNormals` gives each copy a different (at poles, degenerate) normal,
  so a displacement tears small cracks that the self-intersection gate does flag. Average normals by
  rounded position first (`weldNormals` in the moss-bear factory).
- **Tier 1's per-part colour check (gated from material-pass on) cannot pass small dark parts.** It
  compares every `colorMaterialRecipe` with the render's five dominant k-means clusters, so eyes and
  mouths never match. Run the reference itself through `diagnose_render.py` as a control before
  you believe a failure. Invisible pivots must not carry a recipe: classify them `material-only`.
- **`orchestrate_passes.material_pass_gaps` (v2.0.1) ignores `textureless`.** The validator exempts
  textureless materials and forbids texture fields on them, but the material-pass gate still
  demands those fields. Add `qualityTier: "utility"` as well, with a note saying why.
- **`generate_threejs_factory.py` crashes on `repetitionSystems[].count` given as a range.** Write
  an int and keep the range in `countRange`.
- **`append_review.py` is strict about shapes.** The layer keys must be `silhouetteProportion,
  componentStructure, formDetail, materialSurface, lightingCamera`, and each feature review needs
  an `id`. A failed append followed by `state.py mark ...` in a `&&` chain that pipes through
  `tail` still marks the step. Use a recorder that stops on the first non-zero exit
  (`models/moss-bear/tools/record_pass.py`).
- **`state.py mark` is strictly sequential.** After a `stop` review, the final steps
  (`part-coverage`, `action-ready`) cannot be marked. Run their gates as standalone evidence and
  say so.
- **PBR Neutral tone mapping desaturates bright, saturated albedo toward white.** Lit golden
  speckles came out peach (blue channel lifted from ~0 to ~80). Keep exposure below 1 or the
  albedo darker so lit values stay under the compression knee.
- **Canvas alpha exports black under transparent texels.** Canvas 2D stores premultiplied alpha,
  so `destination-in` masks and `toDataURL`/PNG export zero the RGB wherever alpha is 0. Alpha-tested
  shells then show a grey halo in three.js and black streaks after FBX import in Blender. Don't
  ship alpha cut-outs built from canvas textures in exported models.
- **The studio part tree treats a named Group of named meshes as a container.** To satisfy
  `check_part_coverage.py`, give each spec component exactly one named mesh, and attach small
  details to it with `userData.explodeWithParent`. Declare invisible components in
  `sculptRuntime.logicalComponents`.
