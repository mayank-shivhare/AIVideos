import React from "react";
import { Audio, Img, Sequence, staticFile, useCurrentFrame, useVideoConfig } from "remotion";
import type { NewsEpisode, NewsScene } from "./types";

const colors = {
  background: "#0B1020",
  panel: "#141C30",
  text: "#F5F7FB",
  muted: "#AAB4C8",
  line: "#29344B",
};

const font = "Arial, Helvetica, sans-serif";

const SceneCard: React.FC<{ scene: NewsScene; accent: string; index: number }> = ({
  scene,
  accent,
  index,
}) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const enter = Math.min(1, frame / 14);
  const pulse = 0.96 + Math.sin((frame / fps) * Math.PI * 2) * 0.025;

  return (
    <div
      style={{
        position: "absolute",
        inset: 0,
        padding: "104px 76px 90px",
        color: colors.text,
        fontFamily: font,
        background:
          "radial-gradient(ellipse at 82% 18%, #1D2B48 0%, transparent 42%), linear-gradient(160deg, #0E1527 0%, #090D18 100%)",
        opacity: enter,
        transform: `translateY(${(1 - enter) * 24}px)`,
        display: "flex",
        flexDirection: "column",
      }}
    >
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
        <div style={{ display: "flex", alignItems: "center", gap: 14 }}>
          <div style={{ width: 14, height: 14, borderRadius: 50, background: accent }} />
          <span style={{ fontSize: 24, fontWeight: 700, letterSpacing: 4 }}>BRIEFING</span>
        </div>
        <span style={{ color: colors.muted, fontSize: 24, fontVariantNumeric: "tabular-nums" }}>
          {String(index + 1).padStart(2, "0")}
        </span>
      </div>

      <div style={{ marginTop: 140 }}>
        <div style={{ color: accent, fontSize: 24, fontWeight: 700, letterSpacing: 3 }}>
          {scene.label.toUpperCase()}
        </div>
        <h1
          style={{
            fontSize: 66,
            lineHeight: 1.08,
            letterSpacing: -2,
            margin: "28px 0 24px",
            fontWeight: 750,
          }}
        >
          {scene.headline}
        </h1>
        <p style={{ color: colors.muted, fontSize: 31, lineHeight: 1.4, margin: 0 }}>
          {scene.body}
        </p>
      </div>

      <div
        style={{
          marginTop: 76,
          minHeight: 520,
          padding: 38,
          borderRadius: 32,
          background: `linear-gradient(145deg, ${colors.panel}, #10172A)`,
          border: `1px solid ${colors.line}`,
          display: "flex",
          flexDirection: "column",
          justifyContent: "center",
          gap: 24,
        }}
      >
        {scene.imageSrc && (
          <div style={{ position: "relative", overflow: "hidden", borderRadius: 20 }}>
            <Img
              src={staticFile(scene.imageSrc)}
              style={{ display: "block", width: "100%", height: 420, objectFit: "cover", transform: `scale(${1 + Math.min(frame / 9000, 0.04)})` }}
            />
            <div style={{ position: "absolute", bottom: 12, left: 12, padding: "8px 12px", background: "#0B1020", color: colors.text, fontSize: 20, fontWeight: 700 }}>
              AI-GENERATED ILLUSTRATION
            </div>
          </div>
        )}
        {scene.kind === "stat" && (
          <div style={{ textAlign: "center", transform: `scale(${pulse})` }}>
            <div style={{ color: accent, fontSize: 112, lineHeight: 1, fontWeight: 800 }}>
              {scene.value}
            </div>
            <div style={{ color: colors.muted, fontSize: 32, marginTop: 20 }}>{scene.unit}</div>
          </div>
        )}
        {scene.kind === "compare" &&
          (scene.items ?? []).slice(0, 3).map((item, itemIndex) => (
            <div
              key={item}
              style={{
                display: "flex",
                alignItems: "center",
                gap: 22,
                padding: "23px 24px",
                borderRadius: 20,
                background: "#1C2740",
                fontSize: 30,
                fontWeight: 650,
              }}
            >
              <span style={{ color: accent, fontSize: 22 }}>
                {String(itemIndex + 1).padStart(2, "0")}
              </span>
              {item}
            </div>
          ))}
        {scene.kind === "timeline" &&
          (scene.items ?? []).slice(0, 4).map((item, itemIndex) => (
            <div key={item} style={{ display: "flex", alignItems: "stretch", gap: 22 }}>
              <div style={{ display: "flex", flexDirection: "column", alignItems: "center" }}>
                <div style={{ width: 16, height: 16, borderRadius: 50, background: accent }} />
                {itemIndex < Math.min((scene.items?.length ?? 0) - 1, 3) && (
                  <div style={{ width: 2, flex: 1, background: colors.line }} />
                )}
              </div>
              <div style={{ fontSize: 28, lineHeight: 1.25, paddingBottom: 15 }}>{item}</div>
            </div>
          ))}
        {scene.kind === "bullets" &&
          (scene.items ?? []).slice(0, 3).map((item) => (
            <div key={item} style={{ display: "flex", gap: 20, fontSize: 30, lineHeight: 1.3 }}>
              <span style={{ color: accent, fontSize: 30 }}>●</span>
              <span>{item}</span>
            </div>
          ))}
      </div>

      <div style={{ flex: 1 }} />
      <div
        style={{
          marginBottom: 26,
          padding: "20px 24px",
          borderRadius: 18,
          background: "rgba(20, 28, 48, 0.94)",
          border: `1px solid ${colors.line}`,
          color: colors.text,
          fontSize: 25,
          fontWeight: 600,
          lineHeight: 1.35,
        }}
      >
        {scene.narration}
      </div>
      <div style={{ borderTop: `1px solid ${colors.line}`, paddingTop: 22 }}>
        <div style={{ color: colors.muted, fontSize: 20, lineHeight: 1.35 }}>
          SOURCE · {scene.sourceLabel}
        </div>
      </div>
    </div>
  );
};

export const NewsExplainer: React.FC<NewsEpisode> = (episode) => {
  let cursor = 0;
  const scenes = episode.scenes.map((scene, index) => {
    const duration = Math.max(1, scene.durationInFrames ?? 150);
    const from = cursor;
    cursor += duration;
    return (
      <Sequence key={`${index}-${scene.label}`} from={from} durationInFrames={duration}>
        <SceneCard scene={scene} accent={episode.accent} index={index} />
      </Sequence>
    );
  });

  return (
    <>
      {scenes}
      {episode.voiceoverSrc && <Audio src={staticFile(episode.voiceoverSrc)} />}
    </>
  );
};
