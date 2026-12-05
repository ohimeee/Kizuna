package app.kizuna.beta

import android.app.Activity
import android.content.Intent
import android.util.Log
import app.kizuna.beta.mihon.MihonExtensions

/**
 * Debug builds only: end-to-end checks started from adb, e.g.
 * `adb shell "am start -n app.kizuna.beta/.MainActivity --es mihon_test 'MangaDex'"`.
 * - `mihon_test "<name>|<name>"` (+ optional `mihon_repo`): install and run Mihon extensions
 * - `bg_test <seconds>`: schedule a background library update (LibraryWorker)
 * - `cf_test "<url>|<url>"`: fetch through the browser page (src-tauri/src/browser.rs)
 * Results go to logcat (tags KizunaMihon, KizunaBg, KizunaCf).
 */
object DebugHooks {
  fun run(activity: Activity, intent: Intent) {
    val app = activity.application
    intent.getStringExtra("mihon_test")?.let { names ->
      val repo = intent.getStringExtra("mihon_repo") ?: "https://raw.githubusercontent.com/keiyoushi/extensions/repo"
      Thread { names.split('|').forEach { MihonExtensions.runChain(app, repo, it) } }.start()
    }
    intent.getStringExtra("bg_test")?.let { LibraryWorker.schedule(activity, it.toLong()) }
    intent.getStringExtra("cf_test")?.let { urls ->
      Thread {
        Thread.sleep(4000) // let the app finish starting (the browser page needs the Tauri app)
        urls.split('|').forEach { Log.i("KizunaCf", "$it -> " + KizunaNative.browserFetch(it)) }
      }.start()
    }
  }
}
