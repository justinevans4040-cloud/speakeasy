// Transcript post-processing: everything that turns raw Whisper output into the text the user wants.
// Pure functions, no DOM. Covered by scripts/test-text.mjs.

// Only known Whisper non-speech tags are stripped. A dictated parenthetical or
// bracketed aside is the user's words and stays.
const NON_SPEECH_TAG = /\s*(?:\[(?:music|laughter|laughs|applause|silence|noise|inaudible|blank_audio|sound|clapping|cheering|coughs|sighs|breathing|beep|ringing)[^\]]*\]|\((?:laughs|laughter|sighs|coughs|applause|music|inaudible|silence|noise|clapping|cheering|breathing)[^)]*\)|\*(?:laughs|sighs|coughs|applause|music|clapping|cheering)\*|♪+[^♪]*♪*)\s*/gi;

// Phrases Whisper is known to invent on silence or noise.
const HALLUCINATIONS = new Set([
  "you", "thank you", "thank you.", "thanks for watching", "thanks for watching!", "thank you for watching",
  "thank you so much for watching", "please subscribe", "bye", "bye.", "bye-bye", "so", "okay", ".", "...",
  "subtitles by the amara.org community", "i'm sorry", "oh", "hmm", "uh", "um",
]);

export function stripNonSpeech(text) {
  return String(text || "")
    .replace(NON_SPEECH_TAG, " ")
    // Whisper marks speaker turns with a leading "- " (or ">>"); dictation has one speaker.
    .replace(/(^|\s)(?:-|>>)\s+(?=\p{L})/gu, "$1")
    .replace(/\s{2,}/g, " ")
    .trim();
}

export function isLikelyHallucination(text, { durationSec = 0, meanRms = 1 } = {}) {
  const t = String(text || "").trim().toLowerCase().replace(/[!?,]+$/g, "").replace(/\s+/g, " ");
  if (!t) return true;
  if (/^[.\s…-]+$/.test(t)) return true;
  if (HALLUCINATIONS.has(t) || HALLUCINATIONS.has(t.replace(/\.$/, ""))) {
    // A real, deliberate "thank you" is usually short but loud; silence-born ones are quiet.
    return meanRms < 0.03 || durationSec > 6;
  }
  // The same short phrase repeated many times is a classic decoder loop.
  const words = t.split(" ");
  if (words.length >= 8) {
    const uniq = new Set(words);
    if (uniq.size <= 2) return true;
  }
  return false;
}

const FILLERS = /(^|[\s,])(?:u+m+|u+h+|e+r+m+|e+r+|h+m+|m+h*m+|a+h+)(?=$|[\s,.!?])[,]?/gi;

export function removeFillers(text) {
  let t = String(text || "");
  t = t.replace(FILLERS, "$1");
  // "you know" and "like" only when they are parenthetical (set off by commas).
  t = t.replace(/,\s*(?:you know|i mean|like),(\s*)/gi, ",$1");
  t = t.replace(/(^|[.!?]\s+)(?:you know|i mean|so,? like|like),\s*/gi, "$1");
  return tidySpacing(t);
}

const LEGIT_DOUBLES = new Set(["had", "that", "is", "was", "do", "can", "will", "very", "no", "yeah", "ha"]);
export function removeStutters(text) {
  // "I I think" -> "I think", "the the" -> "the" (case-insensitive, whole words only).
  // Legitimate doubles ("I had had enough", "that that") are grammar, not stutters.
  return String(text || "").replace(/\b(\w+)(\s+\1\b)+/gi, (m, w) => (LEGIT_DOUBLES.has(w.toLowerCase()) ? m : w));
}

