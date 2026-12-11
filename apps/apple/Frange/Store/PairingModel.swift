import Foundation
import FrangeKit
import Observation
import Security

@MainActor @Observable
final class PairingModel {
    var host = UserDefaults.standard.string(forKey: "bridgeHost") ?? ""
    var token = ""
    var link = ""
    var error: String?
    private(set) var busy = false
    private(set) var connection: UUID?

    private(set) var client: BridgeClient?

    init() {
        if let address = Pairing.normalizeBaseURL(host), let saved = TokenStore.load(), !saved.isEmpty {
            setBridge(Pairing(baseURL: address, token: saved))
        }
    }

    func applyLink(_ text: String) {
        guard let parsed = Pairing.parse(text) else {
            error = "This pairing link is missing a valid bridge address or token."
            return
        }
        host = parsed.baseURL.absoluteString
        token = parsed.token
        link = ""
        error = nil
    }

    func connect() async {
        guard !busy else { return }
        guard let address = Pairing.normalizeBaseURL(host) else { error = "Enter a valid bridge address."; return }
        let secret = token.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !secret.isEmpty else { error = "Enter the bridge token."; return }
        busy = true
        error = nil
        defer { busy = false }
        let pairing = Pairing(baseURL: address, token: secret)
        let testClient = BridgeClient(pairing: pairing)
        do {
            _ = try await testClient.health()
            _ = try await testClient.bots()
            try Task.checkCancellation()
            try TokenStore.save(secret)
            host = address.absoluteString
            UserDefaults.standard.set(host, forKey: "bridgeHost")
            token = ""
            setBridge(pairing)
        } catch is CancellationError {
        } catch { self.error = BridgeFailure.friendly(error, host: host) }
    }

    /// Verify the replacement before changing either the saved address or token.
    func changeAddress(_ input: String, token replacement: String) async throws {
        guard let address = Pairing.normalizeBaseURL(input) else {
            throw BridgeFailure.failed("Enter a valid bridge address.")
        }
        guard let current = client, let connectionID = connection else {
            throw BridgeFailure.failed("The current pairing is no longer available.")
        }
        let supplied = replacement.trimmingCharacters(in: .whitespacesAndNewlines)
        let secret = supplied.isEmpty ? current.pairing.token : supplied
        let next = Pairing(baseURL: address, token: secret)
        // The test client has no unauthorized callback, so a failed candidate never
        // clears the existing pairing or signs the user out.
        let candidate = BridgeClient(pairing: next)
        let health = try await candidate.health()
        guard health.ok == true else { throw BridgeFailure.invalidResponse }
        _ = try await candidate.bots()
        try Task.checkCancellation()
        guard connection == connectionID else {
            throw BridgeFailure.failed("The connection changed while verifying. Try again.")
        }
        if !supplied.isEmpty { try TokenStore.save(secret) }
        host = address.absoluteString
        UserDefaults.standard.set(host, forKey: "bridgeHost")
        setBridge(next)
    }

    func disconnect() {
        TokenStore.clear()
        client = nil
        connection = nil
        token = ""
        error = nil
        Task { await MediaStore.shared.configure(nil) }
    }

    private func setBridge(_ pairing: Pairing) {
        let id = UUID()
        client = BridgeClient(pairing: pairing, unauthorized: { [weak self] in
            guard let self, self.connection == id else { return }
            self.disconnect()
            self.error = BridgeFailure.unauthorized.localizedDescription
        })
        connection = id
        Task { await MediaStore.shared.configure(pairing) }
    }
}

private enum TokenStore {
    static let query: [String: String] = [
        kSecClass as String: kSecClassGenericPassword as String,
        kSecAttrService as String: "app.frange.bridge",
        kSecAttrAccount as String: "token"
    ]

    private static func keychainQuery() -> [String: Any] {
        var result: [String: Any] = query
        result[kSecUseDataProtectionKeychain as String] = true
        return result
    }

    private static func fallbackURL() throws -> URL {
        try FileManager.default.url(for: .applicationSupportDirectory, in: .userDomainMask, appropriateFor: nil, create: true)
            .appendingPathComponent("app.frange.bridge", isDirectory: true)
            .appendingPathComponent("token")
    }

    static func load() -> String? {
        func read(_ fields: [String: Any]) -> (OSStatus, String?) {
            var fields = fields
            fields[kSecReturnData as String] = true
            fields[kSecMatchLimit as String] = kSecMatchLimitOne
            var result: CFTypeRef?
            let status = SecItemCopyMatching(fields as CFDictionary, &result)
            return (status, (result as? Data).flatMap { String(data: $0, encoding: .utf8) })
        }

        let (status, token) = read(keychainQuery())
        guard status != errSecSuccess else { return token }
        if status == errSecItemNotFound || status == errSecMissingEntitlement {
            if let url = try? fallbackURL(), let saved = try? String(contentsOf: url, encoding: .utf8) { return saved }
            #if os(macOS)
            if status == errSecItemNotFound { return read(query).1 }
            #endif
        }
        return nil
    }

    static func save(_ token: String) throws {
        let query = keychainQuery()
        let data = Data(token.utf8)
        var status = SecItemUpdate(query as CFDictionary, [kSecValueData as String: data] as CFDictionary)
        if status == errSecItemNotFound {
            var item = query
            item[kSecValueData as String] = data
            item[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlock
            status = SecItemAdd(item as CFDictionary, nil)
        }

        switch status {
        case errSecSuccess:
            if let url = try? fallbackURL() { try? FileManager.default.removeItem(at: url) }
        case errSecMissingEntitlement:
            let url = try fallbackURL()
            var folder = url.deletingLastPathComponent()
            try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true, attributes: [.posixPermissions: 0o700])
            var attributes = URLResourceValues()
            attributes.isExcludedFromBackup = true
            try folder.setResourceValues(attributes)
            #if os(iOS)
            try data.write(to: url, options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
            #else
            try data.write(to: url, options: .atomic)
            #endif
            try FileManager.default.setAttributes([.posixPermissions: 0o600], ofItemAtPath: url.path)
        default:
            throw KeychainFailure(status: status)
        }
    }

    static func clear() {
        SecItemDelete(keychainQuery() as CFDictionary)
        #if os(macOS)
        SecItemDelete(query as CFDictionary)
        #endif
        if let url = try? fallbackURL() { try? FileManager.default.removeItem(at: url) }
    }

    private struct KeychainFailure: LocalizedError {
        let status: OSStatus
        var errorDescription: String? { "Couldn’t save the bridge token (Keychain error \(status))." }
    }
}
