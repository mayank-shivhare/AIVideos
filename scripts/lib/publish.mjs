// Free, official-API uploaders (no extra dependencies).
//   YouTube Data API v3 (Shorts), Facebook Page Reels + Instagram Reels + Threads (Meta Graph API),
//   TikTok Content Posting API (Direct Post), X API v2 (pay-per-use, ~$0.015/post; see README).
// A browser login alone grants none of these: each platform needs its own developer token in .env.
// Credentials come from environment variables or from AIVideos/.env (git-ignored). See README "Publishing".
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import http from "node:http";
import path from "node:path";
import { root } from "./media.mjs";

export const secretsDir = path.join(root, ".secrets");

/** Loads KEY=VALUE lines from .env into process.env (existing variables win). */
export const loadEnv = () => {
  const f = path.join(root, ".env");
  if (!existsSync(f)) return;
  for (const line of readFileSync(f, "utf8").split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
    if (m && !(m[1] in process.env)) process.env[m[1]] = m[2].replace(/^["']|["']$/g, "");
  }
};

const need = (...names) => names.filter((n) => !process.env[n]);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const GRAPH = "https://graph.facebook.com/v21.0";

const json = async (res, what) => {
  const text = await res.text();
  let body;
  try {
    body = JSON.parse(text);
  } catch {
    body = { raw: text };
  }
  if (!res.ok || body.error) throw new Error(`${what}: HTTP ${res.status} ${JSON.stringify(body.error ?? body).slice(0, 400)}`);
  return body;
};

// ---------------------------------------------------------------- YouTube
export const youtube = {
  name: "youtube",
  missing: () => {
    const m = need("YOUTUBE_CLIENT_ID", "YOUTUBE_CLIENT_SECRET");
    if (!process.env.YOUTUBE_REFRESH_TOKEN && !existsSync(path.join(secretsDir, "youtube.json"))) m.push("YOUTUBE_REFRESH_TOKEN (run npm run auth:youtube)");
    return m;
  },
  /** Polls processingDetails until the video finished processing. Resolves "succeeded" | "failed" | "timeout" | "error". */
  async waitForProcessing(token, id, { timeoutMs = 600_000, pollMs = 15_000 } = {}) {
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      try {
        const res = await fetch(`https://www.googleapis.com/youtube/v3/videos?part=processingDetails&id=${id}`, {
          headers: { authorization: `Bearer ${token}` },
        });
        const body = await json(res, "YouTube processing status");
        const status = body.items?.[0]?.processingDetails?.processingStatus;
        if (status === "succeeded") return "succeeded";
        if (status === "failed") return "failed";
      } catch {
        return "error"; // e.g. token lacks read scope: caller still tries the thumbnail (best effort)
      }
      if (Date.now() + pollMs > deadline) return "timeout";
      await sleep(pollMs);
    }
  },
  /** Sets a custom thumbnail and verifies YouTube kept the 9:16 Shorts variant. Returns notes; never throws for the verify step. */
  async setThumbnail(token, id, thumb, { verifyAttempts = 6, verifyDelayMs = 5000 } = {}) {
    const notes = [];
    const t = await fetch(`https://www.googleapis.com/upload/youtube/v3/thumbnails/set?videoId=${id}`, {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "image/png" },
      body: await readFile(thumb),
    });
    await json(t, "YouTube thumbnail");
    let lastError = null;
    for (let attempt = 0; attempt < verifyAttempts; attempt++) {
      try {
        const res = await fetch(`https://www.googleapis.com/youtube/v3/videos?part=snippet&id=${id}`, {
          headers: { authorization: `Bearer ${token}` },
        });
        const body = await json(res, "YouTube thumbnail verify");
        if (body.items?.[0]?.snippet?.thumbnails?.shortsAspectRatio?.url) {
          notes.push("custom Shorts thumbnail applied");
          return notes;
        }
      } catch (e) {
        lastError = e;
      }
      if (attempt + 1 < verifyAttempts) await sleep(verifyDelayMs);
    }
    if (lastError) notes.push(`thumbnail set; verification unavailable (${lastError.message.slice(0, 120)})`);
    else notes.push("thumbnail set but Shorts variant (shortsAspectRatio) not confirmed yet; YouTube may still be propagating");
    return notes;
  },
  /** True when YouTube has a 9:16 Shorts variant for the video's thumbnail. */
  async checkThumbnail(token, id) {
    const res = await fetch(`https://www.googleapis.com/youtube/v3/videos?part=snippet&id=${id}`, {
      headers: { authorization: `Bearer ${token}` },
    });
    const body = await json(res, "YouTube thumbnail verify");
    return Boolean(body.items?.[0]?.snippet?.thumbnails?.shortsAspectRatio?.url);
  },
  async accessToken() {
    let refresh = process.env.YOUTUBE_REFRESH_TOKEN;
    if (!refresh) refresh = JSON.parse(await readFile(path.join(secretsDir, "youtube.json"), "utf8")).refresh_token;
    const res = await fetch("https://oauth2.googleapis.com/token", {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        client_id: process.env.YOUTUBE_CLIENT_ID,
        client_secret: process.env.YOUTUBE_CLIENT_SECRET,
        refresh_token: refresh,
        grant_type: "refresh_token",
      }),
    });
    return (await json(res, "YouTube token refresh")).access_token;
  },
  async upload({ video, thumb, post, privacy, publishAt, aiUsed, comment }) {
    const token = await this.accessToken();
    const buf = await readFile(video);
    const hasSchedule = Boolean(publishAt);
    const meta = {
      snippet: {
        title: post.youtube.title,
        description: post.youtube.description,
        tags: post.youtube.tags,
        categoryId: process.env.YOUTUBE_CATEGORY_ID ?? "25", // 25 = News & Politics
      },
      status: {
        privacyStatus: hasSchedule ? "private" : privacy,
        ...(hasSchedule ? { publishAt: new Date(publishAt).toISOString() } : {}),
        selfDeclaredMadeForKids: false,
        containsSyntheticMedia: Boolean(aiUsed),
      },
    };
    const init = await fetch("https://www.googleapis.com/upload/youtube/v3/videos?uploadType=resumable&part=snippet,status", {
      method: "POST",
      headers: {
        authorization: `Bearer ${token}`,
        "content-type": "application/json; charset=UTF-8",
        "x-upload-content-type": "video/mp4",
        "x-upload-content-length": String(buf.length),
      },
      body: JSON.stringify(meta),
    });
    if (!init.ok) throw new Error(`YouTube upload init: HTTP ${init.status} ${(await init.text()).slice(0, 400)}`);
    const location = init.headers.get("location");
    const put = await fetch(location, { method: "PUT", headers: { "content-type": "video/mp4", "content-length": String(buf.length) }, body: buf });
    const video_ = await json(put, "YouTube upload");
    const id = video_.id;
    const notes = [];
    if (thumb && existsSync(thumb)) {
      try {
        // YouTube only applies a Short's custom thumbnail after processing succeeds (Nov 2026 API change);
        // setting it right after upload is accepted but silently dropped, leaving an auto-picked video frame.
        const status = await this.waitForProcessing(token, id);
        if (status === "succeeded" || status === "error") notes.push(...(await this.setThumbnail(token, id, thumb)));
        else notes.push(`thumbnail skipped: video processing ${status}`);
      } catch (e) {
        notes.push(`thumbnail skipped (${e.message.slice(0, 120)})`);
      }
    }
    if (comment && !hasSchedule && privacy === "public") {
      try {
        const c = await fetch("https://www.googleapis.com/youtube/v3/commentThreads?part=snippet", {
          method: "POST",
          headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
          body: JSON.stringify({ snippet: { videoId: id, topLevelComment: { snippet: { textOriginal: comment } } } }),
        });
        await json(c, "YouTube comment");
        notes.push("comment posted (pin it manually in Studio; the API cannot pin)");
      } catch (e) {
        notes.push(`comment skipped (${e.message.slice(0, 120)})`);
      }
    }
    if (video_.status?.privacyStatus === "private" && privacy !== "private" && !hasSchedule)
      notes.push("YouTube kept the video private: API projects that are not audited upload as private. Switch it to public in Studio, or request the audit.");
    return { id, url: `https://www.youtube.com/shorts/${id}`, notes };
  },
};

