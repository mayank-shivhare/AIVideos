import React from "react";
import { interpolate, spring, useCurrentFrame, useVideoConfig } from "remotion";
import { geoBounds, geoCentroid, geoDistance, geoGraticule10, geoOrthographic, geoPath } from "d3-geo";
import type { GeoPermissibleObjects } from "d3-geo";
import { feature } from "topojson-client";
import type { GeometryCollection, Topology } from "topojson-specification";
import type { Feature, FeatureCollection } from "geojson";
// Natural Earth 1:110m countries (public domain) packaged by world-atlas (ISC).
import worldData from "world-atlas/countries-110m.json";
import type { MapSpec } from "./types";

const topology = worldData as unknown as Topology;
const countries = (feature(topology, topology.objects.countries as GeometryCollection) as unknown as FeatureCollection)
  .features as Feature[];

const aliases: Record<string, string> = {
  usa: "united states of america",
  us: "united states of america",
  "united states": "united states of america",
  uk: "united kingdom",
  britain: "united kingdom",
  uae: "united arab emirates",
  "czech republic": "czechia",
  drc: "dem. rep. congo",
  "south sudan": "s. sudan",
  "north macedonia": "macedonia",
  "bosnia and herzegovina": "bosnia and herz.",
  "central african republic": "central african rep.",
  "dominican republic": "dominican rep.",
};
const key = (s: string) => {
  const k = s.trim().toLowerCase();
  return aliases[k] ?? k;
};
const nameOf = (f: Feature) => String((f.properties as { name?: string } | null)?.name ?? "").toLowerCase();
const find = (names: string[]) => {
  const wanted = new Set(names.map(key));
  return countries.filter((f) => wanted.has(nameOf(f)));
};

const W = 900;
const H = 640;
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const ease = (t: number) => 1 - Math.pow(1 - clamp(t, 0, 1), 3);

