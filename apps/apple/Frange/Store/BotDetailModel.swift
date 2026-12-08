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
        async let cronTask: Void = loadCron()
        if refreshPresence {
            let p = await presenceService.readOne(BotPresenceTarget(profile: profile, canonicalId: canonicalId))
            presence = p
        }
        await profileTask
        await cronTask
        loading = false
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
        do {
            var params: [String: JSONValue] = [
                "action": .string(job.paused ? "resume" : "pause"),
                "name": .string(job.id),
            ]
            if let scoped = cronMutationProfile {
                params["profile"] = .string(scoped)
            }
            let _: JSONValue? = try await client.rpc("cron.manage", params: params, timeoutMs: 60_000)
            await loadCron()
        } catch let err {
            error = "Couldn’t update cron job — \(BridgeFailure.friendly(err, host: client.host))"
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