// ---------------------------------------------------------------- Facebook Page Reels
export const facebook = {
  name: "facebook",
  missing: () => need("FACEBOOK_PAGE_ID", "FACEBOOK_PAGE_TOKEN"),
  async upload({ video, post, comment }) {
    const page = process.env.FACEBOOK_PAGE_ID;
    const token = process.env.FACEBOOK_PAGE_TOKEN;
    const buf = await readFile(video);
    const start = await json(
      await fetch(`${GRAPH}/${page}/video_reels`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ upload_phase: "start", access_token: token }),
      }),
      "Facebook reel start",
    );
    const up = await fetch(start.upload_url, {
      method: "POST",
      headers: { authorization: `OAuth ${token}`, offset: "0", file_size: String(buf.length) },
      body: buf,
    });
    await json(up, "Facebook reel upload");
    const fin = await json(
      await fetch(`${GRAPH}/${page}/video_reels`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          upload_phase: "finish",
          video_id: start.video_id,
          video_state: "PUBLISHED",
          description: post.facebook.caption,
          access_token: token,
        }),
      }),
      "Facebook reel publish",
    );
    const notes = [];
    if (comment) {
      try {
        await sleep(5000);
        await json(
          await fetch(`${GRAPH}/${start.video_id}/comments`, {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ message: comment, access_token: token }),
          }),
          "Facebook comment",
        );
      } catch (e) {
        notes.push(`comment skipped (${e.message.slice(0, 120)})`);
      }
    }
    return { id: start.video_id, url: `https://www.facebook.com/reel/${start.video_id}`, notes, success: fin.success };
  },
};

