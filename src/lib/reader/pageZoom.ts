// The novel reader has no zoom of its own: a pinch zooms the WebView page itself. These read and
// undo that zoom (a double tap in the reader goes back to normal size). Changing the viewport meta
// doesn't zoom Android's WebView back out (checked on the emulator), so Android asks the WebView
// itself (BrowserPlugin.resetZoom).
import { invoke } from "@tauri-apps/api/core";
import { isAndroid } from "$lib/platform";

const scale = () => window.visualViewport?.scale ?? 1;

/** Whether the page is pinch-zoomed in, even a little. */
export function pageZoomed(): boolean {
  return scale() > 1.01;
}

/** Back to normal size. */
export function resetPageZoom(): void {
  if (isAndroid) {
    invoke("reset_zoom", { scale: scale() }).catch(() => {});
    return;
  }
  // iOS / desktop: briefly capping the viewport at scale 1 zooms back out; then the cap is lifted.
  const meta = document.querySelector<HTMLMetaElement>('meta[name="viewport"]');
  if (!meta) return;
  const original = meta.content;
  meta.content = `${original}, minimum-scale=1, maximum-scale=1`;
  setTimeout(() => (meta.content = original), 300);
}
