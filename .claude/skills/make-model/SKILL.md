---
name: make-model
description: Make a 3D model from a reference image in this workspace — wraps the img2threejs skill with this folder's layout (models/<id>/ workspace, studio/ renderer) and exports the result to GLB, glTF, OBJ, STL, PLY, USDZ and FBX. Use when the user asks to make, build, reconstruct or export a 3D / three.js model from an image here, or to re-export an existing model.
argument-hint: <reference-image> [id] [object|character] [formats]
---

# make-model — img2threejs in this workspace

`img2threejs` (linked at `.claude/skills/img2threejs`) owns the reconstruction pipeline: its
`SKILL.md` is the authority for order, gates and self-correction. This skill only adds where
things live in this folder and how to render and export. Read `.claude/skills/img2threejs/SKILL.md`
before step 3 and follow it; where it says "run from the skill root", apply the path mapping below.

## 0. Preflight

```bash
test -L .claude/skills/img2threejs && test -d studio/node_modules && test -d node_modules/playwright \
  && echo ready || npm run setup
```

## 1. Scaffold the model

Pick a kebab-case `<id>` from the subject (ask only if the image is ambiguous) and the class
(`object` or `character`), then:

```bash
npm run new-model -- <id> <path/to/reference.png> --title "Human Title" --class object
```

This creates `models/<id>/` (reference copy + `model.json`) and registers a placeholder grey-cube
demo at `studio/src/demos/<id>/create<Pascal>Model.ts`. `model.json` holds every path below.

**Pick the img2threejs profile** (passed to `state.py init --profile`):

| Subject | Profile | Needs |
|---|---|---|
| Object, prop, vehicle, scene piece | `generic` | built in |
| Character that only has to look right | `character` | built in |
| Character that must move (skeleton, skinning, clips) | `animated-character` | the `character` plugin (installed in `~/.img2`, skill `img2-character`) |

Confirm what this machine can start with
`python3 vendor/img2threejs/forge/state.py init --help | grep profile`. Never fall back to
`character` silently when the user asked for animation. See "Animated characters" below.

## 2. Start the studio (the browser renderer)

Use the preview tool with the `studio` entry in `.claude/launch.json` (or `npm run studio` in the
background). Then:

| Purpose | URL |
|---|---|
| Interactive inspector + Export tab | `http://127.0.0.1:5173/#/demo/<id>` |
| Review capture (white bg, auto-framed, no intro) | `http://127.0.0.1:5173/?capture=1#/demo/<id>` |
| Alpha mask capture for silhouette gates | `http://127.0.0.1:5173/?capture=1&mask=1#/demo/<id>` |
| Non-white reference background | add `&bg=RRGGBB` to the query |

Query flags must sit **before** the `#` (the viewer reads `location.search`). Wait for
`window.__IMG2THREEJS_READY__ === true` before taking a screenshot.

## 3. Run the img2threejs pipeline with this path mapping

Run every forge command **from `models/<id>/`** so state, specs and evidence stay with the model:

| img2threejs says | In this workspace |
|---|---|
| `python3 forge/<x>.py …` | `python3 ../../vendor/img2threejs/forge/<x>.py …` |
| `.img2threejs/state.json` | `models/<id>/.img2threejs/state.json` (same relative path) |
| `object-sculpt-spec.json`, `assessment.json`, `di.json` | in `models/<id>/` |
| `generate_threejs_factory.py … --out src/createObjectModel.ts` | `--out ../../studio/src/demos/<id>/create<Pascal>Model.ts` (the `studioFactory` in `model.json`; keep that exact function name — the registry imports it) |
| screenshots, comparison sheets, turntables | `models/<id>/renders/pass-<n>-<view>.png`, `models/<id>/renders/cmp-<n>.png` |
| `--reference <img>` | `reference.<ext>` (the copy in `models/<id>/`) |
| `node runtime/scripts/export_mesh_geometry.mjs --url <preview> --out X` (step 7a, self-intersection) | `npm run mesh-buffers -- <id> --space world --out X` |
| `node runtime/scripts/export_mesh_buffers.mjs --url PREVIEW_URL --out X` (rig steps) | `npm run mesh-buffers -- <id> --out X` |

Upstream never published `runtime/scripts/`; `scripts/export-mesh-buffers.mjs` replaces both
scripts. `--out` resolves against the directory you run it from, so from `models/<id>/`,
`--out meshes.json` lands next to the spec. It loads the capture route headlessly (starting a
studio if none is running), snapshots every mesh in one frame, and names meshes by their object
path (`Root/arm__pivot/Arm`). Name meshes in the factory: unnamed ones become `mesh#2`-style
names that can shift between the freeze and the verify.

`studio/` is git-ignored, so after every recorded pass refresh the local snapshot (model folders
are git-ignored too; never commit model work):
`cp studio/src/demos/<id>/create<Pascal>Model.ts models/<id>/`.

