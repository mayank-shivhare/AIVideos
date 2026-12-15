// Writes ready-to-paste post text for each social app next to the episode file.
// Uses the agent-written `social` block in the episode when present (preferred);
// otherwise falls back to auto-generated text from the scenes.
// Sources, media credits and disclosures are always appended automatically.
// Usage: node scripts/make-post.mjs <episode.json>
// Output: episodes/<slug>/post.md + post.json (episode.json) or episodes/<name>.post.md + .post.json
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";

const input = process.argv[2];
if (!input) {
  console.error("Usage: node scripts/make-post.mjs <episode.json>");
  process.exit(1);
}
const file = path.resolve(input);
const ep = JSON.parse(await readFile(file, "utf8"));
const name = path.basename(file, ".json");
const dir = path.dirname(file);
const postPath = path.join(dir, name === "episode" ? "post.md" : `${name}.post.md`);
const postJsonPath = path.join(dir, name === "episode" ? "post.json" : `${name}.post.json`);
const creditsPath = path.join(dir, name === "episode" ? "credits.md" : `${name}.credits.md`);

const scenes = ep.scenes ?? [];
const type = ep.contentType ?? "breaking";
const aiUsed = scenes.some((s) => s.media?.aiGenerated);
const social = ep.social ?? {};
const custom = Boolean(ep.social);
const clean = (t) => String(t ?? "").replace(/\s+/g, " ").trim();
const text = (t) => String(t ?? "").replace(/\r\n/g, "\n").trim(); // keeps line breaks
const sentence = (t) => clean(t).replace(/[.!?]+$/, "");
const unique = (a) => [...new Set(a.filter(Boolean))];
const fit = (t, max) => (t.length <= max ? t : `${t.slice(0, max - 1).replace(/\s+\S*$/, "")}…`);
const toTags = (arr) =>
  unique((arr ?? []).map((t) => String(t).trim().replace(/^#+/, "").replace(/[^\p{L}\p{N}_]/gu, ""))).map((t) => `#${t}`);
const joinLines = (lines) =>
  lines.filter((l, i, arr) => !(l === "" && (i === 0 || arr[i - 1] === ""))).join("\n").trim();

// Hook = first narration sentence (falls back to the first headline).
const firstSentence = clean(scenes[0]?.narration).split(/(?<=[.!?])\s/)[0] || clean(scenes[0]?.headline) || ep.title;

// Sources: unique source labels.
const sources = unique(scenes.map((s) => clean(s.sourceLabel)));

// Attributions: credit lines from the credits file, or from media.credit.
let creditLines = [];
try {
  creditLines = (await readFile(creditsPath, "utf8"))
    .split(/\r?\n/)
    .filter((l) => l.startsWith("- "))
    .map((l) => l.slice(2));
} catch {
  creditLines = scenes.map((s, i) => (s.media?.credit ? `Scene ${i + 1}: ${s.media.credit}` : "")).filter(Boolean);
  if (ep.musicCredit) creditLines.push(`Music: ${ep.musicCredit}`);
}
// Keep only the short form of each credit (drop AI prompts) for descriptions.
const attributions = creditLines.filter((l) => !/AI (image|video):/i.test(l)).map((l) => l.replace(/^Scene \d+:\s*/, ""));

const disclaimers = [];
if (type === "finance") disclaimers.push({ text: "Not financial advice. For information and education only.", re: /financial advice/i });
if (aiUsed) disclaimers.push({ text: "Some images or clips in this video are AI-generated and are labelled on screen.", re: /AI[- ]generated/i });
// Only add disclaimers the agent's copy does not already contain.
const missing = (t) => disclaimers.filter((d) => !d.re.test(t)).map((d) => d.text);

// ---- Auto fallbacks ----
const typeTags = {
  breaking: ["news", "breakingnews", "worldnews", "explained", "update"],
  geopolitics: ["geopolitics", "worldnews", "internationalrelations", "news", "explained"],
  finance: ["finance", "markets", "investing", "economy", "money"],
  tech: ["tech", "ai", "artificialintelligence", "technews", "innovation"],
  business: ["business", "businessnews", "economy", "companies", "startups"],
  howto: ["howto", "tutorial", "tips", "learn", "lifehacks"],
  facts: ["facts", "didyouknow", "science", "knowledge", "learn"],
}[type] ?? ["news"];
const topicTag = (ep.title ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");
const bullets = scenes.slice(1, 4).map((s) => `- ${sentence(s.headline)}`);
const autoBody = [firstSentence, ...bullets].join("\n");
const autoCta =
  type === "finance"
    ? "Save this and follow for daily market updates."
    : type === "tech"
      ? "Follow for daily tech and AI news in under a minute."
      : type === "business"
        ? "Follow for daily business news in under a minute."
        : "Follow for more quick explainers. Share with someone who needs this.";
const autoPinned = {
  breaking: "What did you hear first about this? Share a reliable source below.",
  geopolitics: "Which part of this story matters most to you? Tell us below.",
  finance: "Which market are you watching this week? (Not financial advice.)",
  tech: "Useful, overhyped, or worrying? Tell us what you think below.",
  business: "Smart move or big mistake? Tell us what you think below.",
  howto: "Tried it? Tell us how it went, or ask a question below.",
  facts: "Which fact surprised you most? Drop it below.",
}[type];

// ---- YouTube Shorts ----
const yt = social.youtube ?? {};
let ytTitle = clean(yt.title) || fit(sentence(scenes[0]?.headline ?? ep.title) || ep.title, 60);
ytTitle = ytTitle.replace(/[<>]/g, ""); // YouTube rejects angle brackets
if (!/#shorts/i.test(ytTitle) && ytTitle.length + 8 <= 60) ytTitle += " #Shorts";
const ytHashtags = toTags(yt.hashtags ?? [...typeTags, topicTag]).slice(0, 8);
if (!ytHashtags.some((t) => t.toLowerCase() === "#shorts")) ytHashtags.unshift("#Shorts");
const ytTags = unique((yt.tags ?? [...typeTags, clean(ep.title)]).map(clean)); // YouTube Studio "Tags" box
const ytBody = text(yt.description) || autoBody;
const ytDescription = joinLines([
  ytBody,
  "",
  sources.length ? `Sources:\n${sources.map((s) => `- ${s}`).join("\n")}` : "",
  "",
  attributions.length ? `Media credits:\n${attributions.map((a) => `- ${a}`).join("\n")}` : "",
  "",
  missing(ytBody).join("\n"),
  "",
  ytHashtags.join(" "),
]);

// ---- Instagram Reels ----
const ig = social.instagram ?? {};
const igBody = text(ig.caption) || `${firstSentence}\n\n${bullets.join("\n")}\n\n${autoCta}`;
const igHashtags = toTags(ig.hashtags ?? [...typeTags, topicTag, "reels", "explore"]).slice(0, 10);
const igCaption = joinLines([
  igBody,
  "",
  sources.length ? `Source: ${sources.slice(0, 2).join("; ")}` : "",
  missing(igBody).join(" "),
  "",
  igHashtags.join(" "),
]);

// ---- TikTok ----
const tt = social.tiktok ?? {};
const ttBody = text(tt.caption) || firstSentence;
const ttHashtags = toTags(tt.hashtags ?? [...typeTags.slice(0, 3), topicTag, "fyp"]).slice(0, 6);
const ttCaption = joinLines([ttBody, missing(ttBody).join(" "), "", ttHashtags.join(" ")]);

// ---- Facebook Reels ----
const fb = social.facebook ?? {};
const fbBody = text(fb.caption) || `${firstSentence}\n\n${bullets.join("\n")}`;
const fbCaption = joinLines([
  fbBody,
  "",
  sources.length ? `Source: ${sources.slice(0, 2).join("; ")}` : "",
  missing(fbBody).join(" "),
  "",
  toTags(fb.hashtags ?? typeTags.slice(0, 3)).join(" "),
]);

// ---- Threads ----
const th = social.threads ?? {};
const thTags = toTags(th.hashtags ?? [...typeTags.slice(0, 3), topicTag]).slice(0, 5).join(" ");
const thText = text(th.text)
  ? joinLines([text(th.text), thTags])
  : joinLines([fit(firstSentence, 490 - thTags.length), thTags]);

// ---- X / Twitter ----
const x = social.x ?? {};
const xTags = toTags(x.hashtags ?? typeTags.slice(0, 2)).slice(0, 3).join(" ");
const xText = text(x.text) ? joinLines([text(x.text), xTags]) : joinLines([fit(firstSentence, 270 - xTags.length), xTags]);

const pinned = clean(social.pinnedComment) || autoPinned;
const lastScene = scenes[scenes.length - 1];

// Length checks (platform limits). Warn only; the validator also checks.
const warns = [];
if (ytTitle.length > 100) warns.push(`YouTube title is ${ytTitle.length}/100 chars.`);
if (ytDescription.length > 5000) warns.push(`YouTube description is ${ytDescription.length}/5000 chars.`);
if (igCaption.length > 2200) warns.push(`Instagram caption is ${igCaption.length}/2200 chars.`);
if (ttCaption.length > 2200) warns.push(`TikTok caption is ${ttCaption.length}/2200 chars.`);
if (xText.length > 280) warns.push(`X post is ${xText.length}/280 chars.`);
if (thText.length > 500) warns.push(`Threads post is ${thText.length}/500 chars.`);
if (ytTags.join(",").length > 500) warns.push("YouTube tags exceed 500 chars.");

const block = (t) => `\`\`\`\n${t}\n\`\`\``;
const disclosures = disclaimers.map((d) => d.text);
const md = `# Post kit: ${ep.title}

_Generated by scripts/make-post.mjs from ${custom ? "the agent-written \`social\` block" : "auto-generated text (no \`social\` block in the episode)"}. Review before posting._
${warns.length ? `\n**Warnings:**\n${warns.map((w) => `- ${w}`).join("\n")}\n` : ""}
## YouTube Shorts

**Title** (${ytTitle.length}/100, best <= 60):
${block(ytTitle)}

**Description** (${ytDescription.length}/5000):
${block(ytDescription)}

**Tags** (YouTube Studio > Tags):
${block(ytTags.join(", "))}

## Instagram Reels

**Caption** (${igCaption.length}/2200):
${block(igCaption)}

## TikTok

**Caption** (${ttCaption.length}/2200):
${block(ttCaption)}
${aiUsed ? "\nTurn on TikTok's \"AI-generated content\" label when posting.\n" : ""}
## Facebook Reels

**Caption** (${fbCaption.length}):
${block(fbCaption)}

## Threads

**Post** (${thText.length}/500):
${block(thText)}
${aiUsed ? "\nThreads gets the AI label automatically via is_made_with_ai when published with npm run publish.\n" : ""}
## X (Twitter)

**Post** (${xText.length}/280):
${block(xText)}

## Pinned comment
${block(pinned)}${!social.pinnedComment && lastScene?.headline ? `\nTie-in: "${sentence(lastScene.headline)}"` : ""}

## Required attributions
${attributions.length ? attributions.map((a) => `- ${a}`).join("\n") : "- None (no third-party media credits recorded)."}

CC-BY / CC-BY-SA items must be credited in the description. Check provider terms before publishing.
${disclosures.length ? `\n## Disclosures\n${disclosures.map((d) => `- ${d}`).join("\n")}\n` : ""}`;

const json = {
  title: ep.title,
  source: custom ? "agent" : "auto",
  youtube: { title: ytTitle, description: ytDescription, tags: ytTags },
  instagram: { caption: igCaption },
  tiktok: { caption: ttCaption, aiGeneratedLabel: aiUsed },
  facebook: { caption: fbCaption },
  threads: { text: thText },
  x: { text: xText },
  pinnedComment: pinned,
  attributions,
  disclosures,
};

await writeFile(postPath, md, "utf8");
await writeFile(postJsonPath, `${JSON.stringify(json, null, 2)}\n`, "utf8");
warns.forEach((w) => console.warn(`warning: ${w}`));
if (!custom) console.warn('warning: no "social" block in the episode; post text was auto-generated. Write one for better titles and captions.');
console.log(`Post text written to ${postPath} and ${path.basename(postJsonPath)}`);

