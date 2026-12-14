import React from "react";
import {
  AbsoluteFill,
  Audio,
  Freeze,
  Img,
  OffthreadVideo,
  Sequence,
  interpolate,
  spring,
  staticFile,
  useCurrentFrame,
  useVideoConfig,
} from "remotion";
import { font, palette, themes } from "./theme";
import { MapView } from "./map";
import type { CaptionWord, NewsEpisode, NewsScene, SceneMedia } from "./types";

export const DEFAULT_SCENE_FRAMES = 120;

const clamp = { extrapolateLeft: "clamp", extrapolateRight: "clamp" } as const;

type Colors = { accent: string; accent2: string };

const useSpring = (delay = 0, damping = 16) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  return spring({ frame: frame - delay, fps, config: { damping, stiffness: 140 } });
};

/* ------------------------------ Backdrop ------------------------------ */

/** 2.5D camera move: the background and a depth-masked foreground layer drift at different speeds. */
const Parallax: React.FC<{ src: string; depth: string; progress: number; index: number }> = ({
  src,
  depth,
  progress,
  index,
}) => {
  const dir = index % 2 === 0 ? 1 : -1;
  const base: React.CSSProperties = { position: "absolute", inset: 0, width: "100%", height: "100%", objectFit: "cover" };
  const maskUrl = `url(${staticFile(depth)})`;
  const mask = {
    WebkitMaskImage: maskUrl,
    maskImage: maskUrl,
    WebkitMaskSize: "cover",
    maskSize: "cover",
    WebkitMaskPosition: "center",
    maskPosition: "center",
    WebkitMaskRepeat: "no-repeat",
    maskRepeat: "no-repeat",
    maskMode: "luminance",
    WebkitMaskSourceType: "luminance",
  } as React.CSSProperties;
  return (
    <>
      <Img
        src={staticFile(src)}
        style={{ ...base, transform: `translateX(${-dir * progress * 16}px) scale(${1.1 + progress * 0.04})` }}
      />
      <Img
        src={staticFile(src)}
        style={{
          ...base,
          ...mask,
          transform: `translate(${dir * progress * 46}px, ${-progress * 22}px) scale(${1.1 + progress * 0.14})`,
        }}
      />
    </>
  );
};


/**
 * Video backdrop. Clips shorter than the scene (AI hero shots are ~5 s) are slowed down to at most 0.6x and then hold
 * their last frame; a slow push-in keeps the hold alive. Clips without a known length play at normal speed.
 */
const VideoLayer: React.FC<{ media: SceneMedia; duration: number; progress: number }> = ({ media, duration, progress }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const clipFrames = media.seconds ? Math.max(1, Math.floor(media.seconds * fps) - 2) : Infinity;
  const rate = clipFrames < duration ? Math.max(0.6, clipFrames / duration) : 1;
  const playFrames = Math.floor(clipFrames / rate);
  const holdAt = Math.max(0, playFrames - 1);
  const zoom = Number.isFinite(clipFrames) && clipFrames < duration ? 1.02 + progress * 0.06 : 1;
  return (
    <AbsoluteFill style={{ transform: `scale(${zoom})` }}>
      <Freeze frame={holdAt} active={(f) => f >= playFrames}>
        <OffthreadVideo
          src={staticFile(media.src)}
          muted
          playbackRate={rate}
          style={{ width: "100%", height: "100%", objectFit: "cover" }}
        />
      </Freeze>
    </AbsoluteFill>
  );
};

