package place.mize.app

import okhttp3.Dns
import okhttp3.HttpUrl.Companion.toHttpUrl
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Test
import place.mize.app.bridge.BridgeJson
import place.mize.app.bridge.NativeBridgeException
import place.mize.app.bridge.NativeErrorCode
import place.mize.app.features.DeepLinkParser
import place.mize.app.features.FileShareService
import place.mize.app.features.HandoffQueue
import place.mize.app.features.QrCodeParser
import place.mize.app.network.NativeNetworkService
import place.mize.app.storage.ImageFileStore
import java.net.InetAddress
import java.net.UnknownHostException
import java.nio.file.Files

class SecurityRemediationTest {

    // =========================================================================
    // 1. SSRF IP / Host / DNS / Redirect / Image Validation (#31-2, #31-3)
    // =========================================================================

    @Test
    fun ssrfBlocksPrivateLoopbackLinkLocalCgnatUlaAndMappedIpv6() {
        val blockedIps = listOf(
            // Loopback & unspecified
            byteArrayOf(127, 0, 0, 1),
            byteArrayOf(127, 1, 2, 3),
            byteArrayOf(0, 0, 0, 0),
            byteArrayOf(0, 1, 2, 3),
            // RFC 1918
            byteArrayOf(10, 0, 0, 1),
            byteArrayOf(172.toByte(), 16, 0, 1),
            byteArrayOf(172.toByte(), 31, 255.toByte(), 254.toByte()),
            byteArrayOf(192.toByte(), 168.toByte(), 1, 1),
            // Link-local & cloud metadata
            byteArrayOf(169.toByte(), 254.toByte(), 169.toByte(), 254.toByte()),
            // CGNAT 100.64.0.0/10
            byteArrayOf(100, 64, 0, 1),
            byteArrayOf(100, 127, 255.toByte(), 254.toByte()),
            // Multicast & reserved
            byteArrayOf(224.toByte(), 0, 0, 1),
            byteArrayOf(240.toByte(), 0, 0, 1),
            byteArrayOf(255.toByte(), 255.toByte(), 255.toByte(), 255.toByte()),
            // IPv6 :: and ::1
            ByteArray(16),
            ByteArray(16).apply { this[15] = 1 },
            // IPv6 ULA fc00::/7 & fd00::/8
            ByteArray(16).apply { this[0] = 0xFC.toByte(); this[15] = 1 },
            ByteArray(16).apply { this[0] = 0xFD.toByte(); this[1] = 0x12; this[15] = 1 },
            // IPv6 link-local fe80::/10
            ByteArray(16).apply { this[0] = 0xFE.toByte(); this[1] = 0x80.toByte(); this[15] = 1 },
            // IPv6 multicast ff02::1
            ByteArray(16).apply { this[0] = 0xFF.toByte(); this[1] = 0x02; this[15] = 1 },
            // IPv4-mapped IPv6 ::ffff:127.0.0.1 and ::ffff:169.254.169.254
            ByteArray(16).apply {
                this[10] = 0xFF.toByte(); this[11] = 0xFF.toByte()
                this[12] = 127; this[13] = 0; this[14] = 0; this[15] = 1
            },
            ByteArray(16).apply {
                this[10] = 0xFF.toByte(); this[11] = 0xFF.toByte()
                this[12] = 169.toByte(); this[13] = 254.toByte(); this[14] = 169.toByte(); this[15] = 254.toByte()
            },
        )

        for (raw in blockedIps) {
            val addr = InetAddress.getByAddress(raw)
            assertTrue("Expected blocked IP: ${addr.hostAddress}", NativeNetworkService.isBlockedIpAddress(addr))
        }

        // Public IPv4 & IPv6 addresses must be allowed
        val publicIpv4 = InetAddress.getByAddress(byteArrayOf(93, 184.toByte(), 216.toByte(), 34))
        val publicIpv4NearCgnat = InetAddress.getByAddress(byteArrayOf(100, 128.toByte(), 0, 1))
        val publicIpv6 = InetAddress.getByAddress(
            byteArrayOf(0x26, 0x06, 0x28, 0x00, 0x02, 0x20, 0x00, 0x01, 0x02, 0x48, 0x18, 0x93.toByte(), 0x25, 0xC8.toByte(), 0x19, 0x46),
        )
        assertFalse(NativeNetworkService.isBlockedIpAddress(publicIpv4))
        assertFalse(NativeNetworkService.isBlockedIpAddress(publicIpv4NearCgnat))
        assertFalse(NativeNetworkService.isBlockedIpAddress(publicIpv6))
    }

