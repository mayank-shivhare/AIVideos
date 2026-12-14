#!/usr/bin/env node
// Editorial review of an episode (pre-render or post-render).
// Usage: node scripts/review-episode.mjs <slug | episodes/x.json> [--post-render]
//        --post-render: also check rendered video/audio sync

import { readFile, writeFile } from "node:fs/promises";
import { access } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import { resolveEpisode, episodeNames, outFile, relPath, root, ffmpegPath, ffprobePath } from "./lib/media.mjs";
import { reviewEpisode, formatReview } from "./lib/review.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.resolve(__dirname, "..");

const exists = (p) => access(p).then(() => true, () => false);

const args = process.argv.slice(2);
const slug = args[0];
const postRender = args.includes("--post-render");

if (!slug || slug.startsWith("--")) {
  console.error("Usage: node scripts/review-episode.mjs <slug | episodes/x.json> [--post-render]");
  process.exit(1);
}

const episodeRel = resolveEpisode(slug);
const episodePath = path.resolve(projectRoot, episodeRel);

if (!(await exists(episodePath))) {
  console.error(`Episode not found: ${episodeRel}`);
  process.exit(1);
}

const episode = JSON.parse(await readFile(episodePath, "utf8"));
const { name, slug: episodeSlug } = episodeNames(episodePath);

// Pre-render review
const preResult = reviewEpisode(episode);
console.log(formatReview(preResult));

