// SpeakEasy — Dictation Room controller.
import * as T from "./lib/text.js";
import * as X from "./lib/export.js";
import { Microphone, Segmenter, SAMPLE_RATE, concat } from "./lib/audio.js";
import { Recognizer } from "./lib/asr.js";
import { sessions as DB, audio as AudioDB, newId } from "./lib/db.js";
import { LANGUAGES, modelFor, isMultilingual, languageName, QUALITY_LABEL } from "./lib/languages.js";
import { POLICY_HTML } from "./lib/policy.js";

const api = window.speakeasy;
const $ = (id) => document.getElementById(id);
const SETTINGS_KEY = "speakeasy_settings_v2";
const ACTIVE_KEY = "speakeasy_active_session";

const DEFAULTS = {
  language: "en", translate: false, quality: "balanced", livePreview: true, autoPunctuation: true, smartCapitalization: true,
  removeFillers: false, profanityFilter: false, defaultMode: "raw", insertAt: "caret",
  customVocabulary: "", replacements: "", applyReplacements: true, voiceCommands: true,
  microphone: "default", noiseSuppression: true, echoCancellation: true, autoGainControl: true, silenceSensitivity: "5", pauseMs: "800", audioCues: false,
  anywhereEnabled: true, anywhereShortcut: "Control+Shift+Space", anywhereAutoPaste: true, anywhereRestoreClipboard: true, anywhereKeep: true, trayMode: false,
  autoSave: true, retainAudio: false,
  exportFormat: "txt", includeHeader: true, includeDate: true,
  textSize: "standard", transcriptFont: "serif", highContrast: false, reducedMotion: false, spellcheck: true,
};

// ---------------- state ----------------
let settings = loadSettings();
let info = { version: "", packaged: false };
let license = { access: "checking" };
let licenseReceivedAt = Date.now();
let modelList = [];
const downloads = new Map(); // id -> pct
let session = null;
let saveTimer = null;
let lastInsert = null;
let rec = null;
let recording = null;
let finishing = false;
let pendingConfirm = null;
let lastFocus = null;

// ---------------- helpers ----------------
const ENUMS = {
  language: null, quality: ["fast", "balanced", "best"], defaultMode: ["raw", "polished"],
  insertAt: ["caret", "end"], pauseMs: ["500", "800", "1200", "2000"],
  anywhereShortcut: ["Control+Shift+Space", "Control+Alt+Space", "Alt+Shift+D", "Control+Alt+D", "F9", "F10"],
  exportFormat: ["txt", "md", "docx", "json", "srt", "vtt"],
  textSize: ["standard", "large", "xlarge"], transcriptFont: ["serif", "sans", "mono"],
  silenceSensitivity: ["1", "2", "3", "4", "5", "6", "7", "8", "9", "10"],
};
function sanitizeSettings(raw) {
  // Stored settings are untrusted input (older versions, corruption, hand edits):
  // a wrong type here used to crash boot (e.g. anywhereShortcut.replace on a number).
  const out = { ...DEFAULTS };
  if (!raw || typeof raw !== "object") return out;
  for (const [k, def] of Object.entries(DEFAULTS)) {
    const v = raw[k];
    if (typeof def === "boolean") { if (typeof v === "boolean") out[k] = v; }
    else if (typeof v === "string") {
      if (k === "language") { if (LANGUAGES.some(([c]) => c === v)) out[k] = v; }
      else if (ENUMS[k]) { if (ENUMS[k].includes(v)) out[k] = v; }
      else out[k] = v.slice(0, 20000);
    }
  }
  if (out.language === "en") out.translate = false;
  return out;
}
function loadSettings() {
  try {
    const v2 = JSON.parse(localStorage.getItem(SETTINGS_KEY) || "null");
    if (v2) return sanitizeSettings(v2);
    const v1 = JSON.parse(localStorage.getItem("speakeasy_settings_v1") || "null");
    if (v1) {
      const migrated = { ...DEFAULTS };
      for (const k of Object.keys(DEFAULTS)) if (k in v1 && k !== "language") migrated[k] = v1[k];
      if (!["txt", "md", "json"].includes(migrated.exportFormat)) migrated.exportFormat = "txt";
      migrated.silenceSensitivity = "5";
      return sanitizeSettings(migrated);
    }
  } catch {}
  return { ...DEFAULTS };
}
function saveSettings() { localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings)); }

