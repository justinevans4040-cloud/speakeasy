export function getPlatformKind() {
  const capacitor = globalThis.Capacitor;
  if (capacitor?.getPlatform?.() === "android") return "android";
  if (typeof globalThis.speakeasyStore?.getUnlockStatus === "function") return "windows";
  if (typeof globalThis.speakeasyStore?.getStatus === "function") return "windows";
  return "web";
}

export function isAndroidApp() {
  return getPlatformKind() === "android";
}

export function isWindowsApp() {
  return getPlatformKind() === "windows";
}