package place.mize.app.auth

import android.app.Activity
import android.net.Uri
import android.util.Base64
import androidx.browser.customtabs.CustomTabsIntent
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import okhttp3.FormBody
import okhttp3.OkHttpClient
import okhttp3.Request
import org.json.JSONObject
import place.mize.app.BuildConfig
import place.mize.app.bridge.NativeBridgeException
import place.mize.app.bridge.NativeErrorCode
import place.mize.app.storage.SecretStore
import java.io.IOException
import java.security.MessageDigest
import java.security.SecureRandom
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicReference

/**
 * Persistent Native Google Drive OAuth 2.0 Authorization Code + PKCE (S256) service (spec §5).
 *
 * - Scope: `https://www.googleapis.com/auth/drive.appdata`
 * - Interactive flow: Chrome Custom Tabs -> `OAuthRedirectActivity` (`<scheme>://oauth2redirect`)
 * - Token storage: `EncryptedSharedPreferences("mize_oauth_gdrive")` backed by AndroidKeyStore
 * - Silent refresh whenever `expiresAt - now <= 120_000` ms; clears tokens & throws `AUTH_REVOKED`
 *   on `invalid_grant`.
 */
class GoogleDriveAuthService(
    private val secretStore: SecretStore,
) {

    private data class PendingAuthFlow(
        val state: String,
        val codeVerifier: String,
        val deferred: CompletableDeferred<Uri>,
    )

    private val pendingFlow = AtomicReference<PendingAuthFlow?>(null)

    private val httpClient = OkHttpClient.Builder()
        .connectTimeout(15, TimeUnit.SECONDS)
        .readTimeout(20, TimeUnit.SECONDS)
        .writeTimeout(15, TimeUnit.SECONDS)
        .build()

    private val clientId: String
        get() = BuildConfig.MIZE_GOOGLE_CLIENT_ID.trim()

    private val redirectUri: String
        get() {
            val scheme = BuildConfig.MIZE_GOOGLE_REDIRECT_SCHEME.trim().ifEmpty { "place.mize.app" }
            return "$scheme://oauth2redirect"
        }

    fun isConfigured(): Boolean = clientId.isNotEmpty()

    fun driveStatus(): JSONObject {
        val configured = isConfigured()
        val prefs = secretStore.oauthPrefs()
        val refreshToken = prefs?.getString(KEY_REFRESH_TOKEN, null)
        val accessToken = prefs?.getString(KEY_ACCESS_TOKEN, null)
        val expiresAt = prefs?.getLong(KEY_EXPIRES_AT, 0L) ?: 0L
        val email = prefs?.getString(KEY_EMAIL, null)

        val signedIn = configured && (!refreshToken.isNullOrEmpty() || (!accessToken.isNullOrEmpty() && expiresAt > System.currentTimeMillis()))

        return JSONObject().apply {
            put("configured", configured)
            put("signedIn", signedIn)
            if (signedIn && !email.isNullOrEmpty()) {
                put("email", email)
            }
            if (signedIn && expiresAt > 0L) {
                put("expiresAt", expiresAt)
            }
        }
    }

    suspend fun driveSignIn(
        activity: Activity,
        interactive: Boolean,
        loginHint: String?,
        forceAccountPicker: Boolean,
    ): JSONObject {
        if (!isConfigured()) {
            throw NativeBridgeException(
                NativeErrorCode.AUTH_UNCONFIGURED,
                "Google Drive OAuth client ID is not configured in this build.",
            )
        }

        val prefs = secretStore.oauthPrefs()
            ?: throw NativeBridgeException(
                NativeErrorCode.AUTH_FAILED,
                "Secure keystore storage is unavailable on this device.",
            )

        val now = System.currentTimeMillis()
        val storedAccess = prefs.getString(KEY_ACCESS_TOKEN, null)
        val storedRefresh = prefs.getString(KEY_REFRESH_TOKEN, null)
        val storedExpiresAt = prefs.getLong(KEY_EXPIRES_AT, 0L)
        val storedEmail = prefs.getString(KEY_EMAIL, null)

        // 1. Return valid cached access token when not forcing account picker
        if (!forceAccountPicker && !storedAccess.isNullOrEmpty() && (storedExpiresAt - now) > TOKEN_SKEW_MS) {
            return buildTokenResult(storedAccess, storedExpiresAt, storedEmail)
        }

        // 2. Silently refresh using persisted refresh_token when available
        if (!forceAccountPicker && !storedRefresh.isNullOrEmpty()) {
            try {
                return refreshAccessToken(storedRefresh, storedEmail)
            } catch (e: NativeBridgeException) {
                if (interactive && e.errorCode == NativeErrorCode.AUTH_REVOKED) {
                    // Revoked token was cleared by refreshAccessToken; fall through to interactive PKCE sign-in
                } else {
                    throw e
                }
            }
        }

        // 3. No valid session/refresh token and caller asked for silent-only
        if (!interactive) {
            throw NativeBridgeException(
                NativeErrorCode.AUTH_INTERACTION_REQUIRED,
                "Interactive Google Drive sign-in is required.",
            )
        }

        // 4. Interactive OAuth 2.0 Authorization Code + PKCE (S256) via Chrome Custom Tabs
        return runInteractivePkceFlow(activity, loginHint)
    }

    suspend fun driveSignOut(revoke: Boolean) = withContext(Dispatchers.IO) {
        val prefs = secretStore.oauthPrefs()
        val tokenToRevoke = prefs?.getString(KEY_REFRESH_TOKEN, null)
            ?: prefs?.getString(KEY_ACCESS_TOKEN, null)

        clearStoredTokens()

        if (revoke && !tokenToRevoke.isNullOrEmpty()) {
            try {
                val body = FormBody.Builder()
                    .add("token", tokenToRevoke)
                    .build()
                val req = Request.Builder()
                    .url(REVOKE_ENDPOINT)
                    .post(body)
                    .build()
                httpClient.newCall(req).execute().use { /* best-effort revoke */ }
            } catch (_: Throwable) {
                // Best-effort revocation; local tokens are already cleared unconditionally
            }
        }
    }

    /**
     * Called by `OAuthRedirectActivity` when `<scheme>://oauth2redirect` returns from Custom Tabs.
     */
    fun onRedirectUri(uri: Uri) {
        val flow = pendingFlow.getAndSet(null) ?: return
        flow.deferred.complete(uri)
    }

    /**
     * Called by `MainActivity.onResume()` when returning from Chrome Custom Tabs without a redirect
     * (e.g. user closed the Custom Tab).
     */
    fun onHostActivityResumedWithoutRedirect() {
        val flow = pendingFlow.getAndSet(null) ?: return
        if (!flow.deferred.isCompleted) {
            flow.deferred.completeExceptionally(
                NativeBridgeException(
                    NativeErrorCode.AUTH_CANCELLED,
                    "Google Drive sign-in was cancelled.",
                ),
            )
        }
    }

    fun hasPendingInteractiveFlow(): Boolean = pendingFlow.get() != null

    private suspend fun runInteractivePkceFlow(
        activity: Activity,
        loginHint: String?,
    ): JSONObject {
        val codeVerifier = generateCodeVerifier()
        val codeChallenge = computeS256Challenge(codeVerifier)
        val state = generateRandomUrlSafe(24)

        val authUriBuilder = Uri.parse(AUTH_ENDPOINT).buildUpon()
            .appendQueryParameter("client_id", clientId)
            .appendQueryParameter("redirect_uri", redirectUri)
            .appendQueryParameter("response_type", "code")
            .appendQueryParameter("scope", DRIVE_APPDATA_SCOPE)
            .appendQueryParameter("access_type", "offline")
            .appendQueryParameter("prompt", "consent select_account")
            .appendQueryParameter("code_challenge", codeChallenge)
            .appendQueryParameter("code_challenge_method", "S256")
            .appendQueryParameter("state", state)
        if (!loginHint.isNullOrBlank()) {
            authUriBuilder.appendQueryParameter("login_hint", loginHint.trim())
        }
        val authUri = authUriBuilder.build()

        val deferred = CompletableDeferred<Uri>()
        val flow = PendingAuthFlow(state, codeVerifier, deferred)
        pendingFlow.getAndSet(flow)?.deferred?.cancel()

        withContext(Dispatchers.Main) {
            try {
                val customTabsIntent = CustomTabsIntent.Builder()
                    .setShowTitle(true)
                    .build()
                customTabsIntent.launchUrl(activity, authUri)
            } catch (e: Throwable) {
                pendingFlow.compareAndSet(flow, null)
                throw NativeBridgeException(
                    NativeErrorCode.AUTH_FAILED,
                    "Could not open browser for Google sign-in: ${e.message}",
                    cause = e,
                )
            }
        }

        val callbackUri = try {
            deferred.await()
        } catch (e: NativeBridgeException) {
            throw e
        } catch (e: Throwable) {
            throw NativeBridgeException(
                NativeErrorCode.AUTH_CANCELLED,
                "Google Drive sign-in was cancelled.",
                cause = e,
            )
        }

        val returnedState = callbackUri.getQueryParameter("state")
        if (returnedState != state) {
            throw NativeBridgeException(
                NativeErrorCode.AUTH_FAILED,
                "OAuth state mismatch.",
            )
        }

        val error = callbackUri.getQueryParameter("error")
        if (!error.isNullOrEmpty()) {
            val errorDesc = callbackUri.getQueryParameter("error_description") ?: error
            when (error) {
                "access_denied" -> throw NativeBridgeException(
                    NativeErrorCode.AUTH_SCOPE_DENIED,
                    "Google Drive permission was denied: $errorDesc",
                )
                else -> throw NativeBridgeException(
                    NativeErrorCode.AUTH_FAILED,
                    "Google sign-in failed: $errorDesc",
                )
            }
        }

        val authCode = callbackUri.getQueryParameter("code")
        if (authCode.isNullOrEmpty()) {
            throw NativeBridgeException(
                NativeErrorCode.AUTH_FAILED,
                "Missing authorization code in OAuth redirect.",
            )
        }

        return exchangeCodeForTokens(authCode, codeVerifier)
    }

    private suspend fun exchangeCodeForTokens(
        authCode: String,
        codeVerifier: String,
    ): JSONObject = withContext(Dispatchers.IO) {
        val body = FormBody.Builder()
            .add("client_id", clientId)
            .add("code", authCode)
            .add("code_verifier", codeVerifier)
            .add("grant_type", "authorization_code")
            .add("redirect_uri", redirectUri)
            .build()

        val responseJson = executeTokenRequest(body, isRefresh = false)
        val accessToken = responseJson.optString("access_token", "")
        if (accessToken.isEmpty()) {
            throw NativeBridgeException(
                NativeErrorCode.AUTH_FAILED,
                "Token endpoint did not return an access_token.",
            )
        }

        val grantedScope = responseJson.optString("scope", "")
        if (grantedScope.isNotEmpty() && !grantedScope.split(' ').contains(DRIVE_APPDATA_SCOPE)) {
            throw NativeBridgeException(
                NativeErrorCode.AUTH_SCOPE_DENIED,
                "Required Google Drive appdata scope was not granted.",
            )
        }

        val expiresInSec = responseJson.optLong("expires_in", 3600L).coerceAtLeast(60L)
        val expiresAt = System.currentTimeMillis() + expiresInSec * 1000L
        val refreshToken = responseJson.optString("refresh_token", "").takeIf { it.isNotEmpty() }
        val email = fetchDriveUserEmail(accessToken)
            ?: secretStore.oauthPrefs()?.getString(KEY_EMAIL, null)

        persistTokens(
            accessToken = accessToken,
            refreshToken = refreshToken ?: secretStore.oauthPrefs()?.getString(KEY_REFRESH_TOKEN, null),
            expiresAt = expiresAt,
            email = email,
        )

        buildTokenResult(accessToken, expiresAt, email)
    }

    private suspend fun refreshAccessToken(
        refreshToken: String,
        existingEmail: String?,
    ): JSONObject = withContext(Dispatchers.IO) {
        val body = FormBody.Builder()
            .add("client_id", clientId)
            .add("refresh_token", refreshToken)
            .add("grant_type", "refresh_token")
            .build()

        val responseJson = executeTokenRequest(body, isRefresh = true)
        val accessToken = responseJson.optString("access_token", "")
        if (accessToken.isEmpty()) {
            throw NativeBridgeException(
                NativeErrorCode.AUTH_FAILED,
                "Token refresh did not return an access_token.",
            )
        }

        val expiresInSec = responseJson.optLong("expires_in", 3600L).coerceAtLeast(60L)
        val expiresAt = System.currentTimeMillis() + expiresInSec * 1000L
        val nextRefresh = responseJson.optString("refresh_token", "").takeIf { it.isNotEmpty() }
            ?: refreshToken
        val email = existingEmail ?: fetchDriveUserEmail(accessToken)

        persistTokens(
            accessToken = accessToken,
            refreshToken = nextRefresh,
            expiresAt = expiresAt,
            email = email,
        )

        buildTokenResult(accessToken, expiresAt, email)
    }

    private fun executeTokenRequest(body: FormBody, isRefresh: Boolean): JSONObject {
        val req = Request.Builder()
            .url(TOKEN_ENDPOINT)
            .post(body)
            .build()

        val response = try {
            httpClient.newCall(req).execute()
        } catch (e: IOException) {
            throw NativeBridgeException(
                NativeErrorCode.AUTH_NETWORK_ERROR,
                "Network error contacting Google OAuth token endpoint: ${e.message}",
                cause = e,
            )
        }

        response.use { res ->
            val raw = res.body?.string().orEmpty()
            val json = try {
                if (raw.isNotEmpty()) JSONObject(raw) else JSONObject()
            } catch (_: Throwable) {
                JSONObject()
            }

            if (res.isSuccessful) {
                return json
            }

            val err = json.optString("error", "")
            val errDesc = json.optString("error_description", err.ifEmpty { "HTTP ${res.code}" })
            if (isRefresh && err == "invalid_grant") {
                clearStoredTokens()
                throw NativeBridgeException(
                    NativeErrorCode.AUTH_REVOKED,
                    "Google Drive access has been revoked or expired: $errDesc",
                )
            }
            if (err == "access_denied") {
                throw NativeBridgeException(
                    NativeErrorCode.AUTH_SCOPE_DENIED,
                    errDesc,
                )
            }
            throw NativeBridgeException(
                NativeErrorCode.AUTH_FAILED,
                "Google OAuth token error: $errDesc",
            )
        }
    }

    private fun fetchDriveUserEmail(accessToken: String): String? {
        val req = Request.Builder()
            .url(DRIVE_ABOUT_ENDPOINT)
            .header("Authorization", "Bearer $accessToken")
            .get()
            .build()
        return try {
            httpClient.newCall(req).execute().use { res ->
                if (!res.isSuccessful) return null
                val body = res.body?.string().orEmpty()
                val json = JSONObject(body)
                json.optJSONObject("user")
                    ?.optString("emailAddress", "")
                    ?.takeIf { it.isNotEmpty() }
            }
        } catch (_: Throwable) {
            null
        }
    }

    private fun persistTokens(
        accessToken: String,
        refreshToken: String?,
        expiresAt: Long,
        email: String?,
    ) {
        val prefs = secretStore.oauthPrefs() ?: return
        prefs.edit().apply {
            putString(KEY_ACCESS_TOKEN, accessToken)
            if (!refreshToken.isNullOrEmpty()) {
                putString(KEY_REFRESH_TOKEN, refreshToken)
            }
            putLong(KEY_EXPIRES_AT, expiresAt)
            if (!email.isNullOrEmpty()) {
                putString(KEY_EMAIL, email)
            }
            commit()
        }
    }

    private fun clearStoredTokens() {
        val prefs = secretStore.oauthPrefs() ?: return
        prefs.edit()
            .remove(KEY_ACCESS_TOKEN)
            .remove(KEY_REFRESH_TOKEN)
            .remove(KEY_EXPIRES_AT)
            .remove(KEY_EMAIL)
            .commit()
    }

    private fun buildTokenResult(
        accessToken: String,
        expiresAt: Long,
        email: String?,
    ): JSONObject = JSONObject().apply {
        put("accessToken", accessToken)
        put("expiresAt", expiresAt)
        if (!email.isNullOrEmpty()) {
            put("email", email)
        }
    }

    private fun generateCodeVerifier(): String = generateRandomUrlSafe(32)

    private fun generateRandomUrlSafe(numBytes: Int): String {
        val bytes = ByteArray(numBytes)
        SecureRandom().nextBytes(bytes)
        return Base64.encodeToString(
            bytes,
            Base64.URL_SAFE or Base64.NO_PADDING or Base64.NO_WRAP,
        )
    }

    private fun computeS256Challenge(verifier: String): String {
        val digest = MessageDigest.getInstance("SHA-256")
            .digest(verifier.toByteArray(Charsets.US_ASCII))
        return Base64.encodeToString(
            digest,
            Base64.URL_SAFE or Base64.NO_PADDING or Base64.NO_WRAP,
        )
    }

    companion object {
        const val DRIVE_APPDATA_SCOPE = "https://www.googleapis.com/auth/drive.appdata"
        const val TOKEN_SKEW_MS = 120_000L

        private const val AUTH_ENDPOINT = "https://accounts.google.com/o/oauth2/v2/auth"
        private const val TOKEN_ENDPOINT = "https://oauth2.googleapis.com/token"
        private const val REVOKE_ENDPOINT = "https://oauth2.googleapis.com/revoke"
        private const val DRIVE_ABOUT_ENDPOINT =
            "https://www.googleapis.com/drive/v3/about?fields=user(emailAddress,permissionId)"

        private const val KEY_ACCESS_TOKEN = "access_token"
        private const val KEY_REFRESH_TOKEN = "refresh_token"
        private const val KEY_EXPIRES_AT = "expires_at"
        private const val KEY_EMAIL = "email"
    }
}
