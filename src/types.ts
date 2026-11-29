export type SceneKind = "stat" | "timeline" | "compare" | "bullets";

export type NewsScene = {
  kind: SceneKind;
  label: string;
  headline: string;
  body: string;
  items?: string[];
  value?: string;
  unit?: string;
  sourceLabel: string;
  narration: string;
  imageSrc?: string;
  durationInFrames?: number;
};

export type NewsEpisode = {
  title: string;
  subtitle: string;
  accent: string;
  scenes: NewsScene[];
  durationInFrames?: number;
  voiceoverSrc?: string;
};
