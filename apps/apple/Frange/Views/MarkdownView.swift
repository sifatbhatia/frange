import FrangeKit
import SwiftUI
#if os(iOS)
import UIKit
#elseif os(macOS)
import AppKit
#endif

@MainActor
enum Clipboard {
    static func copy(_ text: String) {
        #if os(iOS)
        UIPasteboard.general.string = text
        #elseif os(macOS)
        NSPasteboard.general.clearContents()
        NSPasteboard.general.setString(text, forType: .string)
        #endif
    }
}

private struct OpenHostFileKey: EnvironmentKey {
    static let defaultValue: (@MainActor @Sendable (HostFilePosition) -> Void)? = nil
}

extension EnvironmentValues {
    var openHostFile: (@MainActor @Sendable (HostFilePosition) -> Void)? {
        get { self[OpenHostFileKey.self] }
        set { self[OpenHostFileKey.self] = newValue }
    }
}

func hostFileLinks(_ value: AttributedString) -> AttributedString {
    let displayed = String(value.characters)
    let segments = SmartLinks.parse(displayed)
    var output = value
    var offset = 0
    for segment in segments {
        switch segment {
        case let .text(text), let .url(text, _):
            offset += text.count
        case let .file(text, path, line, endLine, column):
            let start = output.characters.index(output.startIndex, offsetBy: offset)
            offset += text.count
            let end = output.characters.index(output.startIndex, offsetBy: offset)
            let range = start..<end
            if !output[range].runs.contains(where: { $0.link != nil }) {
                output[range].link = HostFilePosition(path: path, line: line, endLine: endLine, column: column).url
            }
        }
    }
    return output
}

struct MarkdownView: View {
    let text: String
    let copy: (String) -> Void
    /// While a reply streams, reparses are coalesced (~16 Hz) instead of per delta.
    var live: Bool = false
    @Environment(\.openHostFile) private var openHostFile
    @State private var blocks: [MarkdownBlock]?
    @State private var parsedText: String?

    var body: some View {
        // Until the first parse lands, render synchronously so static rows never flash empty.
        let rendered = blocks ?? Markdown.parse(text)
        return VStack(alignment: .leading, spacing: 10) {
            ForEach(Array(rendered.enumerated()), id: \.offset) { _, block in
                switch block {
                case let .paragraph(text):
                    inline(text)
                case let .heading(level, text):
                    inline(text).font(level <= 2 ? .title3 : .headline)
                        .foregroundStyle(Theme.textBright)
                        .accessibilityAddTraits(.isHeader)
                case let .code(language, text, closed):
                    CodeBlock(language: language, text: text, closed: closed, copy: copy)
                case let .quote(text):
                    HStack(alignment: .top, spacing: 10) {
                        inline(text).foregroundStyle(Theme.textDim)
                    }
                    .padding(.leading, 10)
                    .overlay(alignment: .leading) { Rectangle().fill(Theme.borderStrong).frame(width: 1) }
                case let .unorderedList(items):
                    list(items, start: nil)
                case let .orderedList(start, items):
                    list(items, start: start)
                case let .table(header, rows):
                    ScrollView(.horizontal) {
                        Grid(alignment: .leading, horizontalSpacing: 18, verticalSpacing: 8) {
                            GridRow { cells(header, width: header.count) }.font(.headline)
                            Hairline().gridCellColumns(max(1, header.count))
                            ForEach(Array(rows.enumerated()), id: \.offset) { _, row in
                                GridRow { cells(row, width: header.count) }
                                Hairline().gridCellColumns(max(1, header.count))
                            }
                        }
                        .padding(8)
                    }
                case let .media(name, ref, _):
                    MediaBlockView(name: name, ref: ref)
                case .rule:
                    Hairline()
                }
            }
        }
        .tint(Theme.accent)
        .textSelection(.enabled)
        .task(id: text) {
            guard parsedText != text else { return }
            if live {
                try? await Task.sleep(for: .milliseconds(60))
                if Task.isCancelled { return }
            }
            blocks = Markdown.parse(text)
            parsedText = text
        }
        #if os(iOS)
        .sheet(item: $mediaPreview) { file in
            QuickLookView(url: file.url)
        }
        #endif
        .environment(\.openURL, OpenURLAction { url in
            if let reference = HostFilePosition.from(url), let openHostFile {
                Task { @MainActor in openHostFile(reference) }
                return .handled
            }
            if url.scheme?.lowercased() == "frange-media" {
                Task { @MainActor in
                    guard let file = await MediaOpener.open(url) else { return }
                    #if os(iOS)
                    mediaPreview = PreviewFile(url: file)
                    #endif
                }
                return .handled
            }
            guard let scheme = url.scheme?.lowercased(), ["https", "http", "mailto"].contains(scheme) else { return .discarded }
            return .systemAction
        })
    }

    #if os(iOS)
    @State private var mediaPreview: PreviewFile?
    #endif

    private func inline(_ text: String) -> Text {
        let parsed = try? AttributedString(markdown: text, options: .init(interpretedSyntax: .inlineOnlyPreservingWhitespace))
        let content = parsed ?? AttributedString(text)
        return Text(openHostFile == nil ? content : hostFileLinks(content))
    }

    private func cells(_ items: [String], width: Int) -> some View {
        ForEach(0..<width, id: \.self) { index in
            inline(items.indices.contains(index) ? items[index] : "")
        }
    }

