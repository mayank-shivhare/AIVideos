import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import {
  exchangeThreadsCode,
  exchangeXCode,
  longLivedThreadsToken,
  refreshThreadsToken,
  threads,
  threadsAuthUrl,
  tiktok,
  x,
  xAuthUrl,
} from "../scripts/lib/publish.mjs";

const jsonRes = (body, ok = true, status = 200) => ({ ok, status, text: async () => JSON.stringify(body) });
const restore = (fn) => {
  const orig = globalThis.fetch;
  globalThis.fetch = fn;
  return () => { globalThis.fetch = orig; };
};
const saveEnv = (vals) => {
  const prev = {};
  for (const k of Object.keys(vals)) { prev[k] = process.env[k]; if (vals[k] === undefined) delete process.env[k]; else process.env[k] = vals[k]; }
  return () => { for (const k of Object.keys(vals)) { if (prev[k] === undefined) delete process.env[k]; else process.env[k] = prev[k]; } };
};
const tmpVideo = () => {
  const dir = mkdtempSync(path.join(tmpdir(), "pub-test-"));
  const f = path.join(dir, "clip.mp4");
  writeFileSync(f, Buffer.alloc(1024, 7));
  return f;
};
// Threads serves the video from PUBLIC_BASE_URL <repo-relative path>, so its test clip must
// live under the repo root (node_modules/.cache is git-ignored) or the outside-root guard fires.
const tmpRepoVideo = () => {
  const dir = mkdtempSync(path.join(import.meta.dirname, "..", "node_modules", ".cache", "pub-test-"));
  const f = path.join(dir, "clip.mp4");
  writeFileSync(f, Buffer.alloc(1024, 7));
  return f;
};
const post = {
  threads: { text: "hello threads" },
  tiktok: { caption: "hello tiktok #fyp" },
  x: { text: "hello x" },
};

test("threads: container -> poll FINISHED -> publish, with public video_url", async () => {
  const undoEnv = saveEnv({ THREADS_USER_ID: "u1", THREADS_TOKEN: "tok", PUBLIC_BASE_URL: "https://cdn.example.com/" });
  const seen = [];
  let statusCalls = 0;
  const undo = restore(async (url, init = {}) => {
    seen.push({ url: String(url), method: init.method ?? "GET", body: String(init.body ?? "") });
    const u = String(url);
    if (u.startsWith("https://cdn.example.com/")) return { ok: true, status: 206, text: async () => "" }; // PUBLIC_BASE_URL probe
    if (u.endsWith("/u1/threads")) return jsonRes({ id: "c1" });
    if (u.includes("/c1?fields=")) return jsonRes({ status: ++statusCalls < 2 ? "IN_PROGRESS" : "FINISHED" });
    if (u.endsWith("/u1/threads_publish")) return jsonRes({ id: "p1" });
    if (u.includes("/me?fields=username")) return jsonRes({ username: "me.handle" });
    throw new Error(`unexpected ${u}`);
  });
  try {
    tiktokSleepFast();
    const r = await threads.upload({ video: tmpRepoVideo(), post, aiUsed: true });
    assert.equal(r.id, "p1");
    assert.match(r.url, /@me\.handle\/post\/p1/);
    const create = seen.find((s) => s.url.endsWith("/u1/threads"));
    assert.match(create.body, /media_type=VIDEO/);
    assert.match(create.body, /video_url=https%3A%2F%2Fcdn\.example\.com%2F/);
    assert.match(create.body, /is_made_with_ai=true/);
  } finally { undo(); undoEnv(); }
});

test("threads: unreachable PUBLIC_BASE_URL fails fast, before creating a container", async () => {
  const undoEnv = saveEnv({ THREADS_USER_ID: "u1", THREADS_TOKEN: "tok", PUBLIC_BASE_URL: "https://cdn.example.com" });
  const seen = [];
  const undo = restore(async (url) => {
    seen.push(String(url));
    return { ok: false, status: 404, text: async () => "not found" };
  });
  try {
    await assert.rejects(threads.upload({ video: tmpRepoVideo(), post, aiUsed: false }), /PUBLIC_BASE_URL does not serve/);
    assert.ok(!seen.some((u) => u.endsWith("/u1/threads")), "no container should be created when the probe fails");
  } finally { undo(); undoEnv(); }
});

