package place.mize.app.storage

import org.json.JSONArray
import org.json.JSONObject
import kotlin.math.floor
import kotlin.math.max
import kotlin.math.roundToLong

/**
 * Exact Kotlin port of `packages/core/src/lib/recipe/history.ts` and
 * `packages/core/src/lib/recipe/history-canonical.ts` so `db.mergeArchive`
 * produces identical revision synthesis, union ordering, and 50-revision capping.
 */
object RecipeHistoryMerger {

    const val MAX_RECIPE_HISTORY = 50

    fun makeBaselineRevisionId(recipeId: String, updatedAt: Double): String {
        val ts = if (updatedAt.isFinite()) max(0L, floor(updatedAt).toLong()) else 0L
        return "baseline-$recipeId-$ts"
    }

    fun extractRecipeSnapshot(recipe: JSONObject): JSONObject {
        val clone = JSONObject(recipe.toString())
        val snapshot = JSONObject().apply {
            put("name", clone.optString("name", ""))
            put("source", clone.optString("source", ""))
            put("yield", clone.optJSONObject("yield") ?: JSONObject())
            put("difficulty", clone.optString("difficulty", "easy"))
            put("equipment", clone.optJSONArray("equipment") ?: JSONArray())
            val imageHash = clone.optString("imageHash", "")
            if (imageHash.isNotEmpty() && !clone.isNull("imageHash")) {
                put("imageHash", imageHash)
            }
            put("groups", clone.optJSONArray("groups") ?: JSONArray())
            val variants = clone.optJSONArray("variants")
            if (variants != null && variants.length() > 0) {
                put("variants", variants)
            }
        }
        return snapshot
    }

    fun effectiveHistoryForMerge(recipe: JSONObject): List<JSONObject> {
        if (hasDeletedAt(recipe)) return emptyList()

        val liveSnapshot = extractRecipeSnapshot(recipe)
        val existingArr = recipe.optJSONArray("history")
        val existing = mutableListOf<JSONObject>()
        if (existingArr != null) {
            for (i in 0 until existingArr.length()) {
                val item = existingArr.optJSONObject(i) ?: continue
                existing.add(JSONObject(item.toString()))
            }
        }

        val recipeId = recipe.optString("id", "")
        val updatedAt = recipe.optDouble("updatedAt", 0.0)
        val updatedAtLong = recipe.optLong("updatedAt", 0L)

        if (existing.isEmpty()) {
            return listOf(
                JSONObject().apply {
                    put("id", makeBaselineRevisionId(recipeId, updatedAt))
                    put("savedAt", updatedAtLong)
                    put("snapshot", liveSnapshot)
                },
            )
        }

        val headSnapshot = existing[0].optJSONObject("snapshot")
        if (headSnapshot == null || !snapshotsEqual(headSnapshot, liveSnapshot)) {
            val baseId = makeBaselineRevisionId(recipeId, updatedAt)
            val baselineId = if (existing.any { it.optString("id") == baseId }) {
                "$baseId-live"
            } else {
                baseId
            }
            if (existing.none { it.optString("id") == baselineId }) {
                val headSavedAt = existing[0].optLong("savedAt", 0L)
                val synthesized = JSONObject().apply {
                    put("id", baselineId)
                    put("savedAt", max(updatedAtLong, headSavedAt + 1L))
                    put("snapshot", liveSnapshot)
                }
                return (listOf(synthesized) + existing).take(MAX_RECIPE_HISTORY)
            }
        }

        return existing
    }