Rendering for each pass: reload the capture URL, wait for the ready flag, screenshot into
`models/<id>/renders/`, then run the skill's deterministic gates and comparison sheet on that file.
Turntable views: orbit in the inspector (or set `cameraPosition` in the registry entry) and save
`front/right/rear/left` captures.

The registry entry (`studio/src/demos/registry.ts`, search `id: '<id>'`) controls the inspector
camera (`cameraPosition`, `cameraTarget`, `cameraFov`): match it to the reference viewpoint.

**Export-friendly materials (default when the user wants files, not just a browser model):**
prefer `MeshStandardMaterial` / `MeshPhysicalMaterial` with canvas-generated textures. Looks made
with `onBeforeCompile`, `ShaderMaterial` or post-processing render in the studio but are lost in
every export format. If a look truly needs a shader, say so and offer a texture-baked fallback.

## Animated characters (`animated-character` profile)

The `character` plugin adds 2 setup steps and 9 rig steps after the build passes. Read its skill
(`img2-character`, at `~/.img2/plugins/character/SKILL.md`) when the checklist reaches
`rig-contract-read`. `{plugin_dir}` in its commands is already resolved to an absolute path. Run
them from `models/<id>/` like every other step, always with an explicit `--out` / `--payload`.

The geometry freeze, from `models/<id>/` (`P=~/.img2/plugins/character/tools`):

```bash
npm run mesh-buffers -- <id> --out meshes.json                  # mesh-freeze, before binding
python3 $P/rig_mesh_parity.py freeze meshes.json --out mesh-manifest.json
# … bind: add skeleton, skinIndex, skinWeight only …
npm run mesh-buffers -- <id> --out meshes-after.json            # mesh-parity-verify, after binding
python3 $P/rig_mesh_parity.py verify mesh-manifest.json meshes-after.json   # exit 0 = PASS
```

Known gaps — state them to the user instead of working around them silently:

- **`glb-rig-reference` wants a rigged GLB** to read the skeleton, joint order and clips from. Ask
  the user for one. Without it, skip the step with `--reason` and say the rig is authored, not
  measured.
- **Parity compares by mesh name.** If verify reports meshes added or removed, check for renamed
  or unnamed objects before suspecting the geometry. Never re-freeze to make verify pass.
- **`rig-gates` reports `error` on 4 of its 12 checks** because those checks have no input producer
  upstream yet. The gate is non-blocking. Report those as unevaluated, never as passed.

## Gaps seen on real models (img2threejs v2.0.1)

Details and fixes are in `LEARNINGS.md`. The `models/moss-bear/tools/` paths are local working
files (untracked); copy them into a new model's `tools/` if they exist on this machine. In short:

- Reference not on white: cut it out onto white first (see `models/moss-bear/tools/isolate_reference.py`).
- Review captures: render square from the viewer's renderer (`models/moss-bear/tools/capture.mjs`);
  canvas screenshots on the capture route include the demo panel.
- Tier 1's per-part colour check cannot pass small dark parts (eyes, mouths). Run the reference
  as a control; if it fails too, report the gate limit and `stop` instead of bending recipes.
- `textureless` materials also need `qualityTier: "utility"` to get past the material-pass gate.
- Name one mesh per spec component; attach details with `userData.explodeWithParent`.
- No canvas alpha cut-outs in exported looks (black RGB under transparent texels).

## 4. Finish

1. In the registry entry set `status: 'final'` and replace the TODO `blurb`.
2. Snapshot the factory next to the evidence:
   `cp studio/src/demos/<id>/create<Pascal>Model.ts models/<id>/`.
3. Export (starts and stops a studio server itself if none is running):

```bash
npm run export -- <id>                              # glb,gltf,obj,stl,ply,usdz
npm run export -- <id> --formats glb,fbx            # FBX goes GLB → Blender
```

4. Read `models/<id>/exports/manifest.json`: every requested format must be `passed`; report
   triangle counts and any exporter `warnings` (they name materials that did not survive).

## 5. Report

Output files (`models/<id>/…`, `studio/src/demos/<id>/…`, exports), the final fidelity score and
review evidence from the img2threejs loop, inferred/hidden regions, and export warnings. Never call
a model done on structural checks alone: img2threejs's visual gates decide that.

## Format cheat-sheet

| Format | Keeps | Loses |
|---|---|---|
| GLB / glTF | hierarchy, names, PBR materials, textures, skins, clips | shader-only looks, scripted motion |
| FBX (via Blender) | as GLB, for Unity/Unreal/Maya pipelines | as GLB |
| OBJ | geometry, normals, UVs, part names | materials, rig, animation |
| STL | posed triangles (3D printing) | everything else |
| PLY | geometry, vertex colours | parts, textures, rig |
| USDZ | posed geometry + simplified materials (Apple AR) | rig, animation |
