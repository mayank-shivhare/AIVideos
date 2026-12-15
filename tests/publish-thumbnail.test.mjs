import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { youtube } from "../scripts/lib/publish.mjs";

const jsonRes = (body, ok = true) => ({ ok, text: async () => JSON.stringify(body) });
const restore = (fn) => {
  const orig = globalThis.fetch;
  globalThis.fetch = fn;
  return () => { globalThis.fetch = orig; };
};

test("waitForProcessing polls until succeeded", async () => {
  const statuses = ["processing", "processing", "succeeded"];
  let calls = 0;
  const undo = restore(async (url) => {
    calls++;
    assert.match(String(url), /part=processingDetails/);
    return jsonRes({ items: [{ processingDetails: { processingStatus: statuses.shift() } }] });
  });
  try {
    const status = await youtube.waitForProcessing("tok", "vid1", { timeoutMs: 5000, pollMs: 1 });
    assert.equal(status, "succeeded");
    assert.equal(calls, 3);
  } finally { undo(); }
});

test("waitForProcessing times out while still processing", async () => {
  const undo = restore(async () => jsonRes({ items: [{ processingDetails: { processingStatus: "processing" } }] }));
  try {
    const status = await youtube.waitForProcessing("tok", "vid1", { timeoutMs: 5, pollMs: 1 });
    assert.equal(status, "timeout");
  } finally { undo(); }
});

test("setThumbnail uploads the file and confirms shortsAspectRatio", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "thumb-test-"));
  const thumb = path.join(dir, "cover.png");
  writeFileSync(thumb, Buffer.from([0x89, 0x50, 0x4e, 0x47]));
  const seen = [];
  const undo = restore(async (url, init = {}) => {
    seen.push({ url: String(url), method: init.method ?? "GET" });
    if (String(url).includes("thumbnails/set")) return jsonRes({ kind: "youtube#thumbnailSetResponse", items: [] });
    return jsonRes({ items: [{ snippet: { thumbnails: { shortsAspectRatio: { url: "https://i.ytimg.example/cover.jpg" } } } }] });
  });
  try {
    const notes = await youtube.setThumbnail("tok", "vid1", thumb, { verifyAttempts: 1 });
    assert.deepEqual(notes, ["custom Shorts thumbnail applied"]);
    assert.ok(seen[0].url.includes("thumbnails/set?videoId=vid1"));
    assert.equal(seen[0].method, "POST");
  } finally { undo(); }
});

test("setThumbnail reports when the Shorts variant is not confirmed", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "thumb-test-"));
  const thumb = path.join(dir, "cover.png");
  writeFileSync(thumb, Buffer.from([0x89, 0x50, 0x4e, 0x47]));
  const undo = restore(async (url) =>
    String(url).includes("thumbnails/set")
      ? jsonRes({ kind: "youtube#thumbnailSetResponse", items: [] })
      : jsonRes({ items: [{ snippet: { thumbnails: { high: { url: "https://i.ytimg.example/x.jpg" } } } }] }));
  try {
    const notes = await youtube.setThumbnail("tok", "vid1", thumb, { verifyAttempts: 1 });
    assert.match(notes[0], /not confirmed/);
  } finally { undo(); }
});
