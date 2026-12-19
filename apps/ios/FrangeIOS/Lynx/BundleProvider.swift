import Foundation

/// Loads the UI bundle. Two sources, chosen by build configuration:
///
/// - Release: `main.lynx.bundle`, copied into the app bundle's resources by the build phase.
/// - Debug: the Rspeedy dev server, so editing the UI does not need a rebuild of the app shell.
///
/// The dev URL is deliberately a constant rather than a setting: it is a development affordance,
/// and a phone that can reach a LAN address is the normal case for this app anyway.
final class BundleProvider: NSObject, LynxTemplateProvider {
    /// Set to nil to load the bundled copy in Debug too.
    private static let devServer = URL(string: "http://localhost:3000/main.lynx.bundle")

    func loadTemplate(withUrl url: String!, onComplete callback: LynxTemplateLoadBlock!) {
        #if DEBUG
        if let devServer = Self.devServer {
            let request = URLRequest(url: devServer, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 3)
            URLSession.shared.dataTask(with: request) { data, response, error in
                if let http = response as? HTTPURLResponse, (200..<300).contains(http.statusCode),
                   let data, !data.isEmpty, error == nil, http.mimeType != "text/html" {
                    callback(data, nil)
                } else if let bundled = Self.bundled(named: url) {
                    // Falling back beats a blank screen when the dev server is not running.
                    // The fallback is a complete load, so it must not carry the dev error.
                    callback(bundled, nil)
                } else {
                    callback(nil, error ?? URLError(.badServerResponse))
                }
            }.resume()
            return
        }
        #endif
        guard let data = Self.bundled(named: url) else {
            callback(nil, URLError(.fileDoesNotExist))
            return
        }
        callback(data, nil)
    }

    private static func bundled(named url: String) -> Data? {
        guard let path = Bundle.main.path(forResource: url, ofType: "bundle") else { return nil }
        guard let data = try? Data(contentsOf: URL(fileURLWithPath: path), options: .mappedIfSafe),
              !data.isEmpty else { return nil }
        return data
    }
}