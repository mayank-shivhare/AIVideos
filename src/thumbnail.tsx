import React from "react";
import { AbsoluteFill, Img, staticFile, useVideoConfig } from "remotion";
import { font, palette, themes } from "./theme";
import type { NewsEpisode, NewsScene } from "./types";

/** Still image of a scene: the image itself, or the still an AI video clip was animated from. */
export const stillOf = (scene?: NewsScene): string | undefined =>
  scene?.media?.type === "image" ? scene.media.src : scene?.media?.stillSrc;

/** Best still for the cover: explicit override > real photo > AI image. Stock videos are skipped (no still available). */
export const pickCoverScene = (episode: NewsEpisode): NewsScene | undefined => {
  const scenes = episode.scenes;
  const forced = episode.thumbnail?.sceneIndex;
  if (forced !== undefined && stillOf(scenes[forced])) return scenes[forced];
  const images = scenes.filter((s) => stillOf(s));
  return images.find((s) => !s.media?.aiGenerated) ?? images[0];
};

/** Short hook: explicit text, else the first headline cut to 6 words. */
export const hookText = (episode: NewsEpisode): string => {
  const raw = (episode.thumbnail?.text ?? episode.scenes[0]?.headline ?? episode.title).trim();
  const words = raw.split(/\s+/);
  return (words.length > 6 ? words.slice(0, 6).join(" ") : raw).toUpperCase();
};

/** Scale factor so the same layout renders at 1080x1920, 2160x3840 (Shorts) or 1280x720 (YT). */
export const coverScale = (width: number, height: number): number => width / (height > width ? 1080 : 1280);

const firstStat = (episode: NewsEpisode) => episode.scenes.find((s) => s.kind === "stat" && s.value)?.value;

/** Cover image. Portrait (1080x1920, or 2160x3840 for Shorts) keeps text inside the central 4:5 crop; landscape (1280x720) is the YouTube variant. */
export const Thumbnail: React.FC<NewsEpisode> = (episode) => {
  const { width, height } = useVideoConfig();
  const portrait = height > width;
  const s = coverScale(width, height);
  const theme = themes[episode.contentType ?? "breaking"] ?? themes.breaking;
  const accent = episode.accent || theme.accent;
  const cover = pickCoverScene(episode);
  const hook = hookText(episode);
  const stat = firstStat(episode);
  const aiLabel = cover?.media?.aiGenerated;

  const hookSize = (portrait ? (hook.length > 28 ? 104 : 124) : hook.length > 28 ? 72 : 88) * s;
  const pad = (portrait ? 80 : 64) * s;

  return (
    <AbsoluteFill style={{ background: "#070A14", fontFamily: font, color: palette.text, overflow: "hidden" }}>
      {stillOf(cover) && (
        <Img
          src={staticFile(stillOf(cover) as string)}
          style={{ position: "absolute", inset: 0, width: "100%", height: "100%", objectFit: "cover", transform: "scale(1.04)" }}
        />
      )}
      {!cover && (
        <AbsoluteFill
          style={{ background: `radial-gradient(circle at 20% 25%, ${accent}66, transparent 60%), radial-gradient(circle at 85% 80%, ${theme.accent2}55, transparent 55%)` }}
        />
      )}
      <AbsoluteFill
        style={{
          background: portrait
            ? "linear-gradient(180deg, rgba(5,8,18,0.7) 0%, rgba(5,8,18,0.25) 30%, rgba(5,8,18,0.55) 60%, rgba(5,8,18,0.92) 100%)"
            : "linear-gradient(90deg, rgba(5,8,18,0.92) 0%, rgba(5,8,18,0.6) 55%, rgba(5,8,18,0.15) 100%)",
        }}
      />

      {/* Accent band along the left edge. */}
      <div style={{ position: "absolute", left: 0, top: 0, bottom: 0, width: (portrait ? 22 : 18) * s, background: accent }} />

      <div
        style={{
          position: "absolute",
          left: pad,
          top: portrait ? 330 * s : 0,
          bottom: portrait ? undefined : 0,
          width: (portrait ? 860 : 780) * s,
          display: "flex",
          flexDirection: "column",
          justifyContent: portrait ? "flex-start" : "center",
          gap: (portrait ? 34 : 24) * s,
        }}
      >
        <span
          style={{
            alignSelf: "flex-start",
            padding: `${(portrait ? 12 : 8) * s}px ${26 * s}px`,
            borderRadius: 12 * s,
            background: accent,
            color: "#0A0E1A",
            fontWeight: 900,
            fontSize: (portrait ? 38 : 28) * s,
            letterSpacing: 5 * s,
          }}
        >
          {theme.tag}
        </span>
        <div
          style={{
            fontSize: hookSize,
            lineHeight: 1.02,
            letterSpacing: -3 * s,
            fontWeight: 900,
            textShadow: `0 ${8 * s}px ${40 * s}px rgba(0,0,0,0.8)`,
          }}
        >
          {hook}
        </div>
        {stat && (
          <div
            style={{
              fontSize: (portrait ? 190 : 120) * s,
              lineHeight: 1,
              fontWeight: 900,
              letterSpacing: -5 * s,
              color: accent,
              textShadow: `0 0 ${60 * s}px ${accent}88`,
            }}
          >
            {stat}
          </div>
        )}
        <div style={{ fontSize: (portrait ? 36 : 28) * s, fontWeight: 600, color: palette.muted, maxWidth: 800 * s }}>
          {episode.subtitle}
        </div>
      </div>

      {aiLabel && (
        <span
          style={{
            position: "absolute",
            top: (portrait ? 300 : 28) * s,
            right: (portrait ? 150 : 32) * s,
            fontSize: 22 * s,
            fontWeight: 700,
            letterSpacing: 2 * s,
            color: palette.muted,
          }}
        >
          AI IMAGE
        </span>
      )}
    </AbsoluteFill>
  );
};
