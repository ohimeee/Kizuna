package app.kizuna.beta

import android.app.Activity
import android.content.Intent
import android.os.Bundle

/** Shared text and "Add to Mihon" links from other apps: handed to MainActivity, which lives in
 *  Kizuna's own task and not in the other app's. MainActivity.routeOf checks what's in them. */
class OpenActivity : Activity() {
  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(savedInstanceState)
    val open = MainActivity.intent(this)
    if (intent?.action == Intent.ACTION_SEND && intent.type == "text/plain") {
      open.putExtra(MainActivity.EXTRA_SHARED_TEXT, intent.getStringExtra(Intent.EXTRA_TEXT))
    } else if (intent?.action == Intent.ACTION_VIEW) {
      open.putExtra(MainActivity.EXTRA_LINK, intent.dataString)
    }
    startActivity(open)
    finish()
  }
}
