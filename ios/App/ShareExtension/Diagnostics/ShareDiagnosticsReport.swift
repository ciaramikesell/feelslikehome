// Founder phone test: metadata-only description of what a share delivered.
// See docs/property-intelligence/share-once-phone-test.md.
//
// Compiled only when BOTH `DEBUG` and `FLH_SHARE_DIAGNOSTICS` are set, which is
// only in the Debug configuration with the local switch turned on. Release
// builds compile this file to nothing.
//
// Privacy rules (enforced by construction, pinned by tests):
//   - URLs: scheme, host (http/https only), counts. Never the path, query or fragment.
//   - Text: character, line and URL counts, and the hosts of URLs inside it. Never the text.
//   - Images: type, representation, pixel size and byte size. Never the pixels.
//   - Nothing is logged, stored, uploaded or remembered.

#if DEBUG && FLH_SHARE_DIAGNOSTICS
import Foundation

public enum ShareDiagnosticsPayload: Equatable {
    case url(scheme: String, host: String?, pathSegments: Int, hasQuery: Bool, hasFragment: Bool)
    case text(characters: Int, lines: Int, urlHosts: [String], otherURLs: Int)
    case image(representation: String, width: Int?, height: Int?, bytes: Int?)
    case unreadable(typeIdentifier: String)
}

public struct ShareDiagnosticsAttachment: Equatable {
    public var typeIdentifiers: [String]
    public var payloads: [ShareDiagnosticsPayload]

    public init(typeIdentifiers: [String], payloads: [ShareDiagnosticsPayload]) {
        self.typeIdentifiers = typeIdentifiers
        self.payloads = payloads
    }
}

public struct ShareDiagnosticsItem: Equatable {
    public var titleCharacters: Int?
    public var contentTextCharacters: Int?
    public var attachments: [ShareDiagnosticsAttachment]

    public init(titleCharacters: Int?, contentTextCharacters: Int?, attachments: [ShareDiagnosticsAttachment]) {
        self.titleCharacters = titleCharacters
        self.contentTextCharacters = contentTextCharacters
        self.attachments = attachments
    }
}

public enum ShareDiagnosticsReport {
    public static let version = 1

    static func webHost(_ url: URL) -> String? {
        guard let scheme = url.scheme?.lowercased(), scheme == "http" || scheme == "https",
              let host = url.host?.lowercased(), !host.isEmpty else { return nil }
        return host
    }

    /// Scheme and host only (host only for http/https). Never the path, query or fragment.
    public static func describeURL(_ url: URL) -> ShareDiagnosticsPayload {
        let scheme = url.scheme?.lowercased() ?? "none"
        let isWeb = scheme == "http" || scheme == "https"
        let segments = isWeb ? url.pathComponents.filter { $0 != "/" }.count : 0
        let components = URLComponents(url: url, resolvingAgainstBaseURL: false)
        return .url(
            scheme: scheme,
            host: webHost(url),
            pathSegments: segments,
            hasQuery: isWeb && components?.query != nil,
            hasFragment: isWeb && components?.fragment != nil
        )
    }

    /// Counts and URL hosts only. Never the text itself.
    public static func describeText(_ text: String) -> ShareDiagnosticsPayload {
        let lines = text.components(separatedBy: .newlines).filter { !$0.trimmingCharacters(in: .whitespaces).isEmpty }.count
        let edge = CharacterSet(charactersIn: "<>[]{}()\"'.,;!")
        var hosts = Set<String>()
        var otherURLs = 0
        for token in text.components(separatedBy: .whitespacesAndNewlines) {
            let trimmed = token.trimmingCharacters(in: edge)
            guard trimmed.contains(":"), let url = URL(string: trimmed), url.scheme != nil else { continue }
            if let host = webHost(url) { hosts.insert(host) } else { otherURLs += 1 }
        }
        return .text(characters: text.count, lines: lines, urlHosts: hosts.sorted(), otherURLs: otherURLs)
    }

    static func line(for payload: ShareDiagnosticsPayload) -> String {
        switch payload {
        case let .url(scheme, host, segments, query, fragment):
            let hostText = host.map { "host \($0)" } ?? "no web host"
            return "url · \(scheme) · \(hostText) · \(segments) path segments · query: \(query ? "yes" : "no") · fragment: \(fragment ? "yes" : "no")"
        case let .text(characters, lines, hosts, other):
            let hostText = hosts.isEmpty ? "none" : hosts.joined(separator: ", ")
            return "text · \(characters) chars · \(lines) lines · web URL hosts inside: \(hostText) · other links: \(other)"
        case let .image(representation, width, height, bytes):
            let size = (width != nil && height != nil) ? "\(width!)×\(height!)" : "size unknown"
            let byteText = bytes.map { String(format: "%.1f MB", Double($0) / 1_048_576) } ?? "bytes unknown"
            return "image · \(representation) · \(size) · \(byteText)"
        case let .unreadable(type):
            return "could not read \(type) (metadata only; nothing retried)"
        }
    }

    public static func render(items: [ShareDiagnosticsItem], osVersion: String, deviceModel: String, date: Date) -> String {
        let formatter = DateFormatter()
        formatter.locale = Locale(identifier: "en_US_POSIX")
        formatter.timeZone = TimeZone(identifier: "UTC")
        formatter.dateFormat = "yyyy-MM-dd HH:mm"
        let attachmentCount = items.reduce(0) { $0 + $1.attachments.count }
        var out = ["FLH share diagnostics v\(version) · \(formatter.string(from: date)) UTC · iOS \(osVersion) · \(deviceModel)",
                   "items: \(items.count) · attachments: \(attachmentCount)"]
        var number = 0
        for (index, item) in items.enumerated() {
            let title = item.titleCharacters.map { "\($0) chars" } ?? "none"
            let content = item.contentTextCharacters.map { "\($0) chars" } ?? "none"
            out.append("item \(index + 1) · title: \(title) · message text: \(content)")
            for attachment in item.attachments {
                number += 1
                out.append("  #\(number) types: \(attachment.typeIdentifiers.joined(separator: ", "))")
                for payload in attachment.payloads { out.append("     \(line(for: payload))") }
            }
        }
        out.append("Metadata only: no listing text, full links, images or personal details.")
        return out.joined(separator: "\n")
    }
}
#endif