// ---------------------------------------------------------------- Instagram Reels
export const instagram = {
  name: "instagram",
  missing: () => need("INSTAGRAM_USER_ID", "INSTAGRAM_TOKEN"),
  async upload({ video, post, comment }) {
    const ig = process.env.INSTAGRAM_USER_ID;
    const token = process.env.INSTAGRAM_TOKEN;
    const buf = await readFile(video);
    const created = await json(
      await fetch(`${GRAPH}/${ig}/media`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          media_type: "REELS",
          upload_type: "resumable",
          caption: post.instagram.caption,
          share_to_feed: true,
          video_cover_timestamp_ms: 0,
          access_token: token,
        }),
      }),
      "Instagram container",
    );
    const up = await fetch(created.uri ?? `https://rupload.facebook.com/ig-api-upload/v21.0/${created.id}`, {
      method: "POST",
      headers: { authorization: `OAuth ${token}`, offset: "0", file_size: String(buf.length) },
      body: buf,
    });
    await json(up, "Instagram upload");
    // Poll until Instagram finished processing (up to ~5 min).
    let status = "IN_PROGRESS";
    for (let i = 0; i < 60 && status !== "FINISHED"; i++) {
      await sleep(5000);
      const s = await json(await fetch(`${GRAPH}/${created.id}?fields=status_code,status&access_token=${token}`), "Instagram status");
      status = s.status_code;
      if (status === "ERROR" || status === "EXPIRED") throw new Error(`Instagram processing failed: ${s.status}`);
    }
    if (status !== "FINISHED") throw new Error("Instagram processing timed out");
    const pub = await json(
      await fetch(`${GRAPH}/${ig}/media_publish`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ creation_id: created.id, access_token: token }),
      }),
      "Instagram publish",
    );
    const notes = [];
    if (comment) {
      try {
        await json(
          await fetch(`${GRAPH}/${pub.id}/comments`, {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ message: comment, access_token: token }),
          }),
          "Instagram comment",
        );
      } catch (e) {
        notes.push(`comment skipped (${e.message.slice(0, 120)})`);
      }
    }
    let url = "https://www.instagram.com/";
    try {
      const p = await json(await fetch(`${GRAPH}/${pub.id}?fields=permalink&access_token=${token}`), "Instagram permalink");
      url = p.permalink ?? url;
    } catch {}
    return { id: pub.id, url, notes };
  },
};

