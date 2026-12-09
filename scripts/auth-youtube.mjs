// One-time YouTube login: opens a browser, receives the OAuth code on localhost and stores the refresh token in .secrets/youtube.json.
// Needs YOUTUBE_CLIENT_ID and YOUTUBE_CLIENT_SECRET (Google Cloud > APIs > Credentials > OAuth client "Desktop app"; enable "YouTube Data API v3").
// Usage: npm run auth:youtube
import { spawn } from "node:child_process";
import { mkdir, writeFile } from "node:fs/promises";
import http from "node:http";
import path from "node:path";
import { loadEnv, secretsDir } from "./lib/publish.mjs";

loadEnv();
const { YOUTUBE_CLIENT_ID: id, YOUTUBE_CLIENT_SECRET: secret } = process.env;
if (!id || !secret) {
  console.error("Set YOUTUBE_CLIENT_ID and YOUTUBE_CLIENT_SECRET (in .env or the environment) first. See README > Publishing.");
  process.exit(1);
}
const port = 53682;
const redirect = `http://127.0.0.1:${port}`;
const scope = ["https://www.googleapis.com/auth/youtube.upload", "https://www.googleapis.com/auth/youtube.force-ssl"].join(" ");
const url =
  "https://accounts.google.com/o/oauth2/v2/auth?" +
  new URLSearchParams({ client_id: id, redirect_uri: redirect, response_type: "code", scope, access_type: "offline", prompt: "consent" });

const code = await new Promise((resolve, reject) => {
  const server = http.createServer((req, res) => {
    const q = new URL(req.url, redirect).searchParams;
    res.end(q.get("code") ? "Done. You can close this tab." : `Error: ${q.get("error")}`);
    server.close();
    q.get("code") ? resolve(q.get("code")) : reject(new Error(q.get("error") ?? "no code"));
  });
  server.listen(port, "127.0.0.1", () => {
    console.log(`Opening the browser. If nothing opens, visit:\n${url}\n`);
    if (process.platform === "win32") spawn("cmd", ["/c", "start", "", url.replace(/&/g, "^&")], { stdio: "ignore" });
  });
});

const res = await fetch("https://oauth2.googleapis.com/token", {
  method: "POST",
  headers: { "content-type": "application/x-www-form-urlencoded" },
  body: new URLSearchParams({ code, client_id: id, client_secret: secret, redirect_uri: redirect, grant_type: "authorization_code" }),
});
const tok = await res.json();
if (!tok.refresh_token) {
  console.error("No refresh token returned:", JSON.stringify(tok));
  process.exit(1);
}
await mkdir(secretsDir, { recursive: true });
await writeFile(path.join(secretsDir, "youtube.json"), JSON.stringify({ refresh_token: tok.refresh_token }, null, 2));
console.log("Saved .secrets/youtube.json. YouTube is connected.");

