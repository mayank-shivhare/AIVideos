// Free, official-API uploaders (no paid services, no extra dependencies).
//   YouTube Data API v3 (Shorts), Facebook Page Reels + Instagram Reels (Meta Graph API).
// TikTok and X have no practical free upload API for individuals: use the text in post.md.
// Credentials come from environment variables or from AIVideos/.env (git-ignored). See README "Publishing".
import { existsSync, readFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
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
        const t = await fetch(`https://www.googleapis.com/upload/youtube/v3/thumbnails/set?videoId=${id}`, {
          method: "POST",
          headers: { authorization: `Bearer ${token}`, "content-type": "image/png" },
          body: await readFile(thumb),
        });
        await json(t, "YouTube thumbnail");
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

export const platforms = { youtube, instagram, facebook };

