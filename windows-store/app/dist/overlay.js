const api = window.speakeasy;
const pill = document.getElementById("pill");
const phase = document.getElementById("phase");
const preview = document.getElementById("preview");
const key = document.getElementById("key");
const c = document.getElementById("lvl");
const g = c.getContext("2d");
const hist = new Array(18).fill(0);
const LABEL = { starting: "Starting…", listening: "Listening", finishing: "Typing it in…", pasted: "Inserted", copied: "Copied — press Ctrl+V", empty: "Didn’t catch anything", error: "Can’t dictate right now" };

function draw() {
  g.clearRect(0, 0, c.width, c.height);
  const w = c.width / hist.length;
  hist.forEach((v, i) => { const h = Math.max(3, v * c.height); g.fillStyle = "#d8a649"; g.globalAlpha = 0.4 + 0.6 * (i / hist.length); g.fillRect(i * w + 1, (c.height - h) / 2, w - 2, h); });
}
api.overlay.onState((s) => {
  pill.dataset.phase = s.phase;
  phase.textContent = LABEL[s.phase] || s.phase;
  if (s.shortcut) key.textContent = s.shortcut.replace("Control", "Ctrl").split("+").join(" + ");
  if (s.level != null) { hist.push(Math.min(1, Math.sqrt(s.level) * 3.2)); hist.shift(); draw(); }
  if (s.phase === "pasted") preview.textContent = `${s.words} word${s.words === 1 ? "" : "s"} typed into your app.`;
  else if (s.phase === "copied") preview.textContent = `${s.words} word${s.words === 1 ? "" : "s"} on the clipboard.`;
  else if (s.phase === "error") preview.textContent = s.message || "Open SpeakEasy for details.";
  else if (s.preview) preview.textContent = s.preview.length > 90 ? "…" + s.preview.slice(-88) : s.preview;
  else if (s.phase === "starting" || (s.phase === "listening" && s.level == null && !s.preview)) preview.textContent = "Speak now. Press the shortcut again to insert.";
});
draw();
