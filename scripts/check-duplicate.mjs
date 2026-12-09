// Duplicate checker CLI: is there already an episode about this story?
// Usage: node scripts/check-duplicate.mjs "<topic>" [--slug <slug-being-made>] [--days 90] [--json]
// Exit code 0 = no duplicate, 2 = duplicate found (similar matches only warn).
import { findDuplicates, formatDuplicates } from "./lib/duplicates.mjs";

const args = process.argv.slice(2);
const opt = (name, def) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 && args[i + 1] ? args[i + 1] : def;
};
const topic = args.find((a, i) => !a.startsWith("--") && !(i > 0 && args[i - 1].startsWith("--") && args[i - 1] !== "--json"));
if (!topic) {
  console.error('Usage: node scripts/check-duplicate.mjs "<topic>" [--slug <slug>] [--days 90] [--json]');
  process.exit(1);
}
const list = await findDuplicates({ topic, excludeSlug: opt("slug"), days: Number(opt("days", 90)) });
if (args.includes("--json")) console.log(JSON.stringify(list, null, 2));
else console.log([`# Duplicate check: ${topic}`, "", ...formatDuplicates(list)].join("\n"));
process.exitCode = list.some((d) => d.level === "duplicate") ? 2 : 0;