// ---------------------------------------------------------------- Threads (Meta)
// Threads has no byte-upload endpoint: Meta downloads the video from a PUBLIC URL, and polls a
// container until FINISHED, then publishes it. PUBLIC_BASE_URL must serve this repo's episodes/
// folder over HTTPS at publish time (static host, tunnel, ...); the video path under the repo root
// is appended to it. Token = long-lived Threads token (threads_basic + threads_content_publish),
// ~60 days; refresh per README before it expires.
export const threads = {
  name: "threads",
  missing: () => need("THREADS_USER_ID", "THREADS_TOKEN", "PUBLIC_BASE_URL"),
  async upload({ video, post, aiUsed }) {
    const user = process.env.THREADS_USER_ID;
    const token = process.env.THREADS_TOKEN;
    const base = process.env.PUBLIC_BASE_URL.replace(/\/+$/, "");
    const rel = path.relative(root, path.resolve(video)).split(path.sep).join("/");
    if (rel.startsWith("../")) throw new Error(`Threads: ${video} is outside the repo root, so PUBLIC_BASE_URL cannot serve it; render under episodes/ first`);
    const videoUrl = `${base}/${rel}`;
    // Fail fast: Meta downloads the video from this URL, so an unreachable PUBLIC_BASE_URL would
    // otherwise only surface after the ~7 min container poll. A 1-byte range GET proves reachability.
    try {
      const probe = await fetch(videoUrl, { headers: { range: "bytes=0-0" }, signal: AbortSignal.timeout(15_000) });
      probe.body?.cancel().catch(() => {});
      if (probe.status !== 200 && probe.status !== 206)
        throw new Error(`Threads: PUBLIC_BASE_URL does not serve the video (HTTP ${probe.status} for ${videoUrl}); serve episodes/ over HTTPS and retry`);
    } catch (e) {
      if (e.message.startsWith("Threads:")) throw e;
      throw new Error(`Threads: cannot reach ${videoUrl} (${e.cause?.code ?? e.message}); PUBLIC_BASE_URL must serve episodes/ over HTTPS at publish time`);
    }
    const text = String(post.threads?.text ?? post.x?.text ?? "").slice(0, 500);
    const container = await json(
      await fetch(`https://graph.threads.com/v1.0/${user}/threads`, {
        method: "POST",
        headers: { authorization: `Bearer ${token}`, "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          media_type: "VIDEO",
          video_url: videoUrl,
          text,
          ...(aiUsed ? { is_made_with_ai: "true" } : {}),
        }),
      }),
      "Threads container",
    );
    let status = "IN_PROGRESS";
    for (let i = 0; i < 90 && status !== "FINISHED"; i++) {
      await sleep(5000);
      const s = await json(
        await fetch(`https://graph.threads.com/v1.0/${container.id}?fields=status,error_message`, {
          headers: { authorization: `Bearer ${token}` },
        }),
        "Threads container status",
      );
      status = s.status;
      if (status === "ERROR" || status === "EXPIRED") throw new Error(`Threads processing failed: ${s.error_message ?? status} (video_url was ${videoUrl})`);
    }
    if (status !== "FINISHED") throw new Error("Threads processing timed out");
    const pub = await json(
      await fetch(`https://graph.threads.com/v1.0/${user}/threads_publish`, {
        method: "POST",
        headers: { authorization: `Bearer ${token}`, "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ creation_id: container.id }),
      }),
      "Threads publish",
    );
    let url = `https://www.threads.net/t/${pub.id}`;
    try {
      const me = await json(await fetch(`https://graph.threads.com/v1.0/me?fields=username`, { headers: { authorization: `Bearer ${token}` } }), "Threads profile");
      if (me.username) url = `https://www.threads.net/@${me.username}/post/${pub.id}`;
    } catch {}
    return { id: pub.id, url, notes: [`Meta downloaded the video from ${videoUrl}`] };
  },
};

