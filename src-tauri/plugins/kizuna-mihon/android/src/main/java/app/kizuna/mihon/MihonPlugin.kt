package app.kizuna.mihon

import android.app.Activity
import android.util.Log
import app.tauri.annotation.Command
import app.tauri.annotation.InvokeArg
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.Invoke
import app.tauri.plugin.JSObject
import app.tauri.plugin.Plugin
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.launch
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonObject

@InvokeArg
class CallArgs {
    lateinit var method: String
    /** JSON text of the params. */
    var params: String = "{}"
}

/**
 * The app's manga requests (src-tauri/src/manga/host.rs on Android), answered by Mihon extensions
 * running in this process. Requests run concurrently off the main thread.
 */
@TauriPlugin
class MihonPlugin(private val activity: Activity) : Plugin(activity) {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)

    @Command
    fun call(invoke: Invoke) {
        val args = invoke.parseArgs(CallArgs::class.java)
        scope.launch {
            try {
                val params = Json.parseToJsonElement(args.params).jsonObject
                val result = handle(MihonExtensions.registry(activity), args.method, params)
                invoke.resolve(JSObject().apply { put("json", result.toString()) })
            } catch (e: Throwable) {
                Log.w(MihonExtensions.TAG, "${args.method} failed", e)
                invoke.reject(describe(e))
            }
        }
    }
}
