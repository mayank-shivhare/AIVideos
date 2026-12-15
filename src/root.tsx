import React from "react";
import { Composition } from "remotion";
import { DEFAULT_SCENE_FRAMES, NewsExplainer } from "./video";
import { Thumbnail } from "./thumbnail";
import { BrandAvatar, BrandBanner, BrandWatermark } from "./brand";
import type { NewsEpisode } from "./types";

const defaultEpisode: NewsEpisode = {
  title: "News explained",
  subtitle: "A short, sourced visual briefing",
  accent: "#55E6C1",
  contentType: "facts",
  scenes: [
    {
      kind: "bullets",
      label: "SAMPLE",
      headline: "Replace this with your researched story",
      body: "Each scene explains one verified idea.",
      items: ["Keep it clear", "Show the evidence"],
      sourceLabel: "Example · YYYY-MM-DD",
      narration: "This sample scene demonstrates the video layout.",
      durationInFrames: DEFAULT_SCENE_FRAMES,
    },
  ],
  durationInFrames: DEFAULT_SCENE_FRAMES,
};

const sumFrames = (episode: NewsEpisode) =>
  episode.scenes.reduce((sum, s) => sum + Math.max(1, s.durationInFrames ?? DEFAULT_SCENE_FRAMES), 0);

export const RemotionRoot: React.FC = () => (
  <>
    <Composition
      id="NewsExplainer"
      component={NewsExplainer}
      durationInFrames={sumFrames(defaultEpisode)}
      fps={30}
      width={1080}
      height={1920}
      defaultProps={defaultEpisode}
      calculateMetadata={({ props }) => ({ durationInFrames: Math.max(1, sumFrames(props)) })}
    />
    <Composition
      id="Thumbnail"
      component={Thumbnail}
      durationInFrames={1}
      fps={30}
      width={1080}
      height={1920}
      defaultProps={defaultEpisode}
    />
    <Composition
      id="ThumbnailShorts"
      component={Thumbnail}
      durationInFrames={1}
      fps={30}
      width={2160}
      height={3840}
      defaultProps={defaultEpisode}
    />
    <Composition
      id="ThumbnailYT"
      component={Thumbnail}
      durationInFrames={1}
      fps={30}
      width={1280}
      height={720}
      defaultProps={defaultEpisode}
    />
    <Composition id="BrandAvatar" component={BrandAvatar} durationInFrames={1} fps={30} width={800} height={800} />
    <Composition id="BrandBanner" component={BrandBanner} durationInFrames={1} fps={30} width={2048} height={1152} />
    <Composition id="BrandWatermark" component={BrandWatermark} durationInFrames={1} fps={30} width={150} height={150} />
  </>
);

