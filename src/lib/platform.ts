// Which shell the UI runs in. iOS/iPadOS WebKit (iPadOS reports a Mac UA, so also check touch).
const ua = typeof navigator === "undefined" ? "" : navigator.userAgent;

export const isIOS =
  /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && typeof navigator !== "undefined" && navigator.maxTouchPoints > 1);

/** Mobile shells have no self-updater, window fullscreen or manga engine. */
export const isMobile = isIOS || /Android/.test(ua);
