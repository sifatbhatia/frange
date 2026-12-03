import Foundation
import FrangeKit
#if os(iOS)
import UIKit
#elseif os(macOS)
import AppKit
#endif

/// Downloads `frange-media:` files through the bridge (`GET /api/media/<id>` with
/// the bearer token). Bytes stay in memory per id; temp files are written for
/// AVPlayer, QuickLook, share sheets and "open with the default app".
actor MediaStore {
    static let shared = MediaStore()

    private var pairing: Pairing?
    private var memory: [String: Data] = [:]
    private var inflight: [String: Task<Data, Error>] = [:]

    func configure(_ pairing: Pairing?) {
        self.pairing = pairing
        memory.removeAll()
    }

    func data(_ ref: MediaRef) async throws -> Data {
        if let cached = memory[ref.id] { return cached }
        if let task = inflight[ref.id] { return try await task.value }
        guard let pairing else { throw BridgeFailure.missing("pairing") }
        var request = URLRequest(url: pairing.baseURL.appendingPathComponent("api/media/\(ref.id)"), timeoutInterval: 120)
        request.setValue("Bearer \(pairing.token)", forHTTPHeaderField: "Authorization")
        let task = Task<Data, Error> {
            let (data, response) = try await URLSession.shared.data(for: request)
            guard let http = response as? HTTPURLResponse else { throw BridgeFailure.invalidResponse }
            guard http.statusCode == 200 else { throw BridgeFailure.badStatus(http.statusCode, nil) }
            return data
        }
        inflight[ref.id] = task
        defer { inflight[ref.id] = nil }
        let data = try await task.value
        memory[ref.id] = data
        return data
    }

    func file(_ ref: MediaRef) async throws -> URL {
        let data = try await data(ref)
        let directory = FileManager.default.temporaryDirectory.appendingPathComponent("frange-media", isDirectory: true)
        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
        let name = ref.name.replacingOccurrences(of: "/", with: "_").replacingOccurrences(of: "\\", with: "_")
        let url = directory.appendingPathComponent("\(ref.id)-\(name)")
        if (try? Data(contentsOf: url))?.count != data.count {
            try data.write(to: url, options: .atomic)
        }
        return url
    }
}

#if os(iOS)
typealias PlatformImage = UIImage
#elseif os(macOS)
typealias PlatformImage = NSImage
#endif

extension MediaStore {
    func image(_ ref: MediaRef) async throws -> PlatformImage? {
        #if os(iOS)
        return UIImage(data: try await data(ref))
        #elseif os(macOS)
        return NSImage(data: try await data(ref))
        #endif
    }
}