function setStatus(text, mode = "idle") { $("statusText").textContent = text; $("statusPill").dataset.mode = mode; }
function toast(text, tone = "") {
  const el = document.createElement("div");
  el.className = "toast";
  if (tone) el.dataset.tone = tone;
  el.textContent = text;
  $("toasts").append(el);
  setTimeout(() => el.remove(), tone === "err" || tone === "warn" ? 7000 : 3800);
}
const fmtDuration = (ms) => { const s = Math.round((ms || 0) / 1000); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`; };
const fmtBytes = (b) => (b >= 1e9 ? `${(b / 1e9).toFixed(1)} GB` : b >= 1e6 ? `${Math.round(b / 1e6)} MB` : `${Math.round((b || 0) / 1e3)} KB`);
const plural = (n, w) => `${n} ${w}${n === 1 ? "" : "s"}`;
const canDictate = () => license.access === "trial" || license.access === "paid";
const currentModel = () => modelFor(settings);
const modelInfo = (id) => modelList.find((m) => m.id === id);
const shortcutLabel = (acc) => acc.replace("Control", "Ctrl").split("+").join(" + ");

// ---------------- dialogs ----------------
function openDialog(id, focusSel) {
  lastFocus = document.activeElement;
  $(id).hidden = false;
  const target = focusSel ? $(id).querySelector(focusSel) : $(id).querySelector("button, [tabindex]");
  target?.focus();
}
function closeDialog(id) {
  $(id).hidden = true;
  if (lastFocus instanceof HTMLElement) lastFocus.focus();
}
function confirmAction(title, text, okLabel, fn) {
  $("confirmTitle").textContent = title;
  $("confirmText").textContent = text;
  $("btnConfirmOk").textContent = okLabel;
  pendingConfirm = fn;
  openDialog("confirm", "#btnConfirmCancel");
}
document.addEventListener("keydown", (e) => {
  const open = [...document.querySelectorAll(".overlay")].find((o) => !o.hidden);
  if (!open || e.key !== "Tab") return;
  const items = [...open.querySelectorAll("button, input, select, textarea, [tabindex]:not([tabindex='-1'])")].filter((x) => !x.disabled && x.offsetParent);
  if (!items.length) return;
  const first = items[0], last = items[items.length - 1];
  if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
  else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
});

// ---------------- views ----------------
function showView(name) {
  document.body.dataset.view = name;
  for (const p of document.querySelectorAll("[data-view-panel]")) p.hidden = p.dataset.viewPanel !== name;
  for (const b of document.querySelectorAll("[data-nav]")) {
    const on = b.dataset.nav === name;
    b.classList.toggle("active", on);
    if (on) b.setAttribute("aria-current", "page"); else b.removeAttribute("aria-current");
  }
  if (name === "sessions") renderSessions();
  if (name === "settings") { enumerateMicrophones(); renderModels(); updateStorage(); }
}
function showTab(name) {
  for (const t of document.querySelectorAll("[data-tab]")) { const on = t.dataset.tab === name; t.classList.toggle("active", on); t.setAttribute("aria-selected", String(on)); }
  for (const p of document.querySelectorAll("[data-pane]")) p.classList.toggle("active", p.dataset.pane === name);
}

// ---------------- settings form ----------------
function buildForm() {
  $("setLanguage").innerHTML = LANGUAGES.map(([c, n]) => `<option value="${c}">${n}</option>`).join("");
  const fmts = Object.entries(X.FORMATS).map(([k, f]) => `<option value="${k}">${f.label}</option>`).join("");
  $("setExportFormat").innerHTML = fmts;
  $("exportFormat").innerHTML = Object.entries(X.FORMATS).map(([k]) => `<option value="${k}">.${k}</option>`).join("");
  $("commandTable").querySelector("tbody").innerHTML = T.COMMAND_HELP.map(([say, does]) => `<tr><td>“${say}”</td><td>${does}</td></tr>`).join("");
}
function populateForm() {
  const form = $("settingsForm");
  for (const [key, value] of Object.entries(settings)) {
    const el = form.elements.namedItem(key);
    if (!el || el === document.activeElement) continue; // never reset the field being typed in
    if (el instanceof RadioNodeList) el.value = value;
    else if (el.type === "checkbox") el.checked = Boolean(value);
    else el.value = value;
  }
  $("sensitivityOut").textContent = `${settings.silenceSensitivity}/10`;
  form.elements.namedItem("translate").disabled = settings.language === "en";
  $("exportFormat").value = settings.exportFormat;
}
function applySettings() {
  const b = document.body.dataset;
  b.textSize = settings.textSize;
  b.font = settings.transcriptFont;
  b.highContrast = String(settings.highContrast);
  b.reducedMotion = String(settings.reducedMotion);
  $("transcript").spellcheck = Boolean(settings.spellcheck);
  for (const btn of document.querySelectorAll("[data-mode-choice]")) btn.setAttribute("aria-checked", String(btn.dataset.modeChoice === settings.defaultMode));
  const m = currentModel();
  const langLabel = settings.translate ? `${languageName(settings.language)} → English` : languageName(settings.language);
  $("engineChip").textContent = `${QUALITY_LABEL[settings.quality]} · ${langLabel} · on this PC`;
  $("aboutModel").textContent = m.replace("Xenova/", "");
  $("anywhereHint").textContent = shortcutLabel(settings.anywhereShortcut);
  $("aboutAnywhere").innerHTML = settings.anywhereShortcut.split("+").map((k) => `<kbd>${k.replace("Control", "Ctrl")}</kbd>`).join("+");
  renderQualityStatus();
  checkEngineAvailability();
  if (recording?.seg) recording.seg.configure({ sensitivity: settings.silenceSensitivity, pauseMs: settings.pauseMs });
}
async function pushPrefs() {
  if (!api) return;
  const r = await api.setPrefs({
    trayMode: settings.trayMode,
    anywhere: { enabled: settings.anywhereEnabled, shortcut: settings.anywhereShortcut, autoPaste: settings.anywhereAutoPaste, restoreClipboard: settings.anywhereRestoreClipboard },
  });
  $("shortcutStatus").textContent = !settings.anywhereEnabled ? "Dictate Anywhere is off." : r?.ok ? `Ready: press ${shortcutLabel(settings.anywhereShortcut)} in any app.` : r?.message || "That shortcut is not available.";
}
function onSettingChange(e) {
  const el = e.target;
  if (!el.name || !(el.name in DEFAULTS)) return;
  const prevModel = currentModel();
  settings[el.name] = el.type === "checkbox" ? el.checked : el.value;
  if (el.name === "language" && settings.language === "en") settings.translate = false;
  saveSettings();
  populateForm();
  applySettings();
  if (el.name.startsWith("anywhere") || el.name === "trayMode") pushPrefs();
  if (currentModel() !== prevModel) prewarm();
}

// ---------------- license ----------------
function trialLeftMs() {
  if (!license.trialEndsAt) return 0;
  return Math.max(0, license.trialEndsAt - (Date.now() - licenseReceivedAt + (license.serverNow || licenseReceivedAt)));
}
function fmtLeft(ms) {
  const h = Math.floor(ms / 3600000), d = Math.floor(h / 24), m = Math.floor((ms % 3600000) / 60000);
  if (d >= 1) return `${plural(d, "day")} ${plural(h % 24, "hour")} left`;
  if (h >= 1) return `${plural(h, "hour")} ${plural(m, "minute")} left`;
  return `${plural(Math.max(1, m), "minute")} left`;
}
function applyLicense(next) {
  license = next || { access: "checking" };
  licenseReceivedAt = Date.now();
  renderLicense();
}
function renderLicense() {
  const a = license.access;
  document.body.dataset.access = a;
  const card = $("planCard");
  card.dataset.access = a;
  const meter = $("planMeter");
  const unlock = $("btnPlanUnlock");
  const banner = $("accessBanner");
  let detail = "";
  if (a === "trial") {
    const left = trialLeftMs();
    $("planKicker").textContent = "Free trial · full access";
    $("planTitle").textContent = fmtLeft(left);
    $("planDetail").textContent = "Everything is unlocked. Keep it with a monthly plan or a one-time lifetime unlock.";
    meter.hidden = false;
    $("planMeterFill").style.width = `${Math.round((left / ((license.trialHours || 72) * 3600000)) * 100)}%`;
    unlock.hidden = false;
    unlock.textContent = "Unlock SpeakEasy";
    banner.hidden = left > 24 * 3600000;
    banner.dataset.tone = "trial";
    $("accessBannerTitle").textContent = `Your free trial ends in ${fmtLeft(left).replace(" left", "")}.`;
    $("accessBannerText").textContent = " Unlock now to keep dictating without interruption.";
    detail = `<strong>Free trial</strong><span>${fmtLeft(left)} of full access. Started on this PC; no account needed.</span>`;
  } else if (a === "paid") {
    const lifetime = license.plan === "lifetime";
    $("planKicker").textContent = lifetime ? "Lifetime access" : "Monthly plan";
    $("planTitle").textContent = lifetime ? "Unlocked for good" : "Subscription active";
    $("planDetail").textContent = lifetime ? "Thank you for supporting SpeakEasy. All future updates included." : license.expires ? `Renews or ends ${new Date(license.expires).toLocaleDateString()}` : "Thank you for supporting SpeakEasy.";
    meter.hidden = true;
    unlock.hidden = true;
    banner.hidden = true;
    detail = `<strong>${lifetime ? "Lifetime access" : "Monthly plan"}</strong><span>${lifetime ? "Paid once. Yours on every PC signed in with your Microsoft account." : `Billed monthly by Microsoft${license.expires ? `; current period runs to ${new Date(license.expires).toLocaleDateString()}` : ""}.`}</span>`;
  } else if (a === "expired") {
    $("planKicker").textContent = "Trial ended";
    $("planTitle").textContent = "Your sessions are safe";
    $("planDetail").textContent = "Read, copy and export everything you dictated. Unlock to keep dictating.";
    meter.hidden = true;
    unlock.hidden = false;
    unlock.textContent = "Unlock SpeakEasy";
    banner.hidden = false;
    banner.dataset.tone = "expired";
    $("accessBannerTitle").textContent = "Your 3-day free trial has ended.";
    $("accessBannerText").textContent = " Your sessions are still here to read, copy and export. Unlock to dictate again.";
    detail = `<strong>Trial ended</strong><span>Dictation and editing are paused. Nothing you dictated has been deleted.</span>`;
  } else {
    $("planKicker").textContent = "Checking your access";
    $("planTitle").textContent = "One moment…";
    $("planDetail").textContent = "";
    meter.hidden = true;
    unlock.hidden = true;
    banner.hidden = true;
    detail = "<strong>Checking…</strong>";
  }
  $("licenseDetail").innerHTML = detail;
  $("btnLicenseUnlock").hidden = a === "paid" && license.plan === "lifetime";
  $("btnManageSub").hidden = !(a === "paid" && license.plan === "monthly");
  $("priceMonthly").textContent = license.products?.monthly?.formattedPrice || "$2.99";
  $("priceLifetime").textContent = license.products?.lifetime?.formattedPrice || "$9.99";
  const locked = a === "expired";
  $("transcript").readOnly = locked;
  $("btnRecord").dataset.locked = String(locked);
  $("recordLabel").textContent = recording ? "Stop dictating" : locked ? "Unlock to dictate" : "Start dictating";
  for (const id of ["btnClear", "btnNewSession"]) $(id).disabled = locked;
  if (a === "trial" && license.trialEndsAt && trialLeftMs() === 0) api?.license.refresh().then(applyLicense);
}
function openPaywall(reason) {
  const kicker = $("paywallKicker"), title = $("paywallTitle"), text = $("paywallText");
  if (license.access === "expired") {
    kicker.textContent = "Your free trial has ended";
    title.textContent = "Keep the Dictation Room open";
    text.textContent = "Your sessions are safe. Choose an option to keep dictating.";
  } else {
    kicker.textContent = license.access === "trial" ? `Free trial · ${fmtLeft(trialLeftMs())}` : "Unlock SpeakEasy";
    title.textContent = "Unlock SpeakEasy";
    text.textContent = reason === "anywhere" ? "Dictate Anywhere is part of the full app." : "Private dictation that never leaves your PC. Pick the way you want to pay.";
  }
  $("paywallMsg").textContent = "Payment is handled by Microsoft Store. No SpeakEasy account needed.";
  openDialog("paywall", "#btnBuyLifetime");
}
let buying = false;
async function buy(plan) {
  if (buying) return;
  buying = true;
  const btn = plan === "monthly" ? $("btnBuyMonthly") : $("btnBuyLifetime");
  const other = plan === "monthly" ? $("btnBuyLifetime") : $("btnBuyMonthly");
  const label = btn.textContent;
  btn.disabled = true;
  other.disabled = true;
  btn.textContent = "Opening Microsoft Store…";
  $("paywallMsg").textContent = "Complete the purchase in the Microsoft Store window.";
  try {
    const r = await api.license.purchase(plan);
    if (r.license) applyLicense(r.license);
    if (r.ok && license.access === "paid") {
      $("paywallMsg").textContent = "Unlocked. Thank you!";
      toast(plan === "lifetime" ? "Lifetime access unlocked. Thank you!" : "Monthly plan active. Thank you!", "ok");
      setTimeout(() => closeDialog("paywall"), 900);
    } else {
      $("paywallMsg").textContent = r.message || (r.cancelled ? "No charge was made." : "The purchase did not complete.");
    }
  } catch (e) {
    $("paywallMsg").textContent = `Microsoft Store could not complete the purchase: ${e.message}`;
  } finally {
    buying = false;
    btn.disabled = false;
    other.disabled = false;
    btn.textContent = label;
  }
}
async function restorePurchases(msgEl) {
  msgEl.textContent = "Checking Microsoft Store for your purchases…";
  try {
    const r = await api.license.refresh();
    applyLicense(r);
    msgEl.textContent = r.access === "paid" ? `Restored: ${r.plan === "lifetime" ? "Lifetime access" : "Monthly plan"}.` : !r.packaged ? "Purchases and restore work in the Microsoft Store version of SpeakEasy." : r.storeAvailable ? "No SpeakEasy purchase was found for the Microsoft account signed in to Microsoft Store." : "Microsoft Store could not be reached. Check your connection and try again.";
    if (r.access === "paid") setTimeout(() => !$("paywall").hidden && closeDialog("paywall"), 900);
  } catch (e) {
    msgEl.textContent = `Could not check purchases: ${e.message}`;
  }
}

// ---------------- models ----------------
async function refreshModels() { if (api) modelList = await api.models.list(); renderQualityStatus(); renderModels(); checkEngineAvailability(); }
function renderQualityStatus() {
  for (const q of ["fast", "balanced", "best"]) {
    const id = modelFor({ ...settings, quality: q });
    const m = modelInfo(id);
    const el = document.querySelector(`[data-quality-status="${q}"]`);
    if (!el) continue;
    el.textContent = !m ? "" : m.bundled ? "Built in" : downloads.has(id) ? `Downloading ${downloads.get(id)}%` : m.installed ? "Downloaded" : `One-time ${fmtBytes(m.sizeBytes)} download`;
  }
}
function renderModels() {
  const box = $("modelList");
  if (!box) return;
  box.innerHTML = "";
  for (const m of modelList.filter((x) => !x.bundled)) {
    const row = document.createElement("div");
    row.className = "model-item";
    const status = downloads.has(m.id) ? `Downloading… ${downloads.get(m.id)}%` : m.installed ? `Downloaded · ${fmtBytes(m.sizeBytes)}` : `Not downloaded · ${fmtBytes(m.sizeBytes)}`;
    row.innerHTML = `<div><strong></strong><small></small></div><div class="model-actions"></div>`;
    row.querySelector("strong").textContent = `${m.label} speech model`;
    row.querySelector("small").textContent = status;
    const actions = row.querySelector(".model-actions");
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "button button-quiet";
    if (downloads.has(m.id)) { btn.textContent = "Cancel"; btn.onclick = () => api.models.cancel(m.id); }
    else if (m.installed) { btn.textContent = "Remove"; btn.onclick = async () => { await api.models.remove(m.id); refreshModels(); toast(`${m.label} model removed.`); }; }
    else { btn.textContent = "Download"; btn.onclick = () => downloadModel(m.id); }
    actions.append(btn);
    box.append(row);
  }
}
async function downloadModel(id) {
  if (!api) return;
  downloads.set(id, 0);
  renderModels(); renderQualityStatus(); checkEngineAvailability();
  const r = await api.models.download(id);
  downloads.delete(id);
  await refreshModels();
  if (r.ok) { toast("Speech model ready.", "ok"); prewarm(); }
  else if (!r.cancelled) toast(r.error || "Download failed.", "err");
}
function checkEngineAvailability() {
  const id = currentModel();
  const m = modelInfo(id);
  const banner = $("engineBanner");
  if (!m || m.installed) { if (banner.dataset.kind === "model") banner.hidden = true; return; }
  banner.hidden = false;
  banner.dataset.kind = "model";
  const dl = downloads.has(id);
  $("engineBannerTitle").textContent = dl ? `Downloading the ${m.label} model… ${downloads.get(id)}%` : `${m.label} needs a one-time ${fmtBytes(m.sizeBytes)} download.`;
  $("engineBannerText").textContent = dl ? " You can keep working; it is checked for integrity before use." : m.multilingual ? ` It powers ${settings.translate ? "translation" : languageName(settings.language)} dictation and stays on this PC.` : " Until then, SpeakEasy uses the built-in Balanced model.";
  $("engineProgress").hidden = !dl;
  $("engineProgressFill").style.width = `${downloads.get(id) || 0}%`;
  const act = $("btnEngineAction");
  act.hidden = false;
  act.textContent = dl ? "Cancel" : "Download now";
  act.onclick = () => (dl ? api.models.cancel(id) : downloadModel(id));
}
function effectiveModel() {
  const id = currentModel();
  const m = modelInfo(id);
  if (!m || m.installed) return id;
  if (!m.multilingual) return "Xenova/whisper-base.en";
  return null;
}

// ---------------- engine ----------------
function ensureRecognizer() {
  if (rec) return rec;
  rec = new Recognizer();
  rec.onLoaded = (m) => { console.info(`[engine] ${m.id} ready in ${m.ms} ms (weights ${m.pipelineMs} ms, ${m.threads} threads)`); $("ledgerEngine").textContent = `On this PC · ${m.threads} thread${m.threads === 1 ? "" : "s"}`; };
  return rec;
}
let prewarmTimer = null;
function prewarm() {
  clearTimeout(prewarmTimer);
  prewarmTimer = setTimeout(async () => {
    const id = effectiveModel();
    if (!id || !canDictate() || recording) return;
    try { await ensureRecognizer().load(id); } catch (e) { console.warn("prewarm", e); }
  }, 1200);
}

// ---------------- sessions ----------------
function blankSession() {
  const now = new Date().toISOString();
  return { id: newId(), title: "", createdAt: now, updatedAt: now, text: "", segments: [], durationMs: 0, speechMs: 0, dictatedWords: 0, language: settings.language, model: currentModel() };
}
async function loadInitialSession() {
  const legacy = localStorage.getItem("speakeasy_draft_v1");
  if (legacy && legacy.trim()) {
    const s = blankSession();
    s.title = "Recovered draft";
    s.text = legacy;
    await DB.put(s).catch(() => {});
    localStorage.removeItem("speakeasy_draft_v1");
  }
  const activeId = localStorage.getItem(ACTIVE_KEY);
  let s = activeId ? await DB.get(activeId).catch(() => null) : null;
  if (!s) s = blankSession();
  openSession(s, { quiet: true });
  updateSessionCount();
}
function openSession(s, { quiet = false } = {}) {
  session = s;
  localStorage.setItem(ACTIVE_KEY, s.id);
  $("transcript").value = s.text || "";
  $("sessionTitle").value = s.title || "";
  const end = $("transcript").value.length;
  $("transcript").setSelectionRange(end, end);
  lastInsert = null;
  updateStats();
  updateMeta();
  if (!quiet) { showView("dictation"); toast(`Opened “${X.sessionTitle(s)}”.`); }
}
function updateMeta() {
  if (!session) return;
  const created = new Date(session.createdAt);
  $("sessionMeta").textContent = session.text ? `Started ${created.toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })}` : "New session";
}
function updateStats() {
  const text = $("transcript").value;
  const words = T.countWords(text);
  $("statWords").textContent = plural(words, "word");
  $("statChars").textContent = plural(text.length, "character");
  const live = recording && recording.mode === "room" && !recording.stopping ? performance.now() - recording.startedAt : 0;
  $("statTime").textContent = `${fmtDuration((session?.durationMs || 0) + live)} dictated`;
  const pace = session?.speechMs > 8000 ? Math.round(session.dictatedWords / (session.speechMs / 60000)) : null;
  $("statPace").textContent = pace ? `${pace} wpm` : "— wpm";
}
function scheduleSave() {
  if (!session) return;
  session.text = $("transcript").value;
  session.title = $("sessionTitle").value.trim();
  session.updatedAt = new Date().toISOString();
  updateStats();
  updateMeta();
  if (!settings.autoSave) { $("savedState").textContent = "Not kept after you close (Settings → Privacy)"; return; }
  $("savedState").textContent = "Saving…";
  clearTimeout(saveTimer);
  saveTimer = setTimeout(flushSave, 400);
}
async function flushSave() {
  clearTimeout(saveTimer);
  if (!session || !settings.autoSave) return;
  if (!session.text.trim() && !session.title && !session.segments.length) { $("savedState").textContent = "Saved on this PC"; return; }
  try {
    await DB.put(session);
    $("savedState").textContent = "Saved on this PC";
    updateSessionCount();
  } catch (e) {
    $("savedState").textContent = "Could not save";
    toast(`Saving failed: ${e.message}`, "err");
  }
}
async function updateSessionCount() {
  try { $("sessionCount").textContent = String((await DB.all()).length); } catch {}
}
async function newSession() {
  if (recording) await stopDictation();
  await flushSave();
  openSession(blankSession(), { quiet: true });
  setStatus("New session");
  setTimeout(() => !recording && setStatus("Ready"), 1400);
  $("transcript").focus();
}

const objectUrls = [];
async function renderSessions() {
  objectUrls.splice(0).forEach((u) => URL.revokeObjectURL(u));
  const list = $("sessionList");
  const q = $("sessionSearch").value.trim().toLowerCase();
  let all = [];
  try { all = await DB.all(); } catch {}
  if (session && !all.some((s) => s.id === session.id) && session.text.trim()) all.unshift(session);
  const shown = q ? all.filter((s) => (s.title || "").toLowerCase().includes(q) || (s.text || "").toLowerCase().includes(q)) : all;
  list.innerHTML = "";
  $("sessionEmpty").hidden = shown.length > 0;
  $("sessionEmpty").textContent = q ? `No sessions match “${$("sessionSearch").value.trim()}”.` : settings.autoSave ? "No sessions yet. Your first dictation will appear here." : "Sessions are not being kept (Settings → Privacy & storage).";
  for (const s of shown) {
    const card = document.createElement("article");
    card.className = "session-card" + (session && s.id === session.id ? " current" : "");
    card.setAttribute("role", "listitem");
    const words = T.countWords(s.text);
    card.innerHTML = `<h3></h3><span class="meta"></span><p class="snippet"></p><div class="clips"></div><div class="session-actions"></div>`;
    card.querySelector("h3").textContent = X.sessionTitle(s);
    card.querySelector(".meta").textContent = `${new Date(s.updatedAt).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })} · ${plural(words, "word")} · ${fmtDuration(s.durationMs)} dictated${session && s.id === session.id ? " · open now" : ""}`;
    const snip = card.querySelector(".snippet");
    const text = (s.text || "").replace(/\s+/g, " ").trim();
    if (q && text.toLowerCase().includes(q)) {
      const i = text.toLowerCase().indexOf(q);
      const start = Math.max(0, i - 60);
      snip.append((start ? "…" : "") + text.slice(start, i));
      const mk = document.createElement("mark"); mk.textContent = text.slice(i, i + q.length); snip.append(mk);
      snip.append(text.slice(i + q.length, i + q.length + 140));
    } else snip.textContent = text.slice(0, 260) || "(empty)";
    try {
      const clips = await AudioDB.forSession(s.id);
      for (const c of clips) {
        const url = URL.createObjectURL(c.blob); objectUrls.push(url);
        const a = document.createElement("audio"); a.controls = true; a.src = url; a.preload = "none";
        a.setAttribute("aria-label", `Recording from ${new Date(c.createdAt).toLocaleTimeString()}`);
        card.querySelector(".clips").append(a);
        const dl = mkTool("Export audio", async () => saveBytes(new Uint8Array(await c.blob.arrayBuffer()), `${X.fileBaseName(s, true)} recording`, "wav", "WAV audio"));
        card.querySelector(".session-actions").append(dl);
      }
    } catch {}
    const actions = card.querySelector(".session-actions");
    actions.prepend(
      mkTool("Open", () => { flushSave().then(() => openSession(s)); }),
      mkTool("Copy", () => copyText(s.text)),
      mkTool(`Export .${settings.exportFormat}`, () => exportSession(s)),
      mkTool("Delete", () => confirmAction("Delete this session?", `“${X.sessionTitle(s)}” and any recordings with it will be permanently deleted from this PC.`, "Delete", async () => {
        await DB.remove(s.id);
        if (session && s.id === session.id) openSession(blankSession(), { quiet: true });
        renderSessions(); updateSessionCount(); toast("Session deleted.");
      })),
    );
    list.append(card);
  }
}
function mkTool(label, fn) { const b = document.createElement("button"); b.type = "button"; b.className = "tool"; b.textContent = label; b.onclick = fn; return b; }

// ---------------- copy / export ----------------
async function copyText(text) {
  const t = String(text || "").trim();
  if (!t) return toast("Nothing to copy yet.");
  try { await navigator.clipboard.writeText(t); toast(`Copied ${plural(T.countWords(t), "word")}.`, "ok"); }
  catch { toast("Copy failed. Select the text and press Ctrl+C.", "err"); }
}
async function saveBytes(data, base, ext, filterName) {
  if (!api) return;
  const r = await api.files.save({ suggestedName: base, ext, data, filterName });
  if (r.ok) toast(`Saved ${r.name}.`, "ok");
  return r;
}
async function exportSession(s, format = settings.exportFormat) {
  if (!String(s.text || "").trim()) return toast("Nothing to export yet.");
  const out = X.buildExport(format, s, { includeHeader: settings.includeHeader, appVersion: info.version });
  return saveBytes(out.data, X.fileBaseName(s, settings.includeDate), out.ext, X.FORMATS[format].label);
}

// ---------------- text insertion ----------------
function insertDictated(add) {
  const ta = $("transcript");
  const value = ta.value;
  let pos = settings.insertAt !== "end" ? ta.selectionEnd : value.length;
  if (pos == null || pos > value.length) pos = value.length;
  const before = value.slice(0, pos), after = value.slice(pos);
  const piece = T.joinText(before, add);
  if (!piece) return;
  const tail = after && !/^[\s,.!?;:)”]/.test(after) && !/\s$/.test(piece) ? " " : "";
  ta.value = before + piece + tail + after;
  const caret = pos + piece.length;
  ta.setSelectionRange(caret, caret);
  if (document.activeElement !== ta) ta.scrollTop = ta.scrollHeight * (caret / Math.max(1, ta.value.length)) - ta.clientHeight / 2;
  lastInsert = { start: pos, length: piece.length + tail.length, end: caret, value: ta.value };
  scheduleSave();
}
function scratchLast() {
  const ta = $("transcript");
  if (!lastInsert || ta.value !== lastInsert.value) return toast("Nothing to scratch.");
  ta.value = ta.value.slice(0, lastInsert.start) + ta.value.slice(lastInsert.start + lastInsert.length);
  ta.setSelectionRange(lastInsert.start, lastInsert.start);
  if (session.segments.length) session.segments.pop();
  lastInsert = null;
  scheduleSave();
  toast("Removed the last phrase.");
}

// ---------------- level meter ----------------
const levels = new Array(60).fill(0);
function drawLevel(rms) {
  levels.push(Math.min(1, Math.sqrt(rms) * 3.2)); levels.shift();
  const c = $("levelCanvas"), g = c.getContext("2d");
  g.clearRect(0, 0, c.width, c.height);
  const w = c.width / levels.length;
  for (let i = 0; i < levels.length; i++) {
    const h = Math.max(2, levels[i] * c.height);
    g.fillStyle = levels[i] > 0.85 ? "#f06a4f" : "#d8a649";
    g.globalAlpha = 0.35 + 0.65 * (i / levels.length);
    g.fillRect(i * w + 1, (c.height - h) / 2, w - 2, h);
  }
  g.globalAlpha = 1;
}
function clearLevel() { levels.fill(0); drawLevel(0); }

// ---------------- audio cues ----------------
let cueCtx = null;
function cue(kind) {
  if (!settings.audioCues) return;
  try {
    cueCtx = cueCtx || new AudioContext();
    const notes = kind === "start" ? [660, 880] : kind === "stop" ? [880, 520] : [300];
    notes.forEach((f, i) => {
      const o = cueCtx.createOscillator(), gn = cueCtx.createGain();
      o.frequency.value = f; o.type = "sine";
      const t = cueCtx.currentTime + i * 0.11;
      gn.gain.setValueAtTime(0.0001, t); gn.gain.exponentialRampToValueAtTime(0.12, t + 0.02); gn.gain.exponentialRampToValueAtTime(0.0001, t + 0.1);
      o.connect(gn).connect(cueCtx.destination); o.start(t); o.stop(t + 0.12);
    });
  } catch {}
}

// ---------------- dictation ----------------
function micErrorMessage(err) {
  if (err?.name === "NotAllowedError" || err?.name === "SecurityError") return { title: "Microphone access is blocked.", text: " Allow SpeakEasy in Windows Settings → Privacy & security → Microphone, then try again.", privacy: true };
  if (err?.name === "NotFoundError" || err?.name === "OverconstrainedError") return { title: "No microphone found.", text: " Plug in a microphone or headset, then try again." };
  if (err?.name === "NotReadableError") return { title: "The microphone is busy.", text: " Another app may be using it exclusively. Close it and try again." };
  return { title: "The microphone could not start.", text: ` ${err?.message || ""}` };
}
function showEngineIssue(title, text, actionLabel, action) {
  const b = $("engineBanner");
  b.hidden = false; b.dataset.kind = "issue";
  $("engineBannerTitle").textContent = title; $("engineBannerText").textContent = text;
  $("engineProgress").hidden = true;
  const btn = $("btnEngineAction");
  btn.hidden = !actionLabel; btn.textContent = actionLabel || ""; btn.onclick = action || null;
}

async function startDictation(mode = "room") {
  if (recording) {
    // Dictate Anywhere pressed while the room is recording: say so and clear the
    // overlay instead of leaving it "Listening" over a room recording.
    if (mode === "anywhere" && recording.mode === "room") {
      api.anywhere.state({ phase: "error", message: "Already dictating in SpeakEasy." });
      setTimeout(() => api.anywhere.cancel(), 2200);
    }
    return;
  }
  if (finishing) { toast("Finishing the last phrase… try again in a moment."); if (mode === "anywhere") api.anywhere.cancel(); return; }
  if (!canDictate()) {
    if (mode === "anywhere") api?.anywhere.cancel();
    if (license.access === "checking") return toast("Checking your access… try again in a moment.");
    return openPaywall(mode);
  }
  const model = effectiveModel();
  if (!model) {
    if (mode === "anywhere") { api.anywhere.state({ phase: "error", message: "Download the language model in SpeakEasy first." }); setTimeout(() => api.anywhere.cancel(), 2200); }
    showView("dictation");
    return toast(`Download the ${modelInfo(currentModel())?.label || ""} model to dictate in ${languageName(settings.language)}.`, "err");
  }
  if (model !== currentModel()) toast("Using the built-in Balanced model until Best Accuracy finishes downloading.");
  if (mode === "room" && license.access !== "expired" && $("engineBanner").dataset.kind === "issue") $("engineBanner").hidden = true;

  const r = ensureRecognizer();
  const opts = { model, multilingual: isMultilingual(model), language: settings.language, translate: settings.translate };
  recording = { mode, opts, mic: new Microphone(), startedAt: performance.now(), offset: session.durationMs || 0, pcm: [], pending: Promise.resolve(), previewAt: 0, buffer: "", segs: 0, stopping: false };
  setStatus("Starting microphone…", "busy");
  updateRecordUi();
  try {
    await recording.mic.start({ deviceId: settings.microphone, noiseSuppression: settings.noiseSuppression, echoCancellation: settings.echoCancellation, autoGainControl: settings.autoGainControl });
  } catch (err) {
    const m = micErrorMessage(err);
    recording = null;
    updateRecordUi();
    setStatus("Microphone problem", "err");
    if (mode === "anywhere") { api.anywhere.state({ phase: "error", message: m.title }); setTimeout(() => api.anywhere.cancel(), 2500); }
    showEngineIssue(m.title, m.text, m.privacy ? "Open microphone settings" : "Try again", m.privacy ? () => api?.openExternal("micPrivacy") : () => startDictation(mode));
    cue("error");
    return;
  }
  if (recording.mic.fellBack) toast("Your chosen microphone is not connected; using the Windows default.");
  const rr = recording;
  rr.seg = new Segmenter({
    sensitivity: settings.silenceSensitivity,
    pauseMs: settings.pauseMs,
    onEnd: (s) => onSegment(rr, s),
    onSettle: () => { rr.pending = rr.pending.then(() => settleSoft(rr)); },
  });
  rr.mic.onFrame = (frame, rms) => onFrame(rr, frame, rms);
  rr.mic.onEnded = () => { toast("The microphone was disconnected.", "err"); stopDictation(); };
  rr.timer = setInterval(() => { $("recordTimer").textContent = fmtDuration(performance.now() - rr.startedAt); if (rr.mode === "room") $("statTime").textContent = `${fmtDuration((session?.durationMs || 0) + performance.now() - rr.startedAt)} dictated`; }, 250);
  const loaded = r.loadedId === model;
  setStatus(loaded ? "Listening" : "Loading speech engine…", loaded ? "live" : "busy");
  if (!loaded) r.load(model).then(() => { if (recording === rr) setStatus("Listening", "live"); }).catch((e) => showEngineIssue("The speech engine could not start.", ` ${e.message}`, "Try again", () => { stopDictation().then(() => startDictation(mode)); }));
  cue("start");
  if (mode === "anywhere") api.anywhere.state({ phase: "listening" });
}

let lastOverlayPush = 0;
function onFrame(rr, frame, rms) {
  if (recording !== rr) return;
  if (settings.retainAudio && rr.mode === "room") {
    const i16 = new Int16Array(frame.length);
    for (let i = 0; i < frame.length; i++) i16[i] = Math.max(-32768, Math.min(32767, frame[i] * 32767));
    rr.pcm.push(i16);
  }
  rr.seg.push(frame, rms);
  drawLevel(rms);
  const now = performance.now();
  if (rr.mode === "anywhere" && now - lastOverlayPush > 70) { lastOverlayPush = now; api.anywhere.state({ phase: "listening", level: rms }); }
  if (settings.livePreview && rr.seg.inSpeech && rec.idle && now - rr.previewAt > 900 && rr.seg.frames.length * 32 > 1100) {
    rr.previewAt = now;
    const audio = rr.seg.current();
    rec.previewTranscribe(audio, rr.opts).then((res) => {
      if (!res || recording !== rr || !rr.seg.inSpeech) return;
      const t = T.stripNonSpeech(res.text);
      if (!t || T.isLikelyHallucination(t, { meanRms: 1 })) return;
      showLive(t);
      if (rr.mode === "anywhere") api.anywhere.state({ phase: "listening", preview: (rr.buffer ? rr.buffer + " " : "") + t });
    }).catch(() => {});
  }
}
function showLive(t) { $("liveText").textContent = t; $("liveLine").hidden = false; }
function hideLive() { $("liveLine").hidden = true; $("liveText").textContent = ""; }

// A phrase cut at a short breath turned out to be a sentence end: give it its period back.
function settleSoft(rr) {
  if (!rr.lastSoft) return;
  rr.lastSoft = false;
  if (!settings.autoPunctuation) return;
  if (rr.mode === "anywhere") {
    if (/[\p{L}\p{N}]$/u.test(rr.buffer)) { rr.buffer += "."; api.anywhere.state({ phase: recording === rr ? "listening" : "finishing", preview: rr.buffer }); }
    return;
  }
  const ta = $("transcript");
  if (!lastInsert || ta.value !== lastInsert.value) return;
  const at = lastInsert.end;
  if (!/[\p{L}\p{N}]$/u.test(ta.value.slice(0, at))) return;
  ta.value = ta.value.slice(0, at) + "." + ta.value.slice(at);
  lastInsert = { ...lastInsert, length: lastInsert.length + 1, end: at + 1, value: ta.value };
  if (document.activeElement === ta) ta.setSelectionRange(at + 1, at + 1);
  scheduleSave();
  updateStats();
}

function onSegment(rr, s) {
  rr.segs++;
  const durationSec = (s.end - s.start) / 1000;
  const job = rec.transcribe(s.audio, rr.opts);
  if (rec.backlog >= 3 && recording === rr) {
    setStatus(`Listening · catching up (${rec.backlog})`, "live");
    if (settings.quality === "best" && !rr.warnedLag) {
      rr.warnedLag = true;
      toast("Best Accuracy is running behind on this PC. Your words are safe and will appear; Balanced keeps up in real time.", "warn");
    }
  }
  rr.pending = rr.pending.then(async () => {
    let res;
    try { res = await job; } catch (e) { toast(`A phrase could not be transcribed: ${e.message}`, "err"); return; }
    hideLive();
    const raw = res.text;
    if (T.isLikelyHallucination(raw, { durationSec, meanRms: s.meanRms })) return;
    const soft = { end: s.reason === "breath" || s.reason === "max", start: Boolean(rr.lastSoft) };
    rr.lastSoft = soft.end;
    if (rr.mode === "anywhere") {
      const r = T.processSegment(raw, settings, rr.buffer, soft);
      if (r.action === "scratch") { rr.buffer = rr.buffer.replace(/\s*[^.!?\n]*[.!?]?\s*$/, ""); }
      else if (r.text) rr.buffer += T.joinText(rr.buffer, r.text);
      api.anywhere.state({ phase: recording === rr ? "listening" : "finishing", preview: rr.buffer });
      if (r.action === "stop" && recording === rr) stopDictation();
      return;
    }
    const ta = $("transcript");
    const pos = settings.insertAt !== "end" ? ta.selectionEnd : ta.value.length;
    const r = T.processSegment(raw, settings, ta.value.slice(0, pos), soft);
    if (r.action === "scratch") { scratchLast(); return; }
    if (r.text) {
      insertDictated(r.text);
      session.segments.push({ start: rr.offset + s.start, end: rr.offset + s.end, text: r.text });
      session.dictatedWords = (session.dictatedWords || 0) + T.countWords(r.text);
      session.speechMs = (session.speechMs || 0) + (s.end - s.start);
      session.model = rr.opts.model;
      session.language = settings.translate ? `${settings.language}->en` : settings.language;
      scheduleSave();
    }
    if (r.action === "stop" && recording === rr) stopDictation();
  });
}

async function stopDictation() {
  const rr = recording;
  if (!rr || rr.stopping) return;
  rr.stopping = true;
  finishing = true;
  try { return await stopDictationInner(rr); } finally { finishing = false; }
}
async function stopDictationInner(rr) {
  clearInterval(rr.timer);
  rr.seg?.finish("stop");
  await rr.mic.stop();
  clearLevel();
  setStatus(rec.backlog > 1 ? `Finishing… ${rec.backlog} phrases left` : "Finishing…", "busy");
  const finishTicker = setInterval(() => { const n = rec.backlog; setStatus(n > 1 ? `Finishing… ${n} phrases left` : "Finishing…", "busy"); }, 700);
  rr.pending.finally(() => clearInterval(finishTicker));
  if (rr.mode === "anywhere") api.anywhere.state({ phase: "finishing", preview: rr.buffer });
  recording = null;
  updateRecordUi();
  cue("stop");
  await rr.pending;
  settleSoft(rr);
  hideLive();
  const elapsed = performance.now() - rr.startedAt;
  if (rr.mode === "anywhere") {
    const text = rr.buffer.trim();
    await api.anywhere.deliver(text);
    if (text && settings.anywhereKeep && canDictate()) {
      insertDictated(text);
      session.segments.push({ start: rr.offset, end: rr.offset + elapsed, text });
      session.dictatedWords = (session.dictatedWords || 0) + T.countWords(text);
    }
  }
  session.durationMs = (session.durationMs || 0) + elapsed;
  if (settings.retainAudio && rr.pcm.length && settings.autoSave) {
    const total = rr.pcm.reduce((n, a) => n + a.length, 0);
    const f32 = new Float32Array(total);
    let o = 0;
    for (const a of rr.pcm) { for (let i = 0; i < a.length; i++) f32[o++] = a[i] / 32768; }
    const wav = X.encodeWav(f32, SAMPLE_RATE);
    await AudioDB.put({ id: newId(), sessionId: session.id, createdAt: new Date().toISOString(), durationMs: elapsed, blob: new Blob([wav], { type: "audio/wav" }) }).catch((e) => toast(`Recording not saved: ${e.message}`, "err"));
  }
  scheduleSave();
  await flushSave();
  setStatus("Ready");
  $("recordTimer").textContent = "0:00";
}

function updateRecordUi() {
  const on = Boolean(recording);
  const btn = $("btnRecord");
  btn.setAttribute("aria-pressed", String(on));
  $("recordLabel").textContent = on ? "Stop dictating" : license.access === "expired" ? "Unlock to dictate" : "Start dictating";
  btn.setAttribute("aria-label", on ? "Stop dictating" : "Start dictating");
}
function toggleDictation() { if (recording) stopDictation(); else startDictation("room"); }

// ---------------- microphone settings ----------------
async function enumerateMicrophones() {
  try {
    const devices = (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === "audioinput" && d.deviceId !== "default" && d.deviceId !== "communications");
    const sel = $("setMicrophone");
    sel.innerHTML = '<option value="default">Windows default</option>';
    devices.forEach((d, i) => { const o = document.createElement("option"); o.value = d.deviceId; o.textContent = d.label || `Microphone ${i + 1}`; sel.append(o); });
    sel.value = [...sel.options].some((o) => o.value === settings.microphone) ? settings.microphone : "default";
  } catch {}
}
let micTest = null;
async function testMicrophone() {
  if (micTest) return;
  if (recording) { $("micTestStatus").textContent = "Stop dictating first, then test the microphone."; return; }
  const status = $("micTestStatus");
  status.textContent = "Listening… say a few words.";
  const mic = new Microphone();
  micTest = mic;
  let peak = 0;
  try {
    await mic.start({ deviceId: settings.microphone, noiseSuppression: settings.noiseSuppression, echoCancellation: settings.echoCancellation, autoGainControl: settings.autoGainControl });
    await enumerateMicrophones();
    mic.onFrame = (_f, rms) => { peak = Math.max(peak, rms); $("micMeter").style.width = `${Math.min(100, Math.sqrt(rms) * 320)}%`; };
    await new Promise((r) => setTimeout(r, 5000));
    status.textContent = peak > 0.02 ? `Working: ${mic.label}` : peak > 0.004 ? `Very quiet on ${mic.label}. Move closer or raise the input level in Windows.` : `No sound from ${mic.label}. Check that it is not muted.`;
  } catch (err) {
    const m = micErrorMessage(err);
    status.textContent = m.title + m.text;
  } finally {
    await mic.stop();
    $("micMeter").style.width = "0";
    micTest = null;
  }
}

// ---------------- storage ----------------
async function updateStorage() {
  try {
    const est = await navigator.storage.estimate();
    const models = modelList.filter((m) => !m.bundled && m.installed).reduce((n, m) => n + m.sizeBytes, 0);
    const all = await DB.all();
    $("storageDetail").textContent = `${plural(all.length, "session")} and recordings: ${fmtBytes(est.usage || 0)} · downloaded models: ${fmtBytes(models)}`;
  } catch { $("storageDetail").textContent = "Unavailable"; }
}

// ---------------- wiring ----------------
function wire() {
  for (const b of document.querySelectorAll("[data-nav]")) b.addEventListener("click", () => showView(b.dataset.nav));
  for (const t of document.querySelectorAll("[data-tab]")) t.addEventListener("click", () => showTab(t.dataset.tab));
  $("settingsForm").addEventListener("change", onSettingChange);
  $("settingsForm").addEventListener("input", (e) => { if (e.target.type === "range") { $("sensitivityOut").textContent = `${e.target.value}/10`; onSettingChange(e); } else if (e.target.tagName === "TEXTAREA") onSettingChange(e); });
  $("settingsForm").addEventListener("submit", (e) => e.preventDefault());
  $("btnRestoreDefaults").addEventListener("click", () => confirmAction("Restore default settings?", "Your vocabulary, replacements and all preferences will be reset. Sessions are not affected.", "Restore defaults", () => {
    settings = { ...DEFAULTS }; saveSettings(); populateForm(); applySettings(); pushPrefs(); toast("Settings restored.");
  }));
  for (const b of document.querySelectorAll("[data-mode-choice]")) b.addEventListener("click", () => { settings.defaultMode = b.dataset.modeChoice; saveSettings(); populateForm(); applySettings(); });
  for (const b of document.querySelectorAll("[data-external]")) b.addEventListener("click", () => api?.openExternal(b.dataset.external));
  $("btnRecord").addEventListener("click", toggleDictation);
  $("btnCopy").addEventListener("click", () => copyText($("transcript").value));
  $("btnExport").addEventListener("click", () => { flushSave(); exportSession({ ...session, text: $("transcript").value }, $("exportFormat").value); });
  $("btnClear").addEventListener("click", () => {
    if (!$("transcript").value.trim()) return;
    confirmAction("Clear the transcript?", "The text in this session will be removed. You can undo with Ctrl+Z right after.", "Clear", () => {
      const ta = $("transcript"); ta.focus(); ta.select(); document.execCommand("delete"); session.segments = []; scheduleSave();
    });
  });
  $("btnNewSession").addEventListener("click", newSession);
  $("transcript").addEventListener("input", () => { lastInsert = null; scheduleSave(); });
  $("sessionTitle").addEventListener("input", scheduleSave);
  $("sessionSearch").addEventListener("input", () => renderSessions());
  $("btnPlanUnlock").addEventListener("click", () => openPaywall());
  $("btnBannerUnlock").addEventListener("click", () => openPaywall());
  $("btnLicenseUnlock").addEventListener("click", () => openPaywall());
  $("btnPaywallClose").addEventListener("click", () => closeDialog("paywall"));
  $("btnPaywallLater").addEventListener("click", () => closeDialog("paywall"));
  $("btnBuyMonthly").addEventListener("click", () => buy("monthly"));
  $("btnBuyLifetime").addEventListener("click", () => buy("lifetime"));
  $("btnPaywallRestore").addEventListener("click", () => restorePurchases($("paywallMsg")));
  $("btnRestorePurchases").addEventListener("click", () => restorePurchases($("licenseMessage")));
  $("btnConfirmCancel").addEventListener("click", () => { pendingConfirm = null; closeDialog("confirm"); });
  $("btnConfirmOk").addEventListener("click", async () => { const fn = pendingConfirm; pendingConfirm = null; closeDialog("confirm"); if (fn) await fn(); });
  $("btnWelcomeGo").addEventListener("click", () => { localStorage.setItem("speakeasy_welcomed", "1"); closeDialog("welcome"); $("btnRecord").focus(); });
  $("btnTestMic").addEventListener("click", testMicrophone);
  $("btnDeleteAll").addEventListener("click", () => confirmAction("Delete everything?", "All sessions and recordings will be permanently deleted from this PC. Settings and purchases are kept.", "Delete everything", async () => {
    if (recording) await stopDictation();
    await DB.clear(); openSession(blankSession(), { quiet: true }); updateSessionCount(); updateStorage(); toast("All sessions deleted.");
  }));
  const showPolicy = () => { $("privacyBody").innerHTML = POLICY_HTML; openDialog("privacyDialog"); };
  $("btnShowPrivacy").addEventListener("click", showPolicy);
  $("btnShowPrivacy2").addEventListener("click", showPolicy);
  for (const b of document.querySelectorAll("[data-close]")) b.addEventListener("click", () => closeDialog(b.dataset.close));

  window.addEventListener("keydown", (e) => {
    const open = [...document.querySelectorAll(".overlay")].find((o) => !o.hidden);
    if (e.key === "Escape" && open) {
      e.preventDefault();
      if (open.id === "confirm") pendingConfirm = null;
      if (open.id === "welcome") localStorage.setItem("speakeasy_welcomed", "1");
      closeDialog(open.id);
      return;
    }
    if (open) return;
    const ctrl = e.ctrlKey || e.metaKey;
    if (ctrl && e.key === "Enter") { e.preventDefault(); toggleDictation(); }
    else if (ctrl && e.key.toLowerCase() === "s") { e.preventDefault(); $("btnExport").click(); }
    else if (ctrl && e.shiftKey && e.key.toLowerCase() === "c") { e.preventDefault(); copyText($("transcript").value); }
    else if (ctrl && e.key.toLowerCase() === "n") { e.preventDefault(); if (canDictate()) newSession(); }
    else if (ctrl && e.key === ",") { e.preventDefault(); showView("settings"); }
  });
  window.addEventListener("beforeunload", () => { flushSave(); });
  setInterval(() => { if (license.access === "trial") renderLicense(); }, 30000);
}

// ---------------- boot ----------------
async function boot() {
  buildForm();
  populateForm();
  wire();
  applySettings();
  clearLevel();
  if (!api) {
    applyLicense({ access: "expired" });
    showEngineIssue("SpeakEasy runs as a Windows app.", " Install it from Microsoft Store to dictate.", "", null);
    return;
  }
  info = await api.info();
  $("aboutVersion").textContent = info.version;
  api.license.onChange(applyLicense);
  api.license.onPaywall((p) => openPaywall(p?.reason));
  api.models.onProgress((p) => {
    if (p.complete || p.error) downloads.delete(p.id); else if (p.pct != null) downloads.set(p.id, p.pct);
    renderModels(); renderQualityStatus(); checkEngineAvailability();
  });
  api.dictation.onToggle(() => toggleDictation());
  api.anywhere.onStart(() => startDictation("anywhere"));
  api.anywhere.onStop(() => stopDictation());
  api.selftest.onRun(runSelftest);
  await refreshModels();
  await loadInitialSession();
  applyLicense(await api.license.get());
  pushPrefs();
  if (info.selftest) return;
  const wait = setInterval(() => {
    if (license.access === "checking") return;
    clearInterval(wait);
    if (license.access === "trial" && !localStorage.getItem("speakeasy_welcomed")) {
      $("welcomeTrial").textContent = "You have 3 days of full access. No account, no card.";
      openDialog("welcome", "#btnWelcomeGo");
    }
    prewarm();
  }, 300);
}

async function runSelftest({ audio, model }) {
  try {
    const r = ensureRecognizer();
    const audioSeconds = Math.round((audio.length / 16000) * 100) / 100;
    const t0 = performance.now();
    await r.load(model);
    const loadMs = Math.round(performance.now() - t0);
    const res = await r.transcribe(audio, { model, multilingual: isMultilingual(model), language: "en", translate: false });
    const processed = T.processSegment(res.text, { ...settings, defaultMode: "raw" }, "").text;
    await api.selftest.result({ ok: true, model, text: res.text, processed, loadMs, transcribeMs: res.ms, threads: r.lastLoad?.threads, crossOriginIsolated: r.lastLoad?.isolated, audioSeconds });
  } catch (e) {
    await api.selftest.result({ ok: false, error: String(e?.message || e) });
  }
}

boot().catch((e) => { console.error(e); setStatus("Startup problem", "err"); toast(`SpeakEasy hit a problem starting: ${e.message}`, "err"); });
