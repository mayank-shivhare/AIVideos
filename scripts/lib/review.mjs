/**
 * Editorial review logic for episodes.
 * Deterministic checks + optional local LLM (via @huggingface/transformers) for naturalness/vibe.
 * Pure functions, no side effects.
 */

import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, "..", "..");

/** Heuristic: words per second for natural speech at given speed */
const WORDS_PER_SECOND = 2.6;

/**
 * @typedef {Object} ReviewIssue
 * @property {"fail"|"warn"|"info"} level
 * @property {"hook"|"pacing"|"visuals"|"narration"|"structure"|"music"|"blender"|"compliance"} category
 * @property {string} message
 * @property {number} [sceneIndex]
 * @property {string} [suggestion]
 */

/**
 * @typedef {Object} ReviewResult
 * @property {boolean} passed
 * @property {ReviewIssue[]} issues
 * @property {string} summary
 */

/** Analyze a single scene for editorial quality */
function analyzeScene(scene, index, episode, prevScene) {
  const issues = [];
  const at = `Scene ${index + 1}`;

  // 1. Hook presence (first scene)
  if (index === 0) {
    const hasStrongHook = scene.headline && scene.headline.length <= 70 &&
                          (scene.narration?.includes("?") || /^(What|Why|How|Did you|Breaking|Just in|This|Breaking)/i.test(scene.narration?.trim() ?? "") ||
                           /^(In|Today|Yesterday|Now|Here|When)/i.test(scene.narration?.trim() ?? ""));
    if (!hasStrongHook) {
      issues.push({
        level: "fail",
        category: "hook",
        message: `${at}: Weak or missing hook in first 2 seconds. Open with a question, surprising fact, or verified consequence.`,
        sceneIndex: index,
        suggestion: "Rewrite narration to start with a question or the sharpest sourced fact."
      });
    }
  }

  // 2. Narration naturalness (heuristic)
  if (scene.narration) {
    const words = scene.narration.split(/\s+/).filter(Boolean).length;
    const durationSec = (scene.durationInFrames ?? words / WORDS_PER_SECOND / (episode.speed ?? 1)) / 30;

    // Check sentence length
    const sentences = scene.narration.split(/[.!?]+/).filter(s => s.trim().length > 0);
    const avgSentenceLen = words / Math.max(sentences.length, 1);
    if (avgSentenceLen > 20) {
      issues.push({
        level: "warn",
        category: "narration",
        message: `${at}: Average sentence length ${avgSentenceLen.toFixed(1)} words (recommended < 20). Break into shorter spoken sentences.`,
        sceneIndex: index,
        suggestion: "Split long sentences; use contractions; speak numbers naturally."
      });
    }

    // Check for written-style phrases
    const writtenMarkers = /\b(therefore|however|furthermore|consequently|additionally|utilize|implement|demonstrate|indicate|regarding)\b/i;
    if (writtenMarkers.test(scene.narration)) {
      issues.push({
        level: "warn",
        category: "narration",
        message: `${at}: Narration contains written-style words. Spoken language prefers "so", "but", "also", "show", "about".`,
        sceneIndex: index,
        suggestion: "Replace formal words with conversational equivalents."
      });
    }

    // Check pacing: words vs scene duration
    if (scene.durationInFrames && words > 0) {
      const actualWps = words / (scene.durationInFrames / 30);
      const expectedWps = WORDS_PER_SECOND * (episode.speed ?? 1);
      if (actualWps > expectedWps * 1.3) {
        issues.push({
          level: "fail",
          category: "pacing",
          message: `${at}: Narration too dense (${actualWps.toFixed(1)} wps vs expected ${expectedWps.toFixed(1)}). Extend scene or cut words.`,
          sceneIndex: index,
          suggestion: `Increase durationInFrames to ${Math.round(words / expectedWps * 30)} or shorten narration.`
        });
      } else if (actualWps < expectedWps * 0.6) {
        issues.push({
          level: "warn",
          category: "pacing",
          message: `${at}: Narration sparse (${actualWps.toFixed(1)} wps). Consider adding context or shortening scene.`,
          sceneIndex: index,
          suggestion: "Add a supporting detail or reduce scene duration."
        });
      }
    }

    // Check for acronyms/numbers not spoken naturally
    if (/\b[A-Z]{2,}\b/.test(scene.narration) && !/[.]\s+[A-Z]{2,}/.test(scene.narration)) {
      issues.push({
        level: "info",
        category: "narration",
        message: `${at}: Acronyms detected. Ensure they are spelled out in narration (e.g. "S and P 500" not "SPX").`,
        sceneIndex: index
      });
    }
  }

  // 3. Visual relevance
  const visual = scene.visual ?? "photo";
  if (visual === "none") {
    issues.push({
      level: "warn",
      category: "visuals",
      message: `${at}: No visual source set (visual: none). Every scene should have a photo, video, or graphic.`,
      sceneIndex: index,
      suggestion: "Add photoQuery/videoQuery/imagePrompt and set visual preference."
    });
  } else if (visual === "photo" && !scene.photoQuery && !scene.person) {
    issues.push({
      level: "warn",
      category: "visuals",
      message: `${at}: visual=photo but no photoQuery or person. Search will likely return generic results.`,
      sceneIndex: index,
      suggestion: "Add specific photoQuery (place, object, event) or person for Wikidata portrait."
    });
  } else if (visual === "video" && !scene.videoQuery) {
    issues.push({
      level: "warn",
      category: "visuals",
      message: `${at}: visual=video but no videoQuery. Stock footage search may be irrelevant.`,
      sceneIndex: index,
      suggestion: "Add videoQuery with portrait-oriented action words."
    });
  } else if ((visual === "ai" || visual === "aivideo") && !scene.imagePrompt) {
    issues.push({
      level: "fail",
      category: "visuals",
      message: `${at}: AI visual requires imagePrompt.`,
      sceneIndex: index
    });
  } else if (visual === "aivideo" && !scene.motionPrompt) {
    issues.push({
      level: "info",
      category: "visuals",
      message: `${at}: aivideo without motionPrompt; will use imagePrompt for animation direction.`,
      sceneIndex: index,
      suggestion: "Add motionPrompt describing what should move (e.g. 'waves rolling, slow aerial drift')."
    });
  } else if (visual === "blender") {
    const template = scene.blender?.template ?? (scene.kind === "map" ? "globe" : scene.kind === "line" ? "line3d" : "chart3d");
    if (!["chart3d", "globe", "line3d"].includes(template)) {
      issues.push({
        level: "fail",
        category: "blender",
        message: `${at}: blender.template must be chart3d, globe, or line3d.`,
        sceneIndex: index
      });
    }
    if (template !== "globe" && !scene.chartData?.length && !scene.data) {
      issues.push({
        level: "fail",
        category: "blender",
        message: `${at}: blender ${template} needs real chartData or data source.`,
        sceneIndex: index
      });
    }
    if (template === "globe" && !scene.map?.points?.length && !scene.map?.arrows?.length) {
      issues.push({
        level: "warn",
        category: "blender",
        message: `${at}: blender globe has no map points/arrows; will render bare spinning globe.`,
        sceneIndex: index
      });
    }
  }

  // 4. Structure: scene has required fields
  if (!scene.label) issues.push({ level: "fail", category: "structure", message: `${at}: Missing label.`, sceneIndex: index });
  if (!scene.headline) issues.push({ level: "fail", category: "structure", message: `${at}: Missing headline.`, sceneIndex: index });
  if (!scene.sourceLabel) issues.push({ level: "fail", category: "structure", message: `${at}: Missing sourceLabel.`, sceneIndex: index });
  if (!scene.narration) issues.push({ level: "fail", category: "structure", message: `${at}: Missing narration.`, sceneIndex: index });

  // 5. Person photo compliance (already in validator, but re-check)
  if (scene.person && ["ai", "aivideo", "blender", "video"].includes(visual)) {
    issues.push({
      level: "fail",
      category: "compliance",
      message: `${at}: Real person (${scene.person}) must use visual=photo, not ${visual}.`,
      sceneIndex: index,
      suggestion: 'Set visual: "photo" and add person/photoFile.'
    });
  }

  // 6. Transition: consecutive scenes shouldn't repeat same visual type
  if (prevScene && prevScene.visual === visual && visual !== "none") {
    issues.push({
      level: "info",
      category: "visuals",
      message: `${at}: Same visual type as previous scene (${visual}). Consider varying for visual interest.`,
      sceneIndex: index
    });
  }

  // 7. Scene duration sanity
  if (scene.durationInFrames) {
    const sec = scene.durationInFrames / 30;
    if (sec < 3) issues.push({ level: "warn", category: "pacing", message: `${at}: Very short (${sec.toFixed(1)} s). Minimum ~3 s for comprehension.`, sceneIndex: index });
    if (sec > 15) issues.push({ level: "warn", category: "pacing", message: `${at}: Long scene (${sec.toFixed(1)} s). Consider splitting.`, sceneIndex: index });
  }

  return issues;
}

