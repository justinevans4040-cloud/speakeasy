'use strict';
// Talks to SpeakEasyBridge.exe (newline-delimited JSON over stdio). One long-lived process.
const { spawn, execFile } = require('child_process');
const fs = require('fs');
const path = require('path');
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
    this.readyInfo = null;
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
        this.log('bridge spawn failed', e.message);
        done({ packaged: false, unavailable: true, error: e.message });
        return;
      }
      this.child.stdin.on('error', (e) => this.log('bridge stdin error', e.message));
      this.child.stdout.setEncoding('utf8');
      this.child.stdout.on('data', (chunk) => {
        this.buffer += chunk;
        if (this.buffer.length > 1024 * 1024) { this.log('bridge buffer overflow, restarting'); try { this.child.kill(); } catch {} return; }
        let idx;
        while ((idx = this.buffer.indexOf('\n')) >= 0) {
          const line = this.buffer.slice(0, idx).trim();
          this.buffer = this.buffer.slice(idx + 1);
          if (!line) continue;
          let msg;
          try { msg = JSON.parse(line); } catch { this.log('bridge bad line'); continue; }
          if (msg.event === 'ready') { this.readyInfo = msg; done(msg); continue; }
          if (msg.event) { this.emit(msg.event, msg); continue; }
          const p = this.pending.get(msg.id);
          if (p) {
            this.pending.delete(msg.id);
            clearTimeout(p.timer);
            if (msg.ok) p.resolve(msg.result); else p.reject(Object.assign(new Error(msg.error || 'bridge error'), { hresult: msg.hresult }));
          }
        }
      });
      this.child.stderr.on('data', (d) => this.log('bridge stderr', String(d).slice(0, 300)));
      this.child.on('error', (e) => { this.log('bridge error', e.message); done({ packaged: false, unavailable: true, error: e.message }); });
      this.child.on('exit', (code) => {
        this.log('bridge exited', code);
        for (const [, p] of this.pending) { clearTimeout(p.timer); p.reject(new Error('bridge exited')); }
        this.pending.clear();
        this.child = null;
        this.readyPromise = null;
        done({ packaged: false, unavailable: true, error: `exit ${code}` });
      });
      setTimeout(() => done({ packaged: false, unavailable: true, error: 'ready timeout' }), 8000);
    });
    return this.readyPromise;
  }

  async call(cmd, args = {}, timeoutMs = 20000) {
    const info = await this.start();
    if (!this.child) throw new Error(info?.error || 'bridge unavailable');
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { this.pending.delete(id); reject(new Error(`bridge timeout: ${cmd}`)); }, timeoutMs);
      this.pending.set(id, { resolve, reject, timer });
      this.child.stdin.write(JSON.stringify({ id, cmd, ...args }) + '\n', (err) => {
        if (err && this.pending.delete(id)) { clearTimeout(timer); reject(err); }
      });
    });
  }

  stop() {
    if (this.child) {
      try { this.child.stdin.write('{"cmd":"exit"}\n'); } catch {}
      const c = this.child;
      setTimeout(() => { try { c.kill(); } catch {} }, 1500);
    }
  }
}

function readMachineIdFallback() {
  return new Promise((resolve) => {
    if (process.platform === 'win32') {
      execFile('reg.exe', ['query', 'HKLM\\SOFTWARE\\Microsoft\\Cryptography', '/v', 'MachineGuid', '/reg:64'], { windowsHide: true, timeout: 5000 }, (err, out) => {
        const m = !err && /MachineGuid\s+REG_SZ\s+([0-9a-fA-F-]{36})/.exec(String(out));
        resolve(m ? m[1].toLowerCase() : null);
      });
    } else {
      for (const p of ['/etc/machine-id', '/var/lib/dbus/machine-id']) {
        try { return resolve(fs.readFileSync(p, 'utf8').trim()); } catch {}
      }
      resolve(null);
    }
  });
}

// HKCU mirror for the trial record (virtualized per package under MSIX, separate from the data folder).
const MIRROR_KEY = 'HKCU\\Software\\ForgeFront Systems\\SpeakEasy';
function readMirror(fallbackFile) {
  return new Promise((resolve) => {
    if (process.platform !== 'win32') {
      try { return resolve(fs.readFileSync(fallbackFile, 'utf8').trim()); } catch { return resolve(null); }
    }
    execFile('reg.exe', ['query', MIRROR_KEY, '/v', 'State'], { windowsHide: true, timeout: 5000 }, (err, out) => {
      const m = !err && /State\s+REG_SZ\s+(\S+)/.exec(String(out));
      resolve(m ? m[1] : null);
    });
  });
}
function writeMirror(value, fallbackFile) {
  return new Promise((resolve) => {
    if (process.platform !== 'win32') {
      try { fs.mkdirSync(path.dirname(fallbackFile), { recursive: true }); fs.writeFileSync(fallbackFile, value); } catch {}
      return resolve();
    }
    execFile('reg.exe', ['add', MIRROR_KEY, '/v', 'State', '/t', 'REG_SZ', '/d', value, '/f'], { windowsHide: true, timeout: 5000 }, () => resolve());
  });
}

module.exports = { StoreBridge, readMachineIdFallback, readMirror, writeMirror };