    @Test
    fun ssrfUrlValidationBlocksPrivateHostsUserInfoAndNonHttpSchemes() {
        val blockedUrls = listOf(
            "http://127.0.0.1/secret",
            "https://[::1]/secret",
            "http://[::ffff:127.0.0.1]/secret",
            "http://2130706433/secret",
            "http://0x7f000001/secret",
            "http://169.254.169.254/latest/meta-data/",
            "https://10.0.0.5/admin",
            "https://192.168.1.1/",
            "https://100.64.0.1/",
            "https://localhost/api",
            "https://foo.localhost/api",
            "https://printer.local/",
            "https://metadata.google.internal/",
            "https://intranet/",
            "https://user:pass@cooking.nytimes.com/recipes/1",
            "https://@cooking.nytimes.com/recipes/1",
            "file:///data/data/place.mize.app/files/mize/mize.sqlite",
            "javascript:alert(1)",
            "content://place.mize.app.fileprovider/shared_files/x",
            "https://appassets.androidplatform.net/",
        )

        for (url in blockedUrls) {
            assertFalse("Expected URL to be blocked: $url", NativeNetworkService.isPublicHttpUrl(url))
        }

        assertTrue(NativeNetworkService.isPublicHttpUrl("https://cooking.nytimes.com/recipes/1015819"))
        assertTrue(NativeNetworkService.isPublicHttpUrl("https://93.184.216.34/recipe.html"))
    }

    @Test
    fun safePublicDnsBlocksRebindingAndMixedPrivateResponses() {
        val publicAddr = InetAddress.getByAddress(byteArrayOf(93, 184.toByte(), 216.toByte(), 34))
        val privateAddr = InetAddress.getByAddress(byteArrayOf(10, 0, 0, 1))
        val loopbackAddr = InetAddress.getByAddress(byteArrayOf(127, 0, 0, 1))

        val rebindDns = NativeNetworkService.SafePublicDns(
            delegate = object : Dns {
                override fun lookup(hostname: String): List<InetAddress> = when (hostname) {
                    "public.example.com" -> listOf(publicAddr)
                    "rebind.example.com" -> listOf(loopbackAddr)
                    "mixed.example.com" -> listOf(publicAddr, privateAddr)
                    else -> emptyList()
                }
            },
        )

        assertEquals(listOf(publicAddr), rebindDns.lookup("public.example.com"))

        for (host in listOf("rebind.example.com", "mixed.example.com", "localhost", "db.internal")) {
            try {
                rebindDns.lookup(host)
                fail("Expected SafePublicDns to reject $host")
            } catch (_: UnknownHostException) {
                // Expected
            }
        }
    }

    @Test
    fun cookieHopPolicyPreventsCrossSiteLeakageAndHttpsDowngrade() {
        val nyt = "https://cooking.nytimes.com/recipes/1".toHttpUrl()
        val nytSub = "https://myaccount.nytimes.com/login".toHttpUrl()
        val nytHttp = "http://cooking.nytimes.com/recipes/1".toHttpUrl()
        val attacker = "https://evil.example.com/steal".toHttpUrl()
        val ukSiteA = "https://sitea.co.uk/r".toHttpUrl()
        val ukSiteB = "https://siteb.co.uk/r".toHttpUrl()

        assertTrue(NativeNetworkService.shouldAttachCookiesForHop(nyt, nyt))
        assertTrue(NativeNetworkService.shouldAttachCookiesForHop(nyt, nytSub))
        assertFalse(NativeNetworkService.shouldAttachCookiesForHop(nyt, nytHttp))
        assertFalse(NativeNetworkService.shouldAttachCookiesForHop(nyt, attacker))
        assertFalse(NativeNetworkService.shouldAttachCookiesForHop(ukSiteA, ukSiteB))
    }

