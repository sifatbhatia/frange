import CoreGraphics
import Foundation
import ImageIO
import UniformTypeIdentifiers

/// Shrinks attached images before upload: the gateway accepts only
/// png/jpeg/gif/webp for vision, and full-resolution originals (HEIC,
/// 100+ MP JPEGs) are slow. GIFs and small PNG/WebP pass through untouched;
/// everything else that decodes is re-encoded at <= 2048 px on the long
/// edge as JPEG 0.85 (PNG when the image has alpha).
public enum ImagePrep {
    public static let maxEdge = 2048
    public static let keepMaxBytes = 1_536 * 1024
    public static let jpegQuality: CGFloat = 0.85

    public enum Plan: Sendable { case keep, transcode }

    /// Pure decision: keep the original bytes or transcode. size -1 = unknown.
    public static func plan(mime: String, name: String, width: Int, height: Int, bytes: Int) -> Plan {
        let lower = name.lowercased()
        if mime.caseInsensitiveCompare("image/gif") == .orderedSame || lower.hasSuffix(".gif") { return .keep }
        let pngWebp = mime.caseInsensitiveCompare("image/png") == .orderedSame ||
            mime.caseInsensitiveCompare("image/webp") == .orderedSame ||
            lower.hasSuffix(".png") || lower.hasSuffix(".webp")
        if pngWebp, (1...maxEdge).contains(width), (1...maxEdge).contains(height), bytes <= keepMaxBytes {
            return .keep
        }
        return .transcode
    }

    public static func outputName(_ name: String, png: Bool) -> String {
        let stem = (name as NSString).deletingPathExtension
        return (stem.isEmpty ? name : stem) + (png ? ".png" : ".jpg")
    }

    public static func outputMime(png: Bool) -> String { png ? "image/png" : "image/jpeg" }

    /// Header-only probe, no pixel decode.
    private static func size(of data: Data) -> (Int, Int) {
        guard let source = CGImageSourceCreateWithData(data as CFData, nil),
              let props = CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [CFString: Any],
              let width = props[kCGImagePropertyPixelWidth] as? Int,
              let height = props[kCGImagePropertyPixelHeight] as? Int else { return (-1, -1) }
        return (width, height)
    }

    /// Returns bytes ready for upload; falls back to the original bytes as
    /// `application/octet-stream` (a plain file part) when decoding fails.
    public static func prepare(name: String, mime: String, data: Data) -> (name: String, mime: String, data: Data) {
        let (width, height) = size(of: data)
        guard plan(mime: mime, name: name, width: width, height: height, bytes: data.count) == .transcode else {
            return (name, mime, data)
        }
        guard let source = CGImageSourceCreateWithData(data as CFData, nil),
              let image = CGImageSourceCreateThumbnailAtIndex(source, 0, ([
                  kCGImageSourceThumbnailMaxPixelSize: maxEdge,
                  kCGImageSourceCreateThumbnailFromImageAlways: true,
                  kCGImageSourceCreateThumbnailWithTransform: true,
              ] as [CFString: Any]) as CFDictionary) else {
            return (name, "application/octet-stream", data)
        }
        let alpha = image.alphaInfo
        let png = alpha == .first || alpha == .last || alpha == .premultipliedFirst || alpha == .premultipliedLast
        let out = NSMutableData()
        guard let dest = CGImageDestinationCreateWithData(
            out, (png ? UTType.png : UTType.jpeg).identifier as CFString, 1, nil
        ) else {
            return (name, "application/octet-stream", data)
        }
        let settings: [CFString: Any] = png ? [:] : [kCGImageDestinationLossyCompressionQuality: jpegQuality]
        let options = settings as CFDictionary
        CGImageDestinationAddImage(dest, image, options)
        guard CGImageDestinationFinalize(dest) else { return (name, "application/octet-stream", data) }
        return (outputName(name, png: png), outputMime(png: png), out as Data)
    }
}
