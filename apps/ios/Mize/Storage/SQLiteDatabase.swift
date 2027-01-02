import Foundation
import SQLite3

private let SQLITE_TRANSIENT_DESTRUCTOR = unsafeBitCast(-1, to: sqlite3_destructor_type.self)

/// Thread-safe native SQLite3 storage backend implementing all 32 `db.*` RPC methods
/// with exact behavioral parity to `@mize/core` (`operations.ts` / `maintenance.ts`)
/// and schema parity to Frozen Contract #3 §2.3.
final class SQLiteDatabase: @unchecked Sendable {
    private let queue = DispatchQueue(label: "app.mize.sqlite", qos: .userInitiated)
    private let paths: StoragePaths
    private let imageStore: ImageFileStore
    private let keychain: KeychainStore
    private var db: OpaquePointer?

    init(
        paths: StoragePaths = .shared,
        imageStore: ImageFileStore? = nil,
        keychain: KeychainStore = KeychainStore(service: KeychainStore.secretsService)
    ) throws {
        self.paths = paths
        self.imageStore = imageStore ?? ImageFileStore(paths: paths)
        self.keychain = keychain
        try openAndMigrate()
    }

    deinit {
        if let db {
            sqlite3_close_v2(db)
        }
    }

    // MARK: - Open & Exact Schema Initialization (#3 §2.3)

    private func openAndMigrate() throws {
        try paths.ensureDirectoriesExist()
        let flags = SQLITE_OPEN_CREATE
            | SQLITE_OPEN_READWRITE
            | SQLITE_OPEN_FULLMUTEX
            | SQLITE_OPEN_FILEPROTECTION_COMPLETEUNTILFIRSTUSERAUTHENTICATION
        var handle: OpaquePointer?
        let rc = sqlite3_open_v2(paths.databaseURL.path, &handle, flags, nil)
        guard rc == SQLITE_OK, let handle else {
            let msg = handle.map { String(cString: sqlite3_errmsg($0)) } ?? "Unknown SQLite open error"
            if let handle { sqlite3_close_v2(handle) }
            throw BridgeError.internalError("Failed to open SQLite database: \(msg)")
        }
        self.db = handle

        let schemaSQL = """
        PRAGMA journal_mode = WAL;
        PRAGMA synchronous = NORMAL;
        PRAGMA foreign_keys = ON;
        PRAGMA busy_timeout = 5000;
        PRAGMA user_version = 1;

        CREATE TABLE IF NOT EXISTS recipes (
          id         TEXT PRIMARY KEY NOT NULL,
          updated_at INTEGER NOT NULL,
          edited_at  INTEGER,
          deleted_at INTEGER,
          name       TEXT NOT NULL,
          favorite   INTEGER NOT NULL DEFAULT 0 CHECK (favorite IN (0, 1)),
          rating     REAL NOT NULL DEFAULT 0,
          image_hash TEXT,
          data_json  TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_recipes_updated_at ON recipes(updated_at);
        CREATE INDEX IF NOT EXISTS idx_recipes_name       ON recipes(name COLLATE NOCASE);
        CREATE INDEX IF NOT EXISTS idx_recipes_favorite   ON recipes(favorite);
        CREATE INDEX IF NOT EXISTS idx_recipes_rating     ON recipes(rating);
        CREATE INDEX IF NOT EXISTS idx_recipes_deleted_at ON recipes(deleted_at);

        CREATE TABLE IF NOT EXISTS meals (
          id         TEXT PRIMARY KEY NOT NULL,
          updated_at INTEGER NOT NULL,
          deleted_at INTEGER,
          name       TEXT NOT NULL,
          data_json  TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_meals_updated_at ON meals(updated_at);
        CREATE INDEX IF NOT EXISTS idx_meals_deleted_at ON meals(deleted_at);

        CREATE TABLE IF NOT EXISTS sessions (
          key        TEXT PRIMARY KEY NOT NULL,
          updated_at INTEGER NOT NULL,
          data_json  TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_sessions_updated_at ON sessions(updated_at);

        CREATE TABLE IF NOT EXISTS images (
          hash        TEXT PRIMARY KEY NOT NULL,
          mime_type   TEXT NOT NULL,
          width       INTEGER NOT NULL,
          height      INTEGER NOT NULL,
          byte_length INTEGER NOT NULL,
          file_path   TEXT NOT NULL,
          created_at  INTEGER NOT NULL
        );

        CREATE TABLE IF NOT EXISTS drafts (
          key        TEXT PRIMARY KEY NOT NULL,
          recipe_id  TEXT,
          updated_at INTEGER NOT NULL,
          image_hash TEXT,
          data_json  TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_drafts_updated_at ON drafts(updated_at);

        CREATE TABLE IF NOT EXISTS grocery (
          id         TEXT PRIMARY KEY NOT NULL CHECK (id = 'global'),
          updated_at INTEGER NOT NULL,
          data_json  TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS sync_meta (
          key        TEXT PRIMARY KEY NOT NULL,
          updated_at INTEGER NOT NULL,
          value_json TEXT NOT NULL
        );
        """

        try execSQL(schemaSQL)
    }

