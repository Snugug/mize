package place.mize.app

import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import place.mize.app.bridge.NativeErrorCode
import place.mize.app.bridge.NativeEventName
import place.mize.app.bridge.NativeMethod
import place.mize.app.features.DeepLinkParser
import place.mize.app.features.FileShareService
import place.mize.app.features.HandoffQueue
import place.mize.app.features.QrCodeParser
import place.mize.app.features.ShareReceiverActivity
import place.mize.app.scanner.DocumentScannerService
import place.mize.app.storage.ImageFileStore
import place.mize.app.storage.RecipeHistoryMerger
import java.nio.file.Files

class ContractAndParsersTest {

    @Test
    fun frozenContractCountsMatchSpec() {
        assertEquals(19, NativeErrorCode.entries.size)
        assertEquals("native:handoff", NativeEventName.NATIVE_HANDOFF)
        assertEquals("app.deepLink", NativeEventName.APP_DEEP_LINK)
        assertEquals("app.backPressed", NativeEventName.APP_BACK_PRESSED)
        assertEquals("llm:downloadProgress", NativeEventName.LLM_DOWNLOAD_PROGRESS)

        val allMethods = listOf(
            // db.* (32)
            NativeMethod.DB_ALL_RECIPES,
            NativeMethod.DB_GET_RECIPE,
            NativeMethod.DB_PUT_RECIPE,
            NativeMethod.DB_DELETE_RECIPE,
            NativeMethod.DB_ALL_MEALS,
            NativeMethod.DB_GET_MEAL,
            NativeMethod.DB_PUT_MEAL,
            NativeMethod.DB_DELETE_MEAL,
            NativeMethod.DB_ALL_SESSIONS,
            NativeMethod.DB_GET_SESSION,
            NativeMethod.DB_PUT_SESSION,
            NativeMethod.DB_DELETE_SESSION,
            NativeMethod.DB_GET_DRAFT,
            NativeMethod.DB_PUT_DRAFT,
            NativeMethod.DB_DELETE_DRAFT,
            NativeMethod.DB_ALL_DRAFT_KEYS,
            NativeMethod.DB_GET_IMAGE,
            NativeMethod.DB_PUT_IMAGE,
            NativeMethod.DB_ALL_IMAGE_HASHES,
            NativeMethod.DB_GET_IMAGES_BY_HASHES,
            NativeMethod.DB_GET_GROCERY_LIST,
            NativeMethod.DB_PUT_GROCERY_LIST,
            NativeMethod.DB_MERGE_ARCHIVE,
            NativeMethod.DB_PRUNE_ORPHAN_IMAGES,
            NativeMethod.DB_HAS_SECRET,
            NativeMethod.DB_PUT_SECRET,
            NativeMethod.DB_GET_SECRET,
            NativeMethod.DB_DELETE_SECRET,
            NativeMethod.DB_GET_SYNC_META,
            NativeMethod.DB_PUT_SYNC_META,
            NativeMethod.DB_DELETE_SYNC_META,
            NativeMethod.DB_GET_STORAGE_INFO,
            // llm.* (4)
            NativeMethod.LLM_AVAILABILITY,
            NativeMethod.LLM_DOWNLOAD,
            NativeMethod.LLM_PROMPT_TEXT,
            NativeMethod.LLM_CANCEL,
            // scanner.* (2)
            NativeMethod.SCANNER_SCAN_RECIPE_PAGES,
            NativeMethod.SCANNER_OCR_IMAGES,
            // auth.* (3)
            NativeMethod.AUTH_DRIVE_STATUS,
            NativeMethod.AUTH_DRIVE_SIGN_IN,
            NativeMethod.AUTH_DRIVE_SIGN_OUT,
            // net.* (4)
            NativeMethod.NET_FETCH_URL,
            NativeMethod.NET_FETCH_IMAGE,
            NativeMethod.NET_CAPTURE_AUTHENTICATED_PAGE,
            NativeMethod.NET_CLEAR_SITE_LOGINS,
            // share.* (1)
            NativeMethod.SHARE_CONSUME_PENDING_HANDOFFS,
            // wakelock.* (1)
            NativeMethod.WAKELOCK_SET,
            // files.* (1)
            NativeMethod.FILES_SHARE,
            // qr.* (1)
            NativeMethod.QR_SCAN_SYNC_CODE,
            // app.* (4)
            NativeMethod.APP_GET_INITIAL_DEEP_LINK,
            NativeMethod.APP_BACK_HANDLED,
            NativeMethod.APP_OPEN_EXTERNAL_URL,
            NativeMethod.APP_GET_CAPABILITIES,
        )
        assertEquals(53, allMethods.toSet().size)
    }

