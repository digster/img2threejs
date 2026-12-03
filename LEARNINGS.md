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
