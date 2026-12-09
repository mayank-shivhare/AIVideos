import React from "react";
import { AbsoluteFill } from "remotion";
import { font, palette, themes } from "./theme";

// Channel branding for "Daily News Brief" (@DailyNewsBriefAI).
// Render with: npm run brand  (writes PNGs to out/brand/)

export const BRAND = {
  name: "Daily News Brief",
  handle: "@DailyNewsBriefAI",
  ink: "#070A14",
  signal: themes.tech.accent,
};

// The triangular counter reads as playback; the two separated strokes echo a fast cut.
const SignalD: React.FC = () => (
  <g>
    <path fill="currentColor" fillRule="evenodd" d="M24 10H56C80 10 96 24 96 47C96 70 77 90 49 90H10L17 54H4L7 39H36L39 26H21ZM49 31L40 68L72 49Z" />
    <path fill="#fff" d="M4 23H32L29 33H1Z" />
  </g>
);

// 800x800 profile picture. Content kept inside the circle crop.
export const BrandAvatar: React.FC = () => (
  <AbsoluteFill style={{ background: BRAND.signal, alignItems: "center", justifyContent: "center" }}>
    <svg width={570} height={570} viewBox="0 0 100 100" color={BRAND.ink}><SignalD /></svg>
  </AbsoluteFill>
);

// 150x150 transparent watermark.
export const BrandWatermark: React.FC = () => (
  <AbsoluteFill style={{ alignItems: "center", justifyContent: "center", backgroundColor: "transparent" }}>
    <svg width={140} height={140} viewBox="-8 -8 116 116" color={BRAND.signal}>
      <rect x={-6} y={-6} width={112} height={112} rx={24} fill={BRAND.ink} />
      <SignalD />
    </svg>
  </AbsoluteFill>
);

const desks = [themes.tech, themes.business, themes.finance, themes.geopolitics, { ...themes.facts, tag: "SCIENCE" }];

// Fixed SVG coordinates keep every label inside the mobile crop at x407–1641, y407–745.
export const BrandBanner: React.FC = () => (
  <AbsoluteFill style={{ background: BRAND.ink }}>
    <svg width="2048" height="1152" viewBox="0 0 2048 1152" fontFamily={font}>
      <defs>
        <linearGradient id="beam" x2="1" y2="1" gradientUnits="objectBoundingBox">
          <stop stopColor={themes.geopolitics.accent} /><stop offset="1" stopColor={BRAND.signal} />
        </linearGradient>
      </defs>
      <g transform="skewX(-18)">
        <path fill="#10233D" d="M-30 0H330V1152H-30z M1960 0h700v1152h-700z" />
        <path fill="url(#beam)" d="M-80 0h300v1152H-80z M2180 0h300v1152h-300z" />
        <path fill={themes.tech.accent2} d="M2120 0h27v1152h-27z" />
      </g>
      <g transform="translate(455 463) scale(1.86)" color={BRAND.signal}><SignalD /></g>
      <text x="681" y="466" fill={BRAND.signal} fontSize="23" fontWeight="800" letterSpacing="4">DAILY VIDEO BRIEFING</text>
      <text x="681" y="572" fill={palette.text} fontSize="96" fontWeight="900" letterSpacing="-4">{BRAND.name.toUpperCase()}</text>
      <text x="687" y="632" fill={palette.muted} fontSize="35" fontWeight="600">The story behind the headline.</text>
      <path d="M463 662H1585" stroke="#34435A" strokeWidth="2" />
      {desks.map(({ accent, tag }, i) => (
        <g key={tag} transform={`translate(${[464, 626, 802, 962, 1100][i]} 696)`}>
          <path fill={accent} d="M0 -13h9l-3 13h-9z" /><text x="18" fill={palette.text} fontWeight="700" fontSize="19" letterSpacing="1">{tag}</text>
        </g>
      ))}
      <text x="1585" y="696" textAnchor="end" fontSize="22" fill={palette.muted}>{BRAND.handle}</text>
    </svg>
  </AbsoluteFill>
);