    @Test
    fun imageHashValidationAndMimeExtensions() {
        val valid = "0123456789abcdef".repeat(4)
        assertTrue(ImageFileStore.isValidHash(valid))
        assertFalse(ImageFileStore.isValidHash(valid.uppercase()))
        assertFalse(ImageFileStore.isValidHash("../etc/passwd"))
        assertFalse(ImageFileStore.isValidHash("short"))

        assertEquals("webp", ImageFileStore.extensionForMimeType("image/webp"))
        assertEquals("jpg", ImageFileStore.extensionForMimeType("image/jpeg; charset=binary"))
        assertEquals("png", ImageFileStore.extensionForMimeType("image/png"))
        assertEquals("avif", ImageFileStore.extensionForMimeType("image/avif"))
        assertEquals("heic", ImageFileStore.extensionForMimeType("image/heic"))
        assertEquals("bin", ImageFileStore.extensionForMimeType("application/octet-stream"))
    }

    @Test
    fun qrCodeParserExtractsCodesAndUrls() {
        val fromPlace = QrCodeParser.parse("https://mize.place/sync/abcd-efgh")
        assertNotNull(fromPlace)
        assertEquals("ABCD-EFGH", fromPlace?.code)
        assertEquals("https://mize.place/sync/abcd-efgh", fromPlace?.url)

        val fromApp = QrCodeParser.parse("https://mize.app/sync/ilo01234")
        assertEquals("1100-1234", fromApp?.code)

        val fromScheme = QrCodeParser.parse("mize://sync/9876-WXYZ")
        assertEquals("9876-WXYZ", fromScheme?.code)
        assertEquals("mize://sync/9876-WXYZ", fromScheme?.url)

        val raw = QrCodeParser.parse("abcd5678")
        assertEquals("ABCD-5678", raw?.code)
        assertNull(raw?.url)

        assertNull(QrCodeParser.parse("not a valid code or url"))
    }

    @Test
    fun deepLinkParserAcceptsMizePlaceMizeAppAndScheme() {
        assertEquals(DeepLinkParser.Kind.DEEP_LINK, DeepLinkParser.classify("https://mize.place/sync/ABCD-1234"))
        assertEquals(DeepLinkParser.Kind.DEEP_LINK, DeepLinkParser.classify("https://mize.app/recipe/rec-1"))
        assertEquals(DeepLinkParser.Kind.DEEP_LINK, DeepLinkParser.classify("mize://meals"))
        assertEquals(DeepLinkParser.Kind.DEEP_LINK, DeepLinkParser.classify("mize://grocery"))
        assertEquals(DeepLinkParser.Kind.HANDOFF, DeepLinkParser.classify("mize://handoff"))
        assertEquals(DeepLinkParser.Kind.UNSUPPORTED, DeepLinkParser.classify("https://example.com/recipe/1"))
    }

    @Test
    fun filenameSanitizerAndUrlExtractor() {
        assertEquals("focaccia.mizerecipe", FileShareService.sanitizeFilename("../../dir/focaccia.mizerecipe"))
        assertEquals("recipe.mizerecipe", FileShareService.sanitizeFilename("   "))
        assertEquals(
            "https://cooking.nytimes.com/recipes/123",
            ShareReceiverActivity.extractUrl("Check this out: https://cooking.nytimes.com/recipes/123."),
        )
        assertNull(ShareReceiverActivity.extractUrl("2 cups flour\n1 tsp salt"))
    }