/** Check episode-level editorial quality */
export function reviewEpisode(episode, opts = {}) {
  const issues = [];

  // Episode-level required fields
  if (!episode.title) issues.push({ level: "fail", category: "structure", message: "Missing title." });
  if (!episode.subtitle) issues.push({ level: "fail", category: "structure", message: "Missing subtitle." });
  if (!episode.accent) issues.push({ level: "fail", category: "structure", message: "Missing accent colour." });
  if (!episode.contentType) issues.push({ level: "warn", category: "structure", message: "Missing contentType (affects theme/tags)." });
  if (!episode.scenes?.length) issues.push({ level: "fail", category: "structure", message: "No scenes defined." });

  // Per-scene analysis
  let prevScene = null;
  for (const [i, scene] of (episode.scenes ?? []).entries()) {
    issues.push(...analyzeScene(scene, i, episode, prevScene));
    prevScene = scene;
  }

  // Episode pacing: total words vs target
  const totalWords = (episode.scenes ?? []).reduce((sum, s) => sum + (s.narration ?? "").split(/\s+/).filter(Boolean).length, 0);
  const estimatedSec = totalWords / WORDS_PER_SECOND / (episode.speed ?? 1);
  const target = episode.targetSeconds ?? 60;
  const hardMax = episode.maxSeconds ?? 180;

  if (estimatedSec > hardMax) {
    issues.push({ level: "fail", category: "pacing", message: `Estimated duration ${estimatedSec.toFixed(0)} s exceeds hard max ${hardMax} s.` });
  } else if (estimatedSec > 90) {
    issues.push({ level: "warn", category: "pacing", message: `Estimated ${estimatedSec.toFixed(0)} s exceeds Reels classic 90 s limit.` });
  } else if (estimatedSec > target) {
    issues.push({ level: "warn", category: "pacing", message: `Estimated ${estimatedSec.toFixed(0)} s exceeds ${target} s target.` });
  }

  // Hook check across first 2 scenes
  const firstNarration = episode.scenes?.[0]?.narration ?? "";
  const secondNarration = episode.scenes?.[1]?.narration ?? "";
  if (!firstNarration.includes("?") && !/^(What|Why|How|Did|Breaking|Just|This|When|In|Today)/i.test(firstNarration.trim())) {
    issues.push({ level: "warn", category: "hook", message: "First scene lacks a strong hook. Open with a question or the sharpest verified fact." });
  }

  // Music/sound checks
  if (episode.music === false) {
    issues.push({ level: "info", category: "music", message: "Music disabled; ensure voiceover carries energy." });
  } else if (!episode.music?.src && !episode.mixSrc) {
    issues.push({ level: "info", category: "music", message: "No custom music track; will use synthesized ambient bed." });
  }

  // Social block
  if (!episode.social) {
    issues.push({ level: "warn", category: "structure", message: "No social block; post.md will be auto-generated (weaker)." });
  }

  // Post-render specific checks
  if (opts.postRender) {
    if (!opts.videoPath) issues.push({ level: "fail", category: "structure", message: "postRender=true but videoPath not provided." });
    if (!opts.mixPath) issues.push({ level: "warn", category: "music", message: "postRender=true but mixPath not provided; cannot check loudness sync." });
  }

  // Summary
  const fails = issues.filter(i => i.level === "fail").length;
  const warns = issues.filter(i => i.level === "warn").length;
  const passed = fails === 0;

  return {
    passed,
    issues,
    summary: `${issues.length} issues (${fails} fail, ${warns} warn)${passed ? " — editorial review PASSED" : " — editorial review FAILED"}`
  };
}

/** Format review result for console/report */
export function formatReview(result) {
  const icon = { fail: "FAIL", warn: "WARN", info: "INFO" };
  const lines = [
    `=== Editorial Review ===`,
    `Result: ${result.passed ? "PASSED" : "FAILED"} — ${result.summary}`,
    ""
  ];
  for (const issue of result.issues) {
    const at = issue.sceneIndex !== undefined ? `Scene ${issue.sceneIndex + 1}: ` : "";
    lines.push(`[${icon[issue.level]}] ${at}${issue.message}`);
    if (issue.suggestion) lines.push(`    Suggestion: ${issue.suggestion}`);
  }
  return lines.join("\n");
}

/** Optional: LLM-assisted naturalness check (requires local model, e.g. Phi-3-mini or Gemma via transformers.js) */
export async function llmNaturalnessCheck(episode) {
  // Placeholder for future local LLM integration.
  // Could load a small model via @huggingface/transformers and score narration naturalness.
  // Returns empty for now to keep review fully offline/deterministic.
  return [];
}
