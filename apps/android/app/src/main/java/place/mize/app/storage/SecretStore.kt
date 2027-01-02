package place.mize.app.storage

import android.content.Context
import android.content.SharedPreferences
import androidx.security.crypto.EncryptedSharedPreferences
import androidx.security.crypto.MasterKey
import org.json.JSONObject

/**
 * Hardware-backed EncryptedSharedPreferences wrapper using AndroidKeyStore AES-256-GCM MasterKey.
 *
 * Stores:
 * - `mize_secrets`: app-level secrets exposed via `db.hasSecret` / `db.putSecret` / `db.getSecret` / `db.deleteSecret`
 * - `mize_oauth_gdrive`: persistent Google Drive OAuth tokens (refresh_token, access_token, expiresAt, email)
 *
 * Secrets are NEVER written to SQLite.
 */
class SecretStore(context: Context) {

    private val appContext = context.applicationContext

    private val prefsLock = Any()

    @Volatile
    private var appSecretsPrefsCache: SharedPreferences? = null

    @Volatile
    private var driveOAuthPrefsCache: SharedPreferences? = null

    private fun getAppSecretsPrefs(): SharedPreferences? {
        appSecretsPrefsCache?.let { return it }
        return synchronized(prefsLock) {
            appSecretsPrefsCache ?: createEncryptedPrefs(PREFS_APP_SECRETS)?.also {
                appSecretsPrefsCache = it
            }
        }
    }

    private fun getDriveOAuthPrefs(): SharedPreferences? {
        driveOAuthPrefsCache?.let { return it }
        return synchronized(prefsLock) {
            driveOAuthPrefsCache ?: createEncryptedPrefs(PREFS_DRIVE_OAUTH)?.also {
                driveOAuthPrefsCache = it
            }
        }
    }

    private fun createEncryptedPrefs(name: String): SharedPreferences? {
        return try {
            val masterKey = MasterKey.Builder(appContext)
                .setKeyScheme(MasterKey.KeyScheme.AES256_GCM)
                .build()
            EncryptedSharedPreferences.create(
                appContext,
                name,
                masterKey,
                EncryptedSharedPreferences.PrefKeyEncryptionScheme.AES256_SIV,
                EncryptedSharedPreferences.PrefValueEncryptionScheme.AES256_GCM,
            )
        } catch (_: Throwable) {
            null
        }
    }

    fun hasSecret(name: String): Boolean {
        val prefs = getAppSecretsPrefs() ?: return false
        return try {
            prefs.contains(name) && !prefs.getString(name, null).isNullOrEmpty()
        } catch (_: Throwable) {
            false
        }
    }

    fun putSecret(name: String, plaintext: String): JSONObject {
        val prefs = getAppSecretsPrefs()
            ?: return JSONObject()
                .put("ok", false)
                .put("reason", "crypto_unavailable")
        return try {
            val saved = prefs.edit().putString(name, plaintext).commit()
            if (saved) {
                JSONObject().put("ok", true)
            } else {
                JSONObject()
                    .put("ok", false)
                    .put("reason", "crypto_unavailable")
            }
        } catch (_: Throwable) {
            JSONObject()
                .put("ok", false)
                .put("reason", "crypto_unavailable")
        }
    }

    fun getSecret(name: String): String? {
        val prefs = getAppSecretsPrefs() ?: return null
        return try {
            prefs.getString(name, null)
        } catch (_: Throwable) {
            null
        }
    }

    fun deleteSecret(name: String) {
        val prefs = getAppSecretsPrefs() ?: return
        try {
            prefs.edit().remove(name).commit()
        } catch (_: Throwable) {
            // Ignore keystore read errors on delete
        }
    }

    fun oauthPrefs(): SharedPreferences? = getDriveOAuthPrefs()

    companion object {
        const val PREFS_APP_SECRETS = "mize_secrets"
        const val PREFS_DRIVE_OAUTH = "mize_oauth_gdrive"
    }
}
