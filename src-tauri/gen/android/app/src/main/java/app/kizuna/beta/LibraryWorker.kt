package app.kizuna.beta

import android.app.Application
import android.app.NotificationChannel
import android.app.NotificationManager
import android.content.Context
import android.os.Process
import android.util.Log
import androidx.core.app.NotificationCompat
import androidx.work.CoroutineWorker
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.WorkerParameters
import app.kizuna.beta.mihon.MihonExtensions
import eu.kanade.tachiyomi.source.CatalogueSource
import java.io.File
import java.util.concurrent.TimeUnit

/**
 * Background library update, also while the app is closed. Runs the Rust core (DB + network) over
 * JNI with no window or Tauri runtime, then a Mihon extension in the same process, and shows
 * progress notifications. Debug builds can start it with `--es bg_test <delay seconds>` (DebugHooks).
 */
class LibraryWorker(context: Context, params: WorkerParameters) : CoroutineWorker(context, params) {

    override suspend fun doWork(): Result {
        val t0 = System.currentTimeMillis()
        fun log(msg: String) = Log.i(TAG, "pid=${Process.myPid()} activityAlive=${MainActivity.alive} +${System.currentTimeMillis() - t0}ms $msg")
        val nm = applicationContext.getSystemService(NotificationManager::class.java)
        nm.createNotificationChannel(NotificationChannel(CHANNEL, "Library updates", NotificationManager.IMPORTANCE_LOW))
        fun notify(text: String, progress: Int) = nm.notify(
            1,
            NotificationCompat.Builder(applicationContext, CHANNEL)
                .setSmallIcon(android.R.drawable.stat_sys_download)
                .setContentTitle("Checking for new chapters")
                .setContentText(text)
                .setProgress(2, progress, false)
                .setOngoing(progress < 2)
                .build(),
        )
        log("worker started")
        notify("Novels…", 0)
        KizunaNative.init(applicationContext)
        log("rust: " + nativeProbe(applicationContext.dataDir.absolutePath))
        notify("Manga…", 1)
        MihonExtensions.initInjekt(applicationContext as Application)
        val apk = File(applicationContext.filesDir, "exts").listFiles { f -> f.name.contains("mangadex") }?.firstOrNull()
        if (apk != null) {
            val src = MihonExtensions.load(applicationContext, apk).first() as CatalogueSource
            val latest = src.getLatestUpdates(1)
            log("mihon ${src.name}: latest ${latest.mangas.size} titles, first: ${latest.mangas.firstOrNull()?.title}")
        } else {
            log("mihon: no installed MangaDex APK")
        }
        notify("Done", 2)
        log("worker DONE")
        return Result.success()
    }

    companion object {
        private const val TAG = "KizunaBg"
        private const val CHANNEL = "library"

        @JvmStatic external fun nativeProbe(dataDir: String): String

        fun schedule(context: Context, delaySeconds: Long) {
            WorkManager.getInstance(context).enqueue(
                OneTimeWorkRequestBuilder<LibraryWorker>().setInitialDelay(delaySeconds, TimeUnit.SECONDS).build(),
            )
            Log.i(TAG, "scheduled in ${delaySeconds}s from pid=${Process.myPid()}")
        }
    }
}
