import Foundation

/// Why a cron payload could not be built — the Swift mirror of the exceptions
/// Windows `CronContract` throws.
public enum CronContractError: Error, Equatable {
    case scheduleAndPromptRequired
    case cronJobIdRequired
    case unsupportedAction
}

/// Pure `/api/automation/cron` payload construction — the Apple mirror of
/// Windows `Services/CronContract.cs`, pinned by the shared cases in
/// tests-shared/contracts/cron.json. Values are trimmed, blank optionals are
/// omitted, and mutations address the job by canonical `job_id` (never the
/// display name) with an optional trimmed `profile`.
public enum CronContract {
    public static func create(name: String?, schedule: String, prompt: String, deliver: String?) throws -> [String: JSONValue] {
        let cleanSchedule = schedule.trimmingCharacters(in: .whitespacesAndNewlines)
        let cleanPrompt = prompt.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !cleanSchedule.isEmpty, !cleanPrompt.isEmpty else {
            throw CronContractError.scheduleAndPromptRequired
        }
        var body: [String: JSONValue] = [
            "action": .string("add"),
            "schedule": .string(cleanSchedule),
            "prompt": .string(cleanPrompt),
        ]
        addOptional(&body, key: "name", value: name)
        addOptional(&body, key: "deliver", value: deliver)
        return body
    }

    public static func mutation(item: AutomationItem, action: String) throws -> [String: JSONValue] {
        let jobId = (item.jobId ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        guard item.isCron, !jobId.isEmpty else {
            throw CronContractError.cronJobIdRequired
        }
        guard action == "pause" || action == "resume" || action == "remove" else {
            throw CronContractError.unsupportedAction
        }
        var body: [String: JSONValue] = [
            "action": .string(action),
            "job_id": .string(jobId),
        ]
        addOptional(&body, key: "profile", value: item.scopedProfile)
        return body
    }

    private static func addOptional(_ body: inout [String: JSONValue], key: String, value: String?) {
        let clean = (value ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        guard !clean.isEmpty else { return }
        body[key] = .string(clean)
    }
}
