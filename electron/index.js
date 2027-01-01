const { app, BrowserWindow, ipcMain, shell, session } = require('electron');
const path = require('path');
const fs = require('fs');
const { getUnlockStatus, purchaseUnlock } = require('./store-unlock-service');

function legacyDemoLicense(reason) {
  return {
    access: 'demo',
    entitlement: null,
    products: {},
    reason,
  };
}

async function readLegacyStoreLicense() {
  const unlock = await getUnlockStatus();
  if (unlock.owned) {
    return {
      access: 'full',
      entitlement: 'unlock_full_version',
      products: { unlock: { owned: true, storeId: unlock.storeId } },
      reason: null,
    };
  }
  return legacyDemoLicense(unlock.licenseError || unlock.catalogError || 'No active unlock purchase was found.');
}

ipcMain.handle('license:get-status', () => readLegacyStoreLicense());
ipcMain.handle('license:get-unlock-status', () => getUnlockStatus());
ipcMain.handle('license:purchase-unlock', () => purchaseUnlock());
ipcMain.handle('license:open-purchase', async (_event, productName) => {
  if (productName === 'unlock' || productName === 'unlock_full_version') {
    return purchaseUnlock();
  }
  const state = await readLegacyStoreLicense();
  const product = state.products?.[productName];
  if (!product?.storeId) {
    return { ok: false, message: 'This purchase is not available from Microsoft Store yet.' };
  }
  await shell.openExternal(`ms-windows-store://pdp/?productid=${encodeURIComponent(product.storeId)}`);
  return { ok: true };
});

let mainWindow = null;

function createWindow() {
  const iconPath = fs.existsSync(path.join(__dirname, 'dist', 'assets', 'icon-512.png'))
    ? path.join(__dirname, 'dist', 'assets', 'icon-512.png')
    : path.join(__dirname, '..', 'web', 'assets', 'icon-512.png');

  mainWindow = new BrowserWindow({
    width: 1200,
    height: 800,
    minWidth: 800,
    minHeight: 600,
    backgroundColor: '#0a0b0d',
    show: false,
    icon: iconPath,
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
      webSecurity: true,
      allowRunningInsecureContent: false,
      preload: path.join(__dirname, 'preload.js'),
    },
  });

  mainWindow.setMenuBarVisibility(false);

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    try {
      const parsed = new URL(url);
      if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
        shell.openExternal(url);
      }
    } catch (_) {}
    return { action: 'deny' };
  });

  mainWindow.webContents.on('will-navigate', (event, url) => {
    if (!url.startsWith('file://')) {
      event.preventDefault();
    }
  });

  mainWindow.once('ready-to-show', () => {
    mainWindow.show();
  });

  const targetPath = fs.existsSync(path.join(__dirname, 'dist', 'index.html'))
    ? path.join(__dirname, 'dist', 'index.html')
    : path.join(__dirname, '..', 'dist', 'index.html');

  mainWindow.loadFile(targetPath);
}

app.whenReady().then(() => {
  session.defaultSession.setPermissionRequestHandler((webContents, permission, callback) => {
    if (!webContents) {
      return callback(false);
    }
    const requestingUrl = webContents.getURL();
    if (permission === 'media' && requestingUrl && requestingUrl.startsWith('file://')) {
      callback(true);
    } else {
      callback(false);
    }
  });

  createWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow();
    }
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});

module.exports = { _test: { getUnlockStatus, purchaseUnlock } };