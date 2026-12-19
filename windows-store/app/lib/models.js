'use strict';
// Speech model manager: bundled models ship in the package; larger and multilingual models
// are downloaded on request by the main process (the app window itself has no network access),
// pinned to an exact Hugging Face revision and verified by size and SHA-256 before use.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { net } = require('electron');
const CATALOG = require('./models-catalog.json');

class ModelManager {
  constructor({ bundledRoot, downloadRoot, onProgress, log = () => {} }) {
    this.bundledRoot = bundledRoot;
    this.downloadRoot = downloadRoot;
    this.onProgress = onProgress || (() => {});
    this.log = log;
    this.active = new Map();
  }

  catalog() { return CATALOG; }

  isComplete(id) {
    const m = CATALOG[id];
    if (!m) return false;
    // A .complete marker alone is not proof: every catalog file must be present
    // at its pinned size, or the UI would call a broken model "Downloaded".
    const root = m.bundled ? this.bundledRoot : this.downloadRoot;
    if (!m.bundled && !fs.existsSync(path.join(root, id, '.complete'))) return false;
    const files = m.files || [
      { path: 'config.json' }, { path: 'tokenizer.json' },
      { path: 'onnx/decoder_model_merged_quantized.onnx' }, { path: 'onnx/encoder_model_quantized.onnx' },
    ];
    return files.every((f) => {
      try {
        const st = fs.statSync(path.join(root, id, ...f.path.split('/')));
        return st.isFile() && st.size > 0 && (f.size == null || st.size === f.size);
      } catch { return false; }
    });
  }

  list() {
    return Object.entries(CATALOG).map(([id, m]) => ({
      id, label: m.label, multilingual: m.multilingual, bundled: m.bundled, sizeBytes: m.sizeBytes,
      installed: this.isComplete(id), downloading: this.active.has(id),
    }));
  }

  // Resolve a request path under /models/ to a file on disk, or null.
  resolve(rel) {
    const clean = path.posix.normalize('/' + rel).slice(1);
    if (clean.startsWith('..') || clean.includes('\0')) return null;
    const id = clean.split('/').slice(0, 2).join('/');
    const m = CATALOG[id];
    if (!m) return null;
    const root = m.bundled ? this.bundledRoot : this.downloadRoot;
    const full = path.join(root, ...clean.split('/'));
    const modelRoot = path.join(root, id);
    if (!(full === modelRoot || full.startsWith(modelRoot + path.sep))) return null;
    if (!m.bundled && !this.isComplete(id)) return null;
    return fs.existsSync(full) ? full : null;
  }

  async download(id) {
    const m = CATALOG[id];
    if (!m || m.bundled) throw new Error('This model is already included.');
    if (this.isComplete(id)) return { ok: true, already: true };
    if (this.active.has(id)) return this.active.get(id).promise;
    const controller = new AbortController();
    const entry = { controller };
    entry.promise = this._download(id, m, controller.signal).finally(() => this.active.delete(id));
    this.active.set(id, entry);
    return entry.promise;
  }

  cancel(id) {
    const e = this.active.get(id);
    if (e) e.controller.abort();
  }

  remove(id) {
    const m = CATALOG[id];
    if (!m || m.bundled) return false;
    this.cancel(id);
    fs.rmSync(path.join(this.downloadRoot, id), { recursive: true, force: true });
    return true;
  }

  async _download(id, m, signal) {
    const dir = path.join(this.downloadRoot, id);
    const tmp = dir + '.partial';
    fs.rmSync(tmp, { recursive: true, force: true });
    fs.mkdirSync(tmp, { recursive: true });
    const total = m.sizeBytes;
    let done = 0;
    let lastEmit = 0;
    const emit = (force) => {
      const now = Date.now();
      if (!force && now - lastEmit < 250) return;
      lastEmit = now;
      this.onProgress({ id, received: done, total, pct: Math.min(100, Math.round((done / total) * 100)) });
    };
    try {
      for (const f of m.files) {
        const url = `https://huggingface.co/${id}/resolve/${m.revision}/${f.path}`;
        const res = await net.fetch(url, { signal, redirect: 'follow' });
        if (!res.ok) throw new Error(`Download failed (${res.status}) for ${f.path}`);
        const target = path.join(tmp, ...f.path.split('/'));
        fs.mkdirSync(path.dirname(target), { recursive: true });
        const out = fs.createWriteStream(target);
        const outError = new Promise((_, j) => out.once('error', j));
        outError.catch(() => {});
        const hash = crypto.createHash('sha256');
        let size = 0;
        const reader = res.body.getReader();
        for (;;) {
          const { value, done: end } = await reader.read();
          if (end) break;
          hash.update(value);
          size += value.length;
          done += value.length;
          if (!out.write(Buffer.from(value))) await new Promise((r) => out.once('drain', r));
          emit(false);
        }
        await Promise.race([new Promise((r, j) => out.end((e) => (e ? j(e) : r()))), outError]);
        if (size !== f.size) throw new Error(`Size check failed for ${f.path}`);
        if (f.sha256 && hash.digest('hex') !== f.sha256) throw new Error(`Integrity check failed for ${f.path}`);
      }
      fs.writeFileSync(path.join(tmp, '.complete'), JSON.stringify({ id, revision: m.revision, at: new Date().toISOString() }));
      fs.rmSync(dir, { recursive: true, force: true });
      fs.mkdirSync(path.dirname(dir), { recursive: true });
      fs.renameSync(tmp, dir);
      done = total;
      emit(true);
      this.onProgress({ id, complete: true });
      return { ok: true };
    } catch (e) {
      fs.rmSync(tmp, { recursive: true, force: true });
      const cancelled = signal.aborted;
      this.onProgress({ id, error: cancelled ? 'cancelled' : e.message });
      return { ok: false, cancelled, error: cancelled ? 'Download cancelled.' : e.message };
    }
  }
}

module.exports = { ModelManager, CATALOG };