export function tidySpacing(text) {
  return String(text || "")
    .replace(/[ \t]+/g, " ")
    .replace(/ +([,.!?;:])/g, "$1")
    // Missing space after , ; ! ? (never after "." or ":" so p.m., e.g., U.S., 3:30 and site.com survive).
    .replace(/([,;!?])(?=[A-Za-z])/g, "$1 ")
    .replace(/,\s*,/g, ",")
    .replace(/^[\s,]+/, "")
    .replace(/ *\n */g, "\n")
    .trim();
}

export function stripPunctuation(text) {
  return String(text || "").replace(/[.,!?;:]+(?=\s|$)/g, "").replace(/\s{2,}/g, " ").trim();
}

function escapeRegExp(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export function parseReplacements(raw) {
  const rules = [];
  for (const line of String(raw || "").split(/\r?\n/)) {
    const idx = line.indexOf("=");
    if (idx <= 0) continue;
    const spoken = line.slice(0, idx).trim();
    const replacement = line.slice(idx + 1).trim().replace(/\{newline\}/gi, "\n").replace(/\{tab\}/gi, "\t");
    if (!spoken) continue;
    rules.push({ spoken, replacement });
  }
  // Longest phrases first so "forge front systems" wins over "forge front".
  return rules.sort((a, b) => b.spoken.length - a.spoken.length);
}

export function applyReplacements(text, rules) {
  if (!rules?.length) return String(text || "");
  // Single pass over the original text: a replacement's output is never re-matched
  // by another rule ("alpha = beta" + "beta = gamma" turns alpha into beta, not gamma).
  const bySpoken = new Map(rules.map((r) => [r.spoken.toLowerCase(), r.replacement]));
  const alternation = rules.map((r) => escapeRegExp(r.spoken)).join("|");
  const re = new RegExp(`(?<![\\p{L}\\p{N}])(?:${alternation})(?![\\p{L}\\p{N}])`, "giu");
  return String(text || "").replace(re, (m) => bySpoken.get(m.toLowerCase()) ?? m);
}

// ---------- custom vocabulary (fuzzy correction toward the user's terms) ----------

export function parseVocabulary(raw) {
  const seen = new Set();
  const out = [];
  for (const line of String(raw || "").split(/\r?\n/)) {
    const term = line.trim();
    if (!term || seen.has(term.toLowerCase())) continue;
    seen.add(term.toLowerCase());
    out.push(term);
  }
  return out;
}

const NUMBER_WORDS = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve"];
const NUMBER_WORD_RE = new RegExp(`\\b(?:${NUMBER_WORDS.join("|")})\\b`, "g");

// Comparison key: case, accents, punctuation and spelled-out numbers don't matter ("line two" == "Line 2").
function squash(s) {
  return s.toLowerCase().normalize("NFKD").replace(NUMBER_WORD_RE, (w) => String(NUMBER_WORDS.indexOf(w))).replace(/[^\p{L}\p{N}]/gu, "");
}

export function levenshtein(a, b) {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;
  let prev = new Array(b.length + 1);
  let cur = new Array(b.length + 1);
  for (let j = 0; j <= b.length; j++) prev[j] = j;
  for (let i = 1; i <= a.length; i++) {
    cur[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + cost);
    }
    [prev, cur] = [cur, prev];
  }
  return prev[b.length];
}

// Light phonetic key: collapses spellings that sound alike ("ph"/"f", "ck"/"k", doubled letters, vowels after the first letter).
export function soundKey(s) {
  let t = squash(s)
    .replace(/ph/g, "f").replace(/ck/g, "k").replace(/q/g, "k").replace(/x/g, "ks")
    .replace(/c(?=[eiy])/g, "s").replace(/c/g, "k").replace(/z/g, "s").replace(/dg/g, "j")
    .replace(/gh/g, "g").replace(/wr/g, "r").replace(/kn/g, "n").replace(/y/g, "i");
  if (!t) return t;
  const first = t[0];
  t = first + t.slice(1).replace(/[aeiouhw]/g, "");
  return t.replace(/(.)\1+/g, "$1");
}