    fun mergeRecipeHistory(
        primary: List<JSONObject>?,
        secondary: List<JSONObject>?,
    ): List<JSONObject>? {
        val byId = LinkedHashMap<String, JSONObject>()
        val primaryHeadId = primary?.firstOrNull()?.optString("id")?.takeIf { it.isNotEmpty() }

        fun insert(list: List<JSONObject>?) {
            if (list == null) return
            for (rev in list) {
                val id = rev.optString("id", "")
                if (id.isEmpty()) continue
                val prev = byId[id]
                if (prev == null) {
                    byId[id] = JSONObject(rev.toString())
                } else {
                    val prevComment = optNonEmptyString(prev, "comment")
                    val revComment = optNonEmptyString(rev, "comment")
                    if (prevComment == null && revComment != null) {
                        val updated = JSONObject(prev.toString())
                        updated.put("comment", revComment)
                        byId[id] = updated
                    }
                }
            }
        }

        insert(primary)
        insert(secondary)

        if (byId.isEmpty()) return null

        return byId.values.sortedWith { a, b ->
            val aId = a.optString("id", "")
            val bId = b.optString("id", "")
            if (primaryHeadId != null) {
                if (aId == primaryHeadId && bId != primaryHeadId) return@sortedWith -1
                if (bId == primaryHeadId && aId != primaryHeadId) return@sortedWith 1
            }
            val aSaved = a.optLong("savedAt", 0L)
            val bSaved = b.optLong("savedAt", 0L)
            if (bSaved != aSaved) {
                bSaved.compareTo(aSaved)
            } else {
                bId.compareTo(aId)
            }
        }.take(MAX_RECIPE_HISTORY)
    }

    fun historyChanged(existingHistory: JSONArray?, mergedHistory: List<JSONObject>?): Boolean {
        if (mergedHistory == null) return false
        val existingLen = existingHistory?.length() ?: 0
        if (mergedHistory.size != existingLen) return true
        for (i in mergedHistory.indices) {
            val cur = existingHistory?.optJSONObject(i) ?: return true
            val next = mergedHistory[i]
            if (cur.optString("id", "") != next.optString("id", "")) return true
            val curComment = optNonEmptyString(cur, "comment") ?: ""
            val nextComment = optNonEmptyString(next, "comment") ?: ""
            if (curComment != nextComment) return true
        }
        return false
    }

    fun hasDeletedAt(obj: JSONObject): Boolean {
        if (!obj.has("deletedAt") || obj.isNull("deletedAt")) return false
        val raw = obj.opt("deletedAt")
        return when (raw) {
            is Number -> raw.toLong() != 0L
            else -> false
        }
    }

    fun snapshotsEqual(a: JSONObject, b: JSONObject): Boolean {
        return canonicalizeSnapshot(a) == canonicalizeSnapshot(b)
    }

    private fun canonicalizeSnapshot(snapshot: JSONObject): String {
        val yieldObj = snapshot.optJSONObject("yield") ?: JSONObject()
        val yieldMin = yieldObj.optDouble("min", 0.0)
        val hasYieldMax = yieldObj.has("max") && !yieldObj.isNull("max")
        val yieldMax = if (hasYieldMax) yieldObj.optDouble("max", Double.NaN) else Double.NaN
        val canonYieldMax = if (!yieldMax.isNaN() && yieldMax > yieldMin) {
            formatNum(yieldMax)
        } else {
            "null"
        }

        val variantsList = mutableListOf<JSONObject>()
        val variantsArr = snapshot.optJSONArray("variants")
        if (variantsArr != null) {
            for (i in 0 until variantsArr.length()) {
                variantsArr.optJSONObject(i)?.let { variantsList.add(it) }
            }
        }
        variantsList.sortBy { it.optString("id", "") }

        val sb = StringBuilder()
        sb.append("{\"name\":").append(JSONObject.quote(snapshot.optString("name", "").trim()))
        sb.append(",\"source\":").append(JSONObject.quote(snapshot.optString("source", "").trim()))
        sb.append(",\"yield\":{\"min\":").append(formatNum(yieldMin))
        sb.append(",\"max\":").append(canonYieldMax)
        sb.append(",\"unit\":").append(JSONObject.quote(yieldObj.optString("unit", "").trim())).append('}')
        sb.append(",\"difficulty\":").append(JSONObject.quote(snapshot.optString("difficulty", "")))
        sb.append(",\"equipment\":")
        appendStringArray(sb, canonicalizeEquipment(snapshot.optJSONArray("equipment")))
        val imageHash = if (snapshot.isNull("imageHash")) "" else snapshot.optString("imageHash", "")
        sb.append(",\"imageHash\":").append(JSONObject.quote(imageHash))
        sb.append(",\"groups\":[")
        val groups = snapshot.optJSONArray("groups")
        if (groups != null) {
            for (i in 0 until groups.length()) {
                if (i > 0) sb.append(',')
                appendGroup(sb, groups.optJSONObject(i) ?: JSONObject())
            }
        }
        sb.append("],\"variants\":[")
        for (i in variantsList.indices) {
            if (i > 0) sb.append(',')
            appendVariant(sb, variantsList[i])
        }
        sb.append("]}")
        return sb.toString()
    }

