import Foundation
import FrangeKit
import Observation

@MainActor @Observable
final class BotDetailModel {
    let profile: String
    let title: String
    private let canonicalId: String?
    private let client: BridgeClient
    private let presenceService: BotPresenceService
    private var cronMutationProfile: String?
    private var loadedFallbacks: [JSONValue]?
    private var loadedFallbackProvider = ""
    private var loadedFallbackModel = ""
    private var configLoaded = false

    var presence: BotPresenceState
    private(set) var description = ""
    private(set) var modelText = "loading…"
    private(set) var soul = ""
    private(set) var skills: [BotSkillEntry] = []
    private(set) var toolsets: [BotToolsetEntry] = []
    private(set) var mcpServers: [BotMcpServerEntry] = []
    private(set) var cronJobs: [BotCronJob] = []
    private(set) var cronNote = "Loading cron jobs…"
    private(set) var error: String?
    private(set) var loading = false
    var editProvider = ""
    var editModel = ""
    var editFallbackProvider = ""
    var editFallbackModel = ""
    var editSoul = ""
    var editSeatable = true
    private(set) var savingConfig = false
    private(set) var configStatus: String?
    var newBotName = ""
    var newBotProvider = "nvidia"
    var newBotModel = "nvidia/nemotron-3.5-lightning-30b-a3b"
    var newBotFallbackProvider = "openai-codex"
    var newBotFallbackModel = "gpt-6-luna"
    var newBotSoul = ""
    var newBotSeatable = true
    private(set) var creatingBot = false
    private(set) var createStatus: String?

    init(
        client: BridgeClient,
        profile: String,
        title: String,
        canonicalId: String?,
        initialPresence: BotPresenceState = .unknown
    ) {
        self.client = client
        self.presenceService = BotPresenceService(client: client)
        self.profile = profile
        self.title = title
        self.canonicalId = canonicalId
        self.presence = initialPresence
    }

    func load(refreshPresence: Bool = true) async {
        loading = true
        error = nil
        async let profileTask: Void = loadProfile()
        async let configTask: Void = loadConfig()
        async let cronTask: Void = loadCron()
        if refreshPresence {
            let p = await presenceService.readOne(BotPresenceTarget(profile: profile, canonicalId: canonicalId))
            presence = p
        }
        await profileTask
        await configTask
        await cronTask
        loading = false
    }

    private func loadConfig() async {
        do {
            let cfg = try await client.botConfig(profile: profile)
            if case .object(let map) = cfg {
                editProvider = map["provider"]?.string ?? ""
                editModel = map["model"]?.string ?? ""
                editSoul = map["soul"]?.string ?? soul
                editSeatable = map["seatable"]?.bool ?? true
                let fbs = map["fallbackProviders"]?.array ?? []
                loadedFallbacks = fbs
                if case .object(let first) = fbs.first {
                    editFallbackProvider = first["provider"]?.string ?? ""
                    editFallbackModel = first["model"]?.string ?? ""
                } else {
                    editFallbackProvider = ""
                    editFallbackModel = ""
                }
                loadedFallbackProvider = editFallbackProvider
                loadedFallbackModel = editFallbackModel
                configLoaded = true
            }
        } catch let err {
            configLoaded = false
            error = "Couldn’t load bot settings — \(BridgeFailure.friendly(err, host: client.host))"
        }
    }

    func saveConfig() async {
        guard !savingConfig, configLoaded else { return }
        savingConfig = true
        configStatus = nil
        error = nil
        defer { savingConfig = false }
        do {
            var body: [String: JSONValue] = [
                "profile": .string(profile),
                "soul": .string(editSoul),
                "provider": .string(editProvider.trimmingCharacters(in: .whitespacesAndNewlines)),
                "model": .string(editModel.trimmingCharacters(in: .whitespacesAndNewlines)),
                "seatable": .bool(editSeatable),
            ]
            if let fallbacks = fallbacksForSave() { body["fallbackProviders"] = .array(fallbacks) }
            _ = try await client.saveBotConfig(body)
            soul = editSoul
            configStatus = "Saved persona, model & fallback."
            await loadProfile()
        } catch let err {
            error = "Couldn’t save bot config — \(BridgeFailure.friendly(err, host: client.host))"
        }
    }

