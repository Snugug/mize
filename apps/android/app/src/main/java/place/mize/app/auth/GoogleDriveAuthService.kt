package place.mize.app.auth

import android.app.Activity
import android.net.Uri
import android.util.Base64
import androidx.browser.customtabs.CustomTabsIntent
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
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
import java.util.concurrent.atomic.AtomicLong
import java.util.concurrent.atomic.AtomicReference

/**
 * Persistent Native Google Drive OAuth 2.0 Authorization Code + PKCE (S256) service (spec §5).
 *
 * - Scope: `https://www.googleapis.com/auth/drive.appdata`
 * - Interactive flow: Chrome Custom Tabs -> `OAuthRedirectActivity` (`<scheme>://oauth2redirect`)
 * - Token storage: `EncryptedSharedPreferences("mize_oauth_gdrive")` backed by AndroidKeyStore
 * - Silent refresh whenever `expiresAt - now <= 120_000` ms; clears tokens & throws `AUTH_REVOKED`
 *   on `invalid_grant`.
 * - Serializes token refresh/sign-in/sign-out with a `Mutex` + generation counter, validates OAuth
 *   redirect URI and `state` in constant time before clearing `pendingFlow`, and disables HTTP
 *   redirects on the OAuth client.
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
    private val authMutex = Mutex()
    private val authGeneration = AtomicLong(0L)

    private val httpClient = OkHttpClient.Builder()
        .followRedirects(false)
        .followSslRedirects(false)
        .connectTimeout(15, TimeUnit.SECONDS)
        .readTimeout(20, TimeUnit.SECONDS)
        .writeTimeout(15, TimeUnit.SECONDS)
        .build()

    private val clientId: String
        get() = BuildConfig.MIZE_GOOGLE_CLIENT_ID.trim()

    private val redirectScheme: String
        get() = BuildConfig.MIZE_GOOGLE_REDIRECT_SCHEME.trim().ifEmpty { "place.mize.app" }

    private val redirectUri: String
        get() = "$redirectScheme://$REDIRECT_HOST"

    fun isConfigured(): Boolean = clientId.isNotEmpty()

    fun isExpectedRedirectUri(uri: Uri?): Boolean {
        if (uri == null) return false
        val scheme = uri.scheme ?: return false
        val host = uri.host ?: return false
        if (!scheme.equals(redirectScheme, ignoreCase = true)) return false
        if (!host.equals(REDIRECT_HOST, ignoreCase = true)) return false
        if (uri.port != -1 || uri.userInfo != null) return false
        val path = uri.path.orEmpty()
        return path.isEmpty() || path == "/"
    }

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

        val startGen: Long = authMutex.withLock {
            val prefs = secretStore.oauthPrefs()
                ?: throw NativeBridgeException(
                    NativeErrorCode.AUTH_FAILED,
                    "Secure keystore storage is unavailable on this device.",
                )

            val gen = authGeneration.get()
            if (forceAccountPicker) {
                clearStoredTokens()
            } else {
                val now = System.currentTimeMillis()
                val storedAccess = prefs.getString(KEY_ACCESS_TOKEN, null)
                val storedRefresh = prefs.getString(KEY_REFRESH_TOKEN, null)
                val storedExpiresAt = prefs.getLong(KEY_EXPIRES_AT, 0L)
                val storedEmail = prefs.getString(KEY_EMAIL, null)

                // 1. Return valid cached access token when not forcing account picker
                if (!storedAccess.isNullOrEmpty() && (storedExpiresAt - now) > TOKEN_SKEW_MS) {
                    return buildTokenResult(storedAccess, storedExpiresAt, storedEmail)
                }

                // 2. Silently refresh using persisted refresh_token when available
                if (!storedRefresh.isNullOrEmpty()) {
                    try {
                        return refreshAccessTokenLocked(storedRefresh, storedEmail, gen)
                    } catch (e: NativeBridgeException) {
                        if (interactive && e.errorCode == NativeErrorCode.AUTH_REVOKED) {
                            // Revoked token was cleared; fall through to interactive PKCE sign-in
                        } else {
                            throw e
                        }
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

            gen
        }

        // 4. Interactive OAuth 2.0 Authorization Code + PKCE (S256) via Chrome Custom Tabs
        return runInteractivePkceFlow(
            activity = activity,
            loginHint = loginHint,
            startGen = startGen,
            clearPreviousAccount = forceAccountPicker,
        )
    }

    suspend fun driveSignOut(revoke: Boolean) = withContext(Dispatchers.IO) {
        val tokenToRevoke: String? = authMutex.withLock {
            authGeneration.incrementAndGet()
            pendingFlow.getAndSet(null)?.deferred?.cancel()
            val prefs = secretStore.oauthPrefs()
            val token = prefs?.getString(KEY_REFRESH_TOKEN, null)
                ?: prefs?.getString(KEY_ACCESS_TOKEN, null)
            clearStoredTokens()
            token
        }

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
     * Validates URI and constant-time `state` BEFORE clearing `pendingFlow` so unsolicited or
     * spoofed intents from other local apps cannot abort an active sign-in flow.
     */
    fun onRedirectUri(uri: Uri): Boolean {
        if (!isExpectedRedirectUri(uri)) return false
        val flow = pendingFlow.get() ?: return false
        val returnedState = uri.getQueryParameter("state") ?: return false
        if (!constantTimeEquals(returnedState, flow.state)) return false

        if (pendingFlow.compareAndSet(flow, null)) {
            flow.deferred.complete(uri)
            return true
        }
        return false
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
        startGen: Long,
        clearPreviousAccount: Boolean,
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
                    "Could not open browser for Google sign-in.",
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
        if (returnedState == null || !constantTimeEquals(returnedState, state)) {
            throw NativeBridgeException(
                NativeErrorCode.AUTH_FAILED,
                "OAuth state mismatch.",
            )
        }

        val error = callbackUri.getQueryParameter("error")
        if (!error.isNullOrEmpty()) {
            when (error) {
                "access_denied" -> throw NativeBridgeException(
                    NativeErrorCode.AUTH_SCOPE_DENIED,
                    "Google Drive permission was denied.",
                )
                else -> throw NativeBridgeException(
                    NativeErrorCode.AUTH_FAILED,
                    "Google sign-in failed.",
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

        return exchangeCodeForTokens(
            authCode = authCode,
            codeVerifier = codeVerifier,
            startGen = startGen,
            clearPreviousAccount = clearPreviousAccount,
        )
    }

    private suspend fun exchangeCodeForTokens(
        authCode: String,
        codeVerifier: String,
        startGen: Long,
        clearPreviousAccount: Boolean,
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
        val returnedRefreshToken = responseJson.optString("refresh_token", "").takeIf { it.isNotEmpty() }
        val fetchedEmail = fetchDriveUserEmail(accessToken)

        authMutex.withLock {
            if (authGeneration.get() != startGen) {
                throw NativeBridgeException(
                    NativeErrorCode.AUTH_CANCELLED,
                    "Google Drive sign-in was cancelled by sign-out.",
                )
            }

            val prefs = secretStore.oauthPrefs()
            val prevEmail = if (clearPreviousAccount) null else prefs?.getString(KEY_EMAIL, null)
            val sameAccount = !clearPreviousAccount &&
                (fetchedEmail == null || prevEmail == null || fetchedEmail.equals(prevEmail, ignoreCase = true))
            val prevRefresh = if (sameAccount) prefs?.getString(KEY_REFRESH_TOKEN, null) else null

            val finalEmail = fetchedEmail ?: prevEmail
            val finalRefresh = returnedRefreshToken ?: prevRefresh

            if (clearPreviousAccount || !sameAccount) {
                clearStoredTokens()
            }

            persistTokens(
                accessToken = accessToken,
                refreshToken = finalRefresh,
                expiresAt = expiresAt,
                email = finalEmail,
            )

            buildTokenResult(accessToken, expiresAt, finalEmail)
        }
    }

    private suspend fun refreshAccessTokenLocked(
        refreshToken: String,
        existingEmail: String?,
        startGen: Long,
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

        if (authGeneration.get() != startGen) {
            throw NativeBridgeException(
                NativeErrorCode.AUTH_CANCELLED,
                "Google Drive session was signed out.",
            )
        }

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
                "Network error contacting Google OAuth token endpoint.",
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
            if (isRefresh && err == "invalid_grant") {
                clearStoredTokens()
                throw NativeBridgeException(
                    NativeErrorCode.AUTH_REVOKED,
                    "Google Drive access has been revoked or expired.",
                )
            }
            if (err == "access_denied") {
                throw NativeBridgeException(
                    NativeErrorCode.AUTH_SCOPE_DENIED,
                    "Google Drive permission was denied.",
                )
            }
            throw NativeBridgeException(
                NativeErrorCode.AUTH_FAILED,
                "Google OAuth token error (HTTP ${res.code}).",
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
            } else {
                remove(KEY_REFRESH_TOKEN)
            }
            putLong(KEY_EXPIRES_AT, expiresAt)
            if (!email.isNullOrEmpty()) {
                putString(KEY_EMAIL, email)
            } else {
                remove(KEY_EMAIL)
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

    private fun constantTimeEquals(a: String, b: String): Boolean {
        return MessageDigest.isEqual(
            a.toByteArray(Charsets.UTF_8),
            b.toByteArray(Charsets.UTF_8),
        )
    }

    companion object {
        const val DRIVE_APPDATA_SCOPE = "https://www.googleapis.com/auth/drive.appdata"
        const val TOKEN_SKEW_MS = 120_000L
        const val REDIRECT_HOST = "oauth2redirect"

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