export const MapView: React.FC<{ spec: MapSpec; accent: string; accent2: string }> = ({ spec, accent, accent2 }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const enter = spring({ frame, fps, config: { damping: 20, stiffness: 120 } });

  const focus = find(spec.focus);
  const highlightNames = new Set((spec.highlight ?? spec.focus).map(key));
  const focusCollection: FeatureCollection = { type: "FeatureCollection", features: focus };

  let center: [number, number] = [0, 20];
  let autoZoom = 1;
  if (focus.length) {
    center = geoCentroid(focusCollection) as [number, number];
    const [[w, s], [e, n]] = geoBounds(focusCollection);
    const lonSpan = (((e - w) % 360) + 360) % 360;
    const span = Math.max(lonSpan * Math.cos((center[1] * Math.PI) / 180), n - s, 8);
    autoZoom = clamp(110 / span, 1, 7);
  }
  const zoomTarget = spec.zoom ?? autoZoom;

  const t = ease(frame / (fps * 1.6));
  const zoom = 1 + (zoomTarget - 1) * t;
  const lon = center[0] - 55 * (1 - t);
  const lat = center[1] * (0.5 + 0.5 * t);
  const projection = geoOrthographic()
    .translate([W / 2, H / 2])
    .scale((Math.min(W, H) / 2) * 0.92 * zoom)
    .rotate([-lon, -lat])
    .clipAngle(90);
  const path = geoPath(projection);
  const visible = (p: [number, number]) => geoDistance(p, [lon, lat]) < Math.PI / 2 - 0.05;

  const labelAt = (f: Feature) => {
    const c = geoCentroid(f) as [number, number];
    return visible(c) ? projection(c) : null;
  };
  const arrowProgress = (i: number) => ease((frame - fps * (0.9 + i * 0.4)) / (fps * 1.1));

  return (
    <div
      style={{
        width: W,
        height: H,
        borderRadius: 34,
        overflow: "hidden",
        border: "1px solid rgba(255,255,255,0.16)",
        background: "radial-gradient(circle at 50% 45%, rgba(18,30,58,0.9), rgba(6,9,18,0.9))",
        opacity: enter,
      }}
    >
      <svg width={W} height={H} viewBox={`0 0 ${W} ${H}`}>
        <defs>
          <radialGradient id="ocean" cx="50%" cy="45%" r="60%">
            <stop offset="0%" stopColor="#12305a" />
            <stop offset="100%" stopColor="#081428" />
          </radialGradient>
        </defs>
        <path d={path({ type: "Sphere" } as GeoPermissibleObjects) ?? ""} fill="url(#ocean)" stroke="rgba(150,200,255,0.5)" strokeWidth={2} />
        <path d={path(geoGraticule10()) ?? ""} fill="none" stroke="rgba(255,255,255,0.07)" strokeWidth={1} />
        {countries.map((f, i) => {
          const on = highlightNames.has(nameOf(f));
          return (
            <path
              key={i}
              d={path(f as GeoPermissibleObjects) ?? ""}
              fill={on ? accent : "#1d2a4a"}
              fillOpacity={on ? 0.35 + 0.55 * ease((frame - 10) / 20) : 0.95}
              stroke={on ? "#ffffff" : "rgba(255,255,255,0.22)"}
              strokeWidth={on ? 2.5 : 0.8}
            />
          );
        })}
        {spec.arrows?.map((a, i) => {
          const p = arrowProgress(i);
          const d = path({ type: "LineString", coordinates: [a.from, a.to] } as GeoPermissibleObjects) ?? "";
          const end = projection(a.to);
          return (
            <g key={`a${i}`}>
              <path d={d} fill="none" stroke={accent2} strokeWidth={5} strokeLinecap="round" pathLength={1} strokeDasharray={1} strokeDashoffset={1 - p} />
              {end && p > 0.98 && visible(a.to) && <circle cx={end[0]} cy={end[1]} r={9} fill={accent2} />}
            </g>
          );
        })}
        {spec.points?.map((pt, i) => {
          const p = projection([pt.lon, pt.lat]);
          if (!p || !visible([pt.lon, pt.lat])) return null;
          const s = ease((frame - fps * (0.6 + i * 0.25)) / (fps * 0.5));
          const pulse = 1 + 0.5 * Math.sin((frame / fps) * Math.PI * 2 + i);
          return (
            <g key={`p${i}`} opacity={s}>
              <circle cx={p[0]} cy={p[1]} r={10 + 10 * pulse} fill={accent2} opacity={0.25} />
              <circle cx={p[0]} cy={p[1]} r={9} fill={accent2} stroke="#fff" strokeWidth={3} />
              <text x={p[0] + 18} y={p[1] + 8} fontSize={30} fontWeight={800} fill="#fff" stroke="rgba(0,0,0,0.75)" strokeWidth={5} paintOrder="stroke">
                {pt.name}
              </text>
            </g>
          );
        })}
        {!spec.points?.length &&
          focus.slice(0, 4).map((f, i) => {
            const p = labelAt(f);
            if (!p) return null;
            return (
              <text key={`l${i}`} x={p[0]} y={p[1]} textAnchor="middle" fontSize={34} fontWeight={800} fill="#fff" stroke="rgba(0,0,0,0.75)" strokeWidth={6} paintOrder="stroke" opacity={ease((frame - 20) / 15)}>
                {String((f.properties as { name?: string }).name)}
              </text>
            );
          })}
        {spec.arrows?.map((a, i) => {
          if (!a.label) return null;
          const mid = projection([(a.from[0] + a.to[0]) / 2, (a.from[1] + a.to[1]) / 2]);
          if (!mid) return null;
          return (
            <text key={`al${i}`} x={mid[0]} y={mid[1] - 16} textAnchor="middle" fontSize={28} fontWeight={800} fill="#fff" stroke="rgba(0,0,0,0.75)" strokeWidth={5} paintOrder="stroke" opacity={interpolate(arrowProgress(i), [0.6, 1], [0, 1], { extrapolateLeft: "clamp", extrapolateRight: "clamp" })}>
              {a.label}
            </text>
          );
        })}
      </svg>
    </div>
  );
};


