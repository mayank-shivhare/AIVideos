// Free, keyless news search shared by research.mjs and factcheck.mjs: GDELT DOC 2.0, falling back to Bing News RSS.
const UA = { "User-Agent": "AIVideos/2.0 research digest (personal video project)" };
const GDELT_LANG = { en: "english", hi: "hindi", es: "spanish", fr: "french", de: "german", pt: "portuguese", ar: "arabic" };
const BING_MKT = { en: "en-US", hi: "hi-IN", es: "es-ES", fr: "fr-FR", de: "de-DE", pt: "pt-BR", ar: "ar-SA" };

export const ymd = (d) => d.toISOString().slice(0, 10);
const gdeltDate = (s) => (s ? `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)}` : "");
const titleKey = (t = "") => t.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();

export const getJson = async (url, headers = {}) => {
  const res = await fetch(url, { headers: { ...UA, ...headers }, signal: AbortSignal.timeout(30000) });
  if (!res.ok) throw new Error(`HTTP ${res.status} from ${new URL(url).host}`);
  const text = await res.text();
  try {
    return JSON.parse(text);
  } catch {
    throw new Error(`${new URL(url).host}: ${text.slice(0, 160).trim()}`);
  }
};

/** GDELT DOC 2.0 API: free, no key, ~1 request per 5 s. `query` may use GDELT syntax (OR, quotes). */
export async function gdelt(query, { days = 7, max = 15, lang = "en" } = {}) {
  const words = query.trim();
  let q = /\s/.test(words) && !/["()]|\b(OR|AND)\b/.test(words) ? `"${words}"` : words;
  if (GDELT_LANG[lang]) q += ` sourcelang:${GDELT_LANG[lang]}`;
  const url =
    `https://api.gdeltproject.org/api/v2/doc/doc?format=json&mode=ArtList&sort=DateDesc` +
    `&maxrecords=${Math.min(75, max * 3)}&timespan=${days}d&query=${encodeURIComponent(q)}`;
  const j = await getJson(url);
  const seen = new Set();
  const list = [];
  for (const a of j.articles ?? []) {
    const key = titleKey(a.title);
    if (!key || seen.has(key)) continue; // syndicated copies
    seen.add(key);
    list.push({ title: a.title.trim(), url: a.url, domain: a.domain, date: gdeltDate(a.seendate), country: a.sourcecountry });
    if (list.length >= max) break;
  }
  return list;
}

/** Bing News RSS (free, no key). */
export async function bingNews(query, { days = 7, max = 15, lang = "en" } = {}) {
  const mkt = BING_MKT[lang] ?? "en-US";
  const url = `https://www.bing.com/news/search?format=rss&setmkt=${mkt}&q=${encodeURIComponent(query)}`;
  const res = await fetch(url, { headers: { "User-Agent": "Mozilla/5.0 (AIVideos research digest)" }, signal: AbortSignal.timeout(30000) });
  if (!res.ok) throw new Error(`HTTP ${res.status} from www.bing.com`);
  const xml = await res.text();
  const decode = (s = "") =>
    s.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").trim();
  const tag = (item, name) => decode(item.match(new RegExp(`<${name}[^>]*>([\\s\\S]*?)</${name}>`))?.[1]);
  const cutoff = Date.now() - days * 86400000;
  const seen = new Set();
  const list = [];
  for (const [, item] of xml.matchAll(/<item>([\s\S]*?)<\/item>/g)) {
    let link = tag(item, "link");
    try {
      link = new URL(link).searchParams.get("url") ?? link; // unwrap Bing redirect
    } catch {
      // keep as is
    }
    const title = tag(item, "title");
    const when = Date.parse(tag(item, "pubDate"));
    if (!title || !link || (Number.isFinite(when) && when < cutoff)) continue;
    const key = titleKey(title);
    if (seen.has(key)) continue;
    seen.add(key);
    let domain = tag(item, "News:Source");
    try {
      domain ||= new URL(link).hostname.replace(/^www\./, "");
    } catch {
      // ignore
    }
    list.push({ title, url: link, domain, date: Number.isFinite(when) ? ymd(new Date(when)) : "", description: tag(item, "description") });
    if (list.length >= max) break;
  }
  return list.sort((a, b) => b.date.localeCompare(a.date));
}

/** GDELT first, Bing News RSS when GDELT fails or is empty. Returns { source, items, error? }. */
export async function searchNews(query, opts = {}) {
  let why;
  try {
    const items = await gdelt(query, opts);
    if (items.length) return { source: "GDELT", items };
    why = "no results";
  } catch (e) {
    why = e.message;
  }
  try {
    return { source: `Bing News RSS (GDELT: ${why})`, items: await bingNews(query, opts) };
  } catch (e) {
    return { source: "none", items: [], error: `GDELT: ${why}; Bing: ${e.message}` };
  }
}

