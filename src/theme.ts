import type { ContentType } from "./types";

export type Theme = {
  accent: string;
  accent2: string;
  tag: string;
};

export const themes: Record<ContentType, Theme> = {
  breaking: { accent: "#FF4D4D", accent2: "#FFB020", tag: "BREAKING" },
  geopolitics: { accent: "#4DA3FF", accent2: "#A78BFA", tag: "WORLD" },
  finance: { accent: "#2EE59D", accent2: "#F5D547", tag: "MARKETS" },
  tech: { accent: "#00D1FF", accent2: "#7C5CFF", tag: "TECH & AI" },
  business: { accent: "#FF8A3D", accent2: "#FFD166", tag: "BUSINESS" },
  howto: { accent: "#FFB020", accent2: "#FF6B9A", tag: "HOW TO" },
  facts: { accent: "#C084FC", accent2: "#22D3EE", tag: "DID YOU KNOW" },
};

export const palette = {
  text: "#FFFFFF",
  muted: "#C3CBDD",
  panel: "rgba(10, 14, 26, 0.72)",
  line: "rgba(255,255,255,0.16)",
};

// Latin first, then Devanagari (Hindi) and Arabic fallbacks. Install Noto Sans / Noto Sans Devanagari (OFL) for identical looks on every PC.
export const font =
  "'Segoe UI', 'Noto Sans', 'Helvetica Neue', Arial, 'Noto Sans Devanagari', 'Nirmala UI', 'Mangal', 'Noto Sans Arabic', 'Segoe UI Historic', sans-serif";