    // MARK: - Recipes

    func allRecipes(includeDeleted: Bool) throws -> [[String: Any]] {
        try syncOnQueue {
            let sql = includeDeleted
                ? "SELECT data_json FROM recipes;"
                : "SELECT data_json FROM recipes WHERE deleted_at IS NULL;"
            return try queryJSONObjects(sql: sql)
        }
    }

    func getRecipe(id: String) throws -> [String: Any]? {
        try syncOnQueue {
            try getRecipeLocked(id: id)
        }
    }

    func putRecipe(_ recipe: [String: Any]) throws {
        try syncOnQueue {
            try upsertRecipeLocked(recipe)
        }
    }

    func deleteRecipe(id: String, now: Int64?) throws {
        try syncOnQueue {
            try inImmediateTransaction {
                guard var existing = try getRecipeLocked(id: id) else {
                    return
                }
                let ts = now ?? Self.epochMsNow()
                let existingUpdated = existing.optionalInt64("updatedAt") ?? 0
                let nextUpdated = max(ts, existingUpdated + 1)

                existing.removeValue(forKey: "history")
                existing["deletedAt"] = ts
                existing["updatedAt"] = nextUpdated

                try upsertRecipeLocked(existing)
            }
        }
    }

    // MARK: - Meals

    func allMeals(includeDeleted: Bool) throws -> [[String: Any]] {
        try syncOnQueue {
            let sql = includeDeleted
                ? "SELECT data_json FROM meals;"
                : "SELECT data_json FROM meals WHERE deleted_at IS NULL;"
            return try queryJSONObjects(sql: sql)
        }
    }

    func getMeal(id: String) throws -> [String: Any]? {
        try syncOnQueue {
            try getMealLocked(id: id)
        }
    }

    func putMeal(_ meal: [String: Any]) throws {
        try syncOnQueue {
            try upsertMealLocked(meal)
        }
    }

    func deleteMeal(id: String, now: Int64?) throws {
        try syncOnQueue {
            try inImmediateTransaction {
                guard var existing = try getMealLocked(id: id) else {
                    return
                }
                let ts = now ?? Self.epochMsNow()
                let existingUpdated = existing.optionalInt64("updatedAt") ?? 0
                let nextUpdated = max(ts, existingUpdated + 1)

                existing["deletedAt"] = ts
                existing["updatedAt"] = nextUpdated

                try upsertMealLocked(existing)
            }
        }
    }

    // MARK: - Cook Sessions

    func allSessions() throws -> [[String: Any]] {
        try syncOnQueue {
            try queryJSONObjects(sql: "SELECT data_json FROM sessions;")
        }
    }

    func getSession(key: String) throws -> [String: Any]? {
        try syncOnQueue {
            try getSessionLocked(key: key)
        }
    }

    func putSession(_ session: [String: Any]) throws {
        try syncOnQueue {
            try upsertSessionLocked(session)
        }
    }

    func deleteSession(key: String) throws {
        try syncOnQueue {
            let stmt = try prepare("DELETE FROM sessions WHERE key = ?;")
            defer { sqlite3_finalize(stmt) }
            bindText(stmt, index: 1, value: key)
            try stepDone(stmt)
        }
    }

    // MARK: - Drafts

    func getDraft(key: String) throws -> [String: Any]? {
        try syncOnQueue {
            let stmt = try prepare("SELECT data_json FROM drafts WHERE key = ?;")
            defer { sqlite3_finalize(stmt) }
            bindText(stmt, index: 1, value: key)
            guard sqlite3_step(stmt) == SQLITE_ROW, let json = columnText(stmt, index: 0) else {
                return nil
            }
            return BridgeJSON.parseObject(from: json)
        }
    }

