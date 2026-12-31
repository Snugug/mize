package place.mize.app.storage

import android.content.ContentValues
import android.database.sqlite.SQLiteDatabase
import android.database.sqlite.SQLiteFullException
import org.json.JSONArray
import org.json.JSONObject
import place.mize.app.bridge.NativeBridgeException
import place.mize.app.bridge.NativeErrorCode
import java.io.File
import kotlin.math.max

/**
 * Native implementation of all 32 `db.*` RPC methods (spec §2.1 & §2.2).
 *
 * Uses SQLite (`MizeDatabaseHelper`) for structured records, `ImageFileStore` for atomic
 * disk-backed image blobs, and `SecretStore` (EncryptedSharedPreferences / AndroidKeyStore)
 * for secrets (never stored in SQLite).
 */
class MizeRepository(
    private val dbHelper: MizeDatabaseHelper,
    private val imageStore: ImageFileStore,
    private val secretStore: SecretStore,
) {

    // -------------------------------------------------------------------------
    // Recipes
    // -------------------------------------------------------------------------

    fun allRecipes(includeDeleted: Boolean = false): JSONArray {
        val db = dbHelper.readableDatabase
        val sql = if (includeDeleted) {
            "SELECT data_json FROM recipes"
        } else {
            "SELECT data_json FROM recipes WHERE deleted_at IS NULL"
        }
        val result = JSONArray()
        db.rawQuery(sql, null).use { cursor ->
            while (cursor.moveToNext()) {
                val json = cursor.getString(0)
                val obj = JSONObject(json)
                if (includeDeleted || !RecipeHistoryMerger.hasDeletedAt(obj)) {
                    result.put(obj)
                }
            }
        }
        return result
    }

    fun getRecipe(id: String): JSONObject? {
        val db = dbHelper.readableDatabase
        db.rawQuery("SELECT data_json FROM recipes WHERE id = ?", arrayOf(id)).use { cursor ->
            return if (cursor.moveToFirst()) JSONObject(cursor.getString(0)) else null
        }
    }

    fun putRecipe(recipe: JSONObject) {
        val db = dbHelper.writableDatabase
        writeWithQuotaMapping {
            upsertRecipe(db, recipe)
        }
    }

    fun deleteRecipe(id: String, now: Long? = null) {
        val db = dbHelper.writableDatabase
        val ts = now ?: System.currentTimeMillis()
        writeWithQuotaMapping {
            db.beginTransactionNonExclusive()
            try {
                val existing = queryRecipeInTx(db, id)
                if (existing != null) {
                    val existingUpdatedAt = existing.optLong("updatedAt", 0L)
                    val nextUpdatedAt = max(ts, existingUpdatedAt + 1L)
                    existing.remove("history")
                    existing.put("deletedAt", ts)
                    existing.put("updatedAt", nextUpdatedAt)
                    upsertRecipe(db, existing)
                }
                db.setTransactionSuccessful()
            } finally {
                db.endTransaction()
            }
        }
    }

    private fun queryRecipeInTx(db: SQLiteDatabase, id: String): JSONObject? {
        db.rawQuery("SELECT data_json FROM recipes WHERE id = ?", arrayOf(id)).use { cursor ->
            return if (cursor.moveToFirst()) JSONObject(cursor.getString(0)) else null
        }
    }

    private fun upsertRecipe(db: SQLiteDatabase, recipe: JSONObject) {
        val id = recipe.optString("id", "").ifEmpty {
            throw NativeBridgeException(NativeErrorCode.INVALID_PARAMS, "Recipe missing 'id'")
        }
        val values = ContentValues().apply {
            put("id", id)
            put("updated_at", recipe.optLong("updatedAt", System.currentTimeMillis()))
            if (recipe.has("editedAt") && !recipe.isNull("editedAt")) {
                put("edited_at", recipe.optLong("editedAt"))
            } else {
                putNull("edited_at")
            }
            if (RecipeHistoryMerger.hasDeletedAt(recipe)) {
                put("deleted_at", recipe.optLong("deletedAt"))
            } else {
                putNull("deleted_at")
            }
            put("name", recipe.optString("name", ""))
            put("favorite", if (recipe.optBoolean("favorite", false)) 1 else 0)
            put("rating", recipe.optDouble("rating", 0.0))
            val imageHash = if (recipe.isNull("imageHash")) null else recipe.optString("imageHash", "").takeIf { it.isNotEmpty() }
            if (imageHash != null) put("image_hash", imageHash) else putNull("image_hash")
            put("data_json", recipe.toString())
        }
        db.insertWithOnConflict("recipes", null, values, SQLiteDatabase.CONFLICT_REPLACE)
    }

    // -------------------------------------------------------------------------
    // Meals
    // -------------------------------------------------------------------------

    fun allMeals(includeDeleted: Boolean = false): JSONArray {
        val db = dbHelper.readableDatabase
        val sql = if (includeDeleted) {
            "SELECT data_json FROM meals"
        } else {
            "SELECT data_json FROM meals WHERE deleted_at IS NULL"
        }
        val result = JSONArray()
        db.rawQuery(sql, null).use { cursor ->
            while (cursor.moveToNext()) {
                val obj = JSONObject(cursor.getString(0))
                if (includeDeleted || !RecipeHistoryMerger.hasDeletedAt(obj)) {
                    result.put(obj)
                }
            }
        }
        return result
    }

    fun getMeal(id: String): JSONObject? {
        val db = dbHelper.readableDatabase
        db.rawQuery("SELECT data_json FROM meals WHERE id = ?", arrayOf(id)).use { cursor ->
            return if (cursor.moveToFirst()) JSONObject(cursor.getString(0)) else null
        }
    }

    fun putMeal(meal: JSONObject) {
        val db = dbHelper.writableDatabase
        writeWithQuotaMapping {
            upsertMeal(db, meal)
        }
    }

    fun deleteMeal(id: String, now: Long? = null) {
        val db = dbHelper.writableDatabase
        val ts = now ?: System.currentTimeMillis()
        writeWithQuotaMapping {
            db.beginTransactionNonExclusive()
            try {
                val existing = queryMealInTx(db, id)
                if (existing != null) {
                    val existingUpdatedAt = existing.optLong("updatedAt", 0L)
                    val nextUpdatedAt = max(ts, existingUpdatedAt + 1L)
                    existing.put("deletedAt", ts)
                    existing.put("updatedAt", nextUpdatedAt)
                    upsertMeal(db, existing)
                }
                db.setTransactionSuccessful()
            } finally {
                db.endTransaction()
            }
        }
    }

    private fun queryMealInTx(db: SQLiteDatabase, id: String): JSONObject? {
        db.rawQuery("SELECT data_json FROM meals WHERE id = ?", arrayOf(id)).use { cursor ->
            return if (cursor.moveToFirst()) JSONObject(cursor.getString(0)) else null
        }
    }

    private fun upsertMeal(db: SQLiteDatabase, meal: JSONObject) {
        val id = meal.optString("id", "").ifEmpty {
            throw NativeBridgeException(NativeErrorCode.INVALID_PARAMS, "Meal missing 'id'")
        }
        val values = ContentValues().apply {
            put("id", id)
            put("updated_at", meal.optLong("updatedAt", System.currentTimeMillis()))
            if (RecipeHistoryMerger.hasDeletedAt(meal)) {
                put("deleted_at", meal.optLong("deletedAt"))
            } else {
                putNull("deleted_at")
            }
            put("name", meal.optString("name", ""))
            put("data_json", meal.toString())
        }
        db.insertWithOnConflict("meals", null, values, SQLiteDatabase.CONFLICT_REPLACE)
    }

    // -------------------------------------------------------------------------
    // Cook Sessions
    // -------------------------------------------------------------------------

    fun allSessions(): JSONArray {
        val db = dbHelper.readableDatabase
        val result = JSONArray()
        db.rawQuery("SELECT data_json FROM sessions", null).use { cursor ->
            while (cursor.moveToNext()) {
                result.put(JSONObject(cursor.getString(0)))
            }
        }
        return result
    }

    fun getSession(key: String): JSONObject? {
        val db = dbHelper.readableDatabase
        db.rawQuery("SELECT data_json FROM sessions WHERE key = ?", arrayOf(key)).use { cursor ->
            return if (cursor.moveToFirst()) JSONObject(cursor.getString(0)) else null
        }
    }

    fun putSession(session: JSONObject) {
        val db = dbHelper.writableDatabase
        writeWithQuotaMapping {
            upsertSession(db, session)
        }
    }

    fun deleteSession(key: String) {
        val db = dbHelper.writableDatabase
        db.delete("sessions", "key = ?", arrayOf(key))
    }

    private fun querySessionInTx(db: SQLiteDatabase, key: String): JSONObject? {
        db.rawQuery("SELECT data_json FROM sessions WHERE key = ?", arrayOf(key)).use { cursor ->
            return if (cursor.moveToFirst()) JSONObject(cursor.getString(0)) else null
        }
    }

    private fun upsertSession(db: SQLiteDatabase, session: JSONObject) {
        val key = session.optString("key", "").ifEmpty {
            throw NativeBridgeException(NativeErrorCode.INVALID_PARAMS, "Session missing 'key'")
        }
        val values = ContentValues().apply {
            put("key", key)
            put("updated_at", session.optLong("updatedAt", System.currentTimeMillis()))
            put("data_json", session.toString())
        }
        db.insertWithOnConflict("sessions", null, values, SQLiteDatabase.CONFLICT_REPLACE)
    }

    // -------------------------------------------------------------------------
    // Drafts
    // -------------------------------------------------------------------------

    fun getDraft(key: String): JSONObject? {
        val db = dbHelper.readableDatabase
        db.rawQuery("SELECT data_json FROM drafts WHERE key = ?", arrayOf(key)).use { cursor ->
            return if (cursor.moveToFirst()) JSONObject(cursor.getString(0)) else null
        }
    }

    fun putDraft(draft: JSONObject) {
        val db = dbHelper.writableDatabase
        val key = draft.optString("key", "").ifEmpty {
            throw NativeBridgeException(NativeErrorCode.INVALID_PARAMS, "Draft missing 'key'")
        }
        writeWithQuotaMapping {
            val values = ContentValues().apply {
                put("key", key)
                val recipeId = if (draft.isNull("recipeId")) null else draft.optString("recipeId", "").takeIf { it.isNotEmpty() }
                if (recipeId != null) put("recipe_id", recipeId) else putNull("recipe_id")
                put("updated_at", draft.optLong("updatedAt", System.currentTimeMillis()))
                val imageHash = if (draft.isNull("imageHash")) null else draft.optString("imageHash", "").takeIf { it.isNotEmpty() }
                if (imageHash != null) put("image_hash", imageHash) else putNull("image_hash")
                put("data_json", draft.toString())
            }
            db.insertWithOnConflict("drafts", null, values, SQLiteDatabase.CONFLICT_REPLACE)
        }
    }

    fun deleteDraft(key: String) {
        val db = dbHelper.writableDatabase
        db.delete("drafts", "key = ?", arrayOf(key))
    }

    fun allDraftKeys(): JSONArray {
        val db = dbHelper.readableDatabase
        val keys = JSONArray()
        db.rawQuery("SELECT key FROM drafts", null).use { cursor ->
            while (cursor.moveToNext()) {
                keys.put(cursor.getString(0))
            }
        }
        return keys
    }

    // -------------------------------------------------------------------------
    // Images (Metadata in SQLite, bytes on filesystem via ImageFileStore)
    // -------------------------------------------------------------------------

    fun getImage(hash: String): JSONObject? {
        if (!ImageFileStore.isValidHash(hash)) return null
        val db = dbHelper.readableDatabase
        var mimeType: String
        var width: Int
        var height: Int
        var byteLength: Int
        var filePath: String

        db.rawQuery(
            "SELECT mime_type, width, height, byte_length, file_path FROM images WHERE hash = ?",
            arrayOf(hash),
        ).use { cursor ->
            if (!cursor.moveToFirst()) return null
            mimeType = cursor.getString(0)
            width = cursor.getInt(1)
            height = cursor.getInt(2)
            byteLength = cursor.getInt(3)
            filePath = cursor.getString(4)
        }

        val base64 = imageStore.readBase64(filePath)
        if (base64 == null) {
            // File missing on disk: treat as missing and prune stale metadata row
            try {
                dbHelper.writableDatabase.delete("images", "hash = ?", arrayOf(hash))
            } catch (_: Throwable) {
                // Best-effort cleanup
            }
            return null
        }

        return JSONObject().apply {
            put("hash", hash)
            put("base64", base64)
            put("mimeType", mimeType)
            put("width", width)
            put("height", height)
            put("byteLength", byteLength)
        }
    }

    fun putImage(image: JSONObject) {
        val hash = image.optString("hash", "")
        val base64 = image.optString("base64", "")
        val mimeType = image.optString("mimeType", "application/octet-stream")
        val width = image.optInt("width", 0)
        val height = image.optInt("height", 0)

        val written = imageStore.writeBase64(hash, mimeType, base64)
        val byteLength = image.optInt("byteLength", written.byteLength)

        val db = dbHelper.writableDatabase
        writeWithQuotaMapping {
            val values = ContentValues().apply {
                put("hash", hash)
                put("mime_type", mimeType)
                put("width", width)
                put("height", height)
                put("byte_length", byteLength)
                put("file_path", written.relativePath)
                put("created_at", System.currentTimeMillis())
            }
            db.insertWithOnConflict("images", null, values, SQLiteDatabase.CONFLICT_REPLACE)
        }
    }

    fun allImageHashes(): JSONArray {
        val db = dbHelper.readableDatabase
        val hashes = JSONArray()
        db.rawQuery("SELECT hash FROM images", null).use { cursor ->
            while (cursor.moveToNext()) {
                hashes.put(cursor.getString(0))
            }
        }
        return hashes
    }

    fun getImagesByHashes(hashes: List<String>): JSONArray {
        val result = JSONArray()
        if (hashes.isEmpty()) return result
        for (hash in hashes) {
            val img = getImage(hash)
            if (img != null) {
                result.put(img)
            }
        }
        return result
    }

    // -------------------------------------------------------------------------
    // Grocery List
    // -------------------------------------------------------------------------

    fun getGroceryList(): JSONObject? {
        val db = dbHelper.readableDatabase
        db.rawQuery("SELECT data_json FROM grocery WHERE id = 'global'", null).use { cursor ->
            return if (cursor.moveToFirst()) JSONObject(cursor.getString(0)) else null
        }
    }

    fun putGroceryList(grocery: JSONObject) {
        val db = dbHelper.writableDatabase
        writeWithQuotaMapping {
            upsertGrocery(db, grocery)
        }
    }

    private fun queryGroceryInTx(db: SQLiteDatabase): JSONObject? {
        db.rawQuery("SELECT data_json FROM grocery WHERE id = 'global'", null).use { cursor ->
            return if (cursor.moveToFirst()) JSONObject(cursor.getString(0)) else null
        }
    }

    private fun upsertGrocery(db: SQLiteDatabase, grocery: JSONObject) {
        val id = grocery.optString("id", "global")
        if (id != "global") {
            throw NativeBridgeException(
                NativeErrorCode.INVALID_PARAMS,
                "GroceryListRecord id must be 'global'",
            )
        }
        val values = ContentValues().apply {
            put("id", "global")
            put("updated_at", grocery.optLong("updatedAt", System.currentTimeMillis()))
            put("data_json", grocery.toString())
        }
        db.insertWithOnConflict("grocery", null, values, SQLiteDatabase.CONFLICT_REPLACE)
    }

    // -------------------------------------------------------------------------
    // Atomic Archive Merge & Orphan Pruning (spec §2.2 #6 & #7)
    // -------------------------------------------------------------------------

    fun mergeArchive(
        recipes: JSONArray,
        meals: JSONArray,
        images: JSONArray,
        grocery: JSONObject?,
        sessions: JSONArray?,
    ): JSONObject {
        val db = dbHelper.writableDatabase
        val newlyWrittenImageFiles = mutableListOf<File>()

        var recipesMerged = 0
        var mealsMerged = 0
        var imagesMerged = 0
        var groceryMerged = false
        var sessionsMerged = 0

        return writeWithQuotaMapping {
            db.beginTransactionNonExclusive()
            try {
                // 1. Recipes: LWW + history union + baseline synthesis + 50-cap + tombstone precedence
                for (i in 0 until recipes.length()) {
                    val incoming = recipes.optJSONObject(i) ?: continue
                    val id = incoming.optString("id", "")
                    if (id.isEmpty()) continue

                    val existing = queryRecipeInTx(db, id)
                    if (existing == null) {
                        val toSave = JSONObject(incoming.toString())
                        if (RecipeHistoryMerger.hasDeletedAt(toSave)) {
                            toSave.remove("history")
                        }
                        upsertRecipe(db, toSave)
                        recipesMerged += 1
                        continue
                    }

                    val incomingUpdatedAt = incoming.optLong("updatedAt", 0L)
                    val existingUpdatedAt = existing.optLong("updatedAt", 0L)
                    val incomingDeleted = RecipeHistoryMerger.hasDeletedAt(incoming)
                    val existingDeleted = RecipeHistoryMerger.hasDeletedAt(existing)

                    val incomingWins = incomingUpdatedAt > existingUpdatedAt ||
                        (incomingUpdatedAt == existingUpdatedAt && incomingDeleted && !existingDeleted)

                    val winner = if (incomingWins) incoming else existing
                    val loser = if (incomingWins) existing else incoming

                    if (RecipeHistoryMerger.hasDeletedAt(winner)) {
                        if (incomingWins) {
                            val cleanTomb = JSONObject(winner.toString())
                            cleanTomb.remove("history")
                            upsertRecipe(db, cleanTomb)
                            recipesMerged += 1
                        }
                        continue
                    }

                    val existingHistArr = existing.optJSONArray("history")
                    val incomingHistArr = incoming.optJSONArray("history")
                    val eitherHasHistory =
                        (existingHistArr != null && existingHistArr.length() > 0) ||
                            (incomingHistArr != null && incomingHistArr.length() > 0)

                    if (!eitherHasHistory) {
                        if (incomingWins) {
                            upsertRecipe(db, incoming)
                            recipesMerged += 1
                        }
                        continue
                    }

                    val mergedHistory = RecipeHistoryMerger.mergeRecipeHistory(
                        RecipeHistoryMerger.effectiveHistoryForMerge(winner),
                        RecipeHistoryMerger.effectiveHistoryForMerge(loser),
                    )
                    val historyChanged = RecipeHistoryMerger.historyChanged(existingHistArr, mergedHistory)

                    if (incomingWins || historyChanged) {
                        val next = JSONObject(winner.toString())
                        if (!mergedHistory.isNullOrEmpty()) {
                            val arr = JSONArray()
                            for (rev in mergedHistory) arr.put(rev)
                            next.put("history", arr)
                        } else {
                            next.remove("history")
                        }
                        upsertRecipe(db, next)
                        recipesMerged += 1
                    }
                }

                // 2. Meals: LWW with deletedAt tie-breaker
                for (i in 0 until meals.length()) {
                    val incoming = meals.optJSONObject(i) ?: continue
                    val id = incoming.optString("id", "")
                    if (id.isEmpty()) continue

                    val existing = queryMealInTx(db, id)
                    val shouldWrite = if (existing == null) {
                        true
                    } else {
                        val inTs = incoming.optLong("updatedAt", 0L)
                        val exTs = existing.optLong("updatedAt", 0L)
                        inTs > exTs || (
                            inTs == exTs &&
                                RecipeHistoryMerger.hasDeletedAt(incoming) &&
                                !RecipeHistoryMerger.hasDeletedAt(existing)
                            )
                    }
                    if (shouldWrite) {
                        upsertMeal(db, incoming)
                        mealsMerged += 1
                    }
                }

                // 3. Images: insert-if-absent by hash; track newly written files for rollback cleanup
                for (i in 0 until images.length()) {
                    val img = images.optJSONObject(i) ?: continue
                    val hash = img.optString("hash", "")
                    if (hash.isEmpty()) continue
                    ImageFileStore.validateHash(hash)

                    val exists = db.rawQuery(
                        "SELECT 1 FROM images WHERE hash = ?",
                        arrayOf(hash),
                    ).use { it.moveToFirst() }

                    if (!exists) {
                        val mimeType = img.optString("mimeType", "application/octet-stream")
                        val base64 = img.optString("base64", "")
                        val width = img.optInt("width", 0)
                        val height = img.optInt("height", 0)
                        val written = imageStore.writeBase64(hash, mimeType, base64)
                        newlyWrittenImageFiles.add(written.file)

                        val values = ContentValues().apply {
                            put("hash", hash)
                            put("mime_type", mimeType)
                            put("width", width)
                            put("height", height)
                            put("byte_length", img.optInt("byteLength", written.byteLength))
                            put("file_path", written.relativePath)
                            put("created_at", System.currentTimeMillis())
                        }
                        db.insertWithOnConflict("images", null, values, SQLiteDatabase.CONFLICT_IGNORE)
                        imagesMerged += 1
                    }
                }

                // 4. Grocery: only if updatedAt > 0
                if (grocery != null && grocery.optLong("updatedAt", 0L) > 0L) {
                    val existing = queryGroceryInTx(db)
                    if (existing == null || grocery.optLong("updatedAt", 0L) > existing.optLong("updatedAt", 0L)) {
                        upsertGrocery(db, grocery)
                        groceryMerged = true
                    }
                }

                // 5. Sessions: only if updatedAt > 0
                if (sessions != null) {
                    for (i in 0 until sessions.length()) {
                        val incoming = sessions.optJSONObject(i) ?: continue
                        val updatedAt = incoming.optLong("updatedAt", 0L)
                        if (updatedAt <= 0L) continue
                        val key = incoming.optString("key", "")
                        if (key.isEmpty()) continue

                        val existing = querySessionInTx(db, key)
                        if (existing == null || updatedAt > existing.optLong("updatedAt", 0L)) {
                            upsertSession(db, incoming)
                            sessionsMerged += 1
                        }
                    }
                }

                db.setTransactionSuccessful()
            } catch (e: Throwable) {
                // Rollback cleanup of newly written image files
                for (file in newlyWrittenImageFiles) {
                    try {
                        file.delete()
                    } catch (_: Throwable) {
                        // Best-effort cleanup
                    }
                }
                throw e
            } finally {
                db.endTransaction()
            }

            JSONObject().apply {
                put("recipesMerged", recipesMerged)
                put("mealsMerged", mealsMerged)
                put("imagesMerged", imagesMerged)
                put("groceryMerged", groceryMerged)
                put("sessionsMerged", sessionsMerged)
            }
        }
    }

    fun pruneOrphanImages(): Int {
        val db = dbHelper.writableDatabase
        val filesToDelete = mutableListOf<String>()
        var deletedCount = 0

        db.beginTransactionNonExclusive()
        try {
            val keep = HashSet<String>()

            // Active recipes: recipe.imageHash + every rev.snapshot.imageHash in history
            db.rawQuery("SELECT data_json FROM recipes WHERE deleted_at IS NULL", null).use { cursor ->
                while (cursor.moveToNext()) {
                    val obj = JSONObject(cursor.getString(0))
                    if (RecipeHistoryMerger.hasDeletedAt(obj)) continue
                    val imageHash = if (obj.isNull("imageHash")) "" else obj.optString("imageHash", "")
                    if (imageHash.isNotEmpty()) keep.add(imageHash)

                    val history = obj.optJSONArray("history")
                    if (history != null) {
                        for (i in 0 until history.length()) {
                            val rev = history.optJSONObject(i) ?: continue
                            val snap = rev.optJSONObject("snapshot") ?: continue
                            val snapHash = if (snap.isNull("imageHash")) "" else snap.optString("imageHash", "")
                            if (snapHash.isNotEmpty()) keep.add(snapHash)
                        }
                    }
                }
            }

            // Drafts: draft.imageHash
            db.rawQuery("SELECT image_hash, data_json FROM drafts", null).use { cursor ->
                while (cursor.moveToNext()) {
                    val colHash = cursor.getString(0)
                    if (!colHash.isNullOrEmpty()) {
                        keep.add(colHash)
                    } else {
                        val obj = JSONObject(cursor.getString(1))
                        val jsonHash = if (obj.isNull("imageHash")) "" else obj.optString("imageHash", "")
                        if (jsonHash.isNotEmpty()) keep.add(jsonHash)
                    }
                }
            }

            val toRemove = mutableListOf<Pair<String, String>>()
            db.rawQuery("SELECT hash, file_path FROM images", null).use { cursor ->
                while (cursor.moveToNext()) {
                    val hash = cursor.getString(0)
                    val filePath = cursor.getString(1)
                    if (!keep.contains(hash)) {
                        toRemove.add(hash to filePath)
                    }
                }
            }

            for ((hash, filePath) in toRemove) {
                val rows = db.delete("images", "hash = ?", arrayOf(hash))
                if (rows > 0) {
                    deletedCount += rows
                    filesToDelete.add(filePath)
                }
            }

            db.setTransactionSuccessful()
        } finally {
            db.endTransaction()
        }

        // Delete disk files after DB commit so a rollback never loses referenced files
        for (path in filesToDelete) {
            imageStore.deleteRelative(path)
        }
        return deletedCount
    }

    // -------------------------------------------------------------------------
    // Secrets (Keystore-backed EncryptedSharedPreferences; NEVER SQLite)
    // -------------------------------------------------------------------------

    fun hasSecret(name: String): Boolean = secretStore.hasSecret(name)

    fun putSecret(name: String, plaintext: String): JSONObject = secretStore.putSecret(name, plaintext)

    fun getSecret(name: String): String? = secretStore.getSecret(name)

    fun deleteSecret(name: String) = secretStore.deleteSecret(name)

    // -------------------------------------------------------------------------
    // Sync Metadata
    // -------------------------------------------------------------------------

    fun getSyncMeta(key: String): String? {
        val db = dbHelper.readableDatabase
        db.rawQuery("SELECT value_json FROM sync_meta WHERE key = ?", arrayOf(key)).use { cursor ->
            return if (cursor.moveToFirst()) cursor.getString(0) else null
        }
    }

    fun putSyncMeta(key: String, valueJson: String) {
        val db = dbHelper.writableDatabase
        writeWithQuotaMapping {
            val values = ContentValues().apply {
                put("key", key)
                put("updated_at", System.currentTimeMillis())
                put("value_json", valueJson)
            }
            db.insertWithOnConflict("sync_meta", null, values, SQLiteDatabase.CONFLICT_REPLACE)
        }
    }

    fun deleteSyncMeta(key: String) {
        val db = dbHelper.writableDatabase
        db.delete("sync_meta", "key = ?", arrayOf(key))
    }

    // -------------------------------------------------------------------------
    // Storage Info
    // -------------------------------------------------------------------------

    fun getStorageInfo(): JSONObject {
        val info = imageStore.computeStorageInfo()
        return JSONObject().apply {
            put("usageBytes", info.usageBytes)
            put("availableBytes", info.availableBytes)
            put("persisted", info.persisted)
        }
    }

    private inline fun <T> writeWithQuotaMapping(block: () -> T): T {
        return try {
            block()
        } catch (e: NativeBridgeException) {
            throw e
        } catch (e: SQLiteFullException) {
            throw NativeBridgeException(
                NativeErrorCode.QUOTA_EXCEEDED,
                "Device storage is full.",
                jsName = "QuotaExceededError",
                cause = e,
            )
        } catch (e: Throwable) {
            if (ImageFileStore.isNoSpaceError(e)) {
                throw NativeBridgeException(
                    NativeErrorCode.QUOTA_EXCEEDED,
                    "Device storage is full.",
                    jsName = "QuotaExceededError",
                    cause = e,
                )
            }
            throw NativeBridgeException(
                NativeErrorCode.INTERNAL_ERROR,
                e.message ?: "Database operation failed",
                cause = e,
            )
        }
    }
}
