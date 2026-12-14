"""line3d template: a glowing tube line over a floor grid, revealed left to right.

Data comes from the scene's chartData values via the JSON spec. The reveal uses
the curve's bevel_factor_end keyframes; point markers pop in as the line passes.
"""

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

from _common import (add_camera, add_point, add_sun, floor, key, material,
                     parse_args, render_frames, reset_scene)
import bpy

X_SPAN = 4.8
Z_MIN, Z_MAX = 0.35, 3.1


def build(spec, scene):
    values = [float(d.get("value") or 0) for d in spec.get("values") or []]
    if len(values) < 2:
        raise SystemExit("line3d needs 2+ values in the spec")
    accent = spec.get("accent") or "#38BDF8"
    floor()
    guide_mat = material("Guide", "#1E293B", roughness=0.8)

    lo, hi = min(values), max(values)
    span = (hi - lo) or 1.0
    points = []
    for i, v in enumerate(values):
        x = -X_SPAN / 2 + X_SPAN * i / (len(values) - 1)
        z = Z_MIN + (v - lo) / span * (Z_MAX - Z_MIN)
        points.append((x, 0, z))

    # faint vertical guides from the floor to each point
    for i, (x, _y, z) in enumerate(points):
        bpy.ops.mesh.primitive_cube_add(size=1, location=(x, 0, z / 2))
        guide = bpy.context.active_object
        guide.name = f"Guide{i}"
        guide.dimensions = (0.015, 0.015, z)
        guide.data.materials.append(guide_mat)

    curve = bpy.data.curves.new("Line", "CURVE")
    curve.dimensions = "3D"
    curve.bevel_depth = 0.05
    curve.bevel_resolution = 3
    spline = curve.splines.new("POLY")
    spline.points.add(len(points) - 1)
    for p, co in zip(spline.points, points):
        p.co = (*co, 1.0)
    line_mat = material("Line", accent, roughness=0.3, emission_strength=1.1)
    curve.materials.append(line_mat)
    line = bpy.data.objects.new("Line", curve)
    bpy.context.collection.objects.link(line)

    total = scene.frame_end
    reveal_end = max(10, int(total * 0.8))
    curve.bevel_factor_end = 0.0
    curve.keyframe_insert("bevel_factor_end", frame=1)
    curve.bevel_factor_end = 1.0
    curve.keyframe_insert("bevel_factor_end", frame=reveal_end)
    curve.keyframe_insert("bevel_factor_end", frame=total)

    dot_mat = material("Dot", "#FFFFFF", roughness=0.35, emission_strength=1.6)
    for i, co in enumerate(points):
        bpy.ops.mesh.primitive_uv_sphere_add(radius=0.09, segments=16, ring_count=10, location=co)
        dot = bpy.context.active_object
        dot.name = f"Dot{i}"
        dot.data.materials.append(dot_mat)
        reveal_frame = max(2, int(reveal_end * i / max(1, len(points) - 1)))
        dot.scale = (0.01, 0.01, 0.01)
        key(dot, "scale", 1)
        dot.scale = (0.01, 0.01, 0.01)
        key(dot, "scale", reveal_frame)
        dot.scale = (1, 1, 1)
        key(dot, "scale", min(total, reveal_frame + 4))

    add_sun("Key", 2.6)
    add_point("AccentGlow", (-3.4, -3.2, 3.6), accent, energy=90)
    add_camera(
        scene,
        (0, 0, 1.55),
        [(1, (-4.6, -7.6, 2.8)), (total, (3.4, -7.8, 3.1))],
    )


def main():
    args, spec = parse_args()
    scene = reset_scene(spec)
    build(spec, scene)
    render_frames(scene, args.out_dir, args.scale)


if __name__ == "__main__":
    main()
