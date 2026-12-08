// Word-level alignment: transcribes a narration clip with Whisper (open source, runs locally via
// transformers.js / ONNX) and maps the *script* words onto the measured word times.
import { spawnSync } from "node:child_process";

import { ENGLISH_WHISPER, MULTILINGUAL_WHISPER } from "./lib/languages.mjs";

const asrPromises = new Map();
async function getAsr(multilingual) {
  const model = multilingual ? MULTILINGUAL_WHISPER : ENGLISH_WHISPER;
  if (!asrPromises.has(model)) {
    asrPromises.set(
      model,
      (async () => {
        const { pipeline } = await import("@huggingface/transformers");
        console.log(`Loading Whisper model ${model} for caption timing (first run downloads ~40-80 MB)...`);
        return pipeline("automatic-speech-recognition", model, { device: "cpu" });
      })(),
    );
  }
  return asrPromises.get(model);
}

function decode16k(ffmpegPath, file) {
  const r = spawnSync(ffmpegPath, ["-v", "error", "-i", file, "-f", "f32le", "-ac", "1", "-ar", "16000", "pipe:1"], {
    maxBuffer: 256 * 1024 * 1024,
  });
  if (r.status !== 0) throw new Error(`ffmpeg decode failed: ${r.stderr?.toString()}`);
  const buf = r.stdout;
  const copy = new Uint8Array(buf.length);
  copy.set(buf);
  return new Float32Array(copy.buffer);
}

const norm = (s) => s.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");

/** Piecewise-linear map from a character fraction of the script to a time, anchored on Whisper's word times. */
function buildMap(heard) {
  const total = heard.reduce((a, w) => a + Math.max(1, norm(w.text).length), 0);
  const points = [{ f: 0, t: heard[0].start }];
  let acc = 0;
  for (const w of heard) {
    const len = Math.max(1, norm(w.text).length);
    points.push({ f: acc / total, t: w.start });
    acc += len;
    points.push({ f: acc / total, t: w.end });
  }
  points.sort((a, b) => a.f - b.f || a.t - b.t);
  return (f) => {
    if (f <= points[0].f) return points[0].t;
    for (let i = 1; i < points.length; i++) {
      if (f <= points[i].f) {
        const a = points[i - 1];
        const b = points[i];
        return b.f === a.f ? b.t : a.t + ((f - a.f) / (b.f - a.f)) * (b.t - a.t);
      }
    }
    return points[points.length - 1].t;
  };
}

/** `whisperLanguage`: null/undefined = English model; otherwise a Whisper language name such as "hindi". */
export async function alignWords(wavPath, text, ffmpegPath, duration, whisperLanguage = null) {
  const asr = await getAsr(!!whisperLanguage);
  const audio = decode16k(ffmpegPath, wavPath);
  const out = await asr(
    audio,
    whisperLanguage
      ? { return_timestamps: "word", language: whisperLanguage, task: "transcribe" }
      : { return_timestamps: "word" },
  );
  const heard = (out.chunks ?? [])
    .filter((c) => c.timestamp?.[0] != null && norm(c.text).length)
    .map((c) => ({ text: c.text, start: c.timestamp[0], end: c.timestamp[1] ?? c.timestamp[0] + 0.2 }));
  if (heard.length < 2) throw new Error("Whisper returned too few words");

  const words = text.split(/\s+/).filter(Boolean);
  const lens = words.map((w) => Math.max(1, norm(w).length));
  const total = lens.reduce((a, b) => a + b, 0);
  const at = buildMap(heard);
  let acc = 0;
  let prevEnd = 0;
  const result = words.map((word, i) => {
    const start = Math.max(prevEnd, at(acc / total));
    acc += lens[i];
    const end = Math.max(start + 0.05, at(acc / total));
    prevEnd = end;
    return { word, start: Number(start.toFixed(3)), end: Number(end.toFixed(3)) };
  });
  // Close small gaps so captions never go blank mid-sentence; last word holds to the end of speech.
  for (let i = 0; i < result.length - 1; i++) result[i].end = result[i + 1].start;
  const last = result[result.length - 1];
  last.end = Number(Math.max(last.end, Math.min(duration, heard[heard.length - 1].end + 0.1)).toFixed(3));
  return result;
}

