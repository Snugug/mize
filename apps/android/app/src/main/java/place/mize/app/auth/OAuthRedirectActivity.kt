package place.mize.app.auth

import android.content.Intent
import android.os.Bundle
import androidx.appcompat.app.AppCompatActivity
import place.mize.app.MainActivity
import place.mize.app.MizeApplication

/**
 * Transparent trampoline Activity receiving the PKCE OAuth 2.0 redirect URI
 * (`<MIZE_GOOGLE_REDIRECT_SCHEME>://oauth2redirect`), delivering validated redirects to
 * `GoogleDriveAuthService`, and returning focus to `MainActivity`.
 */
class OAuthRedirectActivity : AppCompatActivity() {

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        handleRedirectIntent(intent)
        finish()
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        handleRedirectIntent(intent)
        finish()
    }

    private fun handleRedirectIntent(intent: Intent?) {
        if (intent == null || intent.action != Intent.ACTION_VIEW) return
        val uri = intent.data ?: return

        val authService = (application as MizeApplication).driveAuthService
        if (!authService.isExpectedRedirectUri(uri)) return

        val accepted = authService.onRedirectUri(uri)
        if (accepted) {
            val bringToFront = Intent(this, MainActivity::class.java).apply {
                addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP)
            }
            startActivity(bringToFront)
        }
    }
}
