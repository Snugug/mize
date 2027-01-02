package place.mize.app

import android.app.Application
import place.mize.app.ai.NativeLlmService
import place.mize.app.auth.GoogleDriveAuthService
import place.mize.app.features.FileShareService
import place.mize.app.features.HandoffQueue
import place.mize.app.features.WakeLockService
import place.mize.app.network.NativeNetworkService
import place.mize.app.scanner.DocumentScannerService
import place.mize.app.storage.ImageFileStore
import place.mize.app.storage.MizeDatabaseHelper
import place.mize.app.storage.MizeRepository
import place.mize.app.storage.SecretStore

/**
 * Application-scoped dependency container shared across `MainActivity`,
 * `ShareReceiverActivity`, and `OAuthRedirectActivity`.
 */
class MizeApplication : Application() {

    lateinit var dbHelper: MizeDatabaseHelper
        private set
    lateinit var imageFileStore: ImageFileStore
        private set
    lateinit var secretStore: SecretStore
        private set
    lateinit var repository: MizeRepository
        private set
    lateinit var handoffQueue: HandoffQueue
        private set
    lateinit var llmService: NativeLlmService
        private set
    lateinit var scannerService: DocumentScannerService
        private set
    lateinit var driveAuthService: GoogleDriveAuthService
        private set
    lateinit var networkService: NativeNetworkService
        private set
    lateinit var wakeLockService: WakeLockService
        private set
    lateinit var fileShareService: FileShareService
        private set

    override fun onCreate() {
        super.onCreate()
        val storageRoot = MizeDatabaseHelper.storageRoot(this)
        dbHelper = MizeDatabaseHelper(this)
        imageFileStore = ImageFileStore(storageRoot)
        secretStore = SecretStore(this)
        repository = MizeRepository(dbHelper, imageFileStore, secretStore)
        handoffQueue = HandoffQueue(storageRoot)
        llmService = NativeLlmService()
        scannerService = DocumentScannerService(this)
        driveAuthService = GoogleDriveAuthService(secretStore)
        networkService = NativeNetworkService()
        wakeLockService = WakeLockService()
        fileShareService = FileShareService()

        // Prune stale temporary shared/capture files on startup
        Thread {
            FileShareService.cleanupStaleSharedFiles(cacheDir)
            place.mize.app.network.AuthenticatedCaptureActivity.cleanupStaleCaptureFiles(cacheDir)
        }.start()
    }
}