    func putDraft(_ draft: [String: Any]) throws {
        try syncOnQueue {
            guard let key = draft.optionalString("key"), !key.isEmpty else {
                throw BridgeError.invalidParams("Draft missing required 'key'")
            }
            let recipeId = draft.optionalString("recipeId")
            let updatedAt = draft.optionalInt64("updatedAt") ?? Self.epochMsNow()
            let imageHash = draft.optionalString("imageHash")
            let json = try BridgeJSON.encodeObject(draft)

            let stmt = try prepare("""
                INSERT OR REPLACE INTO drafts (key, recipe_id, updated_at, image_hash, data_json)
                VALUES (?, ?, ?, ?, ?);
            """)
            defer { sqlite3_finalize(stmt) }
            bindText(stmt, index: 1, value: key)
            bindOptionalText(stmt, index: 2, value: recipeId)
            sqlite3_bind_int64(stmt, 3, updatedAt)
            bindOptionalText(stmt, index: 4, value: imageHash)
            bindText(stmt, index: 5, value: json)
            try stepDone(stmt)
        }
    }

    func deleteDraft(key: String) throws {
        try syncOnQueue {
            let stmt = try prepare("DELETE FROM drafts WHERE key = ?;")
            defer { sqlite3_finalize(stmt) }
            bindText(stmt, index: 1, value: key)
            try stepDone(stmt)
        }
    }

    func allDraftKeys() throws -> [String] {
        try syncOnQueue {
            try queryStrings(sql: "SELECT key FROM drafts;")
        }
    }

    // MARK: - Images

    func getImage(hash: String) throws -> [String: Any]? {
        try syncOnQueue {
            try getImageLocked(hash: hash)
        }
    }

    func putImage(_ image: [String: Any]) throws {
        try syncOnQueue {
            let hash = try image.requiredString("hash")
            let base64 = try image.requiredString("base64")
            let mimeType = try image.requiredString("mimeType")
            let width = image.optionalInt64("width") ?? 0
            let height = image.optionalInt64("height") ?? 0

            let written = try imageStore.writeImage(hash: hash, mimeType: mimeType, base64: base64)
            let byteLength = Int64(written.byteLength)

            do {
                try upsertImageMetaLocked(
                    hash: hash,
                    mimeType: mimeType,
                    width: width,
                    height: height,
                    byteLength: byteLength,
                    relativePath: written.relativePath,
                    createdAt: Self.epochMsNow()
                )
            } catch {
                imageStore.deleteFile(at: written.fileURL)
                throw error
            }
        }
    }

    func allImageHashes() throws -> [String] {
        try syncOnQueue {
            try queryStrings(sql: "SELECT hash FROM images;")
        }
    }

    func getImagesByHashes(_ hashes: [String]) throws -> [[String: Any]] {
        guard !hashes.isEmpty else { return [] }
        return try syncOnQueue {
            var results: [[String: Any]] = []
            results.reserveCapacity(hashes.count)
            for hash in hashes {
                if let img = try getImageLocked(hash: hash) {
                    results.append(img)
                }
            }
            return results
        }
    }

    // MARK: - Grocery List

    func getGroceryList() throws -> [String: Any]? {
        try syncOnQueue {
            try getGroceryListLocked()
        }
    }

    func putGroceryList(_ grocery: [String: Any]) throws {
        try syncOnQueue {
            try upsertGroceryListLocked(grocery)
        }
    }

    // MARK: - Atomic Archive Merge (#3 §2.2 item 7)