    private fun normalizeProcedureText(text: String): String {
        return text
            .replace("\r\n", "\n")
            .replace('\r', '\n')
            .split('\n')
            .joinToString("\n") { it.trimEnd() }
            .trimEnd()
    }

    private fun canonicalizeEquipment(arr: JSONArray?): List<String> {
        if (arr == null || arr.length() == 0) return emptyList()
        val seen = HashSet<String>()
        val out = mutableListOf<String>()
        for (i in 0 until arr.length()) {
            val key = arr.optString(i, "").trim().lowercase()
            if (key.isEmpty() || !seen.add(key)) continue
            out.add(key)
        }
        out.sort()
        return out
    }

    private fun appendTimeSpan(sb: StringBuilder, span: JSONObject?) {
        if (span == null) {
            sb.append("null")
            return
        }
        val min = span.optDouble("minMinutes", 0.0).roundToLong()
        val hasMax = span.has("maxMinutes") && !span.isNull("maxMinutes")
        val maxVal = if (hasMax) span.optDouble("maxMinutes", min.toDouble()).roundToLong() else min
        val resolvedMax = if (maxVal > min) maxVal else min
        sb.append('[').append(min).append(',').append(resolvedMax).append(']')
    }

    private fun appendTimes(sb: StringBuilder, times: JSONObject?) {
        sb.append("{\"active\":")
        appendTimeSpan(sb, times?.optJSONObject("active"))
        sb.append(",\"inactive\":")
        appendTimeSpan(sb, times?.optJSONObject("inactive"))
        sb.append(",\"rest\":")
        appendTimeSpan(sb, times?.optJSONObject("rest"))
        sb.append('}')
    }

    private fun appendMakeAhead(sb: StringBuilder, spec: JSONObject?) {
        if (spec == null) {
            sb.append("null")
            return
        }
        val hasDays = spec.has("daysAhead") && !spec.isNull("daysAhead")
        val days = if (hasDays) formatNum(spec.optDouble("daysAhead", 0.0)) else "null"
        val note = if (spec.isNull("note")) "" else spec.optString("note", "").trim()
        if (!hasDays && note.isEmpty()) {
            sb.append("null")
            return
        }
        sb.append("{\"days\":").append(days).append(",\"note\":").append(JSONObject.quote(note)).append('}')
    }

    private fun appendSubRecipe(sb: StringBuilder, ref: JSONObject?) {
        if (ref == null) {
            sb.append("null")
            return
        }
        val variantId = if (ref.isNull("variantId")) "" else ref.optString("variantId", "")
        val scale = if (ref.has("scale") && !ref.isNull("scale")) ref.optDouble("scale", 1.0) else 1.0
        sb.append("{\"recipeId\":").append(JSONObject.quote(ref.optString("recipeId", "")))
        sb.append(",\"variantId\":").append(JSONObject.quote(variantId))
        sb.append(",\"scale\":").append(formatNum(scale)).append('}')
    }