const Backdrop: React.FC<{ scene: NewsScene; colors: Colors; index: number; duration: number }> = ({
  scene,
  colors,
  index,
  duration,
}) => {
  const frame = useCurrentFrame();
  const progress = frame / Math.max(1, duration);
  const zoom = 1.04 + progress * 0.12;
  const pan = (index % 2 === 0 ? -1 : 1) * progress * 36;
  const media = scene.media;
  const slides = media?.type === "image" && scene.gallery?.length ? [media, ...scene.gallery] : null;

  return (
    <AbsoluteFill style={{ background: "#070A14", overflow: "hidden" }}>
      {slides && <Slideshow slides={slides} duration={duration} index={index} />}
      {media?.type === "video" && <VideoLayer media={media} duration={duration} progress={progress} />}
      {!slides && media?.type === "image" &&
        (media.depthSrc && scene.motion !== "kenburns" && scene.motion !== "static" ? (
          <Parallax src={media.src} depth={media.depthSrc} progress={progress} index={index} />
        ) : (
          <Img
            src={staticFile(media.src)}
            style={{
              width: "100%",
              height: "100%",
              objectFit: "cover",
              transform: `translateX(${scene.motion === "static" ? 0 : pan}px) scale(${scene.motion === "static" ? 1.02 : zoom})`,
            }}
          />
        ))}
      {!media && (
        <>
          <div
            style={{
              position: "absolute",
              width: 900,
              height: 900,
              borderRadius: "50%",
              left: -200 + Math.sin(progress * Math.PI) * 220,
              top: 200 + progress * 300,
              background: `radial-gradient(circle, ${colors.accent}55, transparent 65%)`,
            }}
          />
          <div
            style={{
              position: "absolute",
              width: 800,
              height: 800,
              borderRadius: "50%",
              right: -250 + Math.cos(progress * Math.PI) * 160,
              bottom: 250 - progress * 260,
              background: `radial-gradient(circle, ${colors.accent2}44, transparent 65%)`,
            }}
          />
        </>
      )}
      <AbsoluteFill
        style={{
          background:
            "linear-gradient(180deg, rgba(5,8,18,0.82) 0%, rgba(5,8,18,0.35) 32%, rgba(5,8,18,0.45) 62%, rgba(5,8,18,0.9) 100%)",
        }}
      />
    </AbsoluteFill>
  );
};

/* ------------------------------ Graphics ------------------------------ */

const Panel: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <div
    style={{
      padding: "34px 36px",
      borderRadius: 34,
      background: palette.panel,
      border: `1px solid ${palette.line}`,
      display: "flex",
      flexDirection: "column",
      gap: 22,
    }}
  >
    {children}
  </div>
);

const parseStat = (value: string) => {
  const m = value.match(/^([^0-9-]*)(-?[\d,]*\.?\d+)(.*)$/);
  if (!m) return null;
  const raw = m[2];
  const num = Number(raw.replace(/,/g, ""));
  if (!Number.isFinite(num)) return null;
  return { prefix: m[1], num, suffix: m[3], decimals: (raw.split(".")[1] ?? "").length, commas: raw.includes(",") };
};

const Stat: React.FC<{ scene: NewsScene; colors: Colors; first?: boolean }> = ({ scene, colors, first }) => {
  const spr = useSpring(6, 20);
  const p = first ? 1 : spr;
  const frame = useCurrentFrame();
  const value = scene.value ?? "";
  const parsed = parseStat(value);
  let shown = value;
  if (parsed && !first) {
    const eased = interpolate(frame, [4, 36], [0, parsed.num], {
      ...clamp,
      easing: (t) => 1 - Math.pow(1 - t, 3),
    });
    const text = parsed.commas
      ? eased.toLocaleString("en-US", { minimumFractionDigits: parsed.decimals, maximumFractionDigits: parsed.decimals })
      : eased.toFixed(parsed.decimals);
    shown = `${parsed.prefix}${text}${parsed.suffix}`;
  }
  return (
    <div style={{ textAlign: "center", transform: `scale(${0.9 + 0.1 * p})`, opacity: p }}>
      <div
        style={{
          fontSize: shown.length > 7 ? 130 : 170,
          fontWeight: 900,
          lineHeight: 1,
          letterSpacing: -4,
          color: colors.accent,
          textShadow: `0 0 60px ${colors.accent}88`,
        }}
      >
        {shown}
      </div>
      {scene.unit && (
        <div style={{ marginTop: 18, fontSize: 38, fontWeight: 600, color: palette.text }}>{scene.unit}</div>
      )}
      <div
        style={{
          margin: "28px auto 0",
          height: 8,
          width: 360 * p,
          borderRadius: 4,
          background: `linear-gradient(90deg, ${colors.accent}, ${colors.accent2})`,
        }}
      />
    </div>
  );
};

