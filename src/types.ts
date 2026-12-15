

/** Animated globe/map scene (Natural Earth data). Country names must match world-atlas names, e.g. "United States of America". */
export type MapSpec = {
  /** Countries to centre and zoom on. */
  focus: string[];
  /** Countries filled with the accent colour (defaults to `focus`). */
  highlight?: string[];
  /** Labelled points as [longitude, latitude]. */
  points?: { name: string; lon: number; lat: number }[];
  /** Great-circle arrows between coordinates. */
  arrows?: { from: [number, number]; to: [number, number]; label?: string }[];
  /** Optional zoom override (1 = whole globe). */
  zoom?: number;
};

/** geopolitics = world / global events; tech = technology and AI; business = companies, deals, earnings, economy. */
export type ContentType = "breaking" | "geopolitics" | "finance" | "tech" | "business" | "howto" | "facts";

export type SceneMedia = {
  type: "image" | "video";
  /** Path relative to `public/`. */
  src: string;
  /** Credit line for stock media (also stored in credits.md). */
  credit?: string;
  /** True for AI-generated imagery; a small on-screen label is shown. */
  aiGenerated?: boolean;
  /** True for clips rendered locally in Blender (scripts/generate-blender.mjs); a "3D ANIMATION" label is shown. */
  generated3d?: boolean;
  /** Foreground mask (from generate-depth) enabling the 2.5D parallax move. */
  depthSrc?: string;
  /** Video length in seconds (AI clips and upscaled videos); shorter clips are slowed down, then hold their last frame. */
  seconds?: number;
  width?: number;
  height?: number;
  /** AI video: the still it was animated from (also used for the thumbnail). */
  stillSrc?: string;
  stillAiGenerated?: boolean;
  stillCredit?: string;
  /** Set by scripts/upscale.mjs; `originalSrc` keeps the pre-upscale file. */
  upscaled?: boolean;
  originalSrc?: string;
};

export type ChartDatum = { label: string; value: number };

export type CaptionWord = { word: string; start: number; end: number };

export type NewsScene = {
  kind: SceneKind;
  label: string;
  headline: string;
  body?: string;
  items?: string[];
  value?: string;
  unit?: string;
  chartData?: ChartDatum[];
  /** Live data source (kinds line, chart, stat); fetch-data fills chartData, value, change, asOf, sourceLabel. */
  data?: DataSpec;
  /** kind "ticker": 2-6 rows. */
  rows?: TickerRow[];
  /** Percent change over the displayed range (first to last point), written by fetch-data. */
  change?: number;
  /** Date (YYYY-MM-DD) of the latest data point, written by fetch-data. */
  asOf?: string;
  /** For kind "map". */
  map?: MapSpec;
  /** Camera move for still images: "parallax" (default when a depth map exists), "kenburns", or "static". */
  motion?: "parallax" | "kenburns" | "static";
  sourceLabel: string;
  narration: string;
  /** Prompt for AI imagery (used by generate-visuals). */
  imagePrompt?: string;
  /** Preferred visual source; the others are used as fallbacks. "aivideo" = AI still animated by Wan image-to-video (max 2 per episode). "blender" = procedural 3D clip rendered locally in Blender/Eevee (max 2 per episode, tools/blender/). */
  visual?: "photo" | "video" | "ai" | "aivideo" | "blender" | "none";
  /** "blender": which tools/blender template to render. Defaults by kind: map -> globe, line -> line3d, otherwise chart3d. */
  blender?: { template?: "chart3d" | "globe" | "line3d"; seconds?: number };
  /** "aivideo": what should move (e.g. "waves rolling, slow aerial drift"); defaults to imagePrompt. */
  motionPrompt?: string;
  /** "aivideo": allow animating a real photo (off by default: animated photos would look like real footage). */
  animatePhoto?: boolean;
  /** Search words for a real photo (Wikimedia Commons / Openverse). */
  photoQuery?: string;
  /** Real person shown in this scene: their Wikidata portrait (free Commons licence) is used; never AI-generated. */
  person?: string;
  /** Exact Wikimedia Commons file for the photo, e.g. "File:Shah Rukh Khan graces the launch of the new Santro.jpg". */
  photoFile?: string;
  /** Search words for stock footage (Pexels / Pixabay, free keys). */
  videoQuery?: string;
  /** Alias of videoQuery (older episodes). */
  mediaQuery?: string;
  media?: SceneMedia;
  /** Extra related photos (written by generate-visuals): the scene cycles full-screen through `media` + `gallery`. */
  gallery?: SceneMedia[];
  /** Extra search phrases for more related photos in this scene (default: variations of photoQuery). */
  photoQueries?: string[];
  /** How many photos to show in a photo scene (default 1; >1 = slideshow). */
  photoCount?: number;
  /** Word timings in seconds relative to scene start (written by prepare-voiceover). */
  captionWords?: CaptionWord[];
  durationInFrames?: number;
};

