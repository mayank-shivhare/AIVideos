import { readFile, writeFile, mkdir } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const input = process.argv[2];
const args = process.argv.slice(3);

let outDir;
let useSvgFallback = false;
for (let i = 0; i < args.length; i++) {
  if (args[i] === "--out" && args[i + 1] && !args[i + 1].startsWith("--")) {
    outDir = path.resolve(args[++i]);
  } else if (args[i] === "--svg") {
    useSvgFallback = true;
  } else if (args[i] === "--help") {
    console.log("Usage: node scripts/generate-images.mjs <episode.json> [--out <directory>] [--svg]");
    process.exit(0);
  } else {
    throw new Error(`Unknown argument: ${args[i]}. Usage: node scripts/generate-images.mjs <episode.json> [--out <directory>] [--svg]`);
  }
}

if (!input) {
  console.error("Usage: node scripts/generate-images.mjs <episode.json> [--out <directory>] [--svg]");
  process.exit(1);
}

const episode = JSON.parse(await readFile(input, "utf8"));
if (!Array.isArray(episode.scenes) || episode.scenes.length === 0) {
  throw new Error("Episode must contain at least one scene.");
}

const episodeName = path.basename(input, path.extname(input));
const slug = episodeName === "episode" ? path.basename(path.dirname(input)) : episodeName;
const assetsDir = outDir || path.join(root, "public", "episodes", slug, "assets");
await mkdir(assetsDir, { recursive: true });

const accent = episode.accent || "#22d3ee";
const accent2 = "#a78bfa";
const hfToken = process.env.HF_TOKEN;

const scenes = episode.scenes.map((scene, index) => {
  const sceneNum = String(index + 1).padStart(2, "0");
  const pngPath = path.join(assetsDir, `scene-${sceneNum}.png`);
  const svgPath = path.join(assetsDir, `scene-${sceneNum}.svg`);
  return { scene, sceneNum, pngPath, svgPath };
});

const HF_SPACE = process.env.HF_SPACE || "mcp-tools-qwen-image-fast";
const HF_SPACE_URL = `https://${HF_SPACE}.hf.space`;

let useAI = !useSvgFallback;
if (!useSvgFallback) {
  console.log(`Hugging Face Space ready: ${HF_SPACE_URL} (free ZeroGPU)`);
}

async function callHfSpaceImage(prompt) {
  const apiName = "generate_image";
  const seed = Math.floor(Math.random() * 2147483647);

  const submitRes = await fetch(`${HF_SPACE_URL}/gradio_api/call/${apiName}`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...(hfToken ? { Authorization: `Bearer ${hfToken}` } : {}),
    },
    body: JSON.stringify({
      data: [prompt, seed, true, "9:16", 1, 4],
    }),
  });

  if (!submitRes.ok) {
    const errorText = await submitRes.text();
    throw new Error(`HF Space submit failed: HTTP ${submitRes.status} ${errorText.slice(0, 200)}`);
  }

  const submitJson = await submitRes.json();
  const eventId = submitJson.event_id;
  if (!eventId) {
    throw new Error("HF Space submit returned no event_id");
  }

  const eventStreamRes = await fetch(`${HF_SPACE_URL}/gradio_api/call/${apiName}/${eventId}`, {
    headers: { ...(hfToken ? { Authorization: `Bearer ${hfToken}` } : {}) },
  });

  if (!eventStreamRes.ok) {
    throw new Error(`HF Space result stream failed: HTTP ${eventStreamRes.status}`);
  }

  const text = await eventStreamRes.text();
  const completeEvent = text.split("\n\n").find((block) => block.includes("event: complete"));
  if (!completeEvent) {
    if (text.includes("event: error")) {
      const errorMatch = text.match(/data: (.*)/);
      throw new Error(`HF Space generation error: ${errorMatch ? errorMatch[1] : "unknown"}`);
    }
    throw new Error("HF Space generation did not complete");
  }

  const dataLine = completeEvent.split("\n").find((line) => line.startsWith("data: "));
  if (!dataLine) {
    throw new Error("HF Space complete event has no data");
  }

  const data = JSON.parse(dataLine.slice(6));
  const first = Array.isArray(data) ? data[0] : data;
  const imageUrl = typeof first === "string" ? first : first?.url || first?.path;
  if (!imageUrl) {
    throw new Error("HF Space returned no image URL");
  }

  const imageRes = await fetch(imageUrl.startsWith("http") ? imageUrl : `${HF_SPACE_URL}${imageUrl}`);
  if (!imageRes.ok) {
    throw new Error(`HF Space image download failed: HTTP ${imageRes.status}`);
  }

  const buffer = Buffer.from(await imageRes.arrayBuffer());
  return buffer;
}

