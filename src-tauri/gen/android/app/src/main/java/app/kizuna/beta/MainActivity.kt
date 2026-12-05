package app.kizuna.beta

import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.webkit.WebView
import androidx.activity.enableEdgeToEdge
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.splashscreen.SplashScreen.Companion.installSplashScreen

class MainActivity : TauriActivity() {
  // The system splash is the app's only splash: it stays up until the UI is ready (with a
  // timeout in case the page never says so).
  @Volatile private var pageDrawn = false
  private val startedAt = SystemClock.uptimeMillis()
  private val main = Handler(Looper.getMainLooper())

  override fun onCreate(savedInstanceState: Bundle?) {
    val splash = installSplashScreen()
    splash.setKeepOnScreenCondition {
      !pageDrawn && SystemClock.uptimeMillis() - startedAt < SPLASH_TIMEOUT_MS
    }
    // The only splash: fade it out over the ready library.
    splash.setOnExitAnimationListener { view ->
      view.view.animate().alpha(0f).setDuration(220L).withEndAction {
        view.remove()
        app.kizuna.browser.BrowserPlugin.reapplyAppearance(this)
      }.start()
    }
    enableEdgeToEdge()
    KizunaNative.init(this) // before the Rust core makes any request
    super.onCreate(savedInstanceState)
    alive = true
    if (BuildConfig.DEBUG) DebugHooks.run(this, intent)
  }

  override fun onWebViewCreate(webView: WebView) {
    super.onWebViewCreate(webView)
    this.webView = webView
    ViewCompat.setOnApplyWindowInsetsListener(webView) { _, insets ->
      val b = insets.getInsets(WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout())
      val d = resources.displayMetrics.density
      safeAreaJs = "(s=>{s.setProperty('--safe-top','${b.top / d}px');s.setProperty('--safe-bottom','${b.bottom / d}px');" +
        "s.setProperty('--safe-left','${b.left / d}px');s.setProperty('--safe-right','${b.right / d}px')})(document.documentElement.style)"
      applySafeArea()
      insets
    }
    waitForPage(webView)
  }

  // app.css reads --safe-* (WebView before 140 gets env(safe-area-inset-*) wrong), so set them from
  // the real insets: whenever they change, and again once the page is up (see waitForPage).
  private var webView: WebView? = null
  private var safeAreaJs: String? = null

  private fun applySafeArea() {
    val js = safeAreaJs ?: return
    webView?.evaluateJavascript(js, null)
  }

  // Wait until the layout says the app is ready (+layout.svelte sets window.__kizunaReady after
  // settings load), then postVisualStateCallback fires once that state is on screen.
  private fun waitForPage(webView: WebView) {
    if (pageDrawn) return
    webView.evaluateJavascript("window.__kizunaReady === true") { found ->
      if (found == "true") {
        applySafeArea()
        webView.postVisualStateCallback(0, object : WebView.VisualStateCallback() {
          override fun onComplete(requestId: Long) { pageDrawn = true }
        })
      } else {
        main.postDelayed({ waitForPage(webView) }, 32)
      }
    }
  }

  override fun onDestroy() {
    alive = false
    super.onDestroy()
  }

  companion object {
    private const val SPLASH_TIMEOUT_MS = 6000L
    @Volatile @JvmStatic var alive = false
  }
}