export function applyVocabulary(text, terms) {
  if (!terms?.length) return text;
  const tokens = String(text).split(/(\s+)/); // keep whitespace tokens
  const wordIdx = [];
  tokens.forEach((tok, i) => { if (!/^\s+$/.test(tok) && tok) wordIdx.push(i); });
  const used = new Set();
  const replacements = []; // {from, to, term}
  // Multi-word terms first so "Ms. Alvarez" wins over "Alvarez".
  const ordered = [...terms].sort((a, b) => b.trim().split(/\s+/).length - a.trim().split(/\s+/).length || b.length - a.length);

  for (const term of ordered) {
    const termSquash = squash(term);
    if (termSquash.length < 2) continue;
    const termWords = term.trim().split(/\s+/).length;
    const termKey = soundKey(term);
    for (let w = 0; w < wordIdx.length; w++) {
      // Same word count first, so "Line 2" is never matched against just "Line".
      for (const span of [termWords, termWords + 1, termWords - 1]) {
        if (span < 1 || w + span > wordIdx.length) continue;
        const ids = wordIdx.slice(w, w + span);
        if (ids.some((id) => used.has(id))) continue;
        const raw = ids.map((id) => tokens[id]).join(" ");
        const lead = raw.match(/^[^\p{L}\p{N}]*/u)[0];
        const trail = raw.match(/[^\p{L}\p{N}]*$/u)[0];
        const core = raw.slice(lead.length, raw.length - trail.length);
        const coreSquash = squash(core);
        if (!coreSquash) continue;
        let match = coreSquash === termSquash;
        if (!match && span >= termWords && termSquash.length >= 4 && coreSquash[0] === termSquash[0]) {
          const dist = levenshtein(coreSquash, termSquash);
          const allowed = termSquash.length >= 9 ? 2 : 1;
          match = dist <= allowed || (soundKey(core) === termKey && Math.abs(coreSquash.length - termSquash.length) <= 2);
        }
        if (match && core !== term) {
          replacements.push({ ids, value: lead + term + trail });
          ids.forEach((id) => used.add(id));
          break;
        } else if (match) {
          ids.forEach((id) => used.add(id));
          break;
        }
      }
    }
  }
  if (!replacements.length) return text;
  for (const { ids, value } of replacements) {
    tokens[ids[0]] = value;
    for (let k = 1; k < ids.length; k++) {
      tokens[ids[k]] = "";
      // remove the whitespace token that preceded the merged word
      if (ids[k] - 1 >= 0 && /^\s+$/.test(tokens[ids[k] - 1])) tokens[ids[k] - 1] = "";
    }
  }
  return tokens.join("");
}

// ---------- voice commands ----------

// Structural commands (new line/paragraph, quotes, parens) apply anywhere: those
// phrases are almost never dictated as content. Punctuation commands apply only
// at the end of a phrase or standing alone, so dictating "the trial period ends
// Friday" or "use a comma here" keeps the words instead of eating them as marks.
const PUNCT_COMMANDS = [
  [/\b(?:new paragraph|next paragraph)\b[.,!?]*/gi, "\u0000P"],
  [/\b(?:new line|next line|line break)\b[.,!?]*/gi, "\u0000N"],
  [/\b(?:open quote|begin quote)\b[.,!?]*/gi, "\u0000<"],
  [/\b(?:close quote|end quote|unquote)\b[.,!?]*/gi, "\u0000>"],
  [/\bopen (?:paren|parenthesis)\b[.,!?]*/gi, "\u0000("],
  [/\bclose (?:paren|parenthesis)\b[.,!?]*/gi, "\u0000)"],
];
const END_PUNCT_COMMANDS = [
  [/\b(?:full stop|period)\b[.,!?]*\s*$/i, "\u0000."],
  [/\bcomma\b[.,!?]*\s*$/i, "\u0000,"],
  [/\bquestion mark\b[.,!?]*\s*$/i, "\u0000?"],
  [/\bexclamation (?:point|mark)\b[.,!?]*\s*$/i, "\u0000!"],
  [/\bsemicolon\b[.,!?]*\s*$/i, "\u0000;"],
  [/\bcolon\b[.,!?]*\s*$/i, "\u0000:"],
];

