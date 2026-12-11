// Language table for narration and caption timing. Episode field: "language" (default "en").
//   kokoro : Kokoro (kokoro-js) only ships English voices, so other languages use Edge neural voices (free, needs internet).
//   edge   : default Edge neural voice.
//   whisper: language name for the multilingual Whisper model (null = English-only model, faster).
export const DEFAULT_LANGUAGE = "en";

export const languages = {
  en: { name: "English (US)", kokoro: true, edge: "en-US-AvaNeural", whisper: null, speed: 1.2 },
  "en-GB": { name: "English (UK)", kokoro: true, edge: "en-GB-SoniaNeural", whisper: null, speed: 1.2 },
  "en-IN": { name: "English (India)", kokoro: false, edge: "en-IN-NeerjaNeural", whisper: null, speed: 1.2 },
  hi: { name: "Hindi", kokoro: false, edge: "hi-IN-SwaraNeural", whisper: "hindi", speed: 1.3 },
  es: { name: "Spanish", kokoro: false, edge: "es-ES-ElviraNeural", whisper: "spanish", speed: 1.1 },
  fr: { name: "French", kokoro: false, edge: "fr-FR-DeniseNeural", whisper: "french", speed: 1.1 },
  de: { name: "German", kokoro: false, edge: "de-DE-KatjaNeural", whisper: "german", speed: 1.1 },
  pt: { name: "Portuguese (Brazil)", kokoro: false, edge: "pt-BR-FranciscaNeural", whisper: "portuguese", speed: 1.1 },
  ar: { name: "Arabic", kokoro: false, edge: "ar-SA-ZariyahNeural", whisper: "arabic", speed: 1.1 },
};

export const MULTILINGUAL_WHISPER = "onnx-community/whisper-base_timestamped";
export const ENGLISH_WHISPER = "onnx-community/whisper-tiny.en_timestamped";

export const languageInfo = (code) => languages[code ?? DEFAULT_LANGUAGE];



