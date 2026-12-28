import AVFoundation
import Foundation

public enum AttachmentVideoPrep {
    public static func compact(name: String, data: Data) async throws -> Data? {
        guard #available(iOS 18, macOS 15, *) else { return nil }
        let ext = (name as NSString).pathExtension.lowercased()
        guard ["mp4", "mov"].contains(ext), data.count > 2 * 1024 * 1024 else { return nil }
        let files = FileManager.default
        let parent = files.temporaryDirectory.appendingPathComponent(UUID().uuidString, isDirectory: true)
        try files.createDirectory(at: parent, withIntermediateDirectories: false)
        defer { try? files.removeItem(at: parent) }
        let source = parent.appendingPathComponent("source." + ext)
        try data.write(to: source)
        let asset = AVURLAsset(url: source)
        let tracks = try await asset.loadTracks(withMediaType: .video)
        let audios = try await asset.loadTracks(withMediaType: .audio)
        guard tracks.count == 1, audios.count <= 1, let track = tracks.first else { return nil }
        let fps = try await track.load(.nominalFrameRate)
        let size = try await track.load(.naturalSize)
        let duration = try await asset.load(.duration).seconds
        let formats = try await track.load(.formatDescriptions)
        guard fps > 0, fps <= 60, max(abs(size.width), abs(size.height)) > 1920,
              duration.isFinite, duration > 0, Double(data.count) * 8 / duration >= 5_000_000,
              !formats.isEmpty, formats.allSatisfy({ CMFormatDescriptionGetMediaSubType($0) == kCMVideoCodecType_H264 }),
              let session = AVAssetExportSession(asset: asset, presetName: AVAssetExportPreset1920x1080)
        else { return nil }
        try Task.checkCancellation()
        let output = parent.appendingPathComponent("prepared.mp4")
        try await session.export(to: output, as: .mp4)
        let attributes = try files.attributesOfItem(atPath: output.path)
        guard let size = attributes[.size] as? NSNumber, size.intValue > 0,
              size.intValue < data.count * 4 / 5 else { return nil }
        let convertedDuration = try await AVURLAsset(url: output).load(.duration).seconds
        guard abs(duration - convertedDuration) <= 0.12 else { return nil }
        try Task.checkCancellation()
        return try Data(contentsOf: output)
    }
}
