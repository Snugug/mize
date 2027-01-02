import Darwin
import Foundation

/// Resolves hostnames via `getaddrinfo` and blocks requests targeting loopback,
/// private LAN (RFC 1918), CGNAT, link-local / metadata, IPv6 ULA, multicast,
/// unspecified, IPv4-mapped IPv6 (`::ffff:0:0/96`), `localhost`, and `.local` hosts.
enum SSRFGuard {
    /// Validates that `url` uses `http`/`https`, has a non-local hostname, and that
    /// EVERY resolved IP address is globally routable (non-private, non-loopback, non-link-local).
    static func validateURL(_ url: URL) async throws {
        guard let scheme = url.scheme?.lowercased(),
              (scheme == "http" || scheme == "https"),
              let rawHost = url.host,
              !rawHost.isEmpty else {
            throw BridgeError.invalidParams("URL must be a valid http:// or https:// address")
        }

        let host = normalizeHost(rawHost)
        guard !host.isEmpty, !isBlockedHostname(host) else {
            throw BridgeError.netFailed("Blocked access to local or restricted host")
        }

        try await withCheckedThrowingContinuation { (continuation: CheckedContinuation<Void, Error>) in
            DispatchQueue.global(qos: .userInitiated).async {
                do {
                    try resolveAndValidateHostSync(host)
                    continuation.resume()
                } catch {
                    continuation.resume(throwing: error)
                }
            }
        }
    }

    /// Synchronous hostname normalization and pre-DNS checks.
    static func normalizeHost(_ rawHost: String) -> String {
        var host = rawHost.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        if host.hasPrefix("[") && host.hasSuffix("]") && host.count >= 2 {
            host = String(host.dropFirst().dropLast())
        }
        // Strip IPv6 zone identifier if present (e.g. fe80::1%en0)
        if let pctIndex = host.firstIndex(of: "%") {
            host = String(host[..<pctIndex])
        }
        while host.hasSuffix(".") {
            host.removeLast()
        }
        return host
    }

    static func isBlockedHostname(_ host: String) -> Bool {
        if host.isEmpty {
            return true
        }
        if host == "localhost" || host.hasSuffix(".localhost") {
            return true
        }
        if host == "local" || host.hasSuffix(".local") {
            return true
        }
        return false
    }

    private static func resolveAndValidateHostSync(_ host: String) throws {
        var hints = addrinfo()
        hints.ai_family = AF_UNSPEC
        hints.ai_socktype = SOCK_STREAM

        var res: UnsafeMutablePointer<addrinfo>?
        let status = getaddrinfo(host, nil, &hints, &res)
        guard status == 0, let firstAddr = res else {
            throw BridgeError.netFailed("Unable to resolve hostname")
        }
        defer { freeaddrinfo(firstAddr) }

        var resolvedCount = 0
        var cursor: UnsafeMutablePointer<addrinfo>? = firstAddr

        while let info = cursor {
            defer { cursor = info.pointee.ai_next }
            guard let sa = info.pointee.ai_addr else { continue }

            switch info.pointee.ai_family {
            case AF_INET:
                let sin = sa.withMemoryRebound(to: sockaddr_in.self, capacity: 1) { $0.pointee }
                let ip = UInt32(bigEndian: sin.sin_addr.s_addr)
                resolvedCount += 1
                if isBlockedIPv4(ip) {
                    throw BridgeError.netFailed("Blocked access to private or local network address")
                }

            case AF_INET6:
                let sin6 = sa.withMemoryRebound(to: sockaddr_in6.self, capacity: 1) { $0.pointee }
                let bytes = withUnsafeBytes(of: sin6.sin6_addr) { Array($0) }
                guard bytes.count == 16 else { continue }
                resolvedCount += 1
                if isBlockedIPv6(bytes) {
                    throw BridgeError.netFailed("Blocked access to private or local network address")
                }

            default:
                continue
            }
        }

        guard resolvedCount > 0 else {
            throw BridgeError.netFailed("Hostname resolved to no supported IP addresses")
        }
    }

    /// Evaluates an IPv4 address in host byte order (`a << 24 | b << 16 | c << 8 | d`).
    static func isBlockedIPv4(_ ip: UInt32) -> Bool {
        let a = (ip >> 24) & 0xFF
        let b = (ip >> 16) & 0xFF
        let c = (ip >> 8) & 0xFF

        // 0.0.0.0/8 — Unspecified / "this network"
        if a == 0 { return true }
        // 10.0.0.0/8 — RFC 1918 private
        if a == 10 { return true }
        // 100.64.0.0/10 — CGNAT (RFC 6598)
        if a == 100 && (b & 0xC0) == 64 { return true }
        // 127.0.0.0/8 — Loopback
        if a == 127 { return true }
        // 169.254.0.0/16 — Link-local / cloud metadata
        if a == 169 && b == 254 { return true }
        // 172.16.0.0/12 — RFC 1918 private
        if a == 172 && (b & 0xF0) == 16 { return true }
        // 192.0.0.0/24 — IETF protocol assignments
        if a == 192 && b == 0 && c == 0 { return true }
        // 192.168.0.0/16 — RFC 1918 private
        if a == 192 && b == 168 { return true }
        // 198.18.0.0/15 — Benchmarking
        if a == 198 && (b & 0xFE) == 18 { return true }
        // 224.0.0.0/4 (Multicast) and 240.0.0.0/4 (Reserved / Broadcast 255.255.255.255)
        if a >= 224 { return true }

        return false
    }

    /// Evaluates a 16-byte IPv6 address in network byte order.
    static func isBlockedIPv6(_ bytes: [UInt8]) -> Bool {
        guard bytes.count == 16 else { return true }

        // :: (unspecified) and ::1 (loopback) and ::/96 (deprecated IPv4-compatible)
        if bytes[0..<12].allSatisfy({ $0 == 0 }) {
            return true
        }

        // ::ffff:0:0/96 — IPv4-mapped IPv6 (blocked unconditionally)
        if bytes[0..<10].allSatisfy({ $0 == 0 }) && bytes[10] == 0xFF && bytes[11] == 0xFF {
            return true
        }

        // 64:ff9b::/96 — NAT64 well-known prefix: validate embedded IPv4 address
        if bytes[0] == 0x00 && bytes[1] == 0x64 && bytes[2] == 0xFF && bytes[3] == 0x9B &&
           bytes[4..<12].allSatisfy({ $0 == 0 }) {
            let embeddedIPv4 =
                (UInt32(bytes[12]) << 24) |
                (UInt32(bytes[13]) << 16) |
                (UInt32(bytes[14]) << 8) |
                UInt32(bytes[15])
            return isBlockedIPv4(embeddedIPv4)
        }

        // fc00::/7 — Unique Local Address (ULA)
        if (bytes[0] & 0xFE) == 0xFC {
            return true
        }

        // fe80::/10 — Link-local
        if bytes[0] == 0xFE && (bytes[1] & 0xC0) == 0x80 {
            return true
        }

        // fec0::/10 — Deprecated site-local
        if bytes[0] == 0xFE && (bytes[1] & 0xC0) == 0xC0 {
            return true
        }

        // ff00::/8 — Multicast
        if bytes[0] == 0xFF {
            return true
        }

        return false
    }
}