export const COMMAND_HELP = [
  ["new line", "Starts a new line"],
  ["new paragraph", "Starts a new paragraph"],
  ["period / full stop", "."],
  ["comma", ","],
  ["question mark", "?"],
  ["exclamation point", "!"],
  ["colon / semicolon", ": ;"],
  ["open quote / close quote", "“ ”"],
  ["open paren / close paren", "( )"],
  ["scratch that", "Removes the last thing you dictated"],
  ["stop dictating", "Stops listening"],
];

// Returns { text, action } where action is "scratch" | "stop" | null.
export function applyVoiceCommands(text) {
  const t = String(text || "").trim();
  const bare = t.toLowerCase().replace(/[.,!?]+/g, "").trim();
  if (/^(?:scratch that|delete that|undo that)$/.test(bare)) return { text: "", action: "scratch" };
  let action = null;
  let body = t;
  const stopRe = /,?\s*\b(?:stop dictating|stop listening)\b[.,!?]*\s*$/i;
  if (stopRe.test(body)) { action = "stop"; body = body.replace(stopRe, ""); }
  for (const [re, mark] of PUNCT_COMMANDS) body = body.replace(re, mark);
  for (const [re, mark] of END_PUNCT_COMMANDS) body = body.replace(re, mark);
  // Resolve markers: remove Whisper's own punctuation right before a spoken mark, attach marks to the previous word.
  body = body
    .replace(/\s*\u0000P\s*/g, "\n\n")
    .replace(/\s*\u0000N\s*/g, "\n")
    .replace(/[.,!?;:]*\s*\u0000([.,?!;:])\s*/g, "$1 ")
    .replace(/\s*\u0000<\s*/g, " “")
    .replace(/[.,]?\s*\u0000>\s*/g, "” ")
    .replace(/\s*\u0000\(\s*/g, " (")
    .replace(/[.,]?\s*\u0000\)\s*/g, ") ");
  body = body.replace(/[ \t]+\n/g, "\n").replace(/\n[ \t]+/g, "\n").replace(/[ \t]{2,}/g, " ").replace(/^ +| +$/g, "");
  return { text: body, action };
}

// ---------- capitalization ----------