// ---------------------------------------------------------------- TikTok (Content Posting API, Direct Post)
// Flow: query creator info -> init FILE_UPLOAD -> PUT size/chunk_size chunks -> poll publish status.
// Unaudited apps (the default for a new developer app) can only post SELF_ONLY to a PRIVATE account,
// max 5 users/day; passing TikTok's audit lifts that. Set TIKTOK_AUDITED=true only after the audit.
// Access tokens live 24 h: if a refresh token + client key/secret are configured, it is refreshed
// (and written back to .env) before posting. User tokens come from the Login Kit OAuth flow (README).
// TikTok always returns { data, error: { code, message } } with code "ok" on success, so the
// shared json() helper (which throws on any .error) cannot be used for TikTok responses.
const ttJson = async (res, what) => {
  const text = await res.text();
  let body;
  try { body = JSON.parse(text); } catch { body = { raw: text }; }
  const err = body.error;
  const bad = !res.ok || (err && err.code && err.code !== "ok");
  if (bad) throw new Error(`${what}: HTTP ${res.status} ${JSON.stringify(err ?? body).slice(0, 400)}`);
  return body;
};
export const persistEnv = (key, value) => {
  const f = path.join(root, ".env");
  if (!existsSync(f)) return;
  const lines = readFileSync(f, "utf8").split(/\r?\n/);
  const i = lines.findIndex((l) => l.startsWith(`${key}=`));
  if (i >= 0) lines[i] = `${key}=${value}`;
  else lines.push(`${key}=${value}`);
  // Best effort only; the in-process env already carries the new value for this run.
  try { writeFileSync(f, lines.join("\n"), "utf8"); } catch {}
};
export const tiktok = {
  name: "tiktok",
  missing: () => need("TIKTOK_ACCESS_TOKEN"),
  async accessToken() {
    if (process.env.TIKTOK_REFRESH_TOKEN && process.env.TIKTOK_CLIENT_KEY && process.env.TIKTOK_CLIENT_SECRET) {
      const r = await fetch("https://open.tiktokapis.com/v2/oauth/token/", {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          client_key: process.env.TIKTOK_CLIENT_KEY,
          client_secret: process.env.TIKTOK_CLIENT_SECRET,
          grant_type: "refresh_token",
          refresh_token: process.env.TIKTOK_REFRESH_TOKEN,
        }),
      });
      const body = await ttJson(r, "TikTok token refresh");
      process.env.TIKTOK_ACCESS_TOKEN = body.access_token;
      if (body.refresh_token) { process.env.TIKTOK_REFRESH_TOKEN = body.refresh_token; persistEnv("TIKTOK_REFRESH_TOKEN", body.refresh_token); }
      persistEnv("TIKTOK_ACCESS_TOKEN", body.access_token);
    }
    return process.env.TIKTOK_ACCESS_TOKEN;
  },
  async upload({ video, post, privacy, aiUsed }) {
    const token = await this.accessToken();
    const headers = { authorization: `Bearer ${token}`, "content-type": "application/json; charset=UTF-8" };
    const notes = [];
    let privacyLevel = "SELF_ONLY";
    try {
      const ci = await ttJson(
        await fetch("https://open.tiktokapis.com/v2/post/publish/creator_info/query/", { method: "POST", headers, body: "{}" }),
        "TikTok creator info",
      );
      const d = ci.data ?? {};
      const opts = d.privacy_level_options ?? [];
      if (process.env.TIKTOK_AUDITED === "true" && opts.includes("PUBLIC_TO_EVERYONE") && privacy === "public") privacyLevel = "PUBLIC_TO_EVERYONE";
      else if (opts.length && !opts.includes("SELF_ONLY")) throw new Error(`TikTok creator cannot post privately (options: ${opts.join(", ")}); posting anyway as SELF_ONLY`);
      if (d.creator_nickname) notes.push(`posting to @${d.creator_nickname}`);
    } catch (e) {
      notes.push(`creator info unavailable (${e.message.slice(0, 120)})`);
    }
    if (privacyLevel === "SELF_ONLY")
      notes.push("unaudited TikTok app: video is private (SELF_ONLY) and the account must be private; make the account public and flip the video to Everyone in TikTok to publish it, or pass TikTok's audit");
    if (aiUsed) notes.push("AI-generated content: turn on TikTok's AI label on the posted video (the API has no field for it)");
    const buf = await readFile(video);
    const chunkSize = Math.min(10 * 1024 * 1024, buf.length);
    const init = await ttJson(
      await fetch("https://open.tiktokapis.com/v2/post/publish/video/init/", {
        method: "POST",
        headers,
        body: JSON.stringify({
          post_info: {
            title: String(post.tiktok?.caption ?? "").slice(0, 2200),
            privacy_level: privacyLevel,
            disable_duet: true,
            disable_comment: false,
            disable_stitch: true,
            video_cover_timestamp_ms: 1000,
          },
          source_info: {
            source: "FILE_UPLOAD",
            video_size: buf.length,
            chunk_size: chunkSize,
            total_chunk_count: Math.ceil(buf.length / chunkSize),
          },
        }),
      }),
      "TikTok init",
    );
    const uploadUrl = init.data?.upload_url;
    const publishId = init.data?.publish_id;
    if (!uploadUrl || !publishId) throw new Error(`TikTok init: unexpected response ${JSON.stringify(init.data ?? init).slice(0, 300)}`);
    for (let off = 0, i = 0; off < buf.length; i++) {
      const end = Math.min(off + chunkSize, buf.length);
      const r = await fetch(uploadUrl, {
        method: "PUT",
        headers: { "content-type": "video/mp4", "content-length": String(end - off), "content-range": `bytes ${off}-${end - 1}/${buf.length}` },
        body: buf.subarray(off, end),
      });
      if (!r.ok) throw new Error(`TikTok chunk ${i + 1}: HTTP ${r.status} ${(await r.text()).slice(0, 300)}`);
      off = end;
    }
    let status = "PROCESSING_UPLOAD";
    for (let i = 0; i < 60 && status !== "PUBLISH_COMPLETE"; i++) {
      await sleep(5000);
      const s = await ttJson(
        await fetch("https://open.tiktokapis.com/v2/post/publish/status/fetch/", { method: "POST", headers, body: JSON.stringify({ publish_id: publishId }) }),
        "TikTok publish status",
      );
      status = s.data?.status ?? status;
      if (status === "FAILED") throw new Error(`TikTok publish failed: ${s.data?.fail_reason ?? "unknown"}`);
    }
    return { id: publishId, url: `https://www.tiktok.com/ (publish_id ${publishId})`, notes };
  },
};

