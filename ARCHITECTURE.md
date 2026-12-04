# Architecture

This workspace is glue around two upstream checkouts. It writes almost no 3D code itself: Claude
writes models through the img2threejs skill, and the studio renders and exports them.

## Components

```
              ┌──────────────── Claude Code session (opened in this folder) ───────────────┐
 reference ─▶ │ /make-model (.claude/skills/make-model)                                     │
   image      │   └─ follows /img2threejs (.claude/skills/img2threejs → vendor/img2threejs) │
              └──────┬──────────────────────────────┬──────────────────────────┬────────────┘
                     │ python3 forge/*.py           │ writes factory .ts       │ browser MCP
                     ▼                              ▼                          ▼
          models/<id>/ (cwd)              studio/src/demos/<id>/      http://127.0.0.1:5173
          reference, assessment,          create<Pascal>Model.ts      ?capture=1#/demo/<id>
          spec, .img2threejs/state,       + registry.ts entry         (render → screenshot →
          renders/, exports/                                           models/<id>/renders/)
                     ▲                                                         │
                     └──── npm run export ── qa-export-matrix.mjs (Playwright) ┘
                                             └─ Blender: GLB → FBX
```

| Component | Role | Key files |
|---|---|---|
| `vendor/img2threejs` | The skill. `SKILL.md` routes the agent; `forge/` holds stdlib-only gates and generators; `grimoire/` holds the rules. Pinned to a release tag. | `SKILL.md`, `forge/next.py`, `forge/stage3_build/generate_threejs_factory.py` |
| `.claude/skills/img2threejs` | Relative symlink that makes the skill project-scoped | — |
| `.claude/skills/make-model` | Maps the skill's "run from the skill root" paths onto this layout, plus the render and export steps | `SKILL.md` |
| `studio/` | img2threejs-showcase (Vite + three.js r169). Hash-routed viewer with inspector, capture mode, and in-browser exporters for six formats | `src/demos/registry.ts`, `src/exporters.ts`, `src/scene.ts`, `scripts/new-showcase.mjs`, `scripts/qa-export-matrix.mjs` |
| `scripts/` | Workspace CLIs. Pure logic lives in `lib/` (unit-tested); the entry scripts only do I/O. `lib/studio.mjs` owns the dev-server lifecycle, `lib/mesh-buffers.mjs` the in-browser mesh collector | `new-model.mjs`, `export-model.mjs`, `export-mesh-buffers.mjs`, `setup.sh`, `blender/glb_to_fbx.py` |
| `models/<id>/` | Per-model working directory and deliverables | `model.json` (paths and metadata) |
| `~/.img2` (outside the workspace) | The `img2` plugin harness (v0.5.0) and its registry. `character` v0.2.0 is registered and linked as the `img2-character` skill for Claude Code, Codex and OpenCode | `plugins.json`, `plugins/character/domain.json`, `harness/img2_core/` |

### Plugin layer

The base pipeline never imports plugin code. At `forge/state.py init --profile <id>` it reads
`$IMG2_HOME/plugins.json` (default `~/.img2`) and splices each registered plugin's `domain.json`
steps into `.img2threejs/state.json`. The `--profile` choices come from that registry, so
`state.py init --help` shows what this machine can run (today: `generic`, `character`,
`animated-character`). `animated-character` adds `character-contract-read` and
`character-landmarks` before `local-spec-search`, and appends nine rig steps (`rig-contract-read`
through `rig-gates`) after the final build steps. The plugin's tools are stdlib Python plus the
harness's `img2_core`, which they reach through the generated `_img2_local.py`.

The harness is global by design, unlike the project-scoped base skill. Setting `IMG2_HOME` per
project is supported, but the plugin's skill link would still land in `~/.claude/skills` pointing
into this folder, so the default home was kept.

## Why it is built this way

- **Project-scoped skill instead of `npx img2threejs install`.** The official installer only links
  into `~/.claude/skills`, which is global. Claude Code also loads `./.claude/skills/*`, so a relative
  symlink to a pinned checkout keeps the skill in this folder and keeps the version reproducible.
- **Forge runs from `models/<id>/`, not from the skill root.** Every forge script resolves its
  imports through `Path(__file__)`, so the working directory only decides where artifacts go. Running
  from the model folder keeps the vendored checkout clean.
- **The factory lives inside the studio, not in `models/`.** Vite and TypeScript resolve `three` from
  the importing file's real path. A factory outside `studio/` would either fail to resolve `three` or
  load a second copy, which breaks `instanceof`. A finished model's factory is *copied* into
  `models/<id>/` as a snapshot.
