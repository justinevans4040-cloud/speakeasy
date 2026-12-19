// Transcript exporters. Each returns { data: string | Uint8Array, mime, ext }.

const enc = new TextEncoder();

function fmtDate(iso) {
  const d = new Date(iso);
  return d.toLocaleString(undefined, { dateStyle: "long", timeStyle: "short" });
}

export function sessionTitle(session) {
  if (session.title && session.title.trim()) return session.title.trim();
  const first = String(session.text || "").trim().split(/\n/)[0].split(/\s+/).slice(0, 8).join(" ");
  return first ? first.replace(/[.,;:!?]+$/, "") : "Untitled session";
}

export function fileBaseName(session, includeDate) {
  let safe = sessionTitle(session).replace(/[\\/:*?"<>|\u0000-\u001f]+/g, "").replace(/\s+/g, " ").trim().slice(0, 60).replace(/[. ]+$/, "") || "SpeakEasy transcript";
  // Windows reserved device names cannot be file names, with or without an extension.
  if (/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\s|$)/i.test(safe)) safe = `SpeakEasy ${safe}`;
  if (!includeDate) return safe;
  const d = new Date(session.createdAt || Date.now());
  const stamp = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  return `${safe} ${stamp}`;
}

function ts(ms, sep) {
  const t = Math.max(0, Math.round(ms));
  const h = Math.floor(t / 3600000), m = Math.floor((t % 3600000) / 60000), s = Math.floor((t % 60000) / 1000), f = t % 1000;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}${sep}${String(f).padStart(3, "0")}`;
}

function cues(session) {
  const segs = (session.segments || []).filter((s) => s.text && s.text.trim())
    .map((s) => ({ start: Math.max(0, Number(s.start) || 0), end: Number(s.end) || 0, text: s.text.trim() }))
    .sort((a, b) => a.start - b.start);
  if (segs.length) return segs.map((s, i) => {
    const nextStart = i + 1 < segs.length ? segs[i + 1].start : Infinity;
    let end = Math.max(s.end, s.start + 500);
    if (end > nextStart) end = Math.max(s.start + 100, nextStart);
    return { start: s.start, end, text: s.text };
  });
  const text = String(session.text || "").trim();
  return text ? [{ start: 0, end: Math.max(2000, (session.durationMs || 0)), text }] : [];
}

export function toTxt(session, { includeHeader }) {
  const head = includeHeader ? `${sessionTitle(session)}\n${fmtDate(session.createdAt)}\n\n` : "";
  return { data: head + String(session.text || "").trim() + "\n", mime: "text/plain;charset=utf-8", ext: "txt" };
}

export function toMarkdown(session, { includeHeader }) {
  const head = includeHeader ? `# ${sessionTitle(session)}\n\n_${fmtDate(session.createdAt)}_\n\n` : "";
  const body = String(session.text || "").trim().split(/\n{2,}/).map((p) => p.replace(/\n/g, "  \n")).join("\n\n");
  return { data: head + body + "\n", mime: "text/markdown;charset=utf-8", ext: "md" };
}

export function toJson(session, { appVersion }) {
  const out = {
    app: "SpeakEasy by ForgeFront",
    appVersion,
    title: sessionTitle(session),
    createdAt: session.createdAt,
    updatedAt: session.updatedAt,
    language: session.language,
    model: session.model,
    dictatedMs: session.durationMs || 0,
    words: String(session.text || "").trim() ? String(session.text).trim().split(/\s+/).length : 0,
    text: String(session.text || ""),
    segments: (session.segments || []).map((s) => ({ startMs: Math.round(s.start), endMs: Math.round(s.end), text: s.text })),
  };
  return { data: JSON.stringify(out, null, 2) + "\n", mime: "application/json", ext: "json" };
}

export function toSrt(session) {
  const data = cues(session).map((c, i) => `${i + 1}\n${ts(c.start, ",")} --> ${ts(c.end, ",")}\n${c.text}\n`).join("\n");
  return { data, mime: "application/x-subrip", ext: "srt" };
}

export function toVtt(session) {
  const data = "WEBVTT\n\n" + cues(session).map((c) => `${ts(c.start, ".")} --> ${ts(c.end, ".")}\n${c.text}\n`).join("\n");
  return { data, mime: "text/vtt", ext: "vtt" };
}

// ---- DOCX (Office Open XML) written as a stored ZIP ----

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