export type NewsEpisode = {
  title: string;
  subtitle: string;
  accent: string;
  contentType?: ContentType;
  /** Narration/caption language: en (default), en-GB, en-IN, hi, es, fr, de, pt, ar (see scripts/lib/languages.mjs). */
  language?: string;
  /** Slug of the same story in the other language (set by `npm run template -- <type> <slug> --language both`). */
  twin?: string;
  /** Style words appended to AI image prompts (default: cinematic editorial photograph...). */
  visualStyle?: string;
  /** TTS voice override (Kokoro name like af_heart, or an Edge voice like hi-IN-SwaraNeural). */
  voice?: string;
  /** Narration speed multiplier (default per language in scripts/lib/languages.mjs: en 1.2, hi 1.3). */
  speed?: number;
  /** Soft length guide in seconds (default 60). Going over only warns. */
  targetSeconds?: number;
  /** Hard stop in seconds (default 180, the YouTube Shorts limit). */
  maxSeconds?: number;
  /** Finance episodes: fail validation when data is older than this many days (default 4). */
  maxStaleDays?: number;
  scenes: NewsScene[];
  durationInFrames?: number;
  voiceoverSrc?: string;
  /** Final soundtrack (voice + music + effects) written by make-audio; used instead of voiceoverSrc. */
  mixSrc?: string;
  /** Royalty-free music under `public/`; `false` disables music. Default: public/music/<contentType>-* or a synthesised bed. */
  music?: { src?: string; volume?: number; /** Lift the bed slightly at scene changes (default true). */ swell?: boolean } | false;
  /** Credit line of the music track (written by make-audio from public/music/credits.json). */
  musicCredit?: string;
  /** `false` disables whoosh/hit sound effects. */
  sfx?: boolean;
  /** Adds a short riser that ends on each stat reveal (default false). */
  riser?: boolean;
  /** Optional cover overrides: hook text (3-6 words) and which scene's image to use (0-based). */
  thumbnail?: { text?: string; sceneIndex?: number };
};

/** Free data source for a scene or ticker row; `scripts/fetch-data.mjs` fills the numbers. */
export type DataSpec = {
  source: "stooq" | "ecb" | "worldbank" | "fred" | "coingecko" | "nse" | "bse" | "gold" | "derived";
  /** stooq: "^spx", "eurusd"; ecb: "USD"; worldbank: "US/NY.GDP.MKTP.KD.ZG"; fred: "DGS10"; coingecko: "bitcoin";
   *  nse: "NIFTY 50" (indexSymbol from NSE's allIndices); bse: "SENSEX"; gold: "XAU" (spot, USD/oz, snapshot only);
   *  derived: "usdinr" (ECB EUR/INR ÷ EUR/USD) | "gold_inr" (gold XAU × usdinr, INR per 10g). */
  symbol: string;
  /** e.g. "5d", "2w", "3m", "1y" (trading days / weeks / months / years). Default "5d". */
  range?: string;
  /** Display unit, e.g. "USD", "%". */
  unit?: string;
  /** coingecko quote currency (default "usd"). */
  currency?: string;
  /** Overrides the staleness limit (days) for this series. */
  maxStaleDays?: number;
};

export type TickerRow = {
  name: string;
  data?: DataSpec;
  /** Filled by fetch-data. */
  value?: string;
  /** Last value vs previous value, in percent. */
  change?: number;
  points?: number[];
  /** Date (YYYY-MM-DD) of the latest data point. */
  asOf?: string;
};

export type SceneKind = "stat" | "timeline" | "compare" | "bullets" | "chart" | "map" | "line" | "ticker";
