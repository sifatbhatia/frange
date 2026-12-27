import Foundation

public struct SSEParser {
    private var lineBytes = [UInt8]()
    private var dataLines = [String]()
    private var eventName: String?
    public private(set) var lastEventName: String?
    private var previousWasCR = false

    public init() {}

    public mutating func feed(byte: UInt8) -> Data? {
        let wasCR = previousWasCR
        previousWasCR = byte == 13
        if wasCR && byte == 10 { return nil }
        guard byte == 10 || byte == 13 else {
            lineBytes.append(byte)
            return nil
        }
        let line = String(decoding: lineBytes, as: UTF8.self)
        lineBytes.removeAll(keepingCapacity: true)
        return feed(line: line)
    }

    public mutating func feed<Bytes: Sequence>(bytes: Bytes) -> [Data] where Bytes.Element == UInt8 {
        bytes.compactMap { feed(byte: $0) }
    }

    public mutating func feed(line: String) -> Data? {
        let line = line.hasSuffix("\r") ? String(line.dropLast()) : line
        if line.isEmpty {
            defer { eventName = nil }
            guard !dataLines.isEmpty else { return nil }
            lastEventName = eventName
            defer { dataLines.removeAll(keepingCapacity: true) }
            return Data(dataLines.joined(separator: "\n").utf8)
        }
        if line.hasPrefix("event:") {
            eventName = line.dropFirst(6).trimmingCharacters(in: .whitespaces)
        } else if line == "data" {
            dataLines.append("")
        } else if line.hasPrefix("data:") {
            var value = line.dropFirst(5)
            if value.first == " " { value = value.dropFirst() }
            dataLines.append(String(value))
        }
        return nil
    }
}
