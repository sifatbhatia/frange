import Foundation
import SwiftUI
#if os(iOS)
import UIKit
#elseif os(macOS)
import AppKit
#endif

/// A small multiline editor that exposes its UTF-16 selection, needed for room @mention
/// completion. SwiftUI's plain text fields do not publish the insertion point; the platform
/// text views already have exactly the selection behavior the Android composer relies on.
struct CursorTextEditor {
    @Binding var text: String
    @Binding var selection: NSRange

    private func clampedSelection() -> NSRange {
        let length = (text as NSString).length
        let location = min(max(0, selection.location), length)
        let remaining = max(0, length - location)
        return NSRange(location: location, length: min(max(0, selection.length), remaining))
    }

    @MainActor final class Coordinator: NSObject {
        var parent: CursorTextEditor
        init(parent: CursorTextEditor) { self.parent = parent }
    }
}

#if os(iOS)
extension CursorTextEditor.Coordinator: UITextViewDelegate {
    func textViewDidChange(_ textView: UITextView) {
        parent.text = textView.text
        parent.selection = textView.selectedRange
    }

    func textViewDidChangeSelection(_ textView: UITextView) {
        parent.selection = textView.selectedRange
    }
}

extension CursorTextEditor: UIViewRepresentable {
    @MainActor func makeCoordinator() -> Coordinator { Coordinator(parent: self) }

    @MainActor func makeUIView(context: Context) -> UITextView {
        let view = UITextView()
        view.delegate = context.coordinator
        view.backgroundColor = .clear
        view.textColor = UIColor(Theme.text)
        view.tintColor = UIColor(Theme.accent)
        view.font = UIFont.preferredFont(forTextStyle: .body)
        view.keyboardAppearance = .dark
        view.autocapitalizationType = .none
        view.autocorrectionType = .no
        view.smartDashesType = .no
        view.smartQuotesType = .no
        view.textContainerInset = UIEdgeInsets(top: 3, left: 0, bottom: 3, right: 0)
        view.textContainer.lineFragmentPadding = 0
        view.text = text
        view.selectedRange = clampedSelection()
        return view
    }

    @MainActor func updateUIView(_ view: UITextView, context: Context) {
        if view.text != text { view.text = text }
        let selected = clampedSelection()
        if view.selectedRange != selected { view.selectedRange = selected }
    }
}
#elseif os(macOS)
extension CursorTextEditor.Coordinator: NSTextViewDelegate {
    func textDidChange(_ notification: Notification) {
        guard let textView = notification.object as? NSTextView else { return }
        parent.text = textView.string
        parent.selection = textView.selectedRange()
    }

    func textViewDidChangeSelection(_ notification: Notification) {
        guard let textView = notification.object as? NSTextView else { return }
        parent.selection = textView.selectedRange()
    }
}

extension CursorTextEditor: NSViewRepresentable {
    @MainActor func makeCoordinator() -> Coordinator { Coordinator(parent: self) }

    @MainActor func makeNSView(context: Context) -> NSScrollView {
        let scroll = NSTextView.scrollableTextView()
        scroll.borderType = .noBorder
        scroll.drawsBackground = false
        scroll.hasVerticalScroller = true
        if let view = scroll.documentView as? NSTextView {
            view.delegate = context.coordinator
            view.backgroundColor = .clear
            view.textColor = NSColor(Theme.text)
            view.insertionPointColor = NSColor(Theme.accent)
            view.font = NSFont.systemFont(ofSize: NSFont.systemFontSize)
            view.isRichText = false
            view.importsGraphics = false
            view.usesFontPanel = false
            view.allowsUndo = true
            view.isAutomaticQuoteSubstitutionEnabled = false
            view.isAutomaticDashSubstitutionEnabled = false
            view.isAutomaticTextReplacementEnabled = false
            view.isAutomaticSpellingCorrectionEnabled = false
            view.textContainerInset = NSSize(width: 0, height: 3)
            view.textContainer?.lineFragmentPadding = 0
            view.string = text
            view.setSelectedRange(clampedSelection())
        }
        return scroll
    }

    @MainActor func updateNSView(_ scroll: NSScrollView, context: Context) {
        guard let view = scroll.documentView as? NSTextView else { return }
        if view.string != text { view.string = text }
        let selected = clampedSelection()
        if view.selectedRange() != selected { view.setSelectedRange(selected) }
    }
}
#endif
