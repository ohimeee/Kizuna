// Android's back button / back gesture. Without a handler the WebView went back through its own
// history or closed the app outright, even with a dialog open. Order here: close the open dialog,
// else go back a page, else from another tab go to Library, else leave the app.
import { onBackButtonPress, exit } from "@tauri-apps/api/app";
import { goto } from "$app/navigation";

const TAB_ROOTS = ["/", "/library", "/updates", "/history", "/browse", "/more"];

export function handleAndroidBack() {
  if (!/Android/.test(navigator.userAgent)) return;
  onBackButtonPress(() => {
    // App lock up: back leaves the app instead of reaching anything behind the lock.
    if (document.querySelector('[aria-label="Kizuna is locked"]')) return void exit(0);
    // Dialogs (Dialog.svelte and friends) and selections (library, chapter list: data-selecting)
    // close on Escape, as on desktop.
    if (document.querySelector('[role="dialog"][aria-modal="true"], [data-selecting]')) {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
      return;
    }
    const path = location.pathname;
    // More's phone sections (/more?section=settings, then ?section=appearance) are pages of their
    // own: back goes up one level, not straight to Library.
    const inSection = new URLSearchParams(location.search).has("section");
    if (!TAB_ROOTS.includes(path) || inSection) history.back();
    else if (path !== "/library" && path !== "/") goto("/library");
    else void exit(0);
  }).catch((e) => console.warn("back button handler", e));
}