for (const { scene, sceneNum, pngPath, svgPath } of scenes) {
  let imageBuffer = null;
  let imageExt = "svg";

  if (useAI && hfToken) {
    try {
      const prompt = buildImagePrompt(scene, accent);
      console.log(`Generating AI image for scene ${sceneNum} via HF Space: ${prompt.slice(0, 80)}...`);
      imageBuffer = await callHfSpaceImage(prompt);
      await writeFile(pngPath, imageBuffer);
      imageExt = "png";
      console.log(`  Scene ${sceneNum}: AI image saved (${(imageBuffer.length / 1024).toFixed(1)} KB)`);
    } catch (error) {
      console.warn(`  Scene ${sceneNum}: HF Space image generation failed, using SVG: ${error.message}`);
      imageBuffer = null;
    }
  }

  if (!imageBuffer) {
    const svg = generateSceneSVG(scene, sceneNum, accent, accent2);
    await writeFile(svgPath, svg, "utf8");
    imageExt = "svg";
    console.log(`  Scene ${sceneNum}: Context-aware SVG graphic saved`);
  }

  const relPath = `episodes/${slug}/assets/scene-${sceneNum}.${imageExt}`;
  scene.imageSrc = relPath;
}

await writeFile(input, `${JSON.stringify(episode, null, 2)}\n`, "utf8");

const aiCount = episode.scenes.filter((s) => s.imageSrc?.endsWith(".png")).length;
const svgCount = episode.scenes.filter((s) => s.imageSrc?.endsWith(".svg")).length;
console.log(`\nGenerated ${aiCount} AI images + ${svgCount} context-aware SVG graphics in ${assetsDir}`);
console.log(`Updated ${input} with imageSrc references`);

function buildImagePrompt(scene, accent) {
  const accentName = accent === "#22d3ee" ? "cyan" : accent === "#a78bfa" ? "purple" : "blue";
  const kindPrompts = {
    stat: `Cinematic flat vector illustration, dark navy background (#030712), ${accentName} accent glow, large bold number centered, minimal editorial style, 1080x1920 vertical, no text, no people, no logos, abstract geometric shapes`,
    timeline: `Cinematic flat vector illustration, dark navy background, ${accentName} accent, vertical timeline with connected nodes, minimal editorial style, 1080x1920 vertical, no text, no people, no logos`,
    compare: `Cinematic flat vector illustration, dark navy background, ${accentName} accent, side-by-side comparison cards, minimal editorial style, 1080x1920 vertical, no text, no people, no logos`,
    bullets: `Cinematic flat vector illustration, dark navy background, ${accentName} accent, bullet point list layout, minimal editorial style, 1080x1920 vertical, no text, no people, no logos`,
    chart: `Cinematic flat vector illustration, dark navy background, ${accentName} accent, abstract bar chart and donut chart, minimal editorial style, 1080x1920 vertical, no text, no people, no logos`,
    video: `Cinematic flat vector illustration, dark navy background, ${accentName} accent, abstract media frame, minimal editorial style, 1080x1920 vertical, no text, no people, no logos`,
  };
  return kindPrompts[scene.kind] ?? kindPrompts.bullets;
}