    private func list(_ items: [String], start: Int?) -> some View {
        VStack(alignment: .leading, spacing: 4) {
            ForEach(Array(items.enumerated()), id: \.offset) { index, item in
                let marker = start.map { $0.addingReportingOverflow(index) }.map { $0.overflow ? "–" : "\($0.partialValue)." } ?? "–"
                HStack(alignment: .firstTextBaseline, spacing: 8) {
                    Text(marker).font(.system(.body, design: .monospaced)).foregroundStyle(Theme.textDim)
                    inline(item)
                }
            }
        }
    }
}

private let htmlLanguages: Set<String> = ["html", "htm", "svg"]

/// html/htm/svg fences, plus unlabeled/xml fences whose content is a page or an SVG.
private func isHtmlBlock(_ language: String, _ text: String) -> Bool {
    let lang = language.trimmingCharacters(in: .whitespaces).lowercased()
    if htmlLanguages.contains(lang) { return true }
    if !lang.isEmpty && lang != "xml" { return false }
    let head = text.drop(while: { $0.isWhitespace }).lowercased()
    return head.hasPrefix("<!doctype html") || head.hasPrefix("<html") || head.hasPrefix("<svg")
}

private let monoLabel = Font.system(.footnote, design: .monospaced)

private struct CodeBlock: View {
    let language: String
    let text: String
    let closed: Bool
    let copy: (String) -> Void
    @State private var showSource = false

    var body: some View {
        if !isHtmlBlock(language, text) {
            CodeBlockContainer(language: language, text: text, copy: copy)
        } else if !closed {
            // Still streaming: quiet row instead of half-written markup scrolling past.
            LoadingLabel(text: "Writing HTML · \(text.components(separatedBy: "\n").count) lines")
        } else {
            VStack(alignment: .leading, spacing: 0) {
                WebCard(document: .preview(text), initialHeight: 300)
                HStack(spacing: 14) {
                    Spacer()
                    Button(showSource ? "Hide source" : "Source") { showSource.toggle() }
                        .accessibilityLabel(showSource ? "Hide code source" : "Show code source")
                    Button("Copy") { copy(text) }.accessibilityLabel("Copy code block")
                }
                .font(monoLabel)
                .buttonStyle(InterfrangeAction(tint: Theme.textDim))
                .padding(.top, 8)
                if showSource {
                    CodeBlockContainer(language: language, text: text, copy: copy).padding(.top, 8)
                }
            }
        }
    }
}

struct CodeBlockContainer: View {
    let language: String
    let text: String
    let copy: (String) -> Void
    @State private var expanded = false
    @State private var copied = false
    @State private var styled: AttributedString?

    private var lines: [String] { text.components(separatedBy: "\n") }
    private var shown: String { expanded || lines.count <= 30 ? text : lines.prefix(30).joined(separator: "\n") }

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            HStack {
                Text(language.lowercased().isEmpty ? "code" : language.lowercased())
                    .font(monoLabel).foregroundStyle(Theme.textFaint)
                Spacer()
                Button(copied ? "Copied" : "Copy") { copy(text); copied = true }
                    .font(monoLabel).buttonStyle(InterfrangeAction(tint: Theme.textDim))
                    .accessibilityLabel("Copy code block")
            }
            .padding(.horizontal, 10).padding(.vertical, 8)
            Hairline()
            ScrollView(.horizontal) {
                Text(styled ?? AttributedString(shown))
                    .font(.system(size: 13, design: .monospaced))
                    .lineSpacing(6)
                    .foregroundStyle(Theme.text)
                    .padding(12)
                    .textSelection(.enabled)
            }
            if !expanded && lines.count > 30 {
                Button("Show all \(lines.count) lines") { expanded = true }
                    .font(monoLabel).buttonStyle(InterfrangeAction(tint: Theme.accent))
                    .frame(maxWidth: .infinity).padding(8)
            } else if expanded && lines.count > 30 {
                Button("Show less") { expanded = false }
                    .font(monoLabel).buttonStyle(InterfrangeAction(tint: Theme.accent))
                    .frame(maxWidth: .infinity).padding(8)
            }
        }
        .background(Theme.bg)
        .clipShape(RoundedRectangle(cornerRadius: 10, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 10, style: .continuous).strokeBorder(Theme.border, lineWidth: 1).allowsHitTesting(false))
        .task(id: shown + "\u{0}" + language) { styled = highlighted(shown, language: language) }
        .task(id: copied) {
            guard copied else { return }
            try? await Task.sleep(nanoseconds: 1_000_000_000)
            copied = false
        }
    }
}

/// Builds the highlighted text once per (text, language) — call from `.task`, not body.
private func highlighted(_ text: String, language: String) -> AttributedString {
    var attr = AttributedString(text)
    for span in Highlight.spans(text, language: language) {
        let nsRange = NSRange(location: span.start, length: span.end - span.start)
        guard let range = Range(nsRange, in: attr) else { continue }
        var container = AttributeContainer()
        switch span.kind {
        case .keyword: container.foregroundColor = Theme.synKeyword
        case .string: container.foregroundColor = Theme.synString
        case .number: container.foregroundColor = Theme.synNumber
        case .comment:
            container.foregroundColor = Theme.synComment
            container.inlinePresentationIntent = .emphasized
        case .type: container.foregroundColor = Theme.synType
        case .attribute: container.foregroundColor = Theme.synAttribute
        case .function: container.foregroundColor = Theme.synFunction
        case .punctuation: container.foregroundColor = Theme.synPunctuation
        }
        attr[range].mergeAttributes(container)
    }
    return attr
}

/// A file shown in QuickLook; `sheet(item:)` needs an Identifiable value.
private struct PreviewFile: Identifiable {
    let url: URL
    var id: URL { url }
}
