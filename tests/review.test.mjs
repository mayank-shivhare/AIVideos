import test from "node:test";
import assert from "node:assert/strict";
import { reviewEpisode } from "../scripts/lib/review.mjs";

const minimalEpisode = {
  title: "Test",
  subtitle: "Test subtitle",
  accent: "#FF0000",
  contentType: "facts",
  targetSeconds: 30,
  scenes: [
    {
      kind: "stat",
      label: "Test",
      headline: "Test headline",
      sourceLabel: "Test Source",
      narration: "What is this amazing fact? It is truly remarkable.",
      visual: "photo",
      photoQuery: "test photo",
      durationInFrames: 90
    },
    {
      kind: "chart",
      label: "Chart",
      headline: "Chart headline",
      sourceLabel: "Test Source",
      narration: "The chart shows interesting data.",
      visual: "photo",
      photoQuery: "chart image",
      durationInFrames: 90
    }
  ],
  social: { youtube: { title: "Test", description: "Test", hashtags: ["test"] } }
};

test("reviewEpisode passes with good episode", () => {
  const result = reviewEpisode(minimalEpisode);
  assert.equal(result.passed, true);
  assert.ok(result.issues.every(i => i.level !== "fail"));
});

test("reviewEpisode fails on missing hook", () => {
  const ep = JSON.parse(JSON.stringify(minimalEpisode));
  ep.scenes[0].narration = "A statement without a question hook starts here.";
  const result = reviewEpisode(ep);
  assert.equal(result.passed, false);
  assert.ok(result.issues.some(i => i.category === "hook" && i.level === "fail"));
});

test("reviewEpisode warns on missing visual", () => {
  const ep = JSON.parse(JSON.stringify(minimalEpisode));
  ep.scenes[0].visual = "none";
  delete ep.scenes[0].photoQuery;
  const result = reviewEpisode(ep);
  assert.ok(result.issues.some(i => i.category === "visuals" && i.level === "warn"));
});

test("reviewEpisode fails on person with AI visual", () => {
  const ep = JSON.parse(JSON.stringify(minimalEpisode));
  ep.scenes[0].person = "John Doe";
  ep.scenes[0].visual = "ai";
  const result = reviewEpisode(ep);
  assert.equal(result.passed, false);
  assert.ok(result.issues.some(i => i.category === "compliance" && i.level === "fail"));
});

test("reviewEpisode warns on long sentences", () => {
  const ep = JSON.parse(JSON.stringify(minimalEpisode));
  ep.scenes[0].narration = "This is a very long sentence that goes on and on without stopping and contains many words that should really be split into shorter sentences for better spoken delivery.";
  const result = reviewEpisode(ep);
  assert.ok(result.issues.some(i => i.category === "narration" && i.level === "warn" && i.message.includes("sentence length")));
});

test("reviewEpisode detects pacing issues", () => {
  const ep = JSON.parse(JSON.stringify(minimalEpisode));
  ep.scenes[0].durationInFrames = 30; // 1 second
  ep.scenes[0].narration = "This narration has many many many many many many many words for such a short scene duration";
  const result = reviewEpisode(ep);
  assert.ok(result.issues.some(i => i.category === "pacing" && i.level === "fail" && i.message.includes("dense")));
});

test("reviewEpisode validates blender template", () => {
  const ep = JSON.parse(JSON.stringify(minimalEpisode));
  ep.scenes[0].visual = "blender";
  ep.scenes[0].blender = { template: "invalid" };
  const result = reviewEpisode(ep);
  assert.equal(result.passed, false);
  assert.ok(result.issues.some(i => i.category === "blender" && i.level === "fail"));
});

test("reviewEpisode warns on missing social block", () => {
  const ep = JSON.parse(JSON.stringify(minimalEpisode));
  delete ep.social;
  const result = reviewEpisode(ep);
  assert.ok(result.issues.some(i => i.category === "structure" && i.level === "warn" && i.message.includes("social block")));
});
