/** Installable-app plumbing: the service worker that keeps the shell and its assets on the device. */
export function registerServiceWorker() {
  // Dev builds are served by Vite with unhashed modules; a cache there only gets in the way.
  if (!import.meta.env.PROD || !("serviceWorker" in navigator)) return;
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("/sw.js", { scope: "/" }).catch(() => {
      // The app works the same without it; it just is not available offline.
    });
  });
}

/** True when running as an installed app (home screen / dock) rather than a browser tab. */
export function isStandalone(): boolean {
  return (
    window.matchMedia("(display-mode: standalone)").matches ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true
  );
}
