package place.mize.app.auth

import android.content.Intent
import android.os.Bundle
import androidx.appcompat.app.AppCompatActivity
import place.mize.app.MainActivity
import place.mize.app.MizeApplication

/**
 * Transparent trampoline Activity receiving the PKCE OAuth 2.0 redirect URI
 * (`<MIZE_GOOGLE_REDIRECT_SCHEME>://oauth2redirect`), delivering it to
 * `GoogleDriveAuthService`, and returning focus to `MainActivity`.
 */
class OAuthRedirectActivity : AppCompatActivity() {

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        val uri = intent?.data
        if (uri != null) {
            (application as MizeApplication).driveAuthService.onRedirectUri(uri)
        }

        val bringToFront = Intent(this, MainActivity::class.java).apply {
            addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP)
        }
        startActivity(bringToFront)
        finish()
    }
}