const Chart: React.FC<{ scene: NewsScene; colors: Colors }> = ({ scene, colors }) => {
  const data = (scene.chartData ?? []).slice(0, 5);
  const max = Math.max(...data.map((d) => d.value), 1);
  return (
    <Panel>
      {data.map((d, i) => (
        <ChartBar key={`${i}-${d.label}`} d={d} max={max} i={i} color={i % 2 === 0 ? colors.accent : colors.accent2} />
      ))}
    </Panel>
  );
};

const ChartBar: React.FC<{ d: { label: string; value: number }; max: number; i: number; color: string }> = ({
  d,
  max,
  i,
  color,
}) => {
  const p = useSpring(6 + i * 6, 22);
  return (
    <div>
      <div style={{ display: "flex", justifyContent: "space-between", fontSize: 32, fontWeight: 700, marginBottom: 10 }}>
        <span>{d.label}</span>
        <span style={{ color }}>{d.value}</span>
      </div>
      <div style={{ height: 26, borderRadius: 13, background: "rgba(255,255,255,0.1)" }}>
        <div style={{ height: "100%", width: `${(d.value / max) * 100 * p}%`, borderRadius: 13, background: color }} />
      </div>
    </div>
  );
};

const ListItem: React.FC<{
  text: string;
  index: number;
  total: number;
  kind: "timeline" | "compare" | "bullets";
  colors: Colors;
}> = ({ text, index, total, kind, colors }) => {
  const p = useSpring(8 + index * 9, 18);
  const fromX = kind === "compare" ? (index % 2 === 0 ? -80 : 80) : 0;
  const color = index % 2 === 0 ? colors.accent : colors.accent2;
  const marker =
    kind === "timeline" ? (
      <div style={{ display: "flex", flexDirection: "column", alignItems: "center", alignSelf: "stretch" }}>
        <div style={{ width: 22, height: 22, borderRadius: 11, background: color, boxShadow: `0 0 20px ${color}` }} />
        {index < total - 1 && <div style={{ flex: 1, width: 3, background: palette.line, marginTop: 6 }} />}
      </div>
    ) : (
      <div
        style={{
          minWidth: 58,
          height: 58,
          borderRadius: 29,
          background: color,
          color: "#0A0E1A",
          fontWeight: 900,
          fontSize: 30,
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
        }}
      >
        {index + 1}
      </div>
    );
  return (
    <div
      style={{
        display: "flex",
        alignItems: "center",
        gap: 24,
        fontSize: 38,
        fontWeight: 650,
        lineHeight: 1.2,
        opacity: p,
        transform: `translate(${fromX * (1 - p)}px, ${kind === "compare" ? 0 : 30 * (1 - p)}px)`,
        paddingBottom: kind === "timeline" ? 18 : 0,
      }}
    >
      {marker}
      <span>{text}</span>
    </div>
  );
};

const List: React.FC<{ scene: NewsScene; colors: Colors }> = ({ scene, colors }) => {
  const kind = scene.kind as "timeline" | "compare" | "bullets";
  const items = (scene.items ?? []).slice(0, kind === "timeline" ? 4 : 3);
  return (
    <Panel>
      {items.map((item, i) => (
        <ListItem key={`${i}-${item}`} text={item} index={i} total={items.length} kind={kind} colors={colors} />
      ))}
    </Panel>
  );
};

/* ------------------------------ Finance data ------------------------------ */

const UP = "#2EE59D";
const DOWN = "#FF5C6C";
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

