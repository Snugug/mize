package place.mize.app.features

import android.app.Activity
import android.view.WindowManager
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.json.JSONObject

/**
 * Keeps the screen awake while cooking via `WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON` (spec §7).
 */
class WakeLockService {

    @Volatile
    private var active: Boolean = false

    suspend fun set(activity: Activity, enabled: Boolean): JSONObject = withContext(Dispatchers.Main) {
        if (enabled) {
            activity.window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        } else {
            activity.window.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        }
        active = enabled
        JSONObject().put("active", active)
    }

    fun isActive(): Boolean = active
}