// ---------------------------------------------------------------- X (API v2, pay-per-use)
// Chunked media upload (initialize -> append -> finalize -> poll) then POST /2/tweets.
// Costs $0.015 per post ($0.20 if the text contains a URL) from prepaid developer credits; a
// browser login does not provide the OAuth 2.0 user token this needs. With X_REFRESH_TOKEN +
// X_CLIENT_ID/SECRET configured, the 2 h user token is refreshed (and written back to .env).
export const x = {
  name: "x",
  missing: () => need("X_ACCESS_TOKEN"),
  async accessToken() {
    if (process.env.X_REFRESH_TOKEN && process.env.X_CLIENT_ID && process.env.X_CLIENT_SECRET) {
      const basic = Buffer.from(`${process.env.X_CLIENT_ID}:${process.env.X_CLIENT_SECRET}`).toString("base64");
      const r = await fetch("https://api.x.com/2/oauth2/token", {
        method: "POST",
        headers: { authorization: `Basic ${basic}`, "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ grant_type: "refresh_token", refresh_token: process.env.X_REFRESH_TOKEN }),
      });
      const body = await json(r, "X token refresh");
      process.env.X_ACCESS_TOKEN = body.access_token;
      if (body.refresh_token) { process.env.X_REFRESH_TOKEN = body.refresh_token; persistEnv("X_REFRESH_TOKEN", body.refresh_token); }
      persistEnv("X_ACCESS_TOKEN", body.access_token);
    }
    return process.env.X_ACCESS_TOKEN;
  },
  async upload({ video, post, aiUsed }) {
    const token = await this.accessToken();
    const auth = { authorization: `Bearer ${token}` };
    const buf = await readFile(video);
    const init = await json(
      await fetch("https://api.x.com/2/media/upload/initialize", {
        method: "POST",
        headers: { ...auth, "content-type": "application/json" },
        body: JSON.stringify({ media_type: "video/mp4", total_bytes: buf.length, media_category: "tweet_video" }),
      }),
      "X media init",
    );
    const mediaId = init.data?.media_id;
    if (!mediaId) throw new Error(`X media init: unexpected response ${JSON.stringify(init).slice(0, 300)}`);
    const CHUNK = 5 * 1024 * 1024;
    for (let off = 0, i = 0; off < buf.length; i++, off += CHUNK) {
      const form = new FormData();
      form.append("segment_index", String(i));
      form.append("media", new Blob([buf.subarray(off, Math.min(off + CHUNK, buf.length))], { type: "video/mp4" }));
      const r = await fetch(`https://api.x.com/2/media/upload/${mediaId}/append`, { method: "POST", headers: auth, body: form });
      if (!r.ok) throw new Error(`X media append ${i + 1}: HTTP ${r.status} ${(await r.text()).slice(0, 300)}`);
    }
    await json(
      await fetch(`https://api.x.com/2/media/upload/${mediaId}/finalize`, { method: "POST", headers: auth }),
      "X media finalize",
    );
    for (let i = 0; i < 60; i++) {
      const s = await json(await fetch(`https://api.x.com/2/media/upload?media_id=${mediaId}&command=STATUS`, { headers: auth }), "X media status");
      const info = s.data?.processing_info;
      if (!info || info.state === "succeeded") break;
      if (info.state === "failed") throw new Error(`X media processing failed: ${info.error?.message ?? "unknown"}`);
      if (i === 59) throw new Error("X media processing timed out");
      await sleep(5000);
    }
    const text = String(post.x?.text ?? "").slice(0, 280);
    const created = await json(
      await fetch("https://api.x.com/2/tweets", {
        method: "POST",
        headers: { ...auth, "content-type": "application/json" },
        body: JSON.stringify({ text, media: { media_ids: [String(mediaId)] }, ...(aiUsed ? { made_with_ai: true } : {}) }),
      }),
      "X post",
    );
    const id = created.data?.id;
    if (!id) throw new Error(`X post: unexpected response ${JSON.stringify(created).slice(0, 300)}`);
    return { id, url: `https://x.com/i/status/${id}`, notes: ["X API is pay-per-use ($0.015 per post, $0.20 with a URL)"] };
  },
};

export const platforms = { youtube, instagram, facebook, threads, tiktok, x };

// ---------------------------------------------------------------- OAuth helpers (auth:threads / auth:x)
// One-time browser logins shared by the auth scripts. Threads needs its own OAuth flow (Meta
// System User tokens do not work there); X uses OAuth 2.0 + PKCE. Both persist tokens to .env
// via persistEnv so `npm run publish` only ever reads .env.

/** Opens `url` in the browser and resolves with the `code` query param of the localhost redirect. */
export const receiveOAuthCode = ({ port, url, state = null, label = "OAuth", timeoutMs = 300_000 }) =>
  new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      server.close();
      reject(new Error(`${label}: timed out waiting for the browser login; run the auth command again`));
    }, timeoutMs);
    const server = http.createServer((req, res) => {
      const q = new URL(req.url, `http://127.0.0.1:${port}`).searchParams;
      res.end(q.get("code") ? "Done. You can close this tab and return to the terminal." : `Error: ${q.get("error") ?? "no code returned"}`);
      clearTimeout(timer);
      server.close();
      if (state && q.get("state") !== state) reject(new Error(`${label}: state mismatch (possible CSRF); run the auth command again`));
      else if (q.get("code")) resolve(q.get("code"));
      else reject(new Error(`${label}: ${q.get("error_description") ?? q.get("error") ?? "no code returned"}`));
    });
    server.listen(port, "127.0.0.1", () => {
      console.log(`Opening the browser to ${label}. Log in and approve. If nothing opens, visit:\n${url}\n`);
      const opener = process.platform === "darwin" ? ["open", [url]] : process.platform === "win32" ? ["cmd", ["/c", "start", "", url.replace(/&/g, "^&")]] : ["xdg-open", [url]];
      try {
        spawn(opener[0], opener[1], { stdio: "ignore" });
      } catch {}
    });
  });