    @Test
    fun imageHeaderAndRasterMagicBytesRejectSvgAndHtml() {
        assertTrue(NativeNetworkService.isAllowedImageResponseHeader("image/jpeg"))
        assertTrue(NativeNetworkService.isAllowedImageResponseHeader("image/webp"))
        assertFalse(NativeNetworkService.isAllowedImageResponseHeader("image/svg+xml"))
        assertFalse(NativeNetworkService.isAllowedImageResponseHeader("text/html"))
        assertFalse(NativeNetworkService.isAllowedImageResponseHeader("application/json"))

        val png = byteArrayOf(0x89.toByte(), 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, 0, 0)
        val jpg = byteArrayOf(0xFF.toByte(), 0xD8.toByte(), 0xFF.toByte(), 0xE0.toByte())
        val gif = "GIF89a\u0001\u0000".toByteArray(Charsets.US_ASCII)
        val webp = "RIFF\u0010\u0000\u0000\u0000WEBP".toByteArray(Charsets.US_ASCII)
        val avif = byteArrayOf(0, 0, 0, 0x18, 'f'.code.toByte(), 't'.code.toByte(), 'y'.code.toByte(), 'p'.code.toByte(), 'a'.code.toByte(), 'v'.code.toByte(), 'i'.code.toByte(), 'f'.code.toByte())
        val heic = byteArrayOf(0, 0, 0, 0x18, 'f'.code.toByte(), 't'.code.toByte(), 'y'.code.toByte(), 'p'.code.toByte(), 'h'.code.toByte(), 'e'.code.toByte(), 'i'.code.toByte(), 'c'.code.toByte())
        val svg = "<svg xmlns=\"http://www.w3.org/2000/svg\"><script>alert(1)</script></svg>".toByteArray()
        val html = "<html><body>secret</body></html>".toByteArray()

        assertEquals("image/png", NativeNetworkService.sniffRasterImageMimeType(png))
        assertEquals("image/jpeg", NativeNetworkService.sniffRasterImageMimeType(jpg))
        assertEquals("image/gif", NativeNetworkService.sniffRasterImageMimeType(gif))
        assertEquals("image/webp", NativeNetworkService.sniffRasterImageMimeType(webp))
        assertEquals("image/avif", NativeNetworkService.sniffRasterImageMimeType(avif))
        assertEquals("image/heic", NativeNetworkService.sniffRasterImageMimeType(heic))
        assertNull(NativeNetworkService.sniffRasterImageMimeType(svg))
        assertNull(NativeNetworkService.sniffRasterImageMimeType(html))
    }

    // =========================================================================
    // 2. QrCodeParser & DeepLinkParser Hardening (#31-11)
    // =========================================================================

    @Test
    fun qrCodeParserRejectsCleartextArbitraryHostsUserInfoAndMissingCode() {
        assertNotNull(QrCodeParser.parse("https://mize.place/sync/ABCD-1234"))
        assertNotNull(QrCodeParser.parse("https://mize.app/sync/ABCD1234"))
        assertNotNull(QrCodeParser.parse("mize://sync/ABCD-1234"))
        assertNotNull(QrCodeParser.parse("ABCD-1234"))

        // Rejected cases
        assertNull(QrCodeParser.parse("http://mize.place/sync/ABCD-1234"))
        assertNull(QrCodeParser.parse("https://evil.com/sync/ABCD-1234"))
        assertNull(QrCodeParser.parse("https://mize.place/recipe/rec-1"))
        assertNull(QrCodeParser.parse("https://evil@mize.place/sync/ABCD-1234"))
        assertNull(QrCodeParser.parse("https://mize.place:8443/sync/ABCD-1234"))
        assertNull(QrCodeParser.parse("https://mize.place/sync/../sync/ABCD-1234"))
        assertNull(QrCodeParser.parse("mize://recipe/ABCD-1234"))
        assertNull(QrCodeParser.parse("mize://sync/ABCD-1234/extra"))
        assertNull(QrCodeParser.parse("https://mize.place/sync/" + "A".repeat(2100)))
    }

