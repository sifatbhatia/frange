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
    public var isVideo: Bool { mime.hasPrefix("video/") }

    /// Extension fallback for historical media links written before the bridge
    /// started including `t=`, and for senders that only know octet-stream.
    private static let mimeTypesByExtension: [String: String] = [
        "png": "image/png",
        "jpg": "image/jpeg",
        "jpeg": "image/jpeg",
        "gif": "image/gif",
        "webp": "image/webp",
        "heic": "image/heic",
        "heif": "image/heif",
        "avif": "image/avif",
        "mp3": "audio/mpeg",
        "wav": "audio/wav",
        "m4a": "audio/mp4",
        "ogg": "audio/ogg",
        "opus": "audio/opus",
        "flac": "audio/flac",
        "mp4": "video/mp4",
        "mov": "video/quicktime",
        "webm": "video/webm",
        "mkv": "video/x-matroska",
        "pdf": "application/pdf",
        "doc": "application/msword",
        "docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        "xls": "application/vnd.ms-excel",
        "xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "ppt": "application/vnd.ms-powerpoint",
        "pptx": "application/vnd.openxmlformats-officedocument.presentationml.presentation",
        "odt": "application/vnd.oasis.opendocument.text",
        "ods": "application/vnd.oasis.opendocument.spreadsheet",
        "odp": "application/vnd.oasis.opendocument.presentation",
        "rtf": "application/rtf",
        "csv": "text/csv",
        "zip": "application/zip",
    ]

    public static func inferredMimeType(forFilename filename: String) -> String? {
        let ext = (filename as NSString).pathExtension.lowercased()
        return mimeTypesByExtension[ext]
    }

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
        let name = params["n"].flatMap { $0.isEmpty ? nil : $0 } ?? id
        let explicitMime = params["t"].flatMap { $0.isEmpty ? nil : $0 }
        let inferredMime = inferredMimeType(forFilename: name) ?? "application/octet-stream"
        let mime: String
        if let explicitMime, explicitMime.lowercased() != "application/octet-stream" {
            mime = explicitMime
        } else {
            mime = inferredMime
        }
        return MediaRef(
            id: id,
            name: name,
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