    func mergeArchive(
        recipes: [[String: Any]],
        meals: [[String: Any]],
        images: [[String: Any]],
        grocery: [String: Any]?,
        sessions: [[String: Any]]?
    ) throws -> [String: Any] {
        try syncOnQueue {
            var newlyWrittenFiles: [URL] = []

            do {
                return try inImmediateTransaction {
                    var recipesMerged = 0
                    var mealsMerged = 0
                    var imagesMerged = 0
                    var groceryMerged = false
                    var sessionsMerged = 0

                    // 1. Recipes (LWW + history union + tombstone precedence)
                    for incoming in recipes {
                        guard let id = incoming.optionalString("id"), !id.isEmpty else { continue }
                        let existing = try getRecipeLocked(id: id)

                        if existing == nil {
                            var toSave = incoming
                            if Self.isDeleted(toSave) {
                                toSave.removeValue(forKey: "history")
                            }
                            try upsertRecipeLocked(toSave)
                            recipesMerged += 1
                            continue
                        }

                        let cur = existing!
                        let incomingUpdated = incoming.optionalInt64("updatedAt") ?? 0
                        let existingUpdated = cur.optionalInt64("updatedAt") ?? 0
                        let incomingDeleted = Self.isDeleted(incoming)
                        let existingDeleted = Self.isDeleted(cur)

                        let incomingWins =
                            incomingUpdated > existingUpdated ||
                            (incomingUpdated == existingUpdated && incomingDeleted && !existingDeleted)

                        let winner = incomingWins ? incoming : cur
                        let loser = incomingWins ? cur : incoming

                        if Self.isDeleted(winner) {
                            if incomingWins {
                                var cleanTomb = winner
                                cleanTomb.removeValue(forKey: "history")
                                try upsertRecipeLocked(cleanTomb)
                                recipesMerged += 1
                            }
                            continue
                        }

                        let existingHist = cur["history"] as? [[String: Any]] ?? []
                        let incomingHist = incoming["history"] as? [[String: Any]] ?? []
                        let eitherHasHistory = !existingHist.isEmpty || !incomingHist.isEmpty

                        if !eitherHasHistory {
                            if incomingWins {
                                try upsertRecipeLocked(incoming)
                                recipesMerged += 1
                            }
                            continue
                        }

                        let mergedHistory = RecipeHistoryMerger.mergeRecipeHistory(
                            primary: RecipeHistoryMerger.effectiveHistoryForMerge(recipe: winner),
                            secondary: RecipeHistoryMerger.effectiveHistoryForMerge(recipe: loser)
                        )
                        let historyChanged = RecipeHistoryMerger.didHistoryChange(
                            merged: mergedHistory,
                            existing: existingHist
                        )

                        if incomingWins || historyChanged {
                            var next = winner
                            if let mergedHistory, !mergedHistory.isEmpty {
                                next["history"] = mergedHistory
                            } else {
                                next.removeValue(forKey: "history")
                            }
                            try upsertRecipeLocked(next)
                            recipesMerged += 1
                        }
                    }

                    // 2. Meals (LWW + tombstone precedence)
                    for incoming in meals {
                        guard let id = incoming.optionalString("id"), !id.isEmpty else { continue }
                        let existing = try getMealLocked(id: id)
                        let shouldWrite: Bool
                        if let existing {
                            let incomingUpdated = incoming.optionalInt64("updatedAt") ?? 0
                            let existingUpdated = existing.optionalInt64("updatedAt") ?? 0
                            shouldWrite =
                                incomingUpdated > existingUpdated ||
                                (incomingUpdated == existingUpdated && Self.isDeleted(incoming) && !Self.isDeleted(existing))
                        } else {
                            shouldWrite = true
                        }
                        if shouldWrite {
                            try upsertMealLocked(incoming)
                            mealsMerged += 1
                        }
                    }

                    // 3. Images (insert-if-absent by hash)
                    for img in images {
                        guard let hash = img.optionalString("hash"), !hash.isEmpty else { continue }
                        if try imageRowExistsLocked(hash: hash) {
                            continue
                        }
                        let base64 = try img.requiredString("base64")
                        let mimeType = try img.requiredString("mimeType")
                        let width = img.optionalInt64("width") ?? 0
                        let height = img.optionalInt64("height") ?? 0

                        let written = try imageStore.writeImage(hash: hash, mimeType: mimeType, base64: base64)
                        newlyWrittenFiles.append(written.fileURL)
                        let byteLength = Int64(written.byteLength)

                        try upsertImageMetaLocked(
                            hash: hash,
                            mimeType: mimeType,
                            width: width,
                            height: height,
                            byteLength: byteLength,
                            relativePath: written.relativePath,
                            createdAt: Self.epochMsNow()
                        )
                        imagesMerged += 1
                    }

                    // 4. Grocery (only if updatedAt > 0 and newer than existing)
                    if let grocery, (grocery.optionalInt64("updatedAt") ?? 0) > 0 {
                        let existing = try getGroceryListLocked()
                        let incomingUpdated = grocery.optionalInt64("updatedAt") ?? 0
                        let existingUpdated = existing?.optionalInt64("updatedAt") ?? 0
                        if existing == nil || incomingUpdated > existingUpdated {
                            try upsertGroceryListLocked(grocery)
                            groceryMerged = true
                        }
                    }

                    // 5. Sessions (only if updatedAt > 0 and newer than existing)
                    for incoming in sessions ?? [] {
                        guard let key = incoming.optionalString("key"), !key.isEmpty else { continue }
                        let incomingUpdated = incoming.optionalInt64("updatedAt") ?? 0
                        guard incomingUpdated > 0 else { continue }
                        let existing = try getSessionLocked(key: key)
                        let existingUpdated = existing?.optionalInt64("updatedAt") ?? 0
                        if existing == nil || incomingUpdated > existingUpdated {
                            try upsertSessionLocked(incoming)
                            sessionsMerged += 1
                        }
                    }

                    return [
                        "recipesMerged": recipesMerged,
                        "mealsMerged": mealsMerged,
                        "imagesMerged": imagesMerged,
                        "groceryMerged": groceryMerged,
                        "sessionsMerged": sessionsMerged,
                    ]
                }
            } catch {
                for fileURL in newlyWrittenFiles {
                    imageStore.deleteFile(at: fileURL)
                }
                throw error
            }
        }
    }