- **Export reuses the showcase's runner.** `qa-export-matrix.mjs` clicks the same Export-tab buttons a
  person would and checks every file's structure. `export-model.mjs` wraps it to: start a server if
  needed, point output at `models/<id>/exports`, flatten its `<out>/<id>/` nesting, and add FBX
  through Blender (three.js has no FBX writer).
- **Registry edits go through the showcase's own scaffold.** `new-model.mjs` calls
  `npm run new-demo`, then patches only the image extension and `generatedWith`, and only inside that
  entry's block. The router, inspector and export runner all parse that registry.

## Conventions that differ from the usual

- Model ids are kebab-case. One id is used as the `models/` folder, the studio demo id, the URL hash
  and the factory name (`brass-lantern` → `createBrassLanternModel`).
- Studio query flags (`capture`, `mask`, `bg`) must come **before** the `#`. `scene.ts` reads
  `location.search`, and `capture-run.ts` only uses the hash form to detect a capture run. Wait for
  `window.__IMG2THREEJS_READY__ === true` (set in capture mode) before taking a screenshot.
- `studio/` is a git checkout that accumulates your models as local changes. `setup.sh` never resets
  it, and only moves it to `STUDIO_REF` when the tree is clean.
- Script logs go to stderr through `scripts/lib/log.mjs` (`LOG_LEVEL`); stdout carries machine output
  (the export runner's PASS/FAIL lines and the `new-model` JSON).
- `models/<id>/` is git-ignored local working space; only `models/README.md` is tracked.
- Model-specific tooling lives in `models/<id>/tools/`, not in `scripts/`. On the machine that made
  it, `models/moss-bear/tools/` (local, untracked) is the reference set: `author_spec.py` writes the spec from the starter, `sync_spec.py` carries
  measured decisions into a spec that already has reviews, `capture.mjs` renders square review views
  straight from the viewer's renderer, `run_gates.sh` runs every deterministic gate for one pass,
  `record_pass.py` records a reviewed pass in checklist order, and `verify_fbx.py` re-imports the
  FBX in Blender. Promote a helper to `scripts/` only once a second model needs it.
- A hand-refined factory is the live artifact; the generator's output for each pass is kept in
  `models/<id>/generated/` as evidence. Decisions found while refining go back into the spec
  (`measuredDecisions`), so the TypeScript is never their only copy.

## Workflows

| Task | Command |
|---|---|
| Bootstrap / repair | `npm run setup` |
| New model | `npm run new-model -- <id> <image> --title "T" --class object` |
| Preview | `npm run studio`, or the preview tool's `studio` entry in `.claude/launch.json` |
| Export | `npm run export -- <id> [--formats …,fbx]` (`--base-url` to reuse another server) |
| Mesh buffers for gates | `npm run mesh-buffers -- <id> --out meshes.json` (local, rig parity) or `--space world` (self-intersection) |
| Workspace tests | `npm test` (node:test, `tests/*.test.mjs`) |
| Upstream skill tests | `npm run test:forge`. It sets `IMG2THREEJS_SHOWCASE_ROOT` so the TypeScript compile gates run against `studio/` instead of skipping |
| Debug a forge step | `cd models/<id> && python3 ../../vendor/img2threejs/forge/next.py --state .img2threejs/state.json` |

## External dependencies

- GitHub (clone/fetch at setup only), the npm registry, and the Playwright CDN (headless Chromium).
- Blender at `$BLENDER_BIN`, `/Applications/Blender.app`, or `blender` on `PATH`. Optional; FBX only.
- No network at model time beyond Claude itself. The `img2glb` plugin (not installed) would upload
  images to Hugging Face.
- The `img2` harness via npm (`@img2threejs/img2`) and GitHub (`img2threejs/img2`,
  `img2threejs/plugin-character`), at install and update time only.
- Upstream gap, filled here: img2threejs never published `runtime/scripts/export_mesh_buffers.mjs`
  (local buffers for the character plugin's `rig_mesh_parity.py`) or `export_mesh_geometry.mjs`
  (world space for `self_intersection.py`); see img2threejs `docs/STAGE_R_BACKLOG.md`.
  `scripts/export-mesh-buffers.mjs` replaces both. It loads the capture route in headless Chromium,
  reads `window.__IMG2THREEJS_VIEWER__.explodeRoot` (the model root the studio uses for parts),
  snapshots every real mesh in one synchronous call so an animating model gives a consistent
  frame, then pulls the meshes one `page.evaluate` at a time and streams them to disk. World-space
  entries also carry vertex `normals` (inverse-transpose of `matrixWorld`; omitted for skinned
  meshes), because `self_intersection.py` otherwise falls back to centroid directions and reports
  false fold-throughs on concave meshes. The in-page
  worker (`lib/mesh-buffers.mjs#meshBufferPage`) must stay self-contained: Playwright ships only
  its source text.
