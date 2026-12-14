"""globe template: procedural ocean globe with graticule, place markers and route arcs.

Concept follows AIAydin/earth_sim (MIT) - a data-driven globe instead of a photo -
simplified to stay dependency-free: no datasets to download, markers/arcs come from
the scene's map.points / map.arrows (lon/lat) in the JSON spec.
"""

import math
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

from _common import (add_camera, add_point, add_sun, empty, key, latlon_to_xyz,
                     material, parse_args, render_frames, reset_scene)
import bpy

R = 2.0
CENTER = (0, 0, 2.3)


def build(spec, scene):
    accent = spec.get("accent") or "#38BDF8"
    try:  # large smooth emissive surfaces: 32 samples clean up fine and render much faster
        scene.eevee.taa_render_samples = 32
    except Exception:
        pass
    rig = empty("GlobeRig", CENTER)
    ocean = material("Ocean", "#1D4E89", roughness=0.3, metallic=0.1)
    grat = material("Graticule", accent, roughness=0.5, emission_strength=0.8)

    bpy.ops.mesh.primitive_uv_sphere_add(radius=R, segments=48, ring_count=24, location=CENTER)
    globe = bpy.context.active_object
    globe.name = "Globe"
    globe.data.materials.append(ocean)
    bpy.ops.object.shade_smooth()
    globe.parent = rig
    globe.location = (0, 0, 0)

    # Parallels (rings around Z) and meridians (rings through the poles).
    for lat in (-60, -30, 0, 30, 60):
        r = R * math.cos(math.radians(lat))
        z = R * math.sin(math.radians(lat))
        bpy.ops.mesh.primitive_torus_add(major_radius=r, minor_radius=0.007,
                                         major_segments=48, minor_segments=4,
                                         location=(0, 0, z))
        ring = bpy.context.active_object
        ring.name = f"Parallel{lat}"
        ring.data.materials.append(grat)
        ring.parent = rig
        ring.location = (0, 0, z)
    for k in range(6):
        bpy.ops.mesh.primitive_torus_add(major_radius=R, minor_radius=0.007,
                                         major_segments=48, minor_segments=4,
                                         location=(0, 0, 0), rotation=(math.pi / 2, 0, 0))
        mer = bpy.context.active_object
        mer.name = f"Meridian{k}"
        mer.data.materials.append(grat)
        mer.parent = rig
        mer.location = (0, 0, 0)
        mer.rotation_euler = (math.pi / 2, 0, math.radians(k * 30))

    marker_mat = material("Marker", "#FFFFFF", roughness=0.4, emission_strength=2.2)
    for i, pt in enumerate(spec.get("points") or []):
        pos = latlon_to_xyz(float(pt.get("lon") or 0), float(pt.get("lat") or 0), R * 1.015)
        bpy.ops.mesh.primitive_uv_sphere_add(radius=0.045, segments=16, ring_count=10, location=pos)
        marker = bpy.context.active_object
        marker.name = f"Point{i}"
        marker.data.materials.append(marker_mat)
        marker.parent = rig
        marker.location = pos

    arc_mat = material("Arc", accent, roughness=0.4, emission_strength=1.4)
    for i, arrow in enumerate(spec.get("arrows") or []):
        frm, to = arrow.get("from"), arrow.get("to")
        if not frm or not to:
            continue
        a = latlon_to_xyz(float(frm[0]), float(frm[1]), R)
        b = latlon_to_xyz(float(to[0]), float(to[1]), R)
        mid = (a + b) / 2
        mid.normalize()
        mid *= R * 1.28
        curve = bpy.data.curves.new(f"Arc{i}", "CURVE")
        curve.dimensions = "3D"
        curve.resolution_u = 6
        curve.bevel_depth = 0.016
        curve.bevel_resolution = 2
        spline = curve.splines.new("BEZIER")
        spline.bezier_points.add(2)
        for bp, co in zip(spline.bezier_points, (a, mid, b)):
            bp.co = co
            bp.handle_left_type = "AUTO"
            bp.handle_right_type = "AUTO"
        arc = bpy.data.objects.new(f"Arc{i}", curve)
        bpy.context.collection.objects.link(arc)
        curve.materials.append(arc_mat)
        arc.parent = rig

    # Key light from camera-left-top (same direction family as chart3d/line3d): the camera-facing
    # hemisphere must be lit, with the accent point as a rim from behind-right.
    add_sun("Key", 3.5, rotation_deg=(50, 0, -35))
    add_point("Rim", (4.5, 3.5, 4.5), accent, energy=120)
    total = scene.frame_end
    add_camera(scene, CENTER, [(1, (0, -8.6, 3.1)), (total, (0.8, -8.0, 2.9))])

    rig.rotation_euler = (0, 0, math.radians(-18))
    key(rig, "rotation_euler", 1)
    rig.rotation_euler = (0, 0, math.radians(38))
    key(rig, "rotation_euler", total)


def main():
    args, spec = parse_args()
    scene = reset_scene(spec)
    build(spec, scene)
    render_frames(scene, args.out_dir, args.scale)


if __name__ == "__main__":
    main()