export function crc32(bytes) {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

export function zipStore(files) {
  const parts = [];
  const central = [];
  let offset = 0;
  for (const { name, data } of files) {
    const nameBytes = enc.encode(name);
    const bytes = typeof data === "string" ? enc.encode(data) : data;
    const crc = crc32(bytes);
    const local = new DataView(new ArrayBuffer(30));
    local.setUint32(0, 0x04034b50, true); local.setUint16(4, 20, true); local.setUint16(6, 0x0800, true);
    local.setUint16(8, 0, true); local.setUint16(10, 0, true); local.setUint16(12, 0x21, true);
    local.setUint32(14, crc, true); local.setUint32(18, bytes.length, true); local.setUint32(22, bytes.length, true);
    local.setUint16(26, nameBytes.length, true); local.setUint16(28, 0, true);
    parts.push(new Uint8Array(local.buffer), nameBytes, bytes);
    const cen = new DataView(new ArrayBuffer(46));
    cen.setUint32(0, 0x02014b50, true); cen.setUint16(4, 20, true); cen.setUint16(6, 20, true); cen.setUint16(8, 0x0800, true);
    cen.setUint16(10, 0, true); cen.setUint16(12, 0, true); cen.setUint16(14, 0x21, true);
    cen.setUint32(16, crc, true); cen.setUint32(20, bytes.length, true); cen.setUint32(24, bytes.length, true);
    cen.setUint16(28, nameBytes.length, true); cen.setUint32(42, offset, true);
    central.push(new Uint8Array(cen.buffer), nameBytes);
    offset += 30 + nameBytes.length + bytes.length;
  }
  const centralSize = central.reduce((n, p) => n + p.length, 0);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true); end.setUint16(8, files.length, true); end.setUint16(10, files.length, true);
  end.setUint32(12, centralSize, true); end.setUint32(16, offset, true);
  const all = [...parts, ...central, new Uint8Array(end.buffer)];
  const out = new Uint8Array(all.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of all) { out.set(p, o); o += p.length; }
  return out;
}

function xmlEscape(s) {
  // Strip characters that are illegal in XML 1.0 (control chars from a paste would
  // make Word refuse the whole .docx), then escape markup.
  return String(s).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, "")
    .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

export function toDocx(session, { includeHeader }) {
  const paras = [];
  const run = (text, props = "") => `<w:r>${props ? `<w:rPr>${props}</w:rPr>` : ""}<w:t xml:space="preserve">${xmlEscape(text)}</w:t></w:r>`;
  if (includeHeader) {
    paras.push(`<w:p><w:pPr><w:pStyle w:val="Title"/></w:pPr>${run(sessionTitle(session))}</w:p>`);
    paras.push(`<w:p>${run(fmtDate(session.createdAt), "<w:i/><w:color w:val=\"666666\"/>")}</w:p>`);
  }
  for (const block of String(session.text || "").trim().split(/\n{2,}/)) {
    const lines = block.split("\n");
    paras.push(`<w:p>${lines.map((l, i) => (i ? "<w:r><w:br/></w:r>" : "") + run(l)).join("")}</w:p>`);
  }
  const doc = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${paras.join("")}<w:sectPr><w:pgSz w:w="12240" w:h="15840"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440" w:header="720" w:footer="720" w:gutter="0"/></w:sectPr></w:body></w:document>`;
  const styles = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri" w:cs="Calibri"/><w:sz w:val="24"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:after="160" w:line="276" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults><w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/></w:style><w:style w:type="paragraph" w:styleId="Title"><w:name w:val="Title"/><w:basedOn w:val="Normal"/><w:rPr><w:rFonts w:ascii="Georgia" w:hAnsi="Georgia"/><w:sz w:val="44"/></w:rPr></w:style></w:styles>`;
  const files = [
    { name: "[Content_Types].xml", data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/><Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/></Types>` },
    { name: "_rels/.rels", data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/></Relationships>` },
    { name: "word/_rels/document.xml.rels", data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>` },
    { name: "word/document.xml", data: doc },
    { name: "word/styles.xml", data: styles },
    { name: "docProps/core.xml", data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><dc:title>${xmlEscape(sessionTitle(session))}</dc:title><dc:creator>SpeakEasy by ForgeFront</dc:creator><dcterms:created xsi:type="dcterms:W3CDTF">${new Date(session.createdAt || Date.now()).toISOString()}</dcterms:created></cp:coreProperties>` },
  ];
  return { data: zipStore(files), mime: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", ext: "docx" };
}

export const FORMATS = {
  txt: { label: "Plain text (.txt)", build: toTxt },
  md: { label: "Markdown (.md)", build: toMarkdown },
  docx: { label: "Word document (.docx)", build: toDocx },
  json: { label: "JSON with timings (.json)", build: toJson },
  srt: { label: "Subtitles (.srt)", build: toSrt },
  vtt: { label: "Web captions (.vtt)", build: toVtt },
};

export function buildExport(format, session, opts) {
  const f = FORMATS[format] || FORMATS.txt;
  return f.build(session, opts);
}

// 16-bit PCM mono WAV from Float32 samples.
export function encodeWav(float32, sampleRate) {
  const buf = new ArrayBuffer(44 + float32.length * 2);
  const v = new DataView(buf);
  const w = (o, s) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
  w(0, "RIFF"); v.setUint32(4, 36 + float32.length * 2, true); w(8, "WAVE"); w(12, "fmt ");
  v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true); v.setUint32(24, sampleRate, true);
  v.setUint32(28, sampleRate * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true); w(36, "data");
  v.setUint32(40, float32.length * 2, true);
  for (let i = 0; i < float32.length; i++) {
    const s = Math.max(-1, Math.min(1, float32[i]));
    v.setInt16(44 + i * 2, s < 0 ? s * 0x8000 : s * 0x7fff, true);
  }
  return new Uint8Array(buf);
}
