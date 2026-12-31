package place.mize.app.storage

import android.content.Context
import android.database.sqlite.SQLiteDatabase
import android.database.sqlite.SQLiteOpenHelper
import java.io.File

/**
 * Direct Android SQLiteOpenHelper implementing the exact frozen schema (spec §2.3, user_version = 1).
 * Database file lives at `<context.filesDir>/mize/mize.sqlite`.
 */
class MizeDatabaseHelper(context: Context) : SQLiteOpenHelper(
    context.applicationContext,
    ensureDbFilePath(context.applicationContext),
    null,
    DATABASE_VERSION,
) {
    override fun onConfigure(db: SQLiteDatabase) {
        super.onConfigure(db)
        db.enableWriteAheadLogging()
        db.setForeignKeyConstraintsEnabled(true)
        db.rawQuery("PRAGMA journal_mode = WAL", null)?.close()
        db.execSQL("PRAGMA synchronous = NORMAL")
        db.rawQuery("PRAGMA busy_timeout = 5000", null)?.close()
    }

    override fun onCreate(db: SQLiteDatabase) {
        db.execSQL(
            """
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
            )
            """.trimIndent(),
        )
        db.execSQL("CREATE INDEX IF NOT EXISTS idx_recipes_updated_at ON recipes(updated_at)")
        db.execSQL("CREATE INDEX IF NOT EXISTS idx_recipes_name       ON recipes(name COLLATE NOCASE)")
        db.execSQL("CREATE INDEX IF NOT EXISTS idx_recipes_favorite   ON recipes(favorite)")
        db.execSQL("CREATE INDEX IF NOT EXISTS idx_recipes_rating     ON recipes(rating)")
        db.execSQL("CREATE INDEX IF NOT EXISTS idx_recipes_deleted_at ON recipes(deleted_at)")

        db.execSQL(
            """
            CREATE TABLE IF NOT EXISTS meals (
              id         TEXT PRIMARY KEY NOT NULL,
              updated_at INTEGER NOT NULL,
              deleted_at INTEGER,
              name       TEXT NOT NULL,
              data_json  TEXT NOT NULL
            )
            """.trimIndent(),
        )
        db.execSQL("CREATE INDEX IF NOT EXISTS idx_meals_updated_at ON meals(updated_at)")
        db.execSQL("CREATE INDEX IF NOT EXISTS idx_meals_deleted_at ON meals(deleted_at)")

        db.execSQL(
            """
            CREATE TABLE IF NOT EXISTS sessions (
              key        TEXT PRIMARY KEY NOT NULL,
              updated_at INTEGER NOT NULL,
              data_json  TEXT NOT NULL
            )
            """.trimIndent(),
        )
        db.execSQL("CREATE INDEX IF NOT EXISTS idx_sessions_updated_at ON sessions(updated_at)")

        db.execSQL(
            """
            CREATE TABLE IF NOT EXISTS images (
              hash        TEXT PRIMARY KEY NOT NULL,
              mime_type   TEXT NOT NULL,
              width       INTEGER NOT NULL,
              height      INTEGER NOT NULL,
              byte_length INTEGER NOT NULL,
              file_path   TEXT NOT NULL,
              created_at  INTEGER NOT NULL
            )
            """.trimIndent(),
        )

        db.execSQL(
            """
            CREATE TABLE IF NOT EXISTS drafts (
              key        TEXT PRIMARY KEY NOT NULL,
              recipe_id  TEXT,
              updated_at INTEGER NOT NULL,
              image_hash TEXT,
              data_json  TEXT NOT NULL
            )
            """.trimIndent(),
        )
        db.execSQL("CREATE INDEX IF NOT EXISTS idx_drafts_updated_at ON drafts(updated_at)")

        db.execSQL(
            """
            CREATE TABLE IF NOT EXISTS grocery (
              id         TEXT PRIMARY KEY NOT NULL CHECK (id = 'global'),
              updated_at INTEGER NOT NULL,
              data_json  TEXT NOT NULL
            )
            """.trimIndent(),
        )

        db.execSQL(
            """
            CREATE TABLE IF NOT EXISTS sync_meta (
              key        TEXT PRIMARY KEY NOT NULL,
              updated_at INTEGER NOT NULL,
              value_json TEXT NOT NULL
            )
            """.trimIndent(),
        )
    }

    override fun onUpgrade(db: SQLiteDatabase, oldVersion: Int, newVersion: Int) {
        // Schema v1 — future migrations will run incrementally here.
    }

    companion object {
        const val DATABASE_VERSION = 1

        fun storageRoot(context: Context): File =
            File(context.applicationContext.filesDir, "mize").apply { mkdirs() }

        private fun ensureDbFilePath(context: Context): String {
            val root = storageRoot(context)
            return File(root, "mize.sqlite").absolutePath
        }
    }
}