    private fun appendStepBodyFields(sb: StringBuilder, body: JSONObject) {
        val title = if (body.isNull("title")) "" else body.optString("title", "").trim()
        val optional = body.optBoolean("optional", false)
        val ingredients = mutableListOf<String>()
        val ingArr = body.optJSONArray("ingredients")
        if (ingArr != null) {
            for (i in 0 until ingArr.length()) {
                val raw = ingArr.optJSONObject(i)?.optString("raw", "")?.trim().orEmpty()
                if (raw.isNotEmpty()) ingredients.add(raw)
            }
        }
        val procedure = normalizeProcedureText(body.optString("procedure", ""))

        sb.append("\"title\":").append(JSONObject.quote(title))
        sb.append(",\"optional\":").append(optional)
        sb.append(",\"ingredients\":")
        appendStringArray(sb, ingredients)
        sb.append(",\"procedure\":").append(JSONObject.quote(procedure))
        sb.append(",\"times\":")
        appendTimes(sb, body.optJSONObject("times"))
        sb.append(",\"makeAhead\":")
        appendMakeAhead(sb, body.optJSONObject("makeAhead"))
        sb.append(",\"subRecipe\":")
        appendSubRecipe(sb, body.optJSONObject("subRecipe"))
    }

    private fun appendGroup(sb: StringBuilder, group: JSONObject) {
        sb.append("{\"id\":").append(JSONObject.quote(group.optString("id", ""))).append(',')
        appendStepBodyFields(sb, group)
        sb.append('}')
    }

    private fun appendVariant(sb: StringBuilder, variant: JSONObject) {
        val overridesObj = variant.optJSONObject("overrides") ?: JSONObject()
        val overrideKeys = mutableListOf<String>()
        val iter = overridesObj.keys()
        while (iter.hasNext()) {
            overrideKeys.add(iter.next())
        }
        overrideKeys.sort()

        val skippedSet = HashSet<String>()
        val skippedArr = variant.optJSONArray("skippedGroupIds")
        if (skippedArr != null) {
            for (i in 0 until skippedArr.length()) {
                skippedSet.add(skippedArr.optString(i, ""))
            }
        }
        val skippedSorted = skippedSet.sorted()

        sb.append("{\"id\":").append(JSONObject.quote(variant.optString("id", "")))
        sb.append(",\"name\":").append(JSONObject.quote(variant.optString("name", "").trim()))
        sb.append(",\"equipment\":")
        appendStringArray(sb, canonicalizeEquipment(variant.optJSONArray("equipment")))
        sb.append(",\"overrides\":[")
        for (i in overrideKeys.indices) {
            if (i > 0) sb.append(',')
            val key = overrideKeys[i]
            sb.append('[').append(JSONObject.quote(key)).append(",{")
            appendStepBodyFields(sb, overridesObj.optJSONObject(key) ?: JSONObject())
            sb.append("}]")
        }
        sb.append("],\"skippedGroupIds\":")
        appendStringArray(sb, skippedSorted)
        sb.append(",\"insertedGroups\":[")
        val insertedArr = variant.optJSONArray("insertedGroups")
        if (insertedArr != null) {
            for (i in 0 until insertedArr.length()) {
                if (i > 0) sb.append(',')
                val ins = insertedArr.optJSONObject(i) ?: JSONObject()
                val afterId = if (!ins.has("afterGroupId") || ins.isNull("afterGroupId")) {
                    "null"
                } else {
                    JSONObject.quote(ins.optString("afterGroupId", ""))
                }
                sb.append("{\"afterGroupId\":").append(afterId).append(",\"group\":")
                appendGroup(sb, ins.optJSONObject("group") ?: JSONObject())
                sb.append('}')
            }
        }
        sb.append("]}")
    }

    private fun appendStringArray(sb: StringBuilder, list: List<String>) {
        sb.append('[')
        for (i in list.indices) {
            if (i > 0) sb.append(',')
            sb.append(JSONObject.quote(list[i]))
        }
        sb.append(']')
    }

    private fun formatNum(value: Double): String {
        if (!value.isFinite()) return "0"
        val asLong = value.toLong()
        return if (value == asLong.toDouble()) asLong.toString() else value.toString()
    }

    private fun optNonEmptyString(obj: JSONObject, key: String): String? {
        if (!obj.has(key) || obj.isNull(key)) return null
        val s = obj.optString(key, "")
        return s.takeIf { it.isNotEmpty() }
    }
}
