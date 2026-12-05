package app.kizuna.beta

import android.Manifest
import android.annotation.SuppressLint
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.content.pm.ServiceInfo
import android.os.Build
import android.util.Log
import androidx.core.app.NotificationCompat
import androidx.core.content.ContextCompat
import androidx.work.Constraints
import androidx.work.CoroutineWorker
import androidx.work.ExistingPeriodicWorkPolicy
import androidx.work.ForegroundInfo
import androidx.work.NetworkType
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.PeriodicWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.WorkerParameters
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.json.JSONObject
import java.util.concurrent.TimeUnit

/**
 * Background library update, also while the app is closed: the same Rust code as the in-app update
 * (commands::update_library over JNI, android_bg.rs), with Mihon extensions reached through
 * MihonBridge. Shows progress, then a notification listing the titles that got new chapters.
 * Scheduled from the app's settings (library_schedule_updates -> schedulePeriodic).
 */
class LibraryWorker(context: Context, params: WorkerParameters) : CoroutineWorker(context, params) {
    private val nm = context.getSystemService(NotificationManager::class.java)
    private var lastProgressAt = 0L

    override suspend fun doWork(): Result {
        createChannels(applicationContext)
        // Large libraries take longer than WorkManager's 10 minutes: run as a foreground service
        // when Android allows it (it may refuse while the app is in the background).
        try {
            setForeground(foregroundInfo(progressNotification("Starting…", 0, 0)))
        } catch (e: Exception) {
            Log.w(TAG, "no foreground service: ${e.message}")
        }
        KizunaNative.init(applicationContext)
        val ctx = applicationContext
        val json = withContext(Dispatchers.IO) { nativeUpdate(ctx.dataDir.absolutePath, ctx.cacheDir.absolutePath) }
        nm.cancel(PROGRESS_ID)
        val res = JSONObject(json)
        if (res.has("error")) {
            Log.w(TAG, "update failed: ${res.getString("error")}")
            return Result.retry()
        }
        val updated = res.optJSONArray("updated")
        Log.i(TAG, "checked ${res.optInt("checked")}, new ${res.optInt("newChapters")}, errors ${res.optJSONArray("errors")?.length() ?: 0}")
        if (updated != null && updated.length() > 0) notifyNewChapters(updated)
        return Result.success()
    }

    /** Called from Rust before each title. */
    @Suppress("unused")
    fun onProgress(done: Int, total: Int, title: String) {
        val now = System.currentTimeMillis()
        if (done < total && now - lastProgressAt < 400) return // Android drops rapid updates anyway
        lastProgressAt = now
        if (done >= total) return
        notify(PROGRESS_ID, progressNotification(title, done, total))
    }

    private fun progressNotification(text: String, done: Int, total: Int) =
        NotificationCompat.Builder(applicationContext, CHANNEL_PROGRESS)
            .setSmallIcon(R.drawable.ic_stat_kizuna)
            .setContentTitle(if (total > 0) "Checking for new chapters (${done + 1}/$total)" else "Checking for new chapters")
            .setContentText(text)
            .setProgress(total, done, total == 0)
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .setSilent(true)
            .build()

    private fun foregroundInfo(n: android.app.Notification) =
        if (Build.VERSION.SDK_INT >= 29) ForegroundInfo(PROGRESS_ID, n, ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC)
        else ForegroundInfo(PROGRESS_ID, n)

    private fun notifyNewChapters(updated: org.json.JSONArray) {
        val titles = (0 until updated.length()).map { updated.getJSONObject(it) }
        val total = titles.sumOf { it.optInt("newChapters") }
        val line = { t: JSONObject -> "${t.optString("title")}: ${t.optInt("newChapters")} new" }
        val style = NotificationCompat.InboxStyle()
        titles.take(6).forEach { style.addLine(line(it)) }
        if (titles.size > 6) style.setSummaryText("and ${titles.size - 6} more")
        val open = PendingIntent.getActivity(
            applicationContext, 0,
            Intent(applicationContext, MainActivity::class.java).setFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP).putExtra(EXTRA_ROUTE, "/updates"),
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
        )
        notify(
            RESULT_ID,
            NotificationCompat.Builder(applicationContext, CHANNEL_NEW)
                .setSmallIcon(R.drawable.ic_stat_kizuna)
                .setContentTitle(if (total == 1) "1 new chapter" else "$total new chapters")
                .setContentText(if (titles.size == 1) titles[0].optString("title") else titles.joinToString(", ") { it.optString("title") })
                .setStyle(style)
                .setContentIntent(open)
                .setAutoCancel(true)
                .build(),
        )
    }

    @SuppressLint("MissingPermission")
    private fun notify(id: Int, n: android.app.Notification) {
        if (Build.VERSION.SDK_INT >= 33 &&
            ContextCompat.checkSelfPermission(applicationContext, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED
        ) return
        nm.notify(id, n)
    }

    private external fun nativeUpdate(dataDir: String, cacheDir: String): String

    companion object {
        private const val TAG = "KizunaBg"
        private const val CHANNEL_PROGRESS = "library"
        private const val CHANNEL_NEW = "new_chapters"
        private const val PROGRESS_ID = 1
        private const val RESULT_ID = 2
        private const val PERIODIC = "library-auto-update"
        const val EXTRA_ROUTE = "kizuna_route"

        /** Set by KizunaNative.init: Rust schedules through the static method below. */
        @Volatile var appContext: Context? = null

        fun createChannels(context: Context) {
            val nm = context.getSystemService(NotificationManager::class.java)
            nm.createNotificationChannel(NotificationChannel(CHANNEL_PROGRESS, "Library update progress", NotificationManager.IMPORTANCE_LOW))
            nm.createNotificationChannel(NotificationChannel(CHANNEL_NEW, "New chapters", NotificationManager.IMPORTANCE_DEFAULT))
        }

        /** Called from Rust (library_schedule_updates): every `hours`, or off with 0. */
        @JvmStatic
        fun schedulePeriodic(hours: Int) {
            val ctx = appContext ?: return
            val wm = WorkManager.getInstance(ctx)
            if (hours <= 0) {
                wm.cancelUniqueWork(PERIODIC)
                Log.i(TAG, "automatic updates off")
                return
            }
            val request = PeriodicWorkRequestBuilder<LibraryWorker>(hours.toLong(), TimeUnit.HOURS, 15, TimeUnit.MINUTES)
                .setConstraints(Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).setRequiresBatteryNotLow(true).build())
                .setInitialDelay(hours.toLong(), TimeUnit.HOURS)
                .build()
            // UPDATE keeps an existing schedule's timing, so calling this at every launch is fine.
            wm.enqueueUniquePeriodicWork(PERIODIC, ExistingPeriodicWorkPolicy.UPDATE, request)
            Log.i(TAG, "automatic updates every ${hours}h")
        }

        /** Debug (DebugHooks `bg_test`): one run after a delay. */
        fun schedule(context: Context, delaySeconds: Long) {
            WorkManager.getInstance(context).enqueue(
                OneTimeWorkRequestBuilder<LibraryWorker>().setInitialDelay(delaySeconds, TimeUnit.SECONDS).build(),
            )
            Log.i(TAG, "one run in ${delaySeconds}s")
        }
    }
}
