export const LANGUAGES = [
  ["en", "English"], ["es", "Spanish — Español"], ["fr", "French — Français"], ["de", "German — Deutsch"],
  ["it", "Italian — Italiano"], ["pt", "Portuguese — Português"], ["nl", "Dutch — Nederlands"], ["pl", "Polish — Polski"],
  ["sv", "Swedish — Svenska"], ["tr", "Turkish — Türkçe"], ["ru", "Russian — Русский"], ["uk", "Ukrainian — Українська"],
  ["ar", "Arabic — العربية"], ["hi", "Hindi — हिन्दी"], ["ja", "Japanese — 日本語"], ["ko", "Korean — 한국어"],
  ["zh", "Chinese — 中文"], ["vi", "Vietnamese — Tiếng Việt"], ["id", "Indonesian — Bahasa Indonesia"], ["tl", "Filipino — Tagalog"],
];

const EN = { fast: "Xenova/whisper-tiny.en", balanced: "Xenova/whisper-base.en", best: "Xenova/whisper-small.en" };
const MULTI = { fast: "Xenova/whisper-base", balanced: "Xenova/whisper-base", best: "Xenova/whisper-small" };

export function modelFor({ language, quality, translate }) {
  const english = language === "en" && !translate;
  return (english ? EN : MULTI)[quality] || (english ? EN.balanced : MULTI.balanced);
}

export function isMultilingual(modelId) {
  return !/\.en$/.test(modelId);
}

export function languageName(code) {
  return (LANGUAGES.find(([c]) => c === code) || [code, code])[1].split(" — ")[0];
}

export const QUALITY_LABEL = { fast: "Fast", balanced: "Balanced", best: "Best Accuracy" };
