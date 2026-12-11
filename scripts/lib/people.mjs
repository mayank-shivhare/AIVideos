// People detection (free, keyless): Wikipedia search -> Wikidata entity -> "instance of human" (P31=Q5),
// portrait image (P18, a Wikimedia Commons file) and citizenship (P27). Also an "is this story about India?" heuristic.
// Used by research.mjs (suggestions) and generate-visuals.mjs (scene.person / scene.photoFile).

const UA = { "User-Agent": "AIVideos/2.0 people lookup (personal video project)" };

const getJson = async (url) => {
  let res;
  for (let attempt = 0; attempt < 4; attempt++) {
    res = await fetch(url, { headers: UA, signal: AbortSignal.timeout(30000) });
    if (res.status !== 429 && res.status < 500) break;
    await new Promise((r) => setTimeout(r, 1500 * (attempt + 1))); // back off when rate limited
  }
  if (!res.ok) throw new Error(`HTTP ${res.status} from ${new URL(url).host}`);
  return res.json();
};
const stripHtml = (s = "") => s.replace(/<[^>]*>/g, "").replace(/\s+/g, " ").trim();
const claimIds = (entity, prop) =>
  (entity?.claims?.[prop] ?? []).map((c) => c.mainsnak?.datavalue?.value).filter(Boolean);

const INDIA_QID = "Q668";

/** Looks a name up; returns a person record or null when the best match is not a human. */
export async function lookupPerson(name, lang = "en") {
  const base = `https://${lang}.wikipedia.org/w/api.php?format=json&origin=*`;
  const search = await getJson(
    `${base}&action=query&generator=search&gsrlimit=1&gsrsearch=${encodeURIComponent(name)}&prop=pageprops|info&ppprop=wikibase_item&inprop=url`,
  );
  const page = Object.values(search.query?.pages ?? {})[0];
  const qid = page?.pageprops?.wikibase_item;
  if (!qid) return null;
  const wd = await getJson(
    `https://www.wikidata.org/w/api.php?format=json&origin=*&action=wbgetentities&ids=${qid}&props=claims|labels|descriptions|sitelinks&languages=en|hi`,
  );
  const e = wd.entities?.[qid];
  if (!claimIds(e, "P31").some((v) => v.id === "Q5")) return null; // not a human
  const image = claimIds(e, "P18")[0];
  const citizenship = claimIds(e, "P27").map((v) => v.id);
  return {
    query: name,
    name: e.labels?.en?.value ?? page.title,
    nameHi: e.labels?.hi?.value,
    description: e.descriptions?.en?.value ?? "",
    qid,
    wikipedia: page.fullurl ?? `https://${lang}.wikipedia.org/wiki/${encodeURIComponent(page.title)}`,
    photoFile: image ? `File:${image}` : undefined,
    indian: citizenship.includes(INDIA_QID),
    // Rough fame signal: number of Wikipedia language editions.
    sitelinks: Object.keys(e.sitelinks ?? {}).filter((k) => k.endsWith("wiki")).length,
  };
}

/** Commons file info with a commercial-use licence check. Throws when unusable. */
export async function commonsFileInfo(fileTitle, width = 1600) {
  const title = fileTitle.startsWith("File:") ? fileTitle : `File:${fileTitle}`;
  const data = await getJson(
    "https://commons.wikimedia.org/w/api.php?action=query&format=json&origin=*&prop=imageinfo&iiprop=url|size|mime|extmetadata" +
      `&iiurlwidth=${width}&titles=${encodeURIComponent(title)}`,
  );
  const info = Object.values(data.query?.pages ?? {})[0]?.imageinfo?.[0];
  if (!info) throw new Error(`Commons file not found: ${title}`);
  if (!["image/jpeg", "image/png"].includes(info.mime)) throw new Error(`unsupported type ${info.mime}`);
  const meta = info.extmetadata ?? {};
  const license = stripHtml(meta.LicenseShortName?.value);
  if (!license || /\b(nc|nd)\b/i.test(license) || /non-?commercial|fair use/i.test(license))
    throw new Error(`licence not usable: ${license || "unknown"}`);
  return {
    url: info.thumburl || info.url,
    width: info.width,
    height: info.height,
    license,
    artist: stripHtml(meta.Artist?.value) || "unknown author",
    page: info.descriptionurl,
  };
}

