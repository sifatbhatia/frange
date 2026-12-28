import Foundation

@objc final class FrangeMediaPreparation: NSObject {
    @objc(prepareData:name:mime:completion:)
    static func prepare(_ data: Data, name: String, mime: String,
                        completion: @escaping (Data, String, String) -> Void) {
        Task.detached(priority: .userInitiated) {
            if mime.hasPrefix("image/") {
                let prepared = ImagePrep.prepare(name: name, mime: mime, data: data)
                if prepared.data.count < data.count * 4 / 5 || prepared.mime == "application/octet-stream" {
                    completion(prepared.data, prepared.name, prepared.mime)
                    return
                }
            } else if let prepared = try? await AttachmentVideoPrep.compact(name: name, data: data) {
                completion(prepared, (name as NSString).deletingPathExtension + ".mp4", "video/mp4")
                return
            }
            completion(data, name, mime)
        }
    }
}
