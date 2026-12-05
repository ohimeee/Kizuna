package app.kizuna.beta

import android.content.Context

/** Process-wide setup for the Rust core (src-tauri/src/android_bg.rs). */
object KizunaNative {
  @Volatile private var ready = false

  @JvmStatic private external fun initTls(context: Context)

  /** Debug check (DebugHooks): a request through the Rust browser path (src/browser.rs). Blocks; not on the main thread. */
  @JvmStatic external fun browserFetch(url: String): String

  /** Loads the Rust library and gives rustls the app context (Android's certificate store). */
  fun init(context: Context) {
    if (ready) return
    synchronized(this) {
      if (ready) return
      System.loadLibrary("kizuna_desktop_lib")
      initTls(context.applicationContext)
      ready = true
    }
  }
}