function generateSceneSVG(scene, sceneNum, accent, accent2) {
  const W = 1080, H = 1920;
  const kind = scene.kind;

  const defs = `
    <defs>
      <linearGradient id="bgGrad" x1="0%" y1="0%" x2="100%" y2="100%">
        <stop offset="0%" stop-color="#070a14"/>
        <stop offset="100%" stop-color="#111827"/>
      </linearGradient>
      <linearGradient id="accentGrad" x1="0%" y1="0%" x2="100%" y2="0%">
        <stop offset="0%" stop-color="${accent}"/>
        <stop offset="100%" stop-color="${accent2}"/>
      </linearGradient>
      <filter id="glow">
        <feGaussianBlur stdDeviation="8" result="coloredBlur"/>
        <feMerge>
          <feMergeNode in="coloredBlur"/>
          <feMergeNode in="SourceGraphic"/>
        </feMerge>
      </filter>
    </defs>
  `;

  const base = `
    <svg width="${W}" height="${H}" xmlns="http://www.w3.org/2000/svg">
      ${defs}
      <rect width="${W}" height="${H}" fill="url(#bgGrad)"/>
      <circle cx="${W * 0.88}" cy="${H * 0.12}" r="340" fill="${accent}" opacity="0.06" filter="blur(50px)"/>
      <circle cx="${W * 0.12}" cy="${H * 0.88}" r="340" fill="${accent2}" opacity="0.04" filter="blur(50px)"/>
  `;

  let content = "";

  if (kind === "stat") {
    const value = scene.value ?? "0";
    const unit = scene.unit ?? "";
    const target = Number(scene.statTarget ?? scene.value ?? 0);
    content = `
      <g transform="translate(0, 60)">
        <circle cx="${W/2}" cy="${H/2 - 80}" r="160" fill="none" stroke="rgba(255,255,255,0.08)" stroke-width="6"/>
        <circle cx="${W/2}" cy="${H/2 - 80}" r="160" fill="none" stroke="url(#accentGrad)" stroke-width="6" stroke-dasharray="1000" stroke-dashoffset="1000">
          <animate attributeName="stroke-dashoffset" from="1000" to="${1000 - (target / 100) * 1000}" dur="2s" fill="freeze"/>
        </circle>
        <text x="${W/2}" y="${H/2 - 60}" font-family="Inter, sans-serif" font-size="110" font-weight="900" fill="#f8fafc" text-anchor="middle">${value}</text>
        <text x="${W/2}" y="${H/2 + 30}" font-family="Inter, sans-serif" font-size="30" fill="${accent}" text-anchor="middle" font-weight="700" letter-spacing="2">${unit}</text>
        <text x="${W/2}" y="${H/2 + 90}" font-family="Inter, sans-serif" font-size="24" fill="#94a3b8" text-anchor="middle">${scene.label}</text>
        <rect x="${W/2 - 200}" y="${H/2 + 140}" width="400" height="8" rx="4" fill="rgba(255,255,255,0.1)"/>
        <rect x="${W/2 - 200}" y="${H/2 + 140}" width="${Math.min(400, target * 4)}" height="8" rx="4" fill="url(#accentGrad)">
          <animate attributeName="width" from="0" to="${Math.min(400, target * 4)}" dur="2s" fill="freeze"/>
        </rect>
      </g>
    `;
  } else if (kind === "chart") {
    const data = scene.chartData ?? [];
    const total = data.reduce((s, d) => s + d.value, 0);
    const max = Math.max(...data.map((d) => d.value), 1);
    let angle = 0;
    const chartParts = data.map((d, i) => {
      const sweep = (d.value / total) * 360;
      const rad = (Math.PI / 180) * (angle - 90);
      const rad2 = (Math.PI / 180) * (angle + sweep - 90);
      const x1 = W/2 + 140 * Math.cos(rad);
      const y1 = H/2 - 60 + 140 * Math.sin(rad);
      const x2 = W/2 + 140 * Math.cos(rad2);
      const y2 = H/2 - 60 + 140 * Math.sin(rad2);
      const largeArc = sweep > 180 ? 1 : 0;
      const color = i % 2 === 0 ? accent : accent2;
      angle += sweep;
      return `
        <path d="M ${W/2} ${H/2 - 60} L ${x1} ${y1} A 140 140 0 ${largeArc} 1 ${x2} ${y2} Z" fill="${color}" opacity="0.9">
          <animate attributeName="opacity" from="0" to="0.9" dur="1.5s" fill="freeze"/>
        </path>
        <text x="${W/2 + 200}" y="${H/2 - 120 + i * 70}" font-family="Inter, sans-serif" font-size="28" fill="#f8fafc" font-weight="600">${d.label}</text>
        <text x="${W/2 + 200}" y="${H/2 - 95 + i * 70}" font-family="Inter, sans-serif" font-size="24" fill="${color}" font-weight="700">${d.value}</text>
      `;
    }).join("");
    content = `
      <g transform="translate(0, 40)">
        <circle cx="${W/2}" cy="${H/2 - 40}" r="150" fill="none" stroke="rgba(255,255,255,0.06)" stroke-width="8"/>
        ${chartParts}
        <text x="${W/2}" y="${H/2 + 160}" font-family="Inter, sans-serif" font-size="26" fill="#94a3b8" text-anchor="middle" font-weight="600">${scene.label}</text>
      </g>
    `;
  } else if (kind === "timeline") {
    const items = scene.items ?? [];
    content = `
      <g transform="translate(0, 20)">
        <line x1="${W/2}" y1="${H/2 - 120}" x2="${W/2}" y2="${H/2 + items.length * 140}" stroke="${accent}" stroke-width="4" stroke-linecap="round"/>
        ${items.map((item, i) => {
          const y = H/2 - 100 + i * 140;
          const color = i % 2 === 0 ? accent : accent2;
          return `
            <circle cx="${W/2}" cy="${y}" r="18" fill="${color}" filter="url(#glow)">
              <animate attributeName="r" values="12;18;16" dur="1.5s" repeatCount="indefinite"/>
            </circle>
            <text x="${W/2 + 35}" y="${y + 8}" font-family="Inter, sans-serif" font-size="28" fill="#f8fafc" font-weight="600">${item}</text>
            <line x1="${W/2}" y1="${y + 18}" x2="${W/2}" y2="${i < items.length - 1 ? y + 122 : y + 18}" stroke="${color}" stroke-width="2" stroke-dasharray="10" opacity="0.4"/>
          `;
        }).join("")}
        <text x="${W/2}" y="${H/2 + items.length * 140 + 50}" font-family="Inter, sans-serif" font-size="24" fill="#94a3b8" text-anchor="middle" font-weight="600">${scene.label}</text>
      </g>
    `;
  } else if (kind === "compare") {
    const items = scene.items ?? [];
    content = `
      <g transform="translate(0, 40)">
        ${items.map((item, i) => {
          const y = H/2 - 100 + i * 150;
          const color = i % 2 === 0 ? accent : accent2;
          return `
            <g>
              <rect x="${W/2 - 320}" y="${y - 50}" width="640" height="100" rx="16" fill="#1e293b" stroke="${color}" stroke-width="3" opacity="0.9">
                <animate attributeName="opacity" from="0" to="0.9" dur="1s" fill="freeze"/>
              </rect>
              <circle cx="${W/2 - 240}" cy="${y}" r="20" fill="${color}" filter="url(#glow)"/>
              <text x="${W/2 - 200}" y="${y + 8}" font-family="Inter, sans-serif" font-size="30" fill="#f8fafc" font-weight="700">${String(i + 1).padStart(2, "0")}</text>
              <text x="${W/2 - 140}" y="${y + 8}" font-family="Inter, sans-serif" font-size="28" fill="#f8fafc" font-weight="600">${item}</text>
            </g>
          `;
        }).join("")}
        <text x="${W/2}" y="${H/2 + items.length * 150 + 40}" font-family="Inter, sans-serif" font-size="24" fill="#94a3b8" text-anchor="middle" font-weight="600">${scene.label}</text>
      </g>
    `;
  } else if (kind === "bullets") {
    const items = scene.items ?? [];
    content = `
      <g transform="translate(0, 20)">
        ${items.map((item, i) => {
          const y = H/2 - 80 + i * 130;
          return `
            <g>
              <circle cx="${W/2 - 260}" cy="${y}" r="14" fill="${accent}" filter="url(#glow)">
                <animate attributeName="r" values="10;14;12" dur="1.5s" repeatCount="indefinite"/>
              </circle>
              <text x="${W/2 - 200}" y="${y + 8}" font-family="Inter, sans-serif" font-size="30" fill="#f8fafc" font-weight="600">${item}</text>
              <line x1="${W/2 + 20}" y1="${y + 30}" x2="${W/2 + 300}" y2="${y + 30}" stroke="rgba(255,255,255,0.08)" stroke-width="1"/>
            </g>
          `;
        }).join("")}
        <text x="${W/2}" y="${H/2 + items.length * 130 + 40}" font-family="Inter, sans-serif" font-size="24" fill="#94a3b8" text-anchor="middle" font-weight="600">${scene.label}</text>
      </g>
    `;
  } else {
    content = `
      <g transform="translate(0, 100)">
        <rect x="${W/2 - 200}" y="${H/2 - 100}" width="400" height="200" rx="24" fill="#1e293b" stroke="${accent}" stroke-width="2" opacity="0.8"/>
        <text x="${W/2}" y="${H/2}" font-family="Inter, sans-serif" font-size="32" fill="#94a3b8" text-anchor="middle">${scene.label}</text>
      </g>
    `;
  }

  return base + `
      ${content}
      <text x="40" y="${H - 50}" font-family="Inter, sans-serif" font-size="20" fill="#94a3b8" font-weight="600">AI-GENERATED ILLUSTRATION · Scene ${sceneNum}</text>
    </svg>
  `;
}