    @Test
    fun deepLinkParserRejectsTraversalUserInfoCustomPortsAndOversizedUrls() {
        assertEquals(DeepLinkParser.Kind.DEEP_LINK, DeepLinkParser.classify("https://mize.place/sync/ABCD-1234"))
        assertEquals(DeepLinkParser.Kind.HANDOFF, DeepLinkParser.classify("mize://handoff"))

        val rejected = listOf(
            "https://mize.place/sync/../../etc/passwd",
            "https://mize.place/sync/%2e%2e/secret",
            "https://evil@mize.place/sync/ABCD-1234",
            "https://mize.place:8443/meals",
            "http://mize.place/meals",
            "https://mize.place/sync/",
            "mize://handoff/extra",
            "https://mize.place/recipe/" + "a".repeat(2100),
        )
        for (url in rejected) {
            assertEquals("Expected UNSUPPORTED for $url", DeepLinkParser.Kind.UNSUPPORTED, DeepLinkParser.classify(url))
        }
    }

    // =========================================================================
    // 3. BridgeJson JS Literal Escaping (#31-8)
    // =========================================================================

    @Test
    fun bridgeJsonEscapesLineSeparatorsAndAngleBrackets() {
        val raw = "hello\u2028world\u2029</script><img src=x>"
        val quoted = BridgeJson.quoteJsString(raw)
        assertFalse(quoted.contains('\u2028'))
        assertFalse(quoted.contains('\u2029'))
        assertFalse(quoted.contains('<'))
        assertTrue(quoted.contains("\\u2028"))
        assertTrue(quoted.contains("\\u2029"))
        assertTrue(quoted.contains("\\u003c"))

        val objLit = BridgeJson.toJsLiteral(JSONObject().put("text", raw))
        assertFalse(objLit.contains('\u2028'))
        assertFalse(objLit.contains('\u2029'))
        assertFalse(objLit.contains('<'))

        val arrLit = BridgeJson.toJsLiteral(JSONArray().put(raw))
        assertFalse(arrLit.contains('\u2028'))
        assertFalse(arrLit.contains('\u2029'))
        assertFalse(arrLit.contains('<'))
    }

    // =========================================================================
    // 4. FileShareService Sanitization & Validation (#31-13)
    // =========================================================================

    @Test
    fun fileShareServiceSanitizesBidiControlsLengthAndExtensions() {
        // BiDi RLO attack (e.g. "recipe\u202Egpj.exe") -> stripped & forced to .mizerecipe
        val bidi = FileShareService.sanitizeFilename("my\u202Erecipe\u0000name.apk")
        assertFalse(bidi.contains('\u202E'))
        assertFalse(bidi.contains('\u0000'))
        assertTrue(bidi.endsWith(".mizerecipe"))

        // Allowed extensions preserved
        assertEquals("cookbook.recipebook", FileShareService.sanitizeFilename("cookbook.recipebook"))
        assertEquals("export.json", FileShareService.sanitizeFilename("export.json"))
        assertEquals("focaccia.mizerecipe", FileShareService.sanitizeFilename("../../dir/focaccia.mizerecipe"))

        // Length cap <= 120 chars while preserving allowed extension
        val veryLong = FileShareService.sanitizeFilename("a".repeat(300) + ".recipebook")
        assertTrue("Length was ${veryLong.length}", veryLong.length <= FileShareService.MAX_FILENAME_LENGTH)
        assertTrue(veryLong.endsWith(".recipebook"))

        // MIME allowlist
        assertEquals("application/json", FileShareService.validateMimeType("application/json; charset=utf-8"))
        assertEquals("application/json", FileShareService.validateMimeType(""))
        try {
            FileShareService.validateMimeType("text/html")
            fail("Expected text/html to be rejected")
        } catch (e: NativeBridgeException) {
            assertEquals(NativeErrorCode.INVALID_PARAMS, e.errorCode)
        }
    }

