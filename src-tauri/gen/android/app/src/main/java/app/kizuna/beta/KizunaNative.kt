package app.kizuna.beta

import android.content.Context
import java.io.File
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

/** Process-wide setup for the Rust core (src-tauri/src/android_bg.rs). */
object KizunaNative {
  @Volatile private var ready = false

  @JvmStatic private external fun initTls(context: Context)

  /** Connects the Rust manga code to the Mihon extensions (MihonBridge) and the update scheduler. */
  @JvmStatic private external fun initBridge()

  /** Debug check (DebugHooks): a request through the Rust browser path (src/browser.rs). Blocks; not on the main thread. */
  @JvmStatic external fun browserFetch(url: String): String

  /** The download notification's Pause button (DownloadService): pauses the Rust download queue. */
  @JvmStatic external fun pauseDownloads()

  /** Loads the Rust library and gives rustls the app context (Android's certificate store). */
  fun init(context: Context) {
    if (ready) return
    synchronized(this) {
      if (ready) return
      installCrashLog(context.applicationContext)
      System.loadLibrary("kizuna_desktop_lib")
      initTls(context.applicationContext)
      app.kizuna.mihon.MihonBridge.init(context)
      LibraryUpdateJob.appContext = context.applicationContext
      DownloadService.createChannel(context.applicationContext)
      BackupJob.createChannel(context.applicationContext)
      initBridge()
      ready = true
    }
  }

  /** An uncaught Kotlin/Java exception goes into the app log (src-tauri/src/applog.rs, same file and
   *  line format) before the usual crash, so More -> Data and storage -> Share logs can include it. */
  private fun installCrashLog(app: Context) {
    val previous = Thread.getDefaultUncaughtExceptionHandler()
    Thread.setDefaultUncaughtExceptionHandler { thread, e ->
      try {
        val dir = File(app.dataDir, "logs").apply { mkdirs() }
        val at = SimpleDateFormat("yyyy-MM-dd HH:mm:ss.SSS", Locale.US).format(Date())
        File(dir, "kizuna.log").appendText("$at E [crash] thread '${thread.name}' ${e.stackTraceToString().trimEnd()}\n")
      } catch (_: Throwable) {}
      previous?.uncaughtException(thread, e)
    }
  }
}
