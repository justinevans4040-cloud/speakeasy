const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('speakeasyStore', Object.freeze({
  getStatus: () => ipcRenderer.invoke('license:get-status'),
  getUnlockStatus: () => ipcRenderer.invoke('license:get-unlock-status'),
  purchaseUnlock: () => ipcRenderer.invoke('license:purchase-unlock'),
  openPurchase: (productName) => ipcRenderer.invoke('license:open-purchase', productName),
}));