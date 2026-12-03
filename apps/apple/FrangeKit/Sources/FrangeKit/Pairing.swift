import Foundation

public struct Pairing: Equatable, Sendable {
    public let baseURL: URL
    public let token: String

    public init(baseURL: URL, token: String) {
        self.baseURL = baseURL
        self.token = token
    }

    public static func normalizeBaseURL(_ input: String) -> URL? {
        let input = input.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !input.isEmpty,
              let parts = URLComponents(string: input.contains("://") ? input : "http://" + input),
              let scheme = parts.scheme?.lowercased(), scheme == "http" || scheme == "https",
              let host = parts.host, !host.isEmpty, parts.user == nil, parts.password == nil,
              parts.port.map({ (1...65535).contains($0) }) ?? true
        else { return nil }

        var origin = URLComponents()
        origin.scheme = scheme
        origin.host = host
        origin.port = parts.port ?? 8787
        return origin.url
    }

    public static func parse(_ text: String) -> Pairing? {
        let text = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard let parts = URLComponents(string: text), let scheme = parts.scheme?.lowercased() else { return nil }
        if scheme == "hermescompanion" || scheme == "hc" {
            guard parts.host == "pair",
                  let host = parts.queryItems?.first(where: { $0.name == "host" })?.value,
                  let baseURL = normalizeBaseURL(host),
                  let token = parts.queryItems?.first(where: { $0.name == "token" })?.value, !token.isEmpty
            else { return nil }
            return Pairing(baseURL: baseURL, token: token)
        }

        guard (scheme == "http" || scheme == "https"),
              let fragment = parts.percentEncodedFragment, fragment.hasPrefix("pair="),
              let token = fragment.dropFirst(5).removingPercentEncoding, !token.isEmpty,
              let baseURL = normalizeBaseURL(text)
        else { return nil }
        return Pairing(baseURL: baseURL, token: token)
    }
}
