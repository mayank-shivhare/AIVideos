// One-time TikTok login (Login Kit OAuth): opens a browser, receives the code on localhost,
// exchanges it for access + refresh tokens and stores them in .env (TIKTOK_ACCESS_TOKEN /
// TIKTOK_REFRESH_TOKEN). Later publishes refresh them automatically (see lib/publish.mjs).
// Needs TIKTOK_CLIENT_KEY and TIKTOK_CLIENT_SECRET in .env, plus in the TikTok developer portal:
// the Content Posting API product with the video.publish scope approved, and this exact redirect
// URI registered under your app's Login Kit settings: http://127.0.0.1:53683/callback
// Usage: npm run auth:tiktok
import { spawn } from "node:child_process";
import http from "node:http";
import { loadEnv, persistEnv } from "./lib/publish.mjs";

loadEnv();
const key = process.env.TIKTOK_CLIENT_KEY;
const secret = process.env.TIKTOK_CLIENT_SECRET;
if (!key || !secret) {
  console.error("Set TIKTOK_CLIENT_KEY and TIKTOK_CLIENT_SECRET (in .env) first. See README > Publishing > TikTok.");
  process.exit(1);
}
const port = 53683;
const redirect = `http://127.0.0.1:${port}/callback`;
const scope = "user.info.basic,video.publish";
const state = "aivideos-tiktok-auth";
const url =
  "https://www.tiktok.com/v2/auth/authorize/?" +
  new URLSearchParams({ client_key: key, scope, response_type: "code", redirect_uri: redirect, state });

const code = await new Promise((resolve, reject) => {
  const server = http.createServer((req, res) => {
    const q = new URL(req.url, redirect).searchParams;
    res.end(q.get("code") ? "Done. You can close this tab and return to the terminal." : `Error: ${q.get("error") ?? "no code"}`);
    server.close();
    if (q.get("state") !== state) reject(new Error("state mismatch (possible CSRF); run again"));
    else if (q.get("code")) resolve(q.get("code"));
    else reject(new Error(q.get("error_description") ?? q.get("error") ?? "no code"));
  });
  server.listen(port, "127.0.0.1", () => {
    console.log(`Opening the browser to TikTok. Log in and approve. If nothing opens, visit:\n${url}\n`);
    if (process.platform === "darwin") spawn("open", [url], { stdio: "ignore" });
    else if (process.platform === "win32") spawn("cmd", ["/c", "start", "", url.replace(/&/g, "^&")], { stdio: "ignore" });
  });
});

const res = await fetch("https://open.tiktokapis.com/v2/oauth/token/", {
  method: "POST",
  headers: { "content-type": "application/x-www-form-urlencoded" },
  body: new URLSearchParams({
    client_key: key,
    client_secret: secret,
    code,
    grant_type: "authorization_code",
    redirect_uri: redirect,
  }),
});
const tok = await res.json();
if (tok.error && tok.error !== "ok") {
  console.error("Token exchange failed:", JSON.stringify(tok));
  process.exit(1);
}
if (!tok.access_token || !tok.refresh_token) {
  console.error("No access/refresh token returned:", JSON.stringify(tok));
  process.exit(1);
}
process.env.TIKTOK_ACCESS_TOKEN = tok.access_token;
process.env.TIKTOK_REFRESH_TOKEN = tok.refresh_token;
persistEnv("TIKTOK_ACCESS_TOKEN", tok.access_token);
persistEnv("TIKTOK_REFRESH_TOKEN", tok.refresh_token);
console.log(
  `Saved TIKTOK_ACCESS_TOKEN and TIKTOK_REFRESH_TOKEN to .env (access token ~${Math.round((tok.expires_in ?? 86400) / 3600)} h, auto-refreshed on publish). TikTok is connected.${tok.scope ? ` Granted scopes: ${tok.scope}.` : ""}`,
);
console.log("Note: until TikTok audits your app, publishes go out private (SELF_ONLY). See README > Publishing > TikTok.");