const shortDate = (s: string) => {
  const m = s.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  return m ? `${MONTHS[Number(m[2]) - 1]} ${Number(m[3])}` : s;
};

const signed = (n: number) => `${n >= 0 ? "▲ +" : "▼ "}${n.toFixed(2)}%`;

const ChangeBadge: React.FC<{ change: number; suffix?: string; size?: number }> = ({ change, suffix, size = 34 }) => {
  const color = change >= 0 ? UP : DOWN;
  return (
    <span
      style={{
        padding: "6px 16px",
        borderRadius: 12,
        fontSize: size,
        fontWeight: 800,
        color,
        background: `${color}22`,
        border: `2px solid ${color}66`,
        whiteSpace: "nowrap",
      }}
    >
      {signed(change)}
      {suffix ? ` · ${suffix}` : ""}
    </span>
  );
};

/** Animated line/area chart with last value and % change badge. */
const LineChart: React.FC<{ scene: NewsScene }> = ({ scene }) => {
  const frame = useCurrentFrame();
  const data = scene.chartData ?? [];
  const W = 828;
  const H = 400;
  const padY = 24;
  const values = data.map((d) => d.value);
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = max - min || 1;
  const pts = data.map((d, i) => ({
    x: (i / Math.max(1, data.length - 1)) * W,
    y: padY + (1 - (d.value - min) / span) * (H - padY * 2),
  }));
  const change = scene.change ?? ((values[values.length - 1] / values[0] - 1) * 100 || 0);
  const color = change >= 0 ? UP : DOWN;
  const p = interpolate(frame, [6, 54], [0, 1], { ...clamp, easing: (t) => 1 - Math.pow(1 - t, 3) });
  const line = pts.map((q, i) => `${i ? "L" : "M"}${q.x.toFixed(1)} ${q.y.toFixed(1)}`).join(" ");
  const area = `${line} L${W} ${H} L0 ${H} Z`;
  const f = p * (pts.length - 1);
  const i0 = Math.min(pts.length - 2, Math.floor(f));
  const a = pts[i0];
  const b = pts[i0 + 1];
  const dot = { x: a.x + (b.x - a.x) * (f - i0), y: a.y + (b.y - a.y) * (f - i0) };
  const range = scene.data?.range;
  return (
    <Panel>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 16 }}>
        <div style={{ display: "flex", alignItems: "baseline", gap: 12 }}>
          <span style={{ fontSize: 84, fontWeight: 900, letterSpacing: -2, lineHeight: 1 }}>{scene.value}</span>
          {scene.unit && <span style={{ fontSize: 30, fontWeight: 600, color: palette.muted }}>{scene.unit}</span>}
        </div>
        <ChangeBadge change={change} suffix={range} />
      </div>
      <svg width={W} height={H} viewBox={`0 0 ${W} ${H}`} style={{ overflow: "visible" }}>
        <defs>
          <linearGradient id="lc-fill" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={color} stopOpacity={0.45} />
            <stop offset="100%" stopColor={color} stopOpacity={0} />
          </linearGradient>
          <clipPath id="lc-clip">
            <rect x={0} y={-20} width={dot.x} height={H + 40} />
          </clipPath>
        </defs>
        {[0.25, 0.5, 0.75].map((g) => (
          <line key={g} x1={0} x2={W} y1={H * g} y2={H * g} stroke={palette.line} strokeWidth={2} strokeDasharray="6 10" />
        ))}
        <g clipPath="url(#lc-clip)">
          <path d={area} fill="url(#lc-fill)" />
          <path d={line} fill="none" stroke={color} strokeWidth={7} strokeLinejoin="round" strokeLinecap="round" />
        </g>
        <circle cx={dot.x} cy={dot.y} r={13} fill={color} stroke="#fff" strokeWidth={4} />
      </svg>
      <div style={{ display: "flex", justifyContent: "space-between", fontSize: 26, fontWeight: 600, color: palette.muted }}>
        <span>{shortDate(data[0].label)}</span>
        <span>{shortDate(data[data.length - 1].label)}</span>
      </div>
    </Panel>
  );
};