// Post-render checks
if (postRender) {
  const videoPath = outFile(episodePath, ".mp4");
  const mixPath = outFile(episodePath, ".mix.wav");

  const videoExists = await exists(videoPath);
  const mixExists = await exists(mixPath);

  if (!videoExists) {
    console.error(`\n[FAIL] Rendered video not found: ${relPath(videoPath)}`);
    process.exit(1);
  }

  // Probe video duration
  let videoDuration = 0;
  try {
    const pr = spawnSync(ffprobePath, [
      "-v", "error", "-show_entries", "format=duration", "-of", "json", videoPath
    ], { encoding: "utf8" });
    const j = JSON.parse(pr.stdout);
    videoDuration = Number(j.format?.duration) || 0;
  } catch {
    console.warn("[WARN] Could not probe video duration.");
  }

  // Probe audio loudness from mix or video
  let mixLoudness = null;
  let mixPeak = null;
  if (mixExists) {
    try {
      const r = spawnSync(ffmpegPath, [
        "-hide_banner", "-nostats", "-i", mixPath,
        "-af", "loudnorm=I=-14:TP=-1:LRA=11:print_format=json",
        "-f", "null", "-"
      ], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
      const m = r.stderr.match(/\{[\s\S]*?"input_i"[\s\S]*?\}/);
      if (m) {
        const j = JSON.parse(m[0]);
        mixLoudness = Number(j.input_i);
        mixPeak = Number(j.input_tp);
      }
    } catch {
      console.warn("[WARN] Could not measure mix loudness.");
    }
  }

  // Episode estimated duration
  const totalWords = (episode.scenes ?? []).reduce((sum, s) =>
    sum + (s.narration ?? "").split(/\s+/).filter(Boolean).length, 0);
  const estimatedSec = totalWords / 2.6 / (episode.speed ?? 1);
  const target = episode.targetSeconds ?? 60;

  // Post-render review
  const postResult = reviewEpisode(episode, { postRender: true, videoPath, mixPath });

  // Additional post-render checks
  const postIssues = [];
  if (videoDuration > 0 && episode.durationInFrames) {
    const renderedSec = episode.durationInFrames / 30;
    if (Math.abs(videoDuration - renderedSec) > 1.0) {
      postIssues.push({ level: "warn", category: "pacing", message: `Video duration ${videoDuration.toFixed(1)} s != episode duration ${renderedSec.toFixed(1)} s (stale render?).` });
    }
  }
  if (videoDuration > 0 && estimatedSec > 0) {
    const diff = Math.abs(videoDuration - estimatedSec);
    if (diff > 5) {
      postIssues.push({ level: "warn", category: "pacing", message: `Video (${videoDuration.toFixed(1)} s) vs estimated narration (${estimatedSec.toFixed(1)} s) differ by ${diff.toFixed(1)} s.` });
    }
  }
  if (mixLoudness !== null) {
    const diff = Math.abs(mixLoudness + 14);
    if (diff > 2) postIssues.push({ level: "fail", category: "music", message: `Mix loudness ${mixLoudness.toFixed(1)} LUFS (target -14 ±2).` });
    else if (diff > 1) postIssues.push({ level: "warn", category: "music", message: `Mix loudness ${mixLoudness.toFixed(1)} LUFS (target -14 ±1).` });
    else postIssues.push({ level: "pass", category: "music", message: `Mix loudness ${mixLoudness.toFixed(1)} LUFS` });
  }
  if (mixPeak !== null && mixPeak > -1) {
    postIssues.push({ level: "fail", category: "music", message: `Mix true peak ${mixPeak.toFixed(1)} dBTP exceeds -1 dBTP.` });
  }

  // Combine
  const allIssues = [...postResult.issues, ...postIssues];
  const postFails = allIssues.filter(i => i.level === "fail").length;
  const postWarns = allIssues.filter(i => i.level === "warn").length;
  const postPassed = postFails === 0;

  console.log("\n=== Post-Render Review ===");
  console.log(`Result: ${postPassed ? "PASSED" : "FAILED"} (${postFails} fail, ${postWarns} warn)`);
  console.log("");
  for (const issue of allIssues) {
    const icon = { fail: "FAIL", warn: "WARN", pass: "PASS", info: "INFO" }[issue.level] ?? issue.level.toUpperCase();
    console.log(`[${icon}] ${issue.message}`);
  }

  // Write report
  const reportPath = outFile(episodePath, ".review.md");
  const report = [
    `# Editorial Review: ${episodeSlug}`,
    "",
    `**Pre-render:** ${preResult.passed ? "PASSED" : "FAILED"} — ${preResult.summary}`,
    `**Post-render:** ${postPassed ? "PASSED" : "FAILED"} — ${postFails} fail, ${postWarns} warn`,
    "",
    "## Pre-render Issues",
    ...preResult.issues.map(i => `- [${i.level.toUpperCase()}] ${i.sceneIndex !== undefined ? `Scene ${i.sceneIndex + 1}: ` : ""}${i.message}${i.suggestion ? `\n  > ${i.suggestion}` : ""}`),
    "",
    "## Post-render Issues",
    ...allIssues.map(i => `- [${i.level.toUpperCase()}] ${i.message}`),
    "",
    `Video: ${videoExists ? relPath(videoPath) : "MISSING"}`,
    `Mix: ${mixExists ? relPath(mixPath) : "MISSING"}`,
    videoDuration ? `Duration: ${videoDuration.toFixed(1)} s` : "",
    mixLoudness !== null ? `Loudness: ${mixLoudness.toFixed(1)} LUFS` : "",
    mixPeak !== null ? `True Peak: ${mixPeak.toFixed(1)} dBTP` : "",
    "",
    "> Fix all FAIL items and re-run review. WARN items should be addressed before publishing."
  ].filter(Boolean).join("\n");

  await writeFile(reportPath, report, "utf8");
  console.log(`\nReport written: ${relPath(reportPath)}`);

  process.exit(postPassed ? 0 : 1);
} else {
  // Write pre-render report only
  const reportPath = outFile(episodePath, ".review-pre.md");
  const report = [
    `# Pre-Render Editorial Review: ${episodeSlug}`,
    "",
    `Result: **${preResult.passed ? "PASSED" : "FAILED"}** — ${preResult.summary}`,
    "",
    "## Issues",
    ...preResult.issues.map(i => `- [${i.level.toUpperCase()}] ${i.sceneIndex !== undefined ? `Scene ${i.sceneIndex + 1}: ` : ""}${i.message}${i.suggestion ? `\n  > ${i.suggestion}` : ""}`),
    "",
    "> Fix all FAIL items before rendering. Run with --post-render after render to check audio/video sync."
  ].filter(Boolean).join("\n");

  await writeFile(reportPath, report, "utf8");
  console.log(`\nPre-render report: ${relPath(reportPath)}`);

  process.exit(preResult.passed ? 0 : 1);
}
