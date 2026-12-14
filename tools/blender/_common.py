"""Shared helpers for the AIVideos Blender templates.

Run headless: blender --background --factory-startup --python <template>.py -- --spec scene.json --out-dir frames/

Patterns follow the MIT repos credited in README.md in this folder: args after `--`,
factory-empty scene, Eevee engine-id detection (BLENDER_EEVEE_NEXT on 4.2-4.5,
BLENDER_EEVEE from 5.0), AgX/Filmic detection, PNG sequence out (encoded by Node/ffmpeg,
because some Blender builds ship without an FFmpeg encoder).
"""

import argparse
import json
import math
import sys
from pathlib import Path

import bpy
from mathutils import Matrix, Vector

FPS = 30


def parse_args():
    argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
    p = argparse.ArgumentParser()
    p.add_argument("--spec", required=True, help="JSON file written by scripts/generate-blender.mjs")
    p.add_argument("--out-dir", required=True, help="directory for frame_####.png")
    p.add_argument("--scale", type=int, default=100, help="resolution percentage (50 = fast draft)")
    args = p.parse_args(argv)
    spec = json.loads(Path(args.spec).read_text(encoding="utf-8"))
    return args, spec


def srgb(hex_color, fallback=(0.03, 0.04, 0.08)):
    """'#RRGGBB' (or '#RGB') -> linear RGBA tuple for node/lamp inputs."""
    try:
        h = str(hex_color or "").lstrip("#")
        if len(h) == 3:
            h = "".join(c * 2 for c in h)
        rgb = tuple((int(h[i:i + 2], 16) / 255.0) ** 2.2 for i in (0, 2, 4))
    except Exception:
        rgb = fallback
    return (*rgb, 1.0)


def reset_scene(spec):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    seconds = float(spec.get("seconds") or 4)
    scene.render.fps = FPS
    scene.frame_start = 1
    scene.frame_end = max(1, round(seconds * FPS))
    scene.render.resolution_x = int(spec.get("width") or 1080)
    scene.render.resolution_y = int(spec.get("height") or 1920)
    scene.render.resolution_percentage = 100

    if str(spec.get("engine") or "eevee").lower() == "cycles":
        scene.render.engine = "CYCLES"
        scene.cycles.device = "CPU"
        scene.cycles.samples = int(spec.get("cycles_samples") or 16)
        scene.cycles.use_denoising = True
        scene.cycles.use_adaptive_sampling = True
    else:
        engine_ids = [e.identifier for e in scene.render.bl_rna.properties["engine"].enum_items]
        for eng in ("BLENDER_EEVEE_NEXT", "BLENDER_EEVEE"):
            if eng in engine_ids:
                scene.render.engine = eng
                break
        try:
            scene.eevee.taa_render_samples = int(spec.get("eevee_samples") or 64)
        except Exception:
            pass

    vt = scene.view_settings
    view_ids = [v.identifier for v in vt.bl_rna.properties["view_transform"].enum_items]
    vt.view_transform = "AgX" if "AgX" in view_ids else "Filmic"
    try:
        look_ids = [l.identifier for l in vt.bl_rna.properties["look"].enum_items]
        vt.look = "Medium High Contrast" if "Medium High Contrast" in look_ids else look_ids[0]
    except Exception:
        pass

    world = bpy.data.worlds.new("Bg")
    scene.world = world
    world.use_nodes = True
    bg = world.node_tree.nodes.get("Background")
    if bg:
        bg.inputs["Color"].default_value = srgb(spec.get("bg") or "#070A14")
        bg.inputs["Strength"].default_value = 1.0
    return scene


def material(name, hex_color, roughness=0.5, metallic=0.0, emission_strength=0.0):
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    bsdf = mat.node_tree.nodes["Principled BSDF"]
    color = srgb(hex_color)
    bsdf.inputs["Base Color"].default_value = color
    bsdf.inputs["Roughness"].default_value = roughness
    bsdf.inputs["Metallic"].default_value = metallic
    if emission_strength:
        for key in ("Emission Color", "Emission"):
            if key in bsdf.inputs:
                bsdf.inputs[key].default_value = color
                break
        if "Emission Strength" in bsdf.inputs:
            bsdf.inputs["Emission Strength"].default_value = emission_strength
    return mat


def link(obj, mat=None, parent=None):
    bpy.context.collection.objects.link(obj)
    if mat and hasattr(obj.data, "materials"):
        obj.data.materials.append(mat)
    if parent:
        obj.parent = parent
    return obj


def empty(name, location=(0, 0, 0)):
    obj = bpy.data.objects.new(name, None)
    obj.location = location
    bpy.context.collection.objects.link(obj)
    return obj


def key(obj, path, frame):
    obj.keyframe_insert(data_path=path, frame=frame)


def add_camera(scene, target, keys):
    """Camera with a TrackTo constraint; keys = [(frame, (x, y, z)), ...]."""
    rig_target = empty("CamTarget", target)
    cam = bpy.data.objects.new("Camera", bpy.data.cameras.new("Camera"))
    cam.data.lens = 50
    con = cam.constraints.new("TRACK_TO")
    con.target = rig_target
    con.track_axis = "TRACK_NEGATIVE_Z"
    con.up_axis = "UP_Y"
    link(cam)
    for frame, loc in keys:
        cam.location = loc
        key(cam, "location", frame)
    scene.camera = cam
    return cam


def add_sun(name, energy, rotation_deg=(50, 0, -35)):
    data = bpy.data.lights.new(name, "SUN")
    data.energy = energy
    obj = link(bpy.data.objects.new(name, data))
    obj.rotation_euler = tuple(math.radians(d) for d in rotation_deg)
    return obj


def add_point(name, location, hex_color, energy=60):
    data = bpy.data.lights.new(name, "POINT")
    data.energy = energy
    data.color = srgb(hex_color)[:3]
    obj = link(bpy.data.objects.new(name, data))
    obj.location = location
    return obj


def floor(size=40, hex_color="#0B1120"):
    bpy.ops.mesh.primitive_plane_add(size=size, location=(0, 0, 0))
    obj = bpy.context.active_object
    obj.name = "Floor"
    obj.data.materials.append(material("Floor", hex_color, roughness=0.9))
    return obj


def render_frames(scene, out_dir, scale=100):
    out = Path(out_dir)
    out.mkdir(parents=True, exist_ok=True)
    scene.render.resolution_percentage = int(scale)
    scene.render.image_settings.file_format = "PNG"
    scene.render.image_settings.color_mode = "RGB"
    scene.render.filepath = str(out / "frame_")
    bpy.ops.render.render(animation=True)
    print(f"[blender] rendered {scene.frame_end} frames to {out}")
    return out


def latlon_to_xyz(lon_deg, lat_deg, radius):
    lat = math.radians(lat_deg)
    lon = math.radians(lon_deg)
    return Vector((
        radius * math.cos(lat) * math.cos(lon),
        radius * math.cos(lat) * math.sin(lon),
        radius * math.sin(lat),
    ))


def box(name, location, dims, mat, parent=None):
    bpy.ops.mesh.primitive_cube_add(size=1, location=location)
    obj = bpy.context.active_object
    obj.name = name
    obj.dimensions = dims
    if mat:
        obj.data.materials.append(mat)
    if parent:
        obj.parent = parent
    return obj