    // MARK: - Orphan Image Pruning (#3 §2.2 item 6)

    func pruneOrphanImages() throws -> Int {
        try syncOnQueue {
            var pathsToDelete: [String] = []

            let deletedCount = try inImmediateTransaction { () -> Int in
                var keep = Set<String>()

                // Active recipes: imageHash + history[*].snapshot.imageHash
                let activeRecipes = try queryJSONObjects(
                    sql: "SELECT data_json FROM recipes WHERE deleted_at IS NULL;"
                )
                for recipe in activeRecipes {
                    if let h = recipe.optionalString("imageHash"), !h.isEmpty {
                        keep.insert(h)
                    }
                    if let history = recipe["history"] as? [[String: Any]] {
                        for rev in history {
                            if let snapshot = rev["snapshot"] as? [String: Any],
                               let h = snapshot.optionalString("imageHash"),
                               !h.isEmpty {
                                keep.insert(h)
                            }
                        }
                    }
                }

                // All drafts: imageHash
                let draftsStmt = try prepare("SELECT image_hash, data_json FROM drafts;")
                defer { sqlite3_finalize(draftsStmt) }
                while sqlite3_step(draftsStmt) == SQLITE_ROW {
                    if let colHash = columnText(draftsStmt, index: 0), !colHash.isEmpty {
                        keep.insert(colHash)
                    }
                    if let json = columnText(draftsStmt, index: 1),
                       let draft = BridgeJSON.parseObject(from: json),
                       let h = draft.optionalString("imageHash"),
                       !h.isEmpty {
                        keep.insert(h)
                    }
                }

                // Collect orphan image rows
                var orphanHashes: [String] = []
                let imgStmt = try prepare("SELECT hash, file_path FROM images;")
                defer { sqlite3_finalize(imgStmt) }
                while sqlite3_step(imgStmt) == SQLITE_ROW {
                    guard let hash = columnText(imgStmt, index: 0),
                          let filePath = columnText(imgStmt, index: 1) else {
                        continue
                    }
                    if !keep.contains(hash) {
                        orphanHashes.append(hash)
                        pathsToDelete.append(filePath)
                    }
                }

                guard !orphanHashes.isEmpty else { return 0 }

                let delStmt = try prepare("DELETE FROM images WHERE hash = ?;")
                defer { sqlite3_finalize(delStmt) }
                for hash in orphanHashes {
                    sqlite3_reset(delStmt)
                    sqlite3_clear_bindings(delStmt)
                    bindText(delStmt, index: 1, value: hash)
                    try stepDone(delStmt)
                }

                return orphanHashes.count
            }

            // Delete disk files after transaction commits cleanly
            for relativePath in pathsToDelete {
                imageStore.deleteImage(relativePath: relativePath)
            }

            return deletedCount
        }
    }

    // MARK: - Keychain Secrets (NEVER stored in SQLite)

    func hasSecret(name: String) -> Bool {
        keychain.hasSecret(name: name)
    }

    func putSecret(name: String, plaintext: String) -> [String: Any] {
        keychain.putSecretResult(name: name, plaintext: plaintext)
    }

    func getSecret(name: String) -> String? {
        keychain.getSecret(name: name)
    }

    func deleteSecret(name: String) {
        keychain.deleteSecret(name: name)
    }

    // MARK: - Sync Metadata

    func getSyncMeta(key: String) throws -> String? {
        try syncOnQueue {
            let stmt = try prepare("SELECT value_json FROM sync_meta WHERE key = ?;")
            defer { sqlite3_finalize(stmt) }
            bindText(stmt, index: 1, value: key)
            guard sqlite3_step(stmt) == SQLITE_ROW else {
                return nil
            }
            return columnText(stmt, index: 0)
        }
    }

