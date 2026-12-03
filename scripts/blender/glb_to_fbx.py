"""Convert a GLB to FBX inside Blender (run in background mode).

    blender --background --factory-startup --python glb_to_fbx.py -- <in.glb> <out.fbx>

three.js ships no FBX exporter, so FBX is always derived from the studio's GLB export.
The glTF importer keeps the node hierarchy, PBR materials, skins and animation clips;
the FBX exporter then embeds textures (path_mode=COPY + embed_textures) so the .fbx is
self-contained, and bakes every action so rigged models keep their clips.
"""

import sys

import bpy


def main() -> int:
    # Everything after "--" belongs to this script; Blender consumes the rest.
    argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
    if len(argv) != 2:
        print("usage: blender -b --python glb_to_fbx.py -- <in.glb> <out.fbx>", file=sys.stderr)
        return 2
    source, target = argv

    # Start from an empty scene so the default cube/camera/light never leak into the export.
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.ops.import_scene.gltf(filepath=source)

    bpy.ops.export_scene.fbx(
        filepath=target,
        path_mode="COPY",
        embed_textures=True,
        add_leaf_bones=False,  # glTF rigs have no leaf bones; adding them breaks round-trips
        bake_anim=True,
        bake_anim_use_all_actions=True,
    )
    meshes = sum(1 for obj in bpy.data.objects if obj.type == "MESH")
    armatures = sum(1 for obj in bpy.data.objects if obj.type == "ARMATURE")
    print(f"glb_to_fbx: wrote {target} ({meshes} meshes, {armatures} armatures, {len(bpy.data.actions)} actions)")
    return 0


if __name__ == "__main__":
    # Uncaught exceptions only fail the process because the caller passes
    # --python-exit-code 1; explicit usage errors exit with their own status here.
    status = main()
    if status:
        sys.exit(status)
