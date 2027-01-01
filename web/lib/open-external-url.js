/**
 * Open a URL in the system browser on Capacitor Android, otherwise a new tab.
 * @param {string} url
 */
export async function openExternalUrl(url) {
  const target = String(url || "").trim();
  if (!target) return;
  const browserOpen = globalThis.Capacitor?.Plugins?.Browser?.open;
  if (typeof browserOpen === "function") {
    await browserOpen({ url: target });
    return;
  }
  globalThis.window?.open(target, "_blank", "noopener,noreferrer");
}