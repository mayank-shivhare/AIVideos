"""chart3d template: extruded bars (honest zero baseline) growing in with a stagger.

Inspired by AleBrito124356/blender-python-toolkit `bpt bars` (MIT): CSV/data-driven
3D bars with an animated, eased grow-in. Here the data comes from the scene's
chartData via the JSON spec written by scripts/generate-blender.mjs.
"""

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

from _common import (add_camera, add_point, add_sun, floor, key, material,
                     parse_args, render_frames, reset_scene)
import bpy
from mathutils import Matrix

MAX_H = 3.4


def build(spec, scene):
    values = [float(d.get("value") or 0) for d in spec.get("values") or []]
    if len(values) < 2:
        raise SystemExit("chart3d needs 2+ values in the spec")
    accent = spec.get("accent") or "#38BDF8"
    floor()

    bar_mat = material("Bar", "#52637A", roughness=0.4, metallic=0.15)
    hi_mat = material("BarHi", accent, roughness=0.3, metallic=0.1, emission_strength=0.55)
    peak = max(1e-9, max(abs(v) for v in values))
    hi_index = max(range(len(values)), key=lambda i: abs(values[i]))
    n = len(values)
    spacing = 1.15
    x0 = -(n - 1) * spacing / 2
    last_frame = scene.frame_end

    for i, v in enumerate(values):
        h = max(0.02, abs(v) / peak * MAX_H)
        bpy.ops.mesh.primitive_cube_add(size=1, location=(x0 + i * spacing, 0, 0))
        bar = bpy.context.active_object
        bar.name = f"Bar{i}"
        bar.data.transform(Matrix.Translation((0, 0, 0.5)))  # origin at the base, grows upward
        bar.data.materials.append(hi_mat if i == hi_index else bar_mat)
        bevel = bar.modifiers.new("Bevel", "BEVEL")
        bevel.width = 0.03
        bevel.segments = 2
        sign = -1 if v < 0 else 1
        grow_start = 4 + i * 6
        grow_end = min(last_frame - 4, grow_start + 22)
        bar.scale = (0.78, 0.78, 0.02)
        bar.location = (x0 + i * spacing, 0, 0)
        key(bar, "scale", 1)
        key(bar, "location", 1)
        bar.scale = (0.78, 0.78, 0.02 * sign * h)
        key(bar, "scale", grow_start)
        bar.scale = (0.78, 0.78, h * sign)
        key(bar, "scale", grow_end)
        key(bar, "scale", last_frame)

    add_sun("Key", 3.0)
    add_point("AccentGlow", (3.2, -3.4, 3.4), accent, energy=90)
    add_camera(
        scene,
        (0, 0, 1.7),
        [
            (1, (-3.4, -8.2, 2.8)),
            (max(2, last_frame // 2), (-0.6, -8.8, 3.2)),
            (last_frame, (2.6, -8.0, 2.9)),
        ],
    )


def main():
    args, spec = parse_args()
    scene = reset_scene(spec)
    build(spec, scene)
    render_frames(scene, args.out_dir, args.scale)


if __name__ == "__main__":
    main()
