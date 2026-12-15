// One-time Threads login (Meta OAuth): opens a browser, receives the code on localhost,
// exchanges it for a short-lived token and then a long-lived (~60 day) token, and stores
// THREADS_USER_ID + THREADS_TOKEN in .env. (Threads does not accept Meta System User tokens.)
// Needs THREADS_APP_ID and THREADS_APP_SECRET in .env (Meta app with the Threads use case),
// plus this exact redirect URI registered in the app's Threads settings:
// http://127.0.0.1:53684/callback
// Usage: npm run auth:threads            (first login / reconnect)
//        npm run auth:threads -- --refresh   (refresh the long-lived token before it expires)
import {
  exchangeThreadsCode,
  loadEnv,
  longLivedThreadsToken,
  persistEnv,
  randomState,
  receiveOAuthCode,
  refreshThreadsToken,
  threadsAuthUrl,
} from "./lib/publish.mjs";

loadEnv();

if (process.argv.includes("--refresh")) {
  const token = process.env.THREADS_TOKEN;
  if (!token) {
    console.error("No THREADS_TOKEN in .env to refresh. Run npm run auth:threads first.");
    process.exit(1);
  }
  const r = await refreshThreadsToken(token);
  persistEnv("THREADS_TOKEN", r.access_token);
  console.log(`Refreshed THREADS_TOKEN in .env (new token valid ~${Math.round((r.expires_in ?? 5184000) / 86400)} days). Threads is connected.`);
  process.exit(0);
}

const appId = process.env.THREADS_APP_ID;
const appSecret = process.env.THREADS_APP_SECRET;
if (!appId || !appSecret) {
  console.error("Set THREADS_APP_ID and THREADS_APP_SECRET (in .env) first. See README > Publishing > Threads.");
  process.exit(1);
}
const port = 53684;
const redirect = `http://127.0.0.1:${port}/callback`;
const state = randomState();
const url = threadsAuthUrl({ appId, redirectUri: redirect, state });
const code = await receiveOAuthCode({ port, url, state, label: "Threads" });

const short = await exchangeThreadsCode({ appId, appSecret, code, redirectUri: redirect });
if (!short.access_token || !short.user_id) {
  console.error("No access token / user id returned:", JSON.stringify(short));
  process.exit(1);
}
const long = await longLivedThreadsToken({ appId, appSecret, shortToken: short.access_token });
if (!long.access_token) {
  console.error("Long-lived token exchange failed:", JSON.stringify(long));
  process.exit(1);
}
persistEnv("THREADS_USER_ID", String(short.user_id));
persistEnv("THREADS_TOKEN", long.access_token);
console.log(
  `Saved THREADS_USER_ID and THREADS_TOKEN to .env (long-lived token ~${Math.round((long.expires_in ?? 5184000) / 86400)} days). Threads is connected.`,
);
console.log("Note: refresh before it expires with `npm run auth:threads -- --refresh`, and set PUBLIC_BASE_URL to an HTTPS origin serving episodes/. See README > Publishing > Threads.");