test("threads: a video outside the repo root is refused (PUBLIC_BASE_URL cannot serve it)", async () => {
  const undoEnv = saveEnv({ THREADS_USER_ID: "u1", THREADS_TOKEN: "tok", PUBLIC_BASE_URL: "https://cdn.example.com" });
  const undo = restore(async () => { throw new Error("fetch must not be called"); });
  try {
    await assert.rejects(threads.upload({ video: tmpVideo(), post, aiUsed: false }), /outside the repo root/);
  } finally { undo(); undoEnv(); }
});

test("threads auth helpers: dialog URL, code exchange, long-lived exchange, refresh", async () => {
  const dialog = new URL(threadsAuthUrl({ appId: "app1", redirectUri: "http://127.0.0.1:53684/callback", state: "s1" }));
  assert.equal(`${dialog.origin}${dialog.pathname}`, "https://www.threads.com/oauth/dialog");
  assert.equal(dialog.searchParams.get("client_id"), "app1");
  assert.match(dialog.searchParams.get("scope"), /threads_content_publish/);

  const seen = [];
  const undo = restore(async (url, init = {}) => {
    seen.push({ url: String(url), auth: init.headers?.authorization ?? "", body: String(init.body ?? "") });
    if (String(url).includes("/oauth/access_token")) return jsonRes({ access_token: "short", user_id: 42 });
    if (String(url).includes("/access_token?")) return jsonRes({ access_token: "long", expires_in: 5184000 });
    if (String(url).includes("/refresh_access_token?")) return jsonRes({ access_token: "long2", expires_in: 5184000 });
    throw new Error(`unexpected ${url}`);
  });
  try {
    const short = await exchangeThreadsCode({ appId: "app1", appSecret: "sec", code: "c1", redirectUri: "http://127.0.0.1:53684/callback" });
    assert.equal(short.user_id, 42);
    assert.match(seen[0].body, /grant_type=authorization_code/);
    assert.match(seen[0].body, /client_secret=sec/);
    const long = await longLivedThreadsToken({ appId: "app1", appSecret: "sec", shortToken: "short" });
    assert.equal(long.access_token, "long");
    assert.match(seen[1].url, /grant_type=th_exchange_token/);
    assert.match(seen[1].url, /access_token=short/);
    const refreshed = await refreshThreadsToken("long");
    assert.equal(refreshed.access_token, "long2");
    assert.match(seen[2].url, /grant_type=th_refresh_token/);
  } finally { undo(); }
});

test("x auth helpers: PKCE dialog URL and code exchange with Basic auth + verifier", async () => {
  const dialog = new URL(xAuthUrl({ clientId: "cid", redirectUri: "http://127.0.0.1:53685/callback", state: "s2", codeChallenge: "chal" }));
  assert.equal(`${dialog.origin}${dialog.pathname}`, "https://x.com/i/oauth2/authorize");
  assert.equal(dialog.searchParams.get("code_challenge_method"), "S256");
  assert.match(dialog.searchParams.get("scope"), /offline\.access/);

  const seen = [];
  const undo = restore(async (url, init = {}) => {
    seen.push({ url: String(url), auth: init.headers?.authorization ?? "", body: String(init.body ?? "") });
    return jsonRes({ access_token: "xa", refresh_token: "xr", expires_in: 7200, scope: "tweet.write" });
  });
  try {
    const tok = await exchangeXCode({ clientId: "cid", clientSecret: "csec", code: "xc", codeVerifier: "verifier", redirectUri: "http://127.0.0.1:53685/callback" });
    assert.equal(tok.refresh_token, "xr");
    assert.equal(seen[0].auth, `Basic ${Buffer.from("cid:csec").toString("base64")}`);
    assert.match(seen[0].body, /grant_type=authorization_code/);
    assert.match(seen[0].body, /code_verifier=verifier/);
  } finally { undo(); }
});