const Sparkline: React.FC<{ points: number[]; color: string; width?: number; height?: number; progress: number }> = ({
  points,
  color,
  width = 170,
  height = 56,
  progress,
}) => {
  const min = Math.min(...points);
  const span = Math.max(...points) - min || 1;
  const d = points
    .map((v, i) => `${i ? "L" : "M"}${((i / Math.max(1, points.length - 1)) * width).toFixed(1)} ${(4 + (1 - (v - min) / span) * (height - 8)).toFixed(1)}`)
    .join(" ");
  return (
    <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`}>
      <path d={d} fill="none" stroke={color} strokeWidth={4} strokeLinejoin="round" strokeLinecap="round" pathLength={1} strokeDasharray={1} strokeDashoffset={1 - progress} />
    </svg>
  );
};

const TickerRowView: React.FC<{ row: NonNullable<NewsScene["rows"]>[number]; index: number }> = ({ row, index }) => {
  const p = useSpring(6 + index * 6, 20);
  const change = row.change ?? 0;
  const color = change >= 0 ? UP : DOWN;
  return (
    <div
      style={{
        display: "flex",
        alignItems: "center",
        gap: 18,
        opacity: p,
        transform: `translateX(${(1 - p) * 60}px)`,
      }}
    >
      <div style={{ flex: 1, fontSize: 36, fontWeight: 750, lineHeight: 1.1 }}>{row.name}</div>
      <Sparkline points={row.points ?? []} color={color} progress={p} />
      <div style={{ width: 210, textAlign: "right" }}>
        <div style={{ fontSize: 36, fontWeight: 800 }}>{row.value}</div>
        <div style={{ fontSize: 28, fontWeight: 800, color }}>{signed(change)}</div>
      </div>
    </div>
  );
};

const Ticker: React.FC<{ scene: NewsScene }> = ({ scene }) => (
  <Panel>
    {(scene.rows ?? []).slice(0, 6).map((row, i) => (
      <TickerRowView key={`${i}-${row.name}`} row={row} index={i} />
    ))}
  </Panel>
);

/* ------------------------------ Captions ------------------------------ */

const WORDS_PER_CHUNK = 4;

const fallbackWords = (text: string, duration: number): CaptionWord[] => {
  const words = text.split(/\s+/).filter(Boolean);
  return words.map((word, i) => ({
    word,
    start: (i / words.length) * duration,
    end: ((i + 1) / words.length) * duration,
  }));
};

const Captions: React.FC<{ scene: NewsScene; colors: Colors; duration: number }> = ({ scene, colors, duration }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const words = scene.captionWords?.length ? scene.captionWords : fallbackWords(scene.narration, duration / fps);
  const t = frame / fps;
  let active = words.findIndex((w) => t >= w.start && t < w.end);
  if (active === -1) active = t >= (words[words.length - 1]?.end ?? 0) ? words.length - 1 : 0;
  const chunkStart = Math.floor(active / WORDS_PER_CHUNK) * WORDS_PER_CHUNK;
  const chunk = words.slice(chunkStart, chunkStart + WORDS_PER_CHUNK);

  return (
    <div
      style={{
        display: "flex",
        flexWrap: "wrap",
        justifyContent: "center",
        gap: "6px 20px",
        fontSize: 68,
        fontWeight: 900,
        textTransform: "uppercase",
        letterSpacing: -1,
        lineHeight: 1.1,
        textAlign: "center",
      }}
    >
      {chunk.map((w, i) => {
        const isActive = chunkStart + i === active;
        return (
          <span
            key={`${chunkStart + i}-${w.word}`}
            style={{
              color: isActive ? colors.accent : palette.text,
              transform: `scale(${isActive ? 1.1 : 1})`,
              textShadow: "0 4px 18px rgba(0,0,0,0.85), 0 0 4px rgba(0,0,0,0.9)",
            }}
          >
            {w.word}
          </span>
        );
      })}
    </div>
  );
};

/* ------------------------------ Transitions ------------------------------ */

/** Short accent wipe / flash at the start of every scene after the first (cycles through 3 styles). */
const Wipe: React.FC<{ index: number; color: string }> = ({ index, color }) => {
  const frame = useCurrentFrame();
  const length = 14;
  if (index === 0 || frame >= length) return null;
  const p = frame / length;
  const style = index % 3;
  if (style === 0) {
    return <AbsoluteFill style={{ background: color, transform: `translateX(${-100 + p * 200}%)`, zIndex: 5 }} />;
  }
  if (style === 1) {
    return <AbsoluteFill style={{ background: color, transform: `translateY(${100 - p * 200}%)`, zIndex: 5 }} />;
  }
  return <AbsoluteFill style={{ background: "#fff", opacity: 0.55 * (1 - p), zIndex: 5 }} />;
};

/* -------------------------------- Scene -------------------------------- */


const SceneView: React.FC<{
  scene: NewsScene;
  episode: NewsEpisode;
  colors: Colors;
  tag: string;
  index: number;
  duration: number;
}> = ({ scene, episode, colors, tag, index, duration }) => {
  const frame = useCurrentFrame();
  // Scene 0 is fully visible at frame 0 so the first frame works as a cover.
  const first = index === 0;
  const enterSpring = useSpring(0, 20);
  const headlineSpring = useSpring(4, 18);
  const enter = first ? 1 : enterSpring;
  const headline = first ? 1 : headlineSpring;
  const exit = interpolate(frame, [duration - 6, duration], [1, 0], clamp);

  return (
    <AbsoluteFill style={{ fontFamily: font, color: palette.text }}>
      <Backdrop scene={scene} colors={colors} index={index} duration={duration} />
      <Wipe index={index} color={colors.accent} />
      <AbsoluteFill
        style={{
          padding: "150px 64px 0",
          opacity: Math.min(1, enter) * exit,
          transform: `translateY(${(1 - enter) * 40}px)`,
        }}
      >
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 16 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
            <span
              style={{
                padding: "8px 18px",
                borderRadius: 10,
                background: colors.accent,
                color: "#0A0E1A",
                fontWeight: 900,
                fontSize: 24,
                letterSpacing: 3,
              }}
            >
              {tag}
            </span>
            <span style={{ fontSize: 24, fontWeight: 600, color: palette.muted }}>{scene.sourceLabel}</span>
          </div>
          {(scene.media?.aiGenerated || scene.media?.generated3d) && (
            <span style={{ fontSize: 20, fontWeight: 700, color: palette.muted, letterSpacing: 2 }}>
              {scene.media?.generated3d ? "3D ANIMATION" : scene.media?.type === "video" ? "AI VIDEO" : "AI IMAGE"}
            </span>
          )}
        </div>

        <div style={{ marginTop: 44, width: 900 }}>
          <div style={{ fontSize: 28, fontWeight: 800, letterSpacing: 4, color: colors.accent }}>
            {(index === 0 ? episode.title : scene.label).toUpperCase()}
          </div>
          <h1
            style={{
              margin: "18px 0 0",
              fontSize: 78,
              lineHeight: 1.04,
              letterSpacing: -2,
              fontWeight: 900,
              opacity: headline,
              transform: `translateY(${(1 - headline) * 30}px)`,
              textShadow: "0 6px 30px rgba(0,0,0,0.7)",
            }}
          >
            {scene.headline}
          </h1>
          {scene.body && scene.kind !== "map" && (
            <p style={{ margin: "16px 0 0", fontSize: 34, lineHeight: 1.3, color: palette.muted, fontWeight: 500 }}>
              {scene.body}
            </p>
          )}
        </div>

        <div style={{ marginTop: 44, width: 900 }}>
          {scene.kind === "stat" && <Stat scene={scene} colors={colors} first={first} />}
          {scene.kind === "map" && scene.map && <MapView spec={scene.map} accent={colors.accent} accent2={colors.accent2} />}
          {scene.kind === "chart" && <Chart scene={scene} colors={colors} />}
          {scene.kind === "line" && scene.chartData?.length ? <LineChart scene={scene} /> : null}
          {scene.kind === "ticker" && <Ticker scene={scene} />}
          {(scene.kind === "timeline" || scene.kind === "compare" || scene.kind === "bullets") && (
            <List scene={scene} colors={colors} />
          )}
        </div>

        {/* Captions sit above the bottom platform-UI zone (last ~20%). */}
        <div style={{ position: "absolute", left: 64, width: 880, top: 1290 }}>
          <Captions scene={scene} colors={colors} duration={duration} />
        </div>
      </AbsoluteFill>
    </AbsoluteFill>
  );
};

/* ------------------------------ Episode ------------------------------ */

const ProgressBar: React.FC<{ total: number; colors: Colors }> = ({ total, colors }) => {
  const frame = useCurrentFrame();
  return (
    <div style={{ position: "absolute", top: 84, left: 64, width: 900, height: 8, borderRadius: 4, background: "rgba(255,255,255,0.18)" }}>
      <div
        style={{
          width: `${Math.min(1, frame / Math.max(1, total)) * 100}%`,
          height: "100%",
          borderRadius: 4,
          background: colors.accent,
        }}
      />
    </div>
  );
};

export const NewsExplainer: React.FC<NewsEpisode> = (episode) => {
  const theme = themes[episode.contentType ?? "breaking"] ?? themes.breaking;
  const colors: Colors = { accent: episode.accent || theme.accent, accent2: theme.accent2 };
  let cursor = 0;
  const sequences = episode.scenes.map((scene, index) => {
    const duration = Math.max(1, scene.durationInFrames ?? DEFAULT_SCENE_FRAMES);
    const from = cursor;
    cursor += duration;
    return (
      <Sequence key={`${index}-${scene.label}`} from={from} durationInFrames={duration}>
        <SceneView scene={scene} episode={episode} colors={colors} tag={theme.tag} index={index} duration={duration} />
      </Sequence>
    );
  });

  return (
    <AbsoluteFill style={{ background: "#070A14" }}>
      {sequences}
      <ProgressBar total={cursor} colors={colors} />
      {(episode.mixSrc ?? episode.voiceoverSrc) && <Audio src={staticFile((episode.mixSrc ?? episode.voiceoverSrc) as string)} />}
    </AbsoluteFill>
  );
};

/** Full-screen photo slideshow: the scene's related photos cross-fade, each with a slow push-in (alternating pan direction). */
const Slideshow: React.FC<{ slides: SceneMedia[]; duration: number; index: number }> = ({ slides, duration, index }) => {
  const frame = useCurrentFrame();
  const n = slides.length;
  const seg = duration / n;
  const fade = Math.min(10, seg / 3);
  return (
    <>
      {slides.map((m, k) => {
        const start = k * seg;
        const end = start + seg;
        const local = Math.min(1, Math.max(0, (frame - start) / (seg + fade)));
        const opacity =
          k === 0 && n > 0
            ? interpolate(frame, [end - 0, end + fade], [1, 0], clamp)
            : interpolate(frame, [start - fade, start, end, end + fade], [0, 1, 1, k === n - 1 ? 1 : 0], clamp);
        if (frame < start - fade - 1 || (k < n - 1 && frame > end + fade + 1)) return null;
        const dir = (index + k) % 2 === 0 ? 1 : -1;
        return (
          <Img
            key={m.src}
            src={staticFile(m.src)}
            style={{
              position: "absolute",
              inset: 0,
              width: "100%",
              height: "100%",
              objectFit: "cover",
              opacity,
              transform: `translateX(${dir * (local - 0.5) * 50}px) scale(${1.06 + local * 0.1})`,
            }}
          />
        );
      })}
    </>
  );
};