    func putSyncMeta(key: String, valueJson: String) throws {
        try syncOnQueue {
            let stmt = try prepare("""
                INSERT OR REPLACE INTO sync_meta (key, updated_at, value_json)
                VALUES (?, ?, ?);
            """)
            defer { sqlite3_finalize(stmt) }
            bindText(stmt, index: 1, value: key)
            sqlite3_bind_int64(stmt, 2, Self.epochMsNow())
            bindText(stmt, index: 3, value: valueJson)
            try stepDone(stmt)
        }
    }

    func deleteSyncMeta(key: String) throws {
        try syncOnQueue {
            let stmt = try prepare("DELETE FROM sync_meta WHERE key = ?;")
            defer { sqlite3_finalize(stmt) }
            bindText(stmt, index: 1, value: key)
            try stepDone(stmt)
        }
    }

    // MARK: - Storage Info

    func getStorageInfo() -> [String: Any] {
        let metrics = paths.computeStorageInfo()
        return [
            "usageBytes": metrics.usageBytes,
            "availableBytes": metrics.availableBytes,
            "persisted": true,
        ]
    }

    // MARK: - Internal Locked Helpers

    private func getRecipeLocked(id: String) throws -> [String: Any]? {
        let stmt = try prepare("SELECT data_json FROM recipes WHERE id = ?;")
        defer { sqlite3_finalize(stmt) }
        bindText(stmt, index: 1, value: id)
        guard sqlite3_step(stmt) == SQLITE_ROW, let json = columnText(stmt, index: 0) else {
            return nil
        }
        return BridgeJSON.parseObject(from: json)
    }

    private func upsertRecipeLocked(_ recipe: [String: Any]) throws {
        guard let id = recipe.optionalString("id"), !id.isEmpty else {
            throw BridgeError.invalidParams("Recipe missing required 'id'")
        }
        let updatedAt = recipe.optionalInt64("updatedAt") ?? Self.epochMsNow()
        let editedAt = recipe.optionalInt64("editedAt")
        let deletedAt = recipe.optionalInt64("deletedAt")
        let name = recipe.optionalString("name") ?? ""
        let favorite: Int32 = recipe.optionalBool("favorite", default: false) ? 1 : 0
        let rating = recipe.optionalDouble("rating") ?? 0.0
        let imageHash = recipe.optionalString("imageHash")
        let json = try BridgeJSON.encodeObject(recipe)

        let stmt = try prepare("""
            INSERT OR REPLACE INTO recipes
            (id, updated_at, edited_at, deleted_at, name, favorite, rating, image_hash, data_json)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?);
        """)
        defer { sqlite3_finalize(stmt) }
        bindText(stmt, index: 1, value: id)
        sqlite3_bind_int64(stmt, 2, updatedAt)
        bindOptionalInt64(stmt, index: 3, value: editedAt)
        bindOptionalInt64(stmt, index: 4, value: deletedAt)
        bindText(stmt, index: 5, value: name)
        sqlite3_bind_int(stmt, 6, favorite)
        sqlite3_bind_double(stmt, 7, rating)
        bindOptionalText(stmt, index: 8, value: imageHash)
        bindText(stmt, index: 9, value: json)
        try stepDone(stmt)
    }

    private func getMealLocked(id: String) throws -> [String: Any]? {
        let stmt = try prepare("SELECT data_json FROM meals WHERE id = ?;")
        defer { sqlite3_finalize(stmt) }
        bindText(stmt, index: 1, value: id)
        guard sqlite3_step(stmt) == SQLITE_ROW, let json = columnText(stmt, index: 0) else {
            return nil
        }
        return BridgeJSON.parseObject(from: json)
    }

    private func upsertMealLocked(_ meal: [String: Any]) throws {
        guard let id = meal.optionalString("id"), !id.isEmpty else {
            throw BridgeError.invalidParams("Meal missing required 'id'")
        }
        let updatedAt = meal.optionalInt64("updatedAt") ?? Self.epochMsNow()
        let deletedAt = meal.optionalInt64("deletedAt")
        let name = meal.optionalString("name") ?? ""
        let json = try BridgeJSON.encodeObject(meal)

        let stmt = try prepare("""
            INSERT OR REPLACE INTO meals (id, updated_at, deleted_at, name, data_json)
            VALUES (?, ?, ?, ?, ?);
        """)
        defer { sqlite3_finalize(stmt) }
        bindText(stmt, index: 1, value: id)
        sqlite3_bind_int64(stmt, 2, updatedAt)
        bindOptionalInt64(stmt, index: 3, value: deletedAt)
        bindText(stmt, index: 4, value: name)
        bindText(stmt, index: 5, value: json)
        try stepDone(stmt)
    }

