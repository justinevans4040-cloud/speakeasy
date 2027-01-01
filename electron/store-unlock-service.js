'use strict';

const path = require('path');
const fs = require('fs');
const { spawn } = require('child_process');
const { BrowserWindow } = require('electron');
const { StoreBridge } = require('./lib/bridge');
const { resolveUnlockFromStoreStatus, mapPurchaseResult } = require('./lib/store-unlock.cjs');

let bridge = null;

function bridgePath() {
  const candidates = [
    path.join(__dirname, 'store-bridge', 'out-bridge', 'SpeakEasyBridge.exe'),
    path.join(__dirname, '..', 'windows-store', 'bridge', 'out-bridge', 'SpeakEasyBridge.exe'),
  ];
  return candidates.find((p) => fs.existsSync(p)) ?? candidates[0];
}

function getBridge() {
  if (!bridge) bridge = new StoreBridge(bridgePath());
  return bridge;
}

function readStoreLicensePs1() {
  return new Promise((resolve) => {
    if (process.platform !== 'win32') {
      resolve({ packaged: false, products: [], addOnLicenses: [] });
      return;
    }
    const scriptPath = path.join(__dirname, 'store-license.ps1');
    const child = spawn('powershell.exe', [
      '-NoLogo', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', scriptPath,
    ], { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '';
    child.stdout.on('data', (c) => { stdout += c.toString(); });
    child.on('close', () => {
      try {
        const lines = stdout.trim().split(/\r?\n/).filter(Boolean);
        resolve(JSON.parse(lines.at(-1)));
      } catch {
        resolve({ packaged: false, products: [], addOnLicenses: [], licenseError: 'invalid script response' });
      }
    });
    child.on('error', (e) => resolve({ packaged: false, licenseError: e.message }));
  });
}

async function queryStoreStatus() {
  const b = getBridge();
  if (b.available) {
    try {
      return await b.call('status', {}, 30000);
    } catch (e) {
      return { catalogError: e.message, products: [], addOnLicenses: [] };
    }
  }
  return readStoreLicensePs1();
}

async function getUnlockStatus() {
  const status = await queryStoreStatus();
  const unlock = resolveUnlockFromStoreStatus(status);
  return {
    ...unlock,
    raw: status,
    bridgeAvailable: getBridge().available,
  };
}

function hwndFromWindow(win) {
  if (!win || win.isDestroyed()) return '0';
  try {
    const h = win.getNativeWindowHandle();
    return (h.length >= 8 ? h.readBigUInt64LE(0) : BigInt(h.readUInt32LE(0))).toString();
  } catch {
    return '0';
  }
}

async function purchaseUnlock() {
  const unlock = await getUnlockStatus();
  if (!unlock.storeId) {
    return { ok: false, message: 'Unlock full version is not available from Microsoft Store yet.' };
  }
  const b = getBridge();
  if (!b.available) {
    return { ok: false, message: 'In-app purchase requires the Microsoft Store build of SpeakEasy.' };
  }
  const win = BrowserWindow.getAllWindows()[0];
  const hwnd = hwndFromWindow(win);
  try {
    const result = await b.call('purchase', { storeId: unlock.storeId, hwnd }, 10 * 60 * 1000);
    const mapped = mapPurchaseResult(result);
    if (mapped.ok) {
      const after = await getUnlockStatus();
      return { ...mapped, owned: after.owned };
    }
    return {
      ...mapped,
      message: mapped.networkError
        ? 'Microsoft Store could not be reached. Check your connection and try again.'
        : mapped.cancelled
          ? 'Purchase cancelled. No charge was made.'
          : mapped.message ?? 'Purchase did not complete.',
    };
  } catch (e) {
    return { ok: false, message: e.message ?? 'Microsoft Store could not complete the purchase.' };
  }
}

module.exports = { getUnlockStatus, purchaseUnlock, queryStoreStatus, resolveUnlockFromStoreStatus };