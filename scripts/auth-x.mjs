// One-time X login (OAuth 2.0 + PKCE): opens a browser, receives the code on localhost,
// exchanges it for access + refresh tokens and stores them in .env (X_ACCESS_TOKEN /
// X_REFRESH_TOKEN). Later publishes auto-refresh the 2 h access token (see lib/publish.mjs).
// Needs X_CLIENT_ID and X_CLIENT_SECRET in .env (X Developer Console app, OAuth 2.0 with
// scopes tweet.read + tweet.write + media.write + offline.access), plus this exact redirect
// URI registered in the app: http://127.0.0.1:53685/callback
// Usage: npm run auth:x
import { createHash, randomBytes } from "node:crypto";
import { exchangeXCode, loadEnv, persistEnv, randomState, receiveOAuthCode, xAuthUrl } from "./lib/publish.mjs";

loadEnv();
const clientId = process.env.X_CLIENT_ID;
const clientSecret = process.env.X_CLIENT_SECRET;
if (!clientId || !clientSecret) {
  console.error("Set X_CLIENT_ID and X_CLIENT_SECRET (in .env) first. See README > Publishing > X.");
  process.exit(1);
}
const port = 53685;
const redirect = `http://127.0.0.1:${port}/callback`;
const state = randomState();
const codeVerifier = randomBytes(32).toString("base64url");
const codeChallenge = createHash("sha256").update(codeVerifier).digest("base64url");
const url = xAuthUrl({ clientId, redirectUri: redirect, state, codeChallenge });
const code = await receiveOAuthCode({ port, url, state, label: "X" });

const tok = await exchangeXCode({ clientId, clientSecret, code, codeVerifier, redirectUri: redirect });
if (!tok.access_token || !tok.refresh_token) {
  console.error("No access/refresh token returned (is offline.access among the granted scopes?):", JSON.stringify(tok));
  process.exit(1);
}
persistEnv("X_ACCESS_TOKEN", tok.access_token);
persistEnv("X_REFRESH_TOKEN", tok.refresh_token);
console.log(
  `Saved X_ACCESS_TOKEN and X_REFRESH_TOKEN to .env (access token ~${Math.round((tok.expires_in ?? 7200) / 60)} min, auto-refreshed on publish). X is connected.${tok.scope ? ` Granted scopes: ${tok.scope}.` : ""}`,
);
console.log("Note: X API is pay-per-use ($0.015 per post, $0.20 with a URL) from prepaid developer credits; confirm a balance before posting.");
