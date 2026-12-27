import Foundation

public enum RunEvent: Decodable, Equatable, Sendable {
    case runStarted(String?), runFinished, runError(String)
    case textStart(id: String), textDelta(id: String, delta: String), textEnd(id: String)
    case reasoningStart, reasoningDelta(String), reasoningEnd
    case toolStart(id: String, name: String), toolArgs(id: String, delta: String), toolEnd(id: String)
    case toolResult(id: String, content: String?)
    case activity(id: String, content: ActivityContent)
    case browserLive(id: String, content: BrowserLiveContent)
    case custom(name: String, value: JSONValue?)
    case unknown

    private enum CodingKeys: String, CodingKey {
        case type, admissionId, message, messageId, delta, toolCallId, toolCallName, content, activityType, name, value
    }

    public init(from decoder: Decoder) throws {
        let fields = try decoder.container(keyedBy: CodingKeys.self)
        func string(_ key: CodingKeys) -> String? { try? fields.decode(String.self, forKey: key) }
        let messageId = string(.messageId)
        let toolId = string(.toolCallId)
        let delta = string(.delta) ?? ""

        switch string(.type) {
        case "RUN_STARTED": self = .runStarted(string(.admissionId))
        case "RUN_FINISHED": self = .runFinished
        case "RUN_ERROR": self = .runError(string(.message) ?? "The run failed.")
        case "TEXT_MESSAGE_START":
            self = messageId.map { .textStart(id: $0) } ?? .unknown
        case "TEXT_MESSAGE_CONTENT":
            self = messageId.map { .textDelta(id: $0, delta: delta) } ?? .unknown
        case "TEXT_MESSAGE_END":
            self = messageId.map { .textEnd(id: $0) } ?? .unknown
        case "REASONING_MESSAGE_START": self = .reasoningStart
        case "REASONING_MESSAGE_CONTENT": self = .reasoningDelta(delta)
        case "REASONING_MESSAGE_END": self = .reasoningEnd
        case "TOOL_CALL_START":
            self = toolId.map { .toolStart(id: $0, name: string(.toolCallName) ?? "tool") } ?? .unknown
        case "TOOL_CALL_ARGS":
            self = toolId.map { .toolArgs(id: $0, delta: delta) } ?? .unknown
        case "TOOL_CALL_END":
            self = toolId.map { .toolEnd(id: $0) } ?? .unknown
        case "TOOL_CALL_RESULT":
            self = toolId.map { .toolResult(id: $0, content: string(.content)) } ?? .unknown
        case "ACTIVITY_SNAPSHOT":
            guard let messageId else { self = .unknown; return }
            if string(.activityType) == "hermes-browser-live" {
                guard let content = try? fields.decode(BrowserLiveContent.self, forKey: .content) else { self = .unknown; return }
                self = .browserLive(id: messageId, content: content)
                return
            }
            guard string(.activityType) == "open-generative-ui",
                  let content = try? fields.decode(ActivityContent.self, forKey: .content)
            else { self = .unknown; return }
            self = .activity(id: messageId, content: content)
        case "CUSTOM":
            self = string(.name).map { .custom(name: $0, value: try? fields.decode(JSONValue.self, forKey: .value)) } ?? .unknown
        default: self = .unknown
        }
    }
}