    private func getSessionLocked(key: String) throws -> [String: Any]? {
        let stmt = try prepare("SELECT data_json FROM sessions WHERE key = ?;")
        defer { sqlite3_finalize(stmt) }
        bindText(stmt, index: 1, value: key)
        guard sqlite3_step(stmt) == SQLITE_ROW, let json = columnText(stmt, index: 0) else {
            return nil
        }
        return BridgeJSON.parseObject(from: json)
    }

    private func upsertSessionLocked(_ session: [String: Any]) throws {
        guard let key = session.optionalString("key"), !key.isEmpty else {
            throw BridgeError.invalidParams("Session missing required 'key'")
        }
        let updatedAt = session.optionalInt64("updatedAt") ?? Self.epochMsNow()
        let json = try BridgeJSON.encodeObject(session)

        let stmt = try prepare("""
            INSERT OR REPLACE INTO sessions (key, updated_at, data_json)
            VALUES (?, ?, ?);
        """)
        defer { sqlite3_finalize(stmt) }
        bindText(stmt, index: 1, value: key)
        sqlite3_bind_int64(stmt, 2, updatedAt)
        bindText(stmt, index: 3, value: json)
        try stepDone(stmt)
    }

    private func getGroceryListLocked() throws -> [String: Any]? {
        let stmt = try prepare("SELECT data_json FROM grocery WHERE id = 'global';")
        defer { sqlite3_finalize(stmt) }
        guard sqlite3_step(stmt) == SQLITE_ROW, let json = columnText(stmt, index: 0) else {
            return nil
        }
        return BridgeJSON.parseObject(from: json)
    }

    private func upsertGroceryListLocked(_ grocery: [String: Any]) throws {
        var normalized = grocery
        normalized["id"] = "global"
        let updatedAt = normalized.optionalInt64("updatedAt") ?? Self.epochMsNow()
        let json = try BridgeJSON.encodeObject(normalized)

        let stmt = try prepare("""
            INSERT OR REPLACE INTO grocery (id, updated_at, data_json)
            VALUES ('global', ?, ?);
        """)
        defer { sqlite3_finalize(stmt) }
        sqlite3_bind_int64(stmt, 1, updatedAt)
        bindText(stmt, index: 2, value: json)
        try stepDone(stmt)
    }

    private func imageRowExistsLocked(hash: String) throws -> Bool {
        let stmt = try prepare("SELECT 1 FROM images WHERE hash = ? LIMIT 1;")
        defer { sqlite3_finalize(stmt) }
        bindText(stmt, index: 1, value: hash)
        return sqlite3_step(stmt) == SQLITE_ROW
    }

    private func getImageLocked(hash: String) throws -> [String: Any]? {
        let stmt = try prepare("""
            SELECT hash, mime_type, width, height, byte_length, file_path
            FROM images WHERE hash = ?;
        """)
        defer { sqlite3_finalize(stmt) }
        bindText(stmt, index: 1, value: hash)
        guard sqlite3_step(stmt) == SQLITE_ROW else {
            return nil
        }
        guard let rowHash = columnText(stmt, index: 0),
              let mimeType = columnText(stmt, index: 1),
              let filePath = columnText(stmt, index: 5) else {
            return nil
        }
        let width = sqlite3_column_int64(stmt, 2)
        let height = sqlite3_column_int64(stmt, 3)
        let byteLength = sqlite3_column_int64(stmt, 4)

        guard let base64 = imageStore.readBase64(relativePath: filePath) else {
            // File missing on disk: delete stale metadata row and treat as missing (#3 §2.2 item 5)
            let del = try? prepare("DELETE FROM images WHERE hash = ?;")
            if let del {
                bindText(del, index: 1, value: rowHash)
                _ = sqlite3_step(del)
                sqlite3_finalize(del)
            }
            return nil
        }

        return [
            "hash": rowHash,
            "base64": base64,
            "mimeType": mimeType,
            "width": width,
            "height": height,
            "byteLength": byteLength,
        ]
    }

    private func upsertImageMetaLocked(
        hash: String,
        mimeType: String,
        width: Int64,
        height: Int64,
        byteLength: Int64,
        relativePath: String,
        createdAt: Int64
    ) throws {
        let stmt = try prepare("""
            INSERT OR REPLACE INTO images
            (hash, mime_type, width, height, byte_length, file_path, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?);
        """)
        defer { sqlite3_finalize(stmt) }
        bindText(stmt, index: 1, value: hash)
        bindText(stmt, index: 2, value: mimeType)
        sqlite3_bind_int64(stmt, 3, width)
        sqlite3_bind_int64(stmt, 4, height)
        sqlite3_bind_int64(stmt, 5, byteLength)
        bindText(stmt, index: 6, value: relativePath)
        sqlite3_bind_int64(stmt, 7, createdAt)
        try stepDone(stmt)
    }

