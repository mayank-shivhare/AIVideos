# Blender templates (`tools/blender/`)

Procedural, headless Blender scenes rendered by `scripts/generate-blender.mjs` for scenes with `"visual": "blender"`.
Each template takes a JSON spec (written next to the clip as `scene-NN.blender.json`, so renders are reproducible)
and writes a PNG sequence that the Node script encodes with the bundled ffmpeg — some Blender builds ship
without an FFmpeg encoder, so Blender itself only renders frames.

| Template | Scene kind (default) | Builds |
|---|---|---|
| `chart3d.py` | `chart` | Extruded bars from `chartData`, honest zero baseline, staggered grow-in, slow camera orbit |
| `line3d.py` | `line` | Glowing tube line + point markers, revealed left→right (`bevel_factor_end` keyframes) |
| `globe.py` | `map` | Ocean globe, graticule, markers at `map.points`, arcs for `map.arrows`, slow rotation |

Run manually (fast draft at 50% scale):

```sh
blender --background --factory-startup --python tools/blender/chart3d.py -- --spec scene.json --out-dir frames/ --scale 50
ffmpeg -framerate 30 -i frames/frame_%04d.png -c:v libx264 -pix_fmt yuv420p chart3d.mp4
```

Engine: Eevee by default (`BLENDER_ENGINE=cycles` in the spec switches to CPU Cycles with denoising — slower,
but the fallback for machines where headless Eevee has no GPU). Eevee ids: `BLENDER_EEVEE_NEXT` on Blender
4.2–4.5, `BLENDER_EEVEE` from 5.0 — detected at runtime. The Node script renders at `BLENDER_SCALE`
(default 50% = 540×960; the pipeline's Real-ESRGAN upscale step then brings the clip to 1080×1920, and flat
3D shapes upscale cleanly). Measured on Apple M1 (Eevee): chart3d 50% ≈ 1.6 s/frame, 100% ≈ 3.7 s/frame,
Cycles CPU 50% ≈ 4.1 s/frame; globe 50% ≈ 1.2 s/frame after trimming torus/sphere segments and TAA samples
to 32 (it was ~8.5 s/frame before — keep large smooth emissive scenes lean). So a default 4s clip is ~2.5-3 min
of rendering. Set `BLENDER_SCALE=100` on a discrete GPU. `--scale` in the templates themselves exists for
lookdev drafts.

## Sources researched (Dec 2026)

No external repo is vendored wholesale — these templates are small original scripts following the patterns of:

| Repo | Licence | What was taken as reference |
|---|---|---|
| [AleBrito124356/blender-python-toolkit](https://github.com/AleBrito124356/blender-python-toolkit) | MIT | EEVEE-first headless automation; `bpt bars` = data-driven 3D bars with animated grow-in (honest zero baseline), JSON QA reporting |
| [AIAydin/earth_sim](https://github.com/AIAydin/earth_sim) | MIT | Real-data globe philosophy: no satellite photos, lat/lon math shared with the pipeline, Eevee engine-id and AgX detection in `build_earth.py`. Their full pipeline needs ~2 GB of NOAA/GeoNames data — deliberately not adopted; `globe.py` is dataset-free |
| [bardia-ardakanian/blender-headless-render](https://github.com/bardia-ardakanian/blender-headless-render) | MIT | `--background --factory-startup --python` + args-after-`--` convention, turntable/camera framing patterns, PNG-sequence + ffmpeg stitching |
| [matinsizen/ai-3d-animator-skill](https://github.com/matinsizen/ai-3d-animator-skill) | MIT | Headless `pipeline-blender.md` skeleton: factory-empty start, CLI spec args (never hardcode requirements), Eevee id mapping across versions |

Rejected: `Griperis/BlenderDataVis` (GUI addon, not a headless pipeline), `peteowlett/b3dBarChart` /
`SMorettini/AutomaticVideoDashboard_Blender` (old, unmaintained, `.blend`-centric), `aeryflux/geojsonto3D`
(GLB export, interactive CLI — wrong output for this pipeline).

Blender itself is GPL-licensed and free for commercial use; rendered clips carry no licence obligation beyond
attribution in `credits.md`, which `generate-blender.mjs` writes automatically. Clips are labelled
"3D ANIMATION" on screen — they are illustrative animation, never footage of a real event or person.
