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

struct MarkdownView: View {
    let text: String
    let copy: (String) -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            ForEach(Array(Markdown.parse(text).enumerated()), id: \.offset) { _, block in
                switch block {
                case let .paragraph(text):
                    inline(text)
                case let .heading(level, text):
                    inline(text).font(level <= 2 ? .title3 : .headline)
                        .foregroundStyle(Theme.textBright)
                        .accessibilityAddTraits(.isHeader)
                case let .code(language, text):
                    CodeBlock(language: language, text: text, copy: copy)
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
                case .rule:
                    Hairline()
                }
            }
        }
        .tint(Theme.accent)
        .textSelection(.enabled)
        .environment(\.openURL, OpenURLAction { url in
            guard let scheme = url.scheme?.lowercased(), ["https", "http", "mailto"].contains(scheme) else { return .discarded }
            return .systemAction
        })
    }

    private func inline(_ text: String) -> Text {
        let parsed = try? AttributedString(markdown: text, options: .init(interpretedSyntax: .inlineOnlyPreservingWhitespace))
        return Text(parsed ?? AttributedString(text))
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

private struct CodeBlock: View {
    let language: String
    let text: String
    let copy: (String) -> Void
    @State private var showPreview = false

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            HStack {
                Text(language.isEmpty ? "text" : language).foregroundStyle(Theme.textDim)
                Spacer()
                if ["html", "htm", "svg"].contains(language.lowercased()) {
                    Button(showPreview ? "Hide preview" : "Preview") { showPreview.toggle() }
                        .accessibilityLabel(showPreview ? "Hide code preview" : "Preview \(language) code")
                }
                Button("Copy") { copy(text) }.accessibilityLabel("Copy code block")
            }
            .font(.system(.caption, design: .monospaced))
            .buttonStyle(FrangeAction())
            ScrollView(.horizontal) {
                Text(text).font(.system(.subheadline, design: .monospaced)).textSelection(.enabled)
            }
            if showPreview { WebCard(document: .preview(text), initialHeight: 300) }
        }
        .padding(10)
        .background(Theme.bg)
        .overlay(Rectangle().strokeBorder(Theme.border, lineWidth: 1).allowsHitTesting(false))
    }
}
