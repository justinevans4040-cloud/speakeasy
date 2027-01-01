'use strict';
// Speaks to SpeakEasyBridge.exe (newline-delimited JSON over stdio).
const { spawn } = require('child_process');
const fs = require('fs');
const { EventEmitter } = require('events');

class StoreBridge extends EventEmitter {
  constructor(exePath, { log = () => {} } = {}) {
    super();
    this.exePath = exePath;
    this.log = log;
    this.child = null;
    this.pending = new Map();
    this.nextId = 1;
    this.buffer = '';
    this.readyPromise = null;
  }

  get available() {
    return process.platform === 'win32' && fs.existsSync(this.exePath);
  }

  start() {
    if (this.readyPromise) return this.readyPromise;
    if (!this.available) {
      this.readyPromise = Promise.resolve({ packaged: false, unavailable: true });
      return this.readyPromise;
    }
    this.readyPromise = new Promise((resolve) => {
      let settled = false;
      const done = (v) => { if (!settled) { settled = true; resolve(v); } };
      try {
        this.child = spawn(this.exePath, [], { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
      } catch (e) {
        done({ packaged: false, unavailable: true, error: e.message });
        return;
      }
      this.child.stdout.setEncoding('utf8');
      this.child.stdout.on('data', (chunk) => {
        this.buffer += chunk;
        let idx;
        while ((idx = this.buffer.indexOf('\n')) >= 0) {
          const line = this.buffer.slice(0, idx).trim();
          this.buffer = this.buffer.slice(idx + 1);
          if (!line) continue;
          let msg;
          try { msg = JSON.parse(line); } catch { continue; }
          if (msg.event === 'ready') { done(msg); continue; }
          if (msg.event) { this.emit(msg.event, msg); continue; }
          const p = this.pending.get(msg.id);
          if (p) {
            this.pending.delete(msg.id);
            clearTimeout(p.timer);
            if (msg.ok) p.resolve(msg.result);
            else p.reject(Object.assign(new Error(msg.error || 'bridge error'), { hresult: msg.hresult }));
          }
        }
      });
      this.child.on('exit', () => {
        for (const [, p] of this.pending) { clearTimeout(p.timer); p.reject(new Error('bridge exited')); }
        this.pending.clear();
        this.child = null;
        this.readyPromise = null;
      });
      setTimeout(() => done({ packaged: false, unavailable: true, error: 'ready timeout' }), 8000);
    });
    return this.readyPromise;
  }

  async call(cmd, args = {}, timeoutMs = 20000) {
    await this.start();
    if (!this.child) throw new Error('bridge unavailable');
    const id = this.nextId++;
    const payload = JSON.stringify({ id, cmd, ...args });
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`bridge timeout (${cmd})`));
      }, timeoutMs);
      this.pending.set(id, { resolve, reject, timer });
      this.child.stdin.write(`${payload}\n`);
    });
  }
}

module.exports = { StoreBridge };