test("threads: missing PUBLIC_BASE_URL blocks upload", () => {
  const undoEnv = saveEnv({ THREADS_USER_ID: "u1", THREADS_TOKEN: "tok", PUBLIC_BASE_URL: undefined });
  try { assert.deepEqual(threads.missing(), ["PUBLIC_BASE_URL"]); } finally { undoEnv(); }
});

test("tiktok: unaudited app posts SELF_ONLY, uploads chunks, polls to complete", async () => {
  const undoEnv = saveEnv({ TIKTOK_ACCESS_TOKEN: "tt-tok", TIKTOK_REFRESH_TOKEN: undefined, TIKTOK_AUDITED: undefined });
  const seen = [];
  const undo = restore(async (url, init = {}) => {
    seen.push({ url: String(url), method: init.method ?? "GET", body: init.body ? String(init.body).slice(0, 400) : "", range: init.headers?.["content-range"] });
    const u = String(url);
    if (u.includes("creator_info/query")) return jsonRes({ data: { creator_nickname: "me", privacy_level_options: ["PUBLIC_TO_EVERYONE", "SELF_ONLY"] }, error: { code: "ok" } });
    if (u.includes("publish/video/init")) return jsonRes({ data: { publish_id: "pub1", upload_url: "https://upload.example/x" }, error: { code: "ok" } });
    if (u === "https://upload.example/x") return { ok: true, status: 206, text: async () => "" };
    if (u.includes("status/fetch")) return jsonRes({ data: { status: "PUBLISH_COMPLETE" }, error: { code: "ok" } });
    throw new Error(`unexpected ${u}`);
  });
  try {
    const r = await tiktok.upload({ video: tmpVideo(), post, privacy: "public", aiUsed: true });
    assert.equal(r.id, "pub1");
    const init = seen.find((s) => s.url.includes("publish/video/init"));
    assert.match(init.body, /"privacy_level":"SELF_ONLY"/);
    assert.match(init.body, /"title":"hello tiktok #fyp"/);
    assert.ok(seen.some((s) => s.range === "bytes 0-1023/1024"));
    assert.ok(r.notes.some((n) => /unaudited/.test(n)));
    assert.ok(r.notes.some((n) => /AI-generated/.test(n)));
  } finally { undo(); undoEnv(); }
});

test("x: chunked media upload then POST /2/tweets with media id", async () => {
  const undoEnv = saveEnv({ X_ACCESS_TOKEN: "x-tok", X_REFRESH_TOKEN: undefined });
  const seen = [];
  const undo = restore(async (url, init = {}) => {
    seen.push({ url: String(url), method: init.method ?? "GET", body: init.body ? String(init.body).slice(0, 300) : "" });
    const u = String(url);
    if (u.endsWith("/2/media/upload/initialize")) return jsonRes({ data: { media_id: "m1" } });
    if (u.includes("/media/upload/m1/append")) return jsonRes({});
    if (u.includes("/media/upload/m1/finalize")) return jsonRes({ data: { media_id: "m1" } });
    if (u.includes("/2/media/upload?media_id=")) return jsonRes({ data: { media_id: "m1", processing_info: { state: "succeeded" } } });
    if (u.endsWith("/2/tweets")) return jsonRes({ data: { id: "t1" } });
    throw new Error(`unexpected ${u}`);
  });
  try {
    const r = await x.upload({ video: tmpVideo(), post, aiUsed: true });
    assert.equal(r.id, "t1");
    assert.equal(r.url, "https://x.com/i/status/t1");
    const tweet = seen.find((s) => s.url.endsWith("/2/tweets"));
    assert.match(tweet.body, /"media_ids":\["m1"\]/);
    assert.match(tweet.body, /"made_with_ai":true/);
    assert.match(tweet.body, /hello x/);
  } finally { undo(); undoEnv(); }
});

// Polling loops sleep 5 s per iteration; tests use 1-iteration polls, so keep real time (~5-10 s total).
function tiktokSleepFast() {}
