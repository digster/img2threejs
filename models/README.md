# models/

One folder per model, created by `npm run new-model -- <id> <image>`. Claude runs the
img2threejs pipeline from inside the folder, so everything the pipeline writes lands here.

| File | What |
|---|---|
| `model.json` | id, title, class, skill version, and the paths below |
| `reference.<ext>` | copy of the reference image |
| `assessment.json`, `object-sculpt-spec.json`, `di.json` | pre-spec assessment, sculpt spec, detail inventory |
| `.img2threejs/state.json` | the pipeline's checklist and resume point |
| `renders/` | pass captures, turntables, comparison sheets |
| `create<Pascal>Model.ts` | snapshot of the finished factory (the live copy is in `studio/src/demos/<id>/`) |
| `meshes*.json`, `mesh-manifest.json` | mesh buffer dumps for the rig parity and self-intersection gates |
| `exports/` | `<id>.glb/.gltf/.obj/.stl/.ply/.usdz/.fbx` and `manifest.json` |

Images, exports and mesh dumps are stored in Git LFS (see `.gitattributes`).
