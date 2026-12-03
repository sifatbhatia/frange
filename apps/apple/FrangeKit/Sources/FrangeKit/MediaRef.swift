import Foundation

/// A `frange-media:<id>?n=<name>&t=<mime>&s=<bytes>` link — what the bridge emits
/// in place of a deliverable `MEDIA:<path>` tag. Pure value: parsing and labels
/// are unit-testable without a bridge.
public struct MediaRef: Equatable, Sendable {
    public let id: String
    public let name: String
    public let mime: String
    public let size: Int

    public var isImage: Bool { mime.hasPrefix("image/") }
    public var isAudio: Bool { mime.hasPrefix("audio/") }

    public init(id: String, name: String, mime: String, size: Int) {
        self.id = id
        self.name = name
        self.mime = mime
        self.size = size
    }

    /// Whole-line media tag: `![n](frange-media:id?…)` (embed) or `[n](…)` (link).
    private static let tagLine = try! NSRegularExpression(
        pattern: #"^(!)?\[([^\]]*)\]\((frange-media:[^)\s]+)\)\s*$"#)

    /// A line that is exactly one frange-media tag → (name, ref, embed).
    public static func tag(_ line: String) -> (name: String, ref: MediaRef, embed: Bool)? {
        let text = line.trimmingCharacters(in: .whitespaces)
        guard let match = tagLine.firstMatch(in: text, range: NSRange(text.startIndex..., in: text)),
              let urlRange = Range(match.range(at: 3), in: text),
              let ref = parse(String(text[urlRange]))
        else { return nil }
        let name = Range(match.range(at: 2), in: text).map { String(text[$0]) } ?? ""
        return (name.isEmpty ? ref.name : name, ref, match.range(at: 1).location != NSNotFound)
    }

    public static func parse(_ url: String) -> MediaRef? {
        guard url.hasPrefix("frange-media:") else { return nil }
        let rest = url.dropFirst("frange-media:".count)
        let id = String(rest.prefix { $0 != "?" })
        guard !id.isEmpty else { return nil }
        var params: [String: String] = [:]
        if let q = rest.firstIndex(of: "?") {
            for part in rest[rest.index(after: q)...].split(separator: "&") {
                guard let eq = part.firstIndex(of: "="), eq > part.startIndex else { continue }
                params[String(part[part.startIndex..<eq])] = decode(String(part[part.index(after: eq)...]))
            }
        }
        let mime = params["t"].flatMap { $0.isEmpty ? nil : $0 } ?? "application/octet-stream"
        return MediaRef(
            id: id,
            name: params["n"].flatMap { $0.isEmpty ? nil : $0 } ?? id,
            mime: mime,
            size: params["s"].flatMap { Int($0) } ?? -1)
    }

    private static func decode(_ s: String) -> String {
        s.replacingOccurrences(of: "+", with: " ").removingPercentEncoding ?? s
    }

    public static func formatBytes(_ bytes: Int) -> String {
        switch bytes {
        case ..<0: return ""
        case ..<1024: return "\(bytes) B"
        case ..<(1024 * 1024): return String(format: "%.1f KB", Double(bytes) / 1024)
        default: return String(format: "%.1f MB", Double(bytes) / (1024 * 1024))
        }
    }
}
