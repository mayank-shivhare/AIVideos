// Duplicate checker: finds existing episodes (episodes/<YYYY-MM-DD>/<slug>/) about the same story, so we do not make
// the same video twice. Local only (no network). Compares the new topic with each episode's research topic, title,
// subtitle, YouTube title and slug (word overlap), and boosts the score when the same people appear.
import { readdir, readFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import path from "node:path";
import { root } from "./media.mjs";

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const STOP = new Set(
  ("a an the and or but of in on at to for from by with as is are was were be been it its this that these those after before over " +
    "under amid about into new news latest today live update updates breaking video report reports says said why how what when where who " +
    "will can could may might vs versus explained more most big top first last day week month year 2024 2025 2026 2027 " +
    "ke ki ka ko se me mein hai hain aur par ne")
    .split(/\s+/),
);

export const tokens = (s = "") =>
  new Set(
    String(s)
      .toLowerCase()
      .replace(/[-_/]+/g, " ")
      .replace(/[^\p{L}\p{N}\s]+/gu, " ")
      .split(/\s+/)
      .filter((w) => w.length > 1 && !STOP.has(w))
      .map((w) => (w.length > 4 && w.endsWith("s") ? w.slice(0, -1) : w)),
  );

/** 0..1: half Jaccard, half containment (short topic fully inside a longer title scores high). */
export function similarity(a, b) {
  const A = a instanceof Set ? a : tokens(a);
  const B = b instanceof Set ? b : tokens(b);
  if (!A.size || !B.size) return 0;
  let inter = 0;
  for (const w of A) if (B.has(w)) inter++;
  const jaccard = inter / (A.size + B.size - inter);
  const containment = inter / Math.min(A.size, B.size);
  return 0.5 * jaccard + 0.5 * containment;
}

const readJson = async (p) => {
  try {
    return JSON.parse(await readFile(p, "utf8"));
  } catch {
    return undefined;
  }
};

/** All dated episode folders with their comparable texts. */
export async function listEpisodes() {
  const base = path.join(root, "episodes");
  const out = [];
  if (!existsSync(base)) return out;
  for (const date of (await readdir(base)).filter((d) => DATE_RE.test(d))) {
    for (const name of await readdir(path.join(base, date)).catch(() => [])) {
      const dir = path.join(base, date, name);
      const ep = await readJson(path.join(dir, "episode.json"));
      const research = await readJson(path.join(dir, "research.json"));
      if (!ep && !research) continue;
      const people = new Set([
        ...(research?.people ?? []).map((p) => p.name),
        ...(ep?.scenes ?? []).map((s) => s.person).filter(Boolean),
      ]);
      out.push({
        slug: `${date}/${name}`,
        name,
        date,
        title: ep?.title ?? "",
        topic: research?.topic ?? "",
        texts: [research?.topic, ep?.title, ep?.subtitle, ep?.social?.youtube?.title, name.replace(/-hi$/, "")].filter(Boolean),
        people,
        language: ep?.language ?? "en",
        rendered: existsSync(path.join(dir, `${name}.mp4`)),
        published: existsSync(path.join(dir, "published.json")),
      });
    }
  }
  return out;
}

/**
 * Episodes that cover the same story. level: "duplicate" (score >= 0.6) or "similar" (>= 0.35).
 * excludeSlug: the episode being made (and its "-hi" twin) is ignored.
 */
export async function findDuplicates({ topic, people = [], excludeSlug, days = 90 } = {}) {
  const t = tokens(topic);
  const exclude = excludeSlug ? excludeSlug.split("/").pop().replace(/-hi$/, "") : undefined;
  const cutoff = Date.now() - days * 86400000;
  const res = [];
  for (const e of await listEpisodes()) {
    if (exclude && e.name.replace(/-hi$/, "") === exclude) continue;
    if (Date.parse(e.date) < cutoff) continue;
    let score = Math.max(0, ...e.texts.map((x) => similarity(t, x)));
    const shared = people.filter((p) => e.people.has(p));
    if (shared.length && score >= 0.2) score = Math.min(1, score + 0.3);
    if (score < 0.35) continue;
    const ageDays = Math.floor((Date.now() - Date.parse(e.date)) / 86400000);
    res.push({
      slug: e.slug,
      title: e.title || e.topic,
      date: e.date,
      ageDays,
      language: e.language,
      score: Number(score.toFixed(2)),
      level: score >= 0.6 ? "duplicate" : "similar",
      sharedPeople: shared,
      rendered: e.rendered,
      published: e.published,
    });
  }
  return res.sort((a, b) => b.score - a.score);
}

/** Markdown lines for a duplicate list. */
export function formatDuplicates(list) {
  if (!list.length) return ["- none: no earlier episode on this story."];
  return [
    ...list.map(
      (d) =>
        `- **${d.level.toUpperCase()}** (${d.score}) ${d.slug} - "${d.title}" [${d.language}; ${d.ageDays} days ago; ` +
        `${d.published ? "published" : d.rendered ? "rendered" : "not rendered"}]${d.sharedPeople.length ? ` same people: ${d.sharedPeople.join(", ")}` : ""}`,
    ),
    "",
    list.some((d) => d.level === "duplicate")
      ? "ASK THE USER: skip this story, make an UPDATE with a new verified development (new angle, say what changed), or make it anyway?"
      : "Similar episodes exist: pick a clearly different angle or mention it is a follow-up.",
  ];
}