    func createBot() async {
        let cleanName = newBotName.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        guard !creatingBot, !cleanName.isEmpty else { return }
        creatingBot = true
        createStatus = nil
        error = nil
        defer { creatingBot = false }
        do {
            var fbs: [JSONValue] = []
            let fp = newBotFallbackProvider.trimmingCharacters(in: .whitespacesAndNewlines)
            let fm = newBotFallbackModel.trimmingCharacters(in: .whitespacesAndNewlines)
            if !fp.isEmpty && !fm.isEmpty {
                fbs.append(.object(["provider": .string(fp), "model": .string(fm)]))
            }
            let body: [String: JSONValue] = [
                "name": .string(cleanName),
                "provider": .string(newBotProvider.trimmingCharacters(in: .whitespacesAndNewlines)),
                "model": .string(newBotModel.trimmingCharacters(in: .whitespacesAndNewlines)),
                "soul": .string(newBotSoul),
                "seatable": .bool(newBotSeatable),
                "fallbackProviders": .array(fbs),
            ]
            _ = try await client.createBot(body)
            createStatus = "Created @\(cleanName) (ready for DMs & rooms)."
            newBotName = ""
            newBotSoul = ""
        } catch let err {
            error = "Couldn’t create friend — \(BridgeFailure.friendly(err, host: client.host))"
        }
    }

    private func loadProfile() async {
        do {
            let result: JSONValue? = try await client.rpc("profiles.describe", params: ["name": .string(profile)], timeoutMs: 60_000)
            let detail = BotDetailParser.parseProfile(result)
            description = detail.description
            soul = detail.soul
            skills = detail.skills
            toolsets = detail.toolsets
            mcpServers = detail.mcpServers
            modelText = formatModel(detail.modelDefault, provider: detail.modelProvider)
        } catch let err {
            error = "Couldn’t load bot details — \(BridgeFailure.friendly(err, host: client.host))"
        }
    }

    private func loadCron() async {
        do {
            let base: [String: JSONValue] = ["action": .string("list"), "include_disabled": .bool(true)]
            var scopedParams = base
            scopedParams["profile"] = .string(profile)
            let result: JSONValue?
            do {
                result = try await client.rpc("cron.manage", params: scopedParams, timeoutMs: 60_000)
            } catch let scopedErr {
                if scopedErr.localizedDescription.localizedCaseInsensitiveContains("profile_mismatch") {
                    result = try await client.rpc("cron.manage", params: base, timeoutMs: 60_000)
                } else {
                    throw scopedErr
                }
            }
            try ensureCronSuccess(result, action: "list")
            cronJobs = BotDetailParser.parseCronJobs(result)
            let scoped = BotDetailParser.cronScoped(result)
            cronMutationProfile = scoped
            if scoped == profile {
                cronNote = "Jobs in \(title)’s cron store."
            } else if let scoped {
                cronNote = "Jobs in the \(scoped) profile’s cron store; the rows do not say that any belong to \(title)."
            } else if profile == "default" {
                cronNote = "Jobs in the default profile’s cron store. Rows do not carry a profile field."
            } else {
                cronNote = "The bridge can read only the launch profile’s cron store here; it cannot say which jobs belong to \(title). Pause/resume acts on the launch-profile job shown."
            }
        } catch let err {
            cronNote = "Cron couldn’t load — \(BridgeFailure.friendly(err, host: client.host))"
        }
    }

    func toggleCron(_ job: BotCronJob) async {
        error = nil
        do {
            var params: [String: JSONValue] = [
                "action": .string(job.paused ? "resume" : "pause"),
                "name": .string(job.id),
            ]
            if let scoped = cronMutationProfile {
                params["profile"] = .string(scoped)
            }
            let result: JSONValue? = try await client.rpc("cron.manage", params: params, timeoutMs: 60_000)
            try ensureCronSuccess(result, action: job.paused ? "resume" : "pause")
            await loadCron()
        } catch let err {
            error = "Couldn’t update cron job — \(BridgeFailure.friendly(err, host: client.host))"
        }
    }

    private func fallbacksForSave() -> [JSONValue]? {
        guard configLoaded else { return nil }
        let fp = editFallbackProvider.trimmingCharacters(in: .whitespacesAndNewlines)
        let fm = editFallbackModel.trimmingCharacters(in: .whitespacesAndNewlines)
        if fp == loadedFallbackProvider.trimmingCharacters(in: .whitespacesAndNewlines),
           fm == loadedFallbackModel.trimmingCharacters(in: .whitespacesAndNewlines) {
            return loadedFallbacks ?? []
        }
        guard !fp.isEmpty, !fm.isEmpty else { return [] }
        return [.object(["provider": .string(fp), "model": .string(fm)])]
    }

    private func ensureCronSuccess(_ result: JSONValue?, action: String) throws {
        guard let result else { return }
        let message = result["error"]?.string
        let failed = result["success"]?.bool == false
        if failed || !(message ?? "").isEmpty {
            throw BridgeFailure.badStatus(502, message ?? "Cron \(action) failed.")
        }
    }

    private func formatModel(_ model: String?, provider: String?) -> String {
        if model == nil && provider == nil { return "inherits the profile default model" }
        guard let model else { return "provider \(provider ?? "")" }
        let pretty = ModelNames.pretty(model)
        if let provider { return "\(pretty)  ·  \(provider)  ·  \(model)" }
        return "\(pretty)  ·  \(model)"
    }
}