// Words that often start capitalised phrases in headlines but are not names.
const NOT_NAMES = new Set(
  ("The A An And Or But In On At Of For To From With By As Is Are Was Were Be How Why What When Where Who Will Can New Live " +
    "Breaking Watch Video Photos Update Updates News Report Today Latest Exclusive Explained Opinion Analysis Top Big After Before " +
    "Over Under Amid Says Said Day Week Year Monday Tuesday Wednesday Thursday Friday Saturday Sunday January February March April " +
    "May June July August September October November December Prime Minister President Chief Minister Court Supreme High " +
    "Government Police Party Ministry Bank Reserve Stock Market Election Elections Lok Sabha Rajya India Indian United States " +
    "North South East West World Cup League Premier Netflix Box Office")
    .split(/\s+/),
);

/** Candidate person names from free text: 2-3 capitalised words in a row, most frequent first. */
export function candidateNames(texts, max = 8) {
  const counts = new Map();
  const re = /\b(\p{Lu}[\p{Ll}'’.-]+(?:\s+\p{Lu}[\p{Ll}'’.-]+){1,2})\b/gu;
  for (const t of texts) {
    for (const [, phrase] of String(t ?? "").matchAll(re)) {
      const words = phrase.split(/\s+/).filter((w) => !NOT_NAMES.has(w.replace(/[’'.-]+$/, "")));
      if (words.length < 2) continue;
      const name = words.join(" ").replace(/['’]s$/, "");
      counts.set(name, (counts.get(name) ?? 0) + 1);
    }
  }
  return [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, max).map(([n]) => n);
}

/** Finds real people in the topic/news. Returns unique persons, best known first. */
export async function findPeople({ topic, titles = [], wikiTitles = [], lang = "en", max = 5 }) {
  // Two-word windows of the topic catch names typed in lower case ("virat kohli gautam gambhir bcci").
  const topicWords = String(topic ?? "").split(/\s+/).filter((w) => /^[\p{L}'’.-]{2,}$/u.test(w));
  const topicPairs = topicWords.slice(0, -1).map((w, i) => `${w} ${topicWords[i + 1]}`).filter((_, i) => i % 2 === 0 || topicWords.length < 6);
  const candidates = [...new Set([...topicPairs, topic, ...wikiTitles, ...candidateNames([topic, ...titles], 8)])].filter(Boolean);
  const out = new Map();
  for (const c of candidates) {
    try {
      const p = await lookupPerson(c, lang);
      if (p && !out.has(p.qid)) out.set(p.qid, p);
    } catch {
      // skip failed lookups
    }
    if (out.size >= max) break;
  }
  return [...out.values()].sort((a, b) => b.sitelinks - a.sitelinks);
}

const INDIA_WORDS =
  /\b(india|indian|bharat|delhi|mumbai|bengaluru|bangalore|kolkata|chennai|hyderabad|pune|ahmedabad|jaipur|lucknow|patna|kerala|karnataka|tamil nadu|telangana|andhra|maharashtra|gujarat|rajasthan|uttar pradesh|bihar|punjab|haryana|odisha|assam|kashmir|bengal|madhya pradesh|modi|rahul gandhi|bjp|congress party|lok sabha|rajya sabha|rupee|sensex|nifty|rbi|isro|bcci|ipl|bollywood|tollywood|aadhaar|upi)\b/gi;
const INDIA_OUTLETS =
  /(\.in$|ndtv|timesofindia|hindustantimes|thehindu|indiatoday|indianexpress|livemint|moneycontrol|economictimes|news18|firstpost|thewire|scroll\.in|theprint|deccanherald|zeenews|aajtak|bhaskar|jagran|amarujala|business-standard)/i;

/** Heuristic: is the story about India (so a Hindi version makes sense)? */
export function indiaRelevance({ topic = "", texts = [], news = [], people = [] }) {
  const reasons = [];
  const hits = new Set();
  for (const t of [topic, ...texts]) for (const m of String(t).matchAll(INDIA_WORDS)) hits.add(m[0].toLowerCase());
  if (hits.size) reasons.push(`India keywords: ${[...hits].slice(0, 6).join(", ")}`);
  const indianNews = news.filter((n) => n.country === "India" || INDIA_OUTLETS.test(n.domain ?? ""));
  if (news.length && indianNews.length) reasons.push(`${indianNews.length}/${news.length} news items from Indian outlets`);
  const indianPeople = people.filter((p) => p.indian);
  if (indianPeople.length) reasons.push(`Indian citizen(s): ${indianPeople.map((p) => p.name).join(", ")}`);
  const topicHit = new RegExp(INDIA_WORDS.source, "i").test(topic);
  const related =
    topicHit || hits.size >= 2 || indianPeople.length > 0 || (news.length >= 3 && indianNews.length / news.length >= 0.3);
  return { related, reasons };
}