    @Test
    fun handoffQueueAtomicEnqueueAndConsume() {
        val tempDir = Files.createTempDirectory("mize-handoff-test").toFile()
        try {
            val queue = HandoffQueue(tempDir)
            val env1 = queue.enqueue(JSONObject().put("kind", "text").put("text", "First"))
            Thread.sleep(5)
            val env2 = queue.enqueue(JSONObject().put("kind", "url").put("url", "https://mize.place/"))

            val consumed = queue.consumeAll()
            assertEquals(2, consumed.size)
            assertEquals(env1.getString("id"), consumed[0].getString("id"))
            assertEquals(env2.getString("id"), consumed[1].getString("id"))

            // Second consume must be empty (deleted on consume)
            assertTrue(queue.consumeAll().isEmpty())
        } finally {
            tempDir.deleteRecursively()
        }
    }

    @Test
    fun recipeHistoryMergerSynthesizesBaselineUnionsAndCapsAt50() {
        fun sampleRecipe(id: String, name: String, updatedAt: Long, history: JSONArray? = null): JSONObject {
            return JSONObject().apply {
                put("id", id)
                put("updatedAt", updatedAt)
                put("name", name)
                put("source", "")
                put("yield", JSONObject().put("min", 4).put("unit", "servings"))
                put("difficulty", "easy")
                put("equipment", JSONArray().put("Oven"))
                put("rating", 0)
                put("favorite", false)
                put(
                    "groups",
                    JSONArray().put(
                        JSONObject()
                            .put("id", "g1")
                            .put("ingredients", JSONArray())
                            .put("procedure", "Bake.")
                            .put("times", JSONObject()),
                    ),
                )
                if (history != null) put("history", history)
            }
        }

        val r1 = sampleRecipe("rec-1", "Focaccia v2", 2000L)
        val eff = RecipeHistoryMerger.effectiveHistoryForMerge(r1)
        assertEquals(1, eff.size)
        assertEquals("baseline-rec-1-2000", eff[0].getString("id"))

        // Merge with comment preference and 50-revision cap
        val primary = (1..30).map { i ->
            JSONObject()
                .put("id", "rev-p-$i")
                .put("savedAt", 1000L + i)
                .put("snapshot", RecipeHistoryMerger.extractRecipeSnapshot(r1))
        }
        val secondary = (1..30).map { i ->
            JSONObject()
                .put("id", if (i == 1) "rev-p-1" else "rev-s-$i")
                .put("savedAt", 2000L + i)
                .put("comment", if (i == 1) "Preserved comment" else "")
                .put("snapshot", RecipeHistoryMerger.extractRecipeSnapshot(r1))
        }

        val merged = RecipeHistoryMerger.mergeRecipeHistory(primary, secondary)
        assertNotNull(merged)
        assertEquals(RecipeHistoryMerger.MAX_RECIPE_HISTORY, merged!!.size)
        // Primary head pinned first even though secondary has higher savedAt
        assertEquals("rev-p-1", merged[0].getString("id"))
        assertEquals("Preserved comment", merged[0].getString("comment"))
    }

    @Test
    fun readingOrderSortIsTransitiveAcrossStaggeredMultiColumnBlocks() {
        data class FakeBlock(val label: String, val box: DocumentScannerService.ReadingBox)

        // Adversarial staggered top coordinates (step 8px < 16px tolerance) that break non-transitive TimSort
        val adversarial = (0 until 40).map { i ->
            FakeBlock(
                label = "b-$i",
                box = DocumentScannerService.ReadingBox(
                    top = i * 8,
                    left = if (i % 2 == 0) 400 else 20,
                    height = 24,
                ),
            )
        }.reversed()

        val sortedAdversarial = DocumentScannerService.sortInReadingOrder(
            items = adversarial,
            boxOf = { it.box },
            minTolerance = 16,
            heightFactor = 0.5f,
        )
        assertEquals(40, sortedAdversarial.size)

        // Concrete two-column row ordering check
        val blocks = listOf(
            FakeBlock("row1-right", DocumentScannerService.ReadingBox(top = 104, left = 300, height = 30)),
            FakeBlock("row2-left", DocumentScannerService.ReadingBox(top = 200, left = 10, height = 30)),
            FakeBlock("row1-left", DocumentScannerService.ReadingBox(top = 100, left = 10, height = 30)),
            FakeBlock("row2-right", DocumentScannerService.ReadingBox(top = 205, left = 300, height = 30)),
        )
        val ordered = DocumentScannerService.sortInReadingOrder(blocks, { it.box })
        assertEquals(
            listOf("row1-left", "row1-right", "row2-left", "row2-right"),
            ordered.map { it.label },
        )
    }
}