// A period after these doesn't end a sentence ("Dr. Lee", "5 p.m. today", "e.g. this").
const ABBREVIATION_END = /(?:^|[\s("“])(?:mr|mrs|ms|dr|prof|sr|jr|st|mt|vs|etc|approx|dept|est|fig|inc|ltd|co|corp|no|vol|a\.m|p\.m|e\.g|i\.e|u\.s|cf)\.$/i;

// Lowercases a capitalized first word when the text continues a sentence, unless it looks like a
// name: "I", acronyms, the user's vocabulary, or a word already written capitalized mid-sentence.
export function lowerContinuation(text, precedingText = "", vocabulary = []) {
  return String(text || "").replace(/^(\s*)(\p{Lu})([\p{Ll}'’-][\p{L}'’-]*)?/u, (m, sp, c, rest = "") => {
    const word = c + rest;
    if (!rest || /^I(['’]\p{L}+)?$/u.test(word)) return m;
    if (vocabulary.some((v) => v.split(/\s+/)[0] === word)) return m;
    if (new RegExp(`[\\p{Ll}\\d,;:]\\s+${escapeRegExp(word)}\\b`, "u").test(precedingText)) return m;
    return sp + c.toLowerCase() + rest;
  });
}

export function capitalize(text, precedingText = "", vocabulary = []) {
  const before = String(precedingText || "").replace(/\s+$/, "");
  const atSentenceStart = !before || /[.!?]["”')\]]*$/.test(before) || /\n\s*$/.test(precedingText || "");
  let t = String(text || "");
  t = t.replace(/\bi\b(?=['’]?(?:m|ll|d|ve|s)?\b)/g, "I");
  if (atSentenceStart) t = t.replace(/^(\s*["“(]?)(\p{Ll})/u, (_, p, c) => p + c.toUpperCase());
  else if (before) t = lowerContinuation(t, before, vocabulary);
  t = t.replace(/([.!?]["”')\]]*\s+|\n\s*)(\p{Ll})/gu, (m, p, c, offset, whole) => {
    if (p[0] === "." && ABBREVIATION_END.test(whole.slice(0, offset + 1))) return m;
    return p + c.toUpperCase();
  });
  return t;
}

// ---------- profanity ----------

const PROFANITY = [
  "fuck", "fucks", "fucked", "fucker", "fuckers", "fucking", "motherfucker", "motherfucking", "shit", "shits", "shitty",
  "bullshit", "horseshit", "damn", "goddamn", "dammit", "bitch", "bitches", "bastard", "bastards", "asshole", "assholes",
  "dick", "dicks", "dickhead", "piss", "pissed", "crap", "cunt", "cunts", "prick", "wanker", "bollocks", "twat", "slut", "whore",
];
const PROFANITY_RE = new RegExp(`\\b(?:${PROFANITY.join("|")})\\b`, "gi");

export function maskProfanity(text) {
  return String(text || "").replace(PROFANITY_RE, (w) => w[0] + "*".repeat(Math.max(1, w.length - 1)));
}

// ---------- full pipeline ----------

// soft.end: this phrase was cut at a short breath, so the period the model adds is not a real
// sentence end. soft.start: the previous phrase was cut that way, so this one continues it.
export function processSegment(raw, settings, precedingText = "", soft = {}) {
  let text = stripNonSpeech(raw);
  if (!text) return { text: "", action: null };
  if (soft.end) text = text.replace(/(?:\.{3}|…|\.)\s*$/, "");
  const polished = settings.defaultMode === "polished";
  if (!settings.autoPunctuation) text = stripPunctuation(text);
  let action = null;
  if (settings.voiceCommands) {
    const r = applyVoiceCommands(text);
    text = r.text;
    action = r.action;
    if (action === "scratch") return { text: "", action };
  }
  if (settings.removeFillers || polished) text = removeFillers(text);
  if (polished) text = removeStutters(text);
  if (settings.customVocabulary) text = applyVocabulary(text, parseVocabulary(settings.customVocabulary));
  if (settings.applyReplacements && settings.replacements) text = applyReplacements(text, parseReplacements(settings.replacements));
  const vocab = settings.customVocabulary ? parseVocabulary(settings.customVocabulary) : [];
  if (settings.smartCapitalization || polished) text = capitalize(text, precedingText, vocab);
  else if (soft.start && !/[.!?]["”')\]]*\s*$/.test(precedingText)) text = lowerContinuation(text, precedingText, vocab);
  if (polished && !soft.end && settings.autoPunctuation && text && !/[.!?…:;"”)\]]$/.test(text.trim()) && !/\n$/.test(text)) text = text.trim() + ".";
  if (settings.profanityFilter) text = maskProfanity(text);
  text = text.replace(/[ \t]+/g, " ").replace(/^ +| +$/g, "");
  return { text, action };
}

// Joins new text onto existing text with sensible spacing.
export function joinText(before, addition) {
  if (!addition) return "";
  if (!before) return addition.replace(/^\s+/, "");
  if (/^\n/.test(addition) || /[\s\n]$/.test(before)) return addition.replace(/^ +/, "");
  if (/^[,.!?;:)”]/.test(addition)) return addition;
  return " " + addition;
}

export function countWords(text) {
  const t = String(text || "").trim();
  return t ? t.split(/\s+/).length : 0;
}
