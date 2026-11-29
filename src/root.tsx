import React from "react";
import { Composition } from "remotion";
import { NewsExplainer } from "./video";
import type { NewsEpisode } from "./types";

const defaultEpisode: NewsEpisode = {
  title: "News explained",
  subtitle: "A short, sourced visual briefing",
  accent: "#55E6C1",
  scenes: [
    {
      kind: "bullets",
      label: "SAMPLE",
      headline: "Replace this with your researched story",
      body: "Each scene should explain one verified idea.",
      items: ["Keep it clear", "Show the evidence"],
      sourceLabel: "Example source · YYYY-MM-DD",
      narration: "This sample scene demonstrates the video layout.",
      durationInFrames: 150,
    },
  ],
  durationInFrames: 150,
};

export const RemotionRoot: React.FC = () => (
  <Composition
    id="NewsExplainer"
    component={NewsExplainer}
    durationInFrames={defaultEpisode.durationInFrames ?? 150}
    fps={30}
    width={1080}
    height={1920}
    defaultProps={defaultEpisode}
    calculateMetadata={({ props }) => ({
      durationInFrames: Math.max(1, props.durationInFrames ?? 150),
    })}
  />
);