    // =========================================================================
    // 5. SpaAssetsPathHandler Path Hardening, HandoffQueue Cap & ImageFileStore SHA-256 (#31-5, #31-9)
    // =========================================================================

    @Test
    fun spaAssetPathRejectsTraversalBackslashAndDotfiles() {
        assertEquals("", MainActivity.SpaAssetsPathHandler.sanitizeAssetPath("/"))
        assertEquals("assets/main.js", MainActivity.SpaAssetsPathHandler.sanitizeAssetPath("/assets/main.js"))
        assertNull(MainActivity.SpaAssetsPathHandler.sanitizeAssetPath("../secret"))
        assertNull(MainActivity.SpaAssetsPathHandler.sanitizeAssetPath("assets\\main.js"))
        assertNull(MainActivity.SpaAssetsPathHandler.sanitizeAssetPath("assets/%2e%2e/secret"))
        assertNull(MainActivity.SpaAssetsPathHandler.sanitizeAssetPath(".gitkeep"))
        assertNull(MainActivity.SpaAssetsPathHandler.sanitizeAssetPath("assets/.env"))
        assertNull(MainActivity.SpaAssetsPathHandler.sanitizeAssetPath("assets/foo\u0000bar.js"))
    }

    @Test
    fun handoffQueueEnforcesItemCountQuota() {
        val tempDir = Files.createTempDirectory("mize-handoff-quota-test").toFile()
        try {
            val queue = HandoffQueue(tempDir)
            for (i in 1..HandoffQueue.MAX_ITEMS) {
                queue.enqueue(JSONObject().put("kind", "text").put("text", "item-$i"))
            }
            try {
                queue.enqueue(JSONObject().put("kind", "text").put("text", "overflow"))
                fail("Expected HandoffCapacityException after MAX_ITEMS")
            } catch (_: HandoffQueue.HandoffCapacityException) {
                // Expected
            }
            assertEquals(HandoffQueue.MAX_ITEMS, queue.consumeAll().size)
        } finally {
            tempDir.deleteRecursively()
        }
    }

    @Test
    fun imageFileStoreVerifiesSha256RasterFormatAndImagesDirContainment() {
        val tempDir = Files.createTempDirectory("mize-image-store-test").toFile()
        try {
            val store = ImageFileStore(tempDir)
            val pngBytes = byteArrayOf(0x89.toByte(), 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, 0, 0, 0, 0)
            val realHash = ImageFileStore.sha256Hex(pngBytes)
            val wrongHash = "0".repeat(64)

            // Valid write succeeds
            val written = store.writeBytes(realHash, "image/png", pngBytes)
            assertEquals("images/$realHash.png", written.relativePath)

            // Mismatched hash rejected (prevents content-addressed hash poisoning)
            try {
                store.writeBytes(wrongHash, "image/png", pngBytes)
                fail("Expected SHA-256 mismatch to throw")
            } catch (e: NativeBridgeException) {
                assertEquals(NativeErrorCode.INVALID_PARAMS, e.errorCode)
            }

            // SVG rejected even with matching hash
            val svgBytes = "<svg></svg>".toByteArray()
            val svgHash = ImageFileStore.sha256Hex(svgBytes)
            try {
                store.writeBytes(svgHash, "image/svg+xml", svgBytes)
                fail("Expected SVG to be rejected")
            } catch (e: NativeBridgeException) {
                assertEquals(NativeErrorCode.INVALID_PARAMS, e.errorCode)
            }

            // Non-images path outside images/ (e.g. mize.sqlite at storageRoot) must not be readable
            Files.write(tempDir.toPath().resolve("mize.sqlite"), byteArrayOf(1, 2, 3))
            assertNull(store.readBase64("mize.sqlite"))
            assertNull(store.readBase64("images/../mize.sqlite"))
        } finally {
            tempDir.deleteRecursively()
        }
    }
}
