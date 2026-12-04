# img2threejs workspace

A local workspace for turning a reference image into a **procedural three.js model** with the
[img2threejs](https://github.com/img2threejs/img2threejs) Claude Code skill, previewing it in a
local copy of the [img2threejs showcase](https://github.com/img2threejs/img2threejs-showcase)
("the studio"), and exporting it to **GLB, glTF, OBJ, STL, PLY, USDZ and FBX**.

img2threejs is not an image-to-mesh neural model. Claude looks at the image, writes a detailed
spec, then generates TypeScript that builds the model from primitives, pass by pass. About ninety
stdlib-only Python scripts gate each step, and Claude reviews a rendered comparison after every
pass. All of it runs on this machine; only the Claude model itself is remote.

## Quick start

```bash
npm run setup
```

Then open a **new** Claude Code session in this folder (skills load at session start) and run:

```text
/make-model ./my-reference.png
```

Or call the upstream skill directly with `/img2threejs Rebuild the object in ./ref.png …`. In that
case nothing tells it about this folder's layout, so `/make-model` is the recommended entry point.

## Requirements

| Tool | Version | Used for |
|---|---|---|
| Node.js | ≥ 20 | studio (Vite + three.js r169), workspace scripts |
| Python | ≥ 3.10 | img2threejs forge scripts (stdlib only, nothing to install) |
| Git | any | pinned checkouts |
| Blender | optional, 4.x/5.x | FBX export (GLB → FBX) |
| Claude Code | current | runs the skills |

macOS or Linux. Windows is not supported upstream.

## What's installed

| Path | What |
|---|---|
| `vendor/img2threejs/` | The skill, pinned to release **v2.0.1** |
| `.claude/skills/img2threejs` | Symlink to the above, so the skill only loads in this folder |
| `.claude/skills/make-model/` | Workspace skill: scaffold → img2threejs pipeline → render → export |
| `studio/` | img2threejs-showcase checkout: renders your models and exports them in the browser |
| `models/<id>/` | One folder per model: reference, spec, pipeline state, renders, exports |
| `scripts/` | `setup.sh`, `new-model.mjs`, `export-model.mjs`, `export-mesh-buffers.mjs`, Blender FBX converter |

## Commands

```bash
npm run setup                                           # bootstrap / repair (idempotent)
npm run new-model -- <id> <image> [--title "T"] [--class object|character]
npm run studio                                          # http://127.0.0.1:5173/#/demo/<id>
npm run export -- <id> [--formats glb,gltf,obj,stl,ply,usdz,fbx]
npm run mesh-buffers -- <id> [--space local|world] [--out meshes.json]   # raw mesh data (+ world normals) for gates
npm test                                                # workspace tests
npm run test:forge                                      # upstream img2threejs suite (~1,400 tests)
```

`npm run export` starts a studio server if none is running and stops it afterwards. Files land in
`models/<id>/exports/<id>.<fmt>`, next to a `manifest.json` that records hashes, triangle counts
and exporter warnings. Without `--formats` it exports the six browser formats. FBX is opt-in and
needs Blender.

## Making a model, step by step

1. `npm run new-model -- brass-lantern ./lantern.png --title "Brass Lantern"` creates
   `models/brass-lantern/` and a placeholder demo in the studio.
2. Claude (via `/make-model`) runs the img2threejs pipeline from `models/brass-lantern/`. It
   validates the image, writes an assessment and a sculpt spec, and refuses to generate code until
   the spec passes the strict-quality gate.
3. Each build pass writes `studio/src/demos/brass-lantern/createBrassLanternModel.ts`. Claude
   renders it at `http://127.0.0.1:5173/?capture=1#/demo/brass-lantern`, compares the render with
   the reference, and decides whether to continue, refine or stop.
4. `npm run export -- brass-lantern --formats glb,fbx` gives you files for Blender, Unity, Unreal,
   game engines, 3D printing (STL) or Apple AR (USDZ).

Rough cost upstream: 80k–180k tokens for an object, 150k–350k for a character.

## Export fidelity

| Format | Keeps | Loses |
|---|---|---|
| GLB / glTF | hierarchy, names, PBR materials, textures, skins, animation clips | shader-only looks, scripted motion |
| FBX (Blender) | same as GLB | same as GLB |
| OBJ | geometry, normals, UVs, part names | materials, rig, animation |
| STL | posed triangles | everything else |
| PLY | geometry, vertex colours | parts, textures, rig |
| USDZ | posed geometry, simplified materials | rig, animation |

Looks made with custom shader code (`onBeforeCompile`, `ShaderMaterial`, post-processing) show up
in the studio but are lost in every format. `/make-model` steers Claude towards standard PBR
materials for this reason.

Avoid alpha cut-outs made from canvas textures in anything you export. A canvas stores
premultiplied alpha, so every fully transparent texel is written to the PNG as black. Filtering
then bleeds black into the cut-out's edges, and an engine that ignores alpha (common on FBX import)
shows the black outright. Keep alpha-tested looks (fur shells, leaf cards) opt-in for live three.js
use only.

## Plugins

Upstream plugins come through a separate `img2` harness. Unlike the base skill, the harness is
**global**: it lives in `~/.img2`, links its CLI to `~/.local/bin/img2`, links each plugin as a skill
into every agent it finds (`~/.claude/skills`, `~/.codex/skills`, `~/.config/opencode/skills`), and
adds `~/.img2` to `permissions.additionalDirectories` in `~/.claude/settings.json`.

| Plugin | Status | What it adds |
|---|---|---|
| `character` v0.2.0 | **installed** | The `animated-character` profile: 2 setup steps and 9 rig steps (GLB skeleton reference, mesh freeze and parity, skin binding, clip measurement, a 12-check rig gate). The built-in `character` profile already covers static characters |
| `img2glb` | not installed | Sends the image to a hosted TRELLIS model on Hugging Face for an AI mesh. A different technique, and it uploads your image |
| `cs2` | not installed | Counter-Strike 2 weapon and glove skins |

Animated-character limits as of v0.2.0:
- The rig steps want a rigged GLB of the character as a measurement reference.
- The mesh-freeze and parity steps call `runtime/scripts/export_mesh_buffers.mjs`, which upstream
  never published. `npm run mesh-buffers` replaces it (and its world-space sibling for the
  self-intersection gate). It is checked against the plugin's `rig_mesh_parity.py`.
- 4 of the 12 rig-gate checks have no input producer, so they report `error` (unevaluated).

```bash
img2 list                     # registered plugins
img2 doctor                   # static audit (0 failures expected)
img2 update --check           # exits 1 when an update is pending
img2 add img2glb --yes        # add another plugin
img2 remove character         # unlink everywhere; checkout moves to ~/.img2/backups
```

`IMG2_PLUGINS=character npm run setup` installs the harness and the listed plugins on a fresh machine.

## Version control

- **Tracked:** workspace code, tests, skills and docs (README, ARCHITECTURE, LEARNINGS, PROMPT,
  `memory/`), plus `models/README.md`.
- **Ignored:** every `models/<id>/` folder (spec, state, renders, exports, per-model tools). Model
  work is local; carry anything reusable out of it into `scripts/` or the docs before committing.
  Also ignored: `vendor/` and `studio/` (pinned checkouts; `npm run setup` rebuilds them),
  `node_modules/`, and `.claude/settings.local.json` (machine-specific path).
- **Git LFS** rules for model images, exports and mesh dumps stay in `.gitattributes`, so a model
  you deliberately add with `git add -f models/<id>/...` still goes to LFS. This repo's LFS hooks
  are installed. On a fresh clone run `git lfs install` once if it isn't set up globally.
- **Consequence:** a model's spec, renders and factory snapshot exist only on the machine that
  made it (the live factory also sits in the ignored `studio/`). Back up `models/` separately if
  you need it elsewhere.

## Updating

- Skill: set `IMG2THREEJS_REF=v2.x.y` (see `.env.example`) and run `npm run setup`.
- Studio: set `STUDIO_REF=<sha>` and run `npm run setup`. It refuses to move a studio that has
  local changes (your models), so commit or stash inside `studio/` first.

## Licences

Workspace code (`scripts/`, `tests/`, `.claude/skills/make-model/`): MIT, see `LICENSE`.
`vendor/img2threejs`, the `img2` harness and the `character` plugin: Apache-2.0. `studio/` (img2threejs-showcase) declares no licence upstream:
treat it as for local use only and do not redistribute it.
