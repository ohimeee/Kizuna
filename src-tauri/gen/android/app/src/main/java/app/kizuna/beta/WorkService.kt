package app.kizuna.beta

import android.annotation.SuppressLint
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.util.Log
import androidx.core.app.NotificationCompat
import androidx.core.app.ServiceCompat
import androidx.core.content.ContextCompat
import app.kizuna.beta.reader.ReaderNative
import kotlin.concurrent.thread
import org.json.JSONObject

/**
 * Notifications about work the app itself started (src/notices.rs): a library update, a translator
 * being downloaded. While there is any, this is a foreground service, so the work goes on when the
 * user leaves the app. Chapter downloads have their own ([DownloadService]).
 */
class WorkService : Service() {
    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (intent?.action == PAUSE) {
            thread { ReaderNative.pauseTranslating() }
            return START_NOT_STICKY
        }
        starting = false
        service = this
        // Android wants a notification even if the work ended before the service was up.
        val first = running.entries.firstOrNull()
        if (front(first?.key ?: LIBRARY, first?.value ?: build(this, JSONObject().put("channel", LIBRARY)))) next()
        return START_NOT_STICKY
    }

    private fun front(key: String, n: Notification): Boolean = try {
        val type = if (Build.VERSION.SDK_INT >= 29) ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC else 0
        ServiceCompat.startForeground(this, id(key), n, type)
        shown = key
        true
    } catch (e: Exception) {
        Log.w(TAG, "couldn't start: $e")
        end()
        false
    }

    /** Some work ended: the service's notification has to be one of what's left. */
    private fun next() {
        val old = shown
        if (old != null && old in running) return
        val (key, n) = running.entries.firstOrNull() ?: return end()
        if (front(key, n) && old != null) cancel(old)
    }

    private fun end() {
        if (service === this) service = null
        shown = null
        ServiceCompat.stopForeground(this, ServiceCompat.STOP_FOREGROUND_REMOVE)
        stopSelf()
    }

    /** Android 15+: data-sync services get about 6 hours a day. */
    override fun onTimeout(startId: Int, fgsType: Int) = end()

    override fun onDestroy() {
        if (service === this) service = null
        super.onDestroy()
    }

    companion object {
        private const val TAG = "KizunaWork"
        private const val LIBRARY = "library"
        private const val MODELS = "models"
        private const val UPDATES = "updates"
        private const val TRANSLATING = "translating"
        private const val PAUSE = "app.kizuna.beta.PAUSE_TRANSLATING"
        private val main = Handler(Looper.getMainLooper())

        // Main thread only.
        private val running = LinkedHashMap<String, Notification>()
        private var service: WorkService? = null
        private var starting = false
        /** Android wouldn't start the service (app in the background): plain notifications until this work is over. */
        private var refused = false
        private var shown: String? = null

        private fun id(key: String) = when (key) {
            MODELS -> 21
            TRANSLATING -> 27
            else -> LibraryUpdateJob.PROGRESS_ID
        }

        fun createChannels(context: Context) {
            LibraryUpdateJob.createChannels(context)
            val nm = context.getSystemService(NotificationManager::class.java)
            nm.createNotificationChannel(NotificationChannel(MODELS, "Translation downloads", NotificationManager.IMPORTANCE_LOW))
            nm.createNotificationChannel(NotificationChannel(TRANSLATING, "Translating chapters", NotificationManager.IMPORTANCE_LOW))
            nm.createNotificationChannel(NotificationChannel(UPDATES, "App and extension updates", NotificationManager.IMPORTANCE_DEFAULT))
        }

        /** From Rust, on any thread. `do`: "progress" (`key`, `done`, `total`), "done" (`key`), "post"
         *  (`id`), "chapters" (`updated`, `hideContent`) or "app" (`version`). */
        @JvmStatic
        fun notice(json: String) {
            val ctx = LibraryUpdateJob.appContext ?: return
            val ask = JSONObject(json)
            main.post {
                when (ask.getString("do")) {
                    "progress" -> progress(ctx, ask)
                    "done" -> done(ask.getString("key"))
                    "post" -> post(ctx, ask.getInt("id"), build(ctx, ask))
                    "chapters" -> LibraryUpdateJob.Updater(ctx).notifyNewChapters(ask.getJSONArray("updated"), 0, ask.optBoolean("hideContent"))
                    "app" -> appUpdate(ctx, ask)
                }
            }
        }

        private const val STATE = "kizuna_state"

        /** What a notification counts, kept in it, so the next one can add to it ([stateOf]). */
        fun state(of: JSONObject) = Bundle().apply { putString(STATE, of.toString()) }

        /** What the notification `id` counts; null once it's gone (tapped or swiped away). */
        fun stateOf(ctx: Context, id: Int): JSONObject? = runCatching {
            ctx.getSystemService(NotificationManager::class.java).activeNotifications
                .find { it.id == id }?.notification?.extras?.getString(STATE)?.let(::JSONObject)
        }.getOrNull()

        /** For Rust: `stateOf` as text, empty when there's none. */
        @JvmStatic
        fun counted(id: Int): String = LibraryUpdateJob.appContext?.let { stateOf(it, id) }?.toString().orEmpty()

        private fun progress(ctx: Context, ask: JSONObject) {
            val key = ask.getString("key")
            val n = build(ctx, ask)
            running[key] = n
            if (starting) return
            if (service == null && !refused) {
                try {
                    ContextCompat.startForegroundService(ctx, Intent(ctx, WorkService::class.java))
                    starting = true
                    return
                } catch (e: Exception) {
                    Log.w(TAG, "couldn't start: $e")
                    refused = true
                }
            }
            post(ctx, id(key), n)
        }

        private fun done(key: String) {
            running.remove(key)
            if (running.isEmpty()) refused = false
            if (shown != key) cancel(key)
            service?.next()
        }

        private fun cancel(key: String) {
            LibraryUpdateJob.appContext?.getSystemService(NotificationManager::class.java)?.cancel(id(key))
        }

        /** Without the permission Android drops it. */
        @SuppressLint("MissingPermission")
        private fun post(ctx: Context, id: Int, n: Notification) = ctx.getSystemService(NotificationManager::class.java).notify(id, n)

        private fun build(ctx: Context, ask: JSONObject): Notification {
            val text = ask.optString("text")
            val progress = ask.has("total")
            val (done, total) = ask.optInt("done") to ask.optInt("total")
            val open = MainActivity.intent(ctx).apply { ask.optString("route").takeIf { it.isNotEmpty() }?.let { putExtra(LibraryUpdateJob.EXTRA_ROUTE, it) } }
            return NotificationCompat.Builder(ctx, ask.optString("channel", LIBRARY))
                .setSmallIcon(if (progress && ask.optString("channel") == MODELS) android.R.drawable.stat_sys_download else R.drawable.ic_stat_kizuna)
                .setContentTitle(ask.optString("title", "Kizuna"))
                .setContentText(text)
                .setContentIntent(PendingIntent.getActivity(ctx, 100 + ask.optInt("id", id(ask.optString("key"))), open, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT))
                .setOnlyAlertOnce(true)
                .apply { ask.optJSONObject("state")?.let { addExtras(state(it)) } }
                .apply {
                    if (progress) {
                        setProgress(total, done, total == 0).setOngoing(true).setSilent(true).setCategory(NotificationCompat.CATEGORY_PROGRESS)
                        // Android may hold a service's notification back for 10 s: most updates are over by then.
                        setForegroundServiceBehavior(NotificationCompat.FOREGROUND_SERVICE_IMMEDIATE)
                        if (ask.optString("channel") == TRANSLATING) addAction(
                            0, "Pause",
                            PendingIntent.getService(ctx, 5, Intent(ctx, WorkService::class.java).setAction(PAUSE), PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT),
                        )
                    } else {
                        setAutoCancel(true).setStyle(NotificationCompat.BigTextStyle().bigText(text))
                    }
                }
                .build()
        }

        /** A newer Kizuna: once for each version, and not while the app is in front (it has a dialog for that). */
        private fun appUpdate(ctx: Context, ask: JSONObject) {
            val version = ask.getString("version")
            val here = ctx.packageManager.getPackageInfo(ctx.packageName, 0).versionName.orEmpty()
            val prefs = ctx.getSharedPreferences("kizuna", Context.MODE_PRIVATE)
            if (MainActivity.resumed || !newer(version, here) || prefs.getString("noticed_version", null) == version) return
            prefs.edit().putString("noticed_version", version).apply()
            post(ctx, ask.getInt("id"), build(ctx, ask))
        }

        private fun newer(a: String, b: String): Boolean {
            val (x, y) = listOf(a, b).map { v -> v.split('.').map { it.takeWhile(Char::isDigit).toIntOrNull() ?: 0 } }
            for (i in 0 until maxOf(x.size, y.size)) {
                val d = x.getOrElse(i) { 0 } - y.getOrElse(i) { 0 }
                if (d != 0) return d > 0
            }
            return false
        }
    }
}
