// App lock (More -> Security, Android): the app opens locked and locks again when it comes back
// after `appLockAfter` minutes in the background (0 = every time). Unlocking asks for the
// fingerprint / face or the phone's screen lock.
import { invoke } from "@tauri-apps/api/core";
import { settings } from "./settings.svelte";

class AppLockStore {
  locked = $state(false);
  /** The system prompt is up: its own pause/resume mustn't lock again. */
  private authenticating = false;
  private hiddenAt = 0;

  /** At startup, once settings are loaded. */
  start() {
    if (settings.values.appLock) this.locked = true;
  }

  onHidden() {
    if (!this.authenticating) this.hiddenAt = Date.now();
  }

  onVisible() {
    const after = settings.values.appLockAfter;
    if (!settings.values.appLock || this.authenticating || !this.hiddenAt) return;
    if (Date.now() - this.hiddenAt >= after * 60_000) this.locked = true;
    this.hiddenAt = 0;
  }

  /** Shows the system prompt; true when the user confirmed. */
  async authenticate(): Promise<boolean> {
    if (this.authenticating) return false;
    this.authenticating = true;
    try {
      return await invoke<boolean>("app_lock_authenticate");
    } catch {
      return false;
    } finally {
      // The prompt's activity may report "visible" a moment after it closes.
      setTimeout(() => (this.authenticating = false), 800);
    }
  }

  async unlock() {
    if (await this.authenticate()) this.locked = false;
  }
}

export const appLock = new AppLockStore();