    // MARK: - SQLite C API Helpers

    private func syncOnQueue<T>(_ body: () throws -> T) throws -> T {
        try queue.sync(execute: body)
    }

    private func inImmediateTransaction<T>(_ body: () throws -> T) throws -> T {
        try execSQL("BEGIN IMMEDIATE;")
        do {
            let result = try body()
            try execSQL("COMMIT;")
            return result
        } catch {
            try? execSQL("ROLLBACK;")
            throw error
        }
    }

    private func execSQL(_ sql: String) throws {
        guard let db else {
            throw BridgeError.internalError("SQLite database is closed")
        }
        var errMsg: UnsafeMutablePointer<CChar>?
        let rc = sqlite3_exec(db, sql, nil, nil, &errMsg)
        if rc != SQLITE_OK {
            let msg = errMsg.map { String(cString: $0) } ?? String(cString: sqlite3_errmsg(db))
            sqlite3_free(errMsg)
            if rc == SQLITE_FULL {
                throw BridgeError.quotaExceeded("Database storage full: \(msg)")
            }
            throw BridgeError.internalError("SQLite error (\(rc)): \(msg)")
        }
    }

    private func prepare(_ sql: String) throws -> OpaquePointer {
        guard let db else {
            throw BridgeError.internalError("SQLite database is closed")
        }
        var stmt: OpaquePointer?
        let rc = sqlite3_prepare_v2(db, sql, -1, &stmt, nil)
        guard rc == SQLITE_OK, let stmt else {
            let msg = String(cString: sqlite3_errmsg(db))
            throw BridgeError.internalError("SQLite prepare error (\(rc)): \(msg)")
        }
        return stmt
    }

    private func stepDone(_ stmt: OpaquePointer) throws {
        let rc = sqlite3_step(stmt)
        if rc != SQLITE_DONE {
            let msg = db.map { String(cString: sqlite3_errmsg($0)) } ?? "SQLite step error"
            if rc == SQLITE_FULL {
                throw BridgeError.quotaExceeded("Database storage full: \(msg)")
            }
            throw BridgeError.internalError("SQLite step error (\(rc)): \(msg)")
        }
    }

    private func queryJSONObjects(sql: String) throws -> [[String: Any]] {
        let stmt = try prepare(sql)
        defer { sqlite3_finalize(stmt) }
        var out: [[String: Any]] = []
        while sqlite3_step(stmt) == SQLITE_ROW {
            if let json = columnText(stmt, index: 0),
               let obj = BridgeJSON.parseObject(from: json) {
                out.append(obj)
            }
        }
        return out
    }

    private func queryStrings(sql: String) throws -> [String] {
        let stmt = try prepare(sql)
        defer { sqlite3_finalize(stmt) }
        var out: [String] = []
        while sqlite3_step(stmt) == SQLITE_ROW {
            if let str = columnText(stmt, index: 0) {
                out.append(str)
            }
        }
        return out
    }

    private func bindText(_ stmt: OpaquePointer, index: Int32, value: String) {
        sqlite3_bind_text(stmt, index, value, -1, SQLITE_TRANSIENT_DESTRUCTOR)
    }

    private func bindOptionalText(_ stmt: OpaquePointer, index: Int32, value: String?) {
        if let value {
            sqlite3_bind_text(stmt, index, value, -1, SQLITE_TRANSIENT_DESTRUCTOR)
        } else {
            sqlite3_bind_null(stmt, index)
        }
    }

    private func bindOptionalInt64(_ stmt: OpaquePointer, index: Int32, value: Int64?) {
        if let value {
            sqlite3_bind_int64(stmt, index, value)
        } else {
            sqlite3_bind_null(stmt, index)
        }
    }

    private func columnText(_ stmt: OpaquePointer, index: Int32) -> String? {
        guard let cStr = sqlite3_column_text(stmt, index) else { return nil }
        return String(cString: cStr)
    }

    private static func isDeleted(_ record: [String: Any]) -> Bool {
        if let ts = record.optionalInt64("deletedAt"), ts > 0 {
            return true
        }
        return false
    }

    private static func epochMsNow() -> Int64 {
        Int64(Date().timeIntervalSince1970 * 1000)
    }
}