export const randomState = () => randomBytes(16).toString("hex");

// Threads OAuth: dialog -> short-lived code exchange -> long-lived (~60 day) token.
export const threadsAuthUrl = ({ appId, redirectUri, state }) =>
  "https://www.threads.com/oauth/dialog?" +
  new URLSearchParams({ client_id: appId, redirect_uri: redirectUri, scope: "threads_basic,threads_content_publish", response_type: "code", state });

export const exchangeThreadsCode = async ({ appId, appSecret, code, redirectUri }) => {
  const res = await fetch("https://graph.threads.com/oauth/access_token", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_id: appId, client_secret: appSecret, grant_type: "authorization_code", redirect_uri: redirectUri, code }),
  });
  return json(res, "Threads code exchange");
};

export const longLivedThreadsToken = async ({ appId, appSecret, shortToken }) => {
  const q = new URLSearchParams({ grant_type: "th_exchange_token", client_id: appId, client_secret: appSecret, access_token: shortToken });
  return json(await fetch(`https://graph.threads.com/access_token?${q}`), "Threads long-lived token");
};

/** Refreshes a long-lived Threads token (must still be valid; call before it expires, ~<60 days old). */
export const refreshThreadsToken = async (token) => {
  const q = new URLSearchParams({ grant_type: "th_refresh_token", access_token: token });
  return json(await fetch(`https://graph.threads.com/refresh_access_token?${q}`), "Threads token refresh");
};

// X OAuth 2.0 (PKCE): the caller generates the verifier/challenge (see scripts/auth-x.mjs).
export const xAuthUrl = ({ clientId, redirectUri, state, codeChallenge }) =>
  "https://x.com/i/oauth2/authorize?" +
  new URLSearchParams({
    response_type: "code",
    client_id: clientId,
    redirect_uri: redirectUri,
    scope: "tweet.read tweet.write media.write offline.access",
    state,
    code_challenge: codeChallenge,
    code_challenge_method: "S256",
  });

export const exchangeXCode = async ({ clientId, clientSecret, code, codeVerifier, redirectUri }) => {
  const basic = Buffer.from(`${clientId}:${clientSecret}`).toString("base64");
  const res = await fetch("https://api.x.com/2/oauth2/token", {
    method: "POST",
    headers: { authorization: `Basic ${basic}`, "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "authorization_code", code, redirect_uri: redirectUri, code_verifier: codeVerifier }),
  });
  return json(res, "X code exchange");
};

