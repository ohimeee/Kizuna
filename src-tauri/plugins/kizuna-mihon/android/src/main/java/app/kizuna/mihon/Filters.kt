package app.kizuna.mihon

import eu.kanade.tachiyomi.source.model.Filter
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.intOrNull

/*
 * An extension's search filters as JSON for the filter sheet (FilterNode in src/lib/sourceFilters.ts),
 * and the sheet's states put back onto the extension's own filter objects: extensions check for their
 * own classes, so a search always starts from a list the extension made.
 */

private fun kind(f: Filter<*>): String = when (f) {
    is Filter.Header -> "header"
    is Filter.Separator -> "separator"
    is Filter.Select<*> -> "select"
    is Filter.Text -> "text"
    is Filter.CheckBox -> "check"
    is Filter.TriState -> "tri"
    is Filter.Sort -> "sort"
    is Filter.Group<*> -> "group"
}

private fun strings(values: Array<*>) = JsonArray(values.map { JsonPrimitive(it.toString()) })

fun filtersToJson(filters: List<*>): JsonArray = JsonArray(
    filters.filterIsInstance<Filter<*>>().map { f ->
        buildJsonObject {
            put("type", JsonPrimitive(kind(f)))
            put("name", JsonPrimitive(f.name))
            when (f) {
                is Filter.Select<*> -> { put("values", strings(f.values)); put("state", JsonPrimitive(f.state)) }
                is Filter.Text -> put("state", JsonPrimitive(f.state))
                is Filter.CheckBox -> put("state", JsonPrimitive(f.state))
                is Filter.TriState -> put("state", JsonPrimitive(f.state))
                is Filter.Sort -> {
                    put("values", strings(f.values))
                    val s = f.state
                    put("state", if (s == null) JsonNull else buildJsonObject {
                        put("index", JsonPrimitive(s.index))
                        put("ascending", JsonPrimitive(s.ascending))
                    })
                }
                is Filter.Group<*> -> put("state", filtersToJson(f.state))
                else -> {}
            }
        }
    },
)

/** Sets the states in [sent] (the shape of [filtersToJson]) on [filters]. By place when type and name
 *  agree, else by name: the list can have grown since the sheet got it (genres the extension fetched). */
fun applyFilters(filters: List<*>, sent: JsonArray) {
    val own = filters.filterIsInstance<Filter<*>>()
    val nodes = sent.map { it as? JsonObject }
    fun fits(f: Filter<*>, n: JsonObject) = n.text("type") == kind(f) && n.text("name") == f.name
    val used = BooleanArray(own.size) { i -> nodes.getOrNull(i)?.let { fits(own[i], it) } == true }
    val moved = ArrayList<JsonObject>()
    nodes.forEachIndexed { i, n ->
        if (n == null) return@forEachIndexed
        if (used.getOrElse(i) { false }) setState(own[i], n["state"]) else moved += n
    }
    for (n in moved) {
        val i = own.indices.firstOrNull { !used[it] && fits(own[it], n) } ?: continue
        used[i] = true
        setState(own[i], n["state"])
    }
}

private fun setState(f: Filter<*>, state: JsonElement?) {
    val value = state as? JsonPrimitive
    when (f) {
        is Filter.Select<*> -> value?.intOrNull?.let { if (it in f.values.indices) f.state = it }
        is Filter.Text -> value?.takeIf { it.isString }?.let { f.state = it.content }
        is Filter.CheckBox -> value?.booleanOrNull?.let { f.state = it }
        is Filter.TriState -> value?.intOrNull?.let { if (it in Filter.TriState.STATE_IGNORE..Filter.TriState.STATE_EXCLUDE) f.state = it }
        is Filter.Sort -> {
            if (state is JsonNull) f.state = null
            val index = ((state as? JsonObject)?.get("index") as? JsonPrimitive)?.intOrNull ?: return
            val ascending = (state["ascending"] as? JsonPrimitive)?.booleanOrNull ?: false
            if (index in f.values.indices) f.state = Filter.Sort.Selection(index, ascending)
        }
        is Filter.Group<*> -> (state as? JsonArray)?.let { applyFilters(f.state, it) }
        else -> {}
    }
}

private fun JsonObject.text(key: String) = (this[key] as? JsonPrimitive)?.contentOrNull
