import Foundation
import FrangeKit
import SwiftUI
import WebKit

/// The bridge hosts the terminal page. Only its original page may navigate; credentials
/// live in the initial fragment and the page removes that fragment immediately.
struct TerminalWebView {
    let url: URL

    @MainActor final class Coordinator: NSObject, WKNavigationDelegate {
        let origin: URL
        init(origin: URL) { self.origin = origin }
        func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction) async -> WKNavigationActionPolicy {
            guard let candidate = action.request.url,
                  candidate.scheme == origin.scheme, candidate.host == origin.host,
                  candidate.port == origin.port, candidate.path == "/terminal" else { return .cancel }
            return .allow
        }
    }

    @MainActor func makeCoordinator() -> Coordinator { Coordinator(origin: url) }
    @MainActor func makeView(_ coordinator: Coordinator) -> WKWebView {
        let config = WKWebViewConfiguration()
        config.websiteDataStore = .nonPersistent()
        config.preferences.javaScriptCanOpenWindowsAutomatically = false
        let view = WKWebView(frame: .zero, configuration: config)
        view.navigationDelegate = coordinator
        view.load(URLRequest(url: url))
        return view
    }
}

#if os(iOS)
extension TerminalWebView: UIViewRepresentable {
    func makeUIView(context: Context) -> WKWebView { makeView(context.coordinator) }
    func updateUIView(_ view: WKWebView, context: Context) {}
}
#else
extension TerminalWebView: NSViewRepresentable {
    func makeNSView(context: Context) -> WKWebView { makeView(context.coordinator) }
    func updateNSView(_ view: WKWebView, context: Context) {}
}
#endif

struct ActivityCardView: View {
    let content: ActivityContent
    let sendPrompt: (String) -> Void

    var body: some View {
        if content.status == "error" {
            Text(content.error ?? "The interactive answer could not be rendered.")
                .font(.caption)
                .foregroundStyle(Theme.error)
        } else if content.html != nil || content.css != nil {
            WebCard(document: WebDocument.activity(content), initialHeight: content.initialHeight ?? 240, sendPrompt: sendPrompt)
        } else {
            LoadingLabel(text: content.placeholderMessages?.first ?? "Building card…")
        }
    }
}

/// Shared chrome for rendered web content: full width, rounded clip, hairline.
extension View {
    func cardFrame() -> some View {
        clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
            .background(Theme.bg, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: 12, style: .continuous)
                .strokeBorder(Theme.border, lineWidth: 1).allowsHitTesting(false))
    }
}

struct WebCard: View {
    let document: WebDocument
    let initialHeight: Double
    var sendPrompt: ((String) -> Void)?
    @Environment(\.openURL) private var openURL
    @State private var measuredHeight: Double?
    @State private var scriptError = false
    @State private var fullscreen = false

    var body: some View {
        // A document preview is a still thumbnail: it stops growing well under a screenful and
        // a tap opens the full viewer. Scrolling inside the chat list never reaches the page
        // itself — the fullscreen viewer is where the document scrolls and answers taps.
        // An interactive card sizes itself to fit and works inline instead.
        let cap = document.interactive ? 1400.0 : 480.0
        return VStack(spacing: 0) {
            ZStack {
                EmbeddedWebView(document: document, sendPrompt: sendPrompt, openLink: { url in
                    openURL(url)
                }, resize: { height in measuredHeight = height }, cardError: { scriptError = true })
                .frame(maxWidth: .infinity)
                .frame(height: min(cap, max(120, measuredHeight ?? initialHeight)))
                if !document.interactive {
                    Color.clear
                        .contentShape(Rectangle())
                        .onTapGesture { fullscreen = true }
                        .accessibilityLabel("Open full preview")
                        .accessibilityAddTraits(.isButton)
                }
            }
            if scriptError {
                Text("This card ran into a script error, so it may be incomplete.")
                    .font(.caption)
                    .foregroundStyle(Theme.textFaint)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .padding(.horizontal, 16)
                    .padding(.bottom, 10)
            }
        }
        .cardFrame()
        .accessibilityLabel(document.interactive ? "Interactive content" : "Document preview")
        #if os(iOS)
        .fullScreenCover(isPresented: $fullscreen) {
            DocumentPreviewViewer(document: document, sendPrompt: sendPrompt)
        }
        #elseif os(macOS)
        .sheet(isPresented: $fullscreen) {
            DocumentPreviewViewer(document: document, sendPrompt: sendPrompt)
                .frame(minWidth: 560, minHeight: 420)
        }
        #endif
    }
}

/// Full-size viewer for a document preview: the same locked-down document, now scrollable
/// and tappable, with a quiet top bar and Close. iOS presents it full-screen; macOS uses a sheet.
private struct DocumentPreviewViewer: View {
    let document: WebDocument
    var sendPrompt: ((String) -> Void)?
    @Environment(\.dismiss) private var dismiss
    @Environment(\.openURL) private var openURL

    var body: some View {
        VStack(spacing: 0) {
            HStack(spacing: 14) {
                Text("Preview")
                    .font(.system(.footnote, design: .monospaced))
                    .foregroundStyle(Theme.textDim)
                Spacer()
                Button("Close") { dismiss() }
                    .font(.system(.footnote, design: .monospaced))
                    .buttonStyle(InterfrangeAction(tint: Theme.textDim))
                    .keyboardShortcut(.cancelAction)
            }
            .padding(.horizontal, 14)
            .padding(.vertical, 10)
            EmbeddedWebView(
                document: document,
                sendPrompt: sendPrompt,
                openLink: { url in openURL(url) },
                resize: { _ in },
                cardError: nil)
            .frame(maxWidth: .infinity, maxHeight: .infinity)
        }
        .background { Theme.bg.ignoresSafeArea() }
        #if os(iOS)
        .persistentSystemOverlays(.hidden)
        #endif
    }
}

private struct EmbeddedWebView {
    let document: WebDocument
    let sendPrompt: ((String) -> Void)?
    let openLink: (URL) -> Void
    let resize: (Double) -> Void
    var cardError: (() -> Void)?

    @MainActor
    func makeCoordinator() -> Coordinator { Coordinator() }

    @MainActor
    func makeView(coordinator: Coordinator) -> WKWebView {
        let config = WKWebViewConfiguration()
        config.websiteDataStore = .nonPersistent()
        config.preferences.javaScriptCanOpenWindowsAutomatically = false
        config.defaultWebpagePreferences.allowsContentJavaScript = true
        let controller = config.userContentController
        for handler in Coordinator.Handler.allCases {
            controller.add(coordinator, contentWorld: Self.messageWorld, name: handler.rawValue)
        }
        controller.addUserScript(WKUserScript(source: Self.pageHelpers, injectionTime: .atDocumentStart, forMainFrameOnly: true))
        controller.addUserScript(WKUserScript(source: Self.messageHelpers, injectionTime: .atDocumentStart, forMainFrameOnly: true, in: Self.messageWorld))
        let view = WKWebView(frame: .zero, configuration: config)
        view.navigationDelegate = coordinator
        return view
    }

    @MainActor
    func update(_ view: WKWebView, coordinator: Coordinator) {
        coordinator.sendPrompt = sendPrompt
        coordinator.openLink = openLink
        coordinator.resize = resize
        coordinator.cardError = cardError
        guard coordinator.document != document else { return }
        coordinator.document = document
        coordinator.allowInitial = true
        view.loadHTMLString(document.source, baseURL: nil)
    }

    @MainActor
    static func dismantle(_ view: WKWebView) {
        view.stopLoading()
        view.navigationDelegate = nil
        for handler in Coordinator.Handler.allCases {
            view.configuration.userContentController.removeScriptMessageHandler(forName: handler.rawValue, contentWorld: Self.messageWorld)
        }
    }

    @MainActor private static let messageWorld = WKContentWorld.world(name: "Interfrange")

    private static let pageHelpers = """
    window.sendPrompt = value => {
        const text = typeof value === 'string' ? value : value?.text
        if (typeof text === 'string')
            document.dispatchEvent(new CustomEvent('frange-send-prompt', {detail: text}))
    }
    window.openLink = value => {
        const url = typeof value === 'string' ? value : value?.url
        if (typeof url === 'string')
            document.dispatchEvent(new CustomEvent('frange-open-link', {detail: url}))
    }
    window.reportHeight = () => document.dispatchEvent(new CustomEvent('frange-report-height'))
    window.__frangeCardError = error => {
        const message = String((error && error.message) || error || 'script error').slice(0, 200)
        document.dispatchEvent(new CustomEvent('frange-card-error', {detail: message}))
    }
    window.addEventListener('error', event => {
        const message = String(event.message || '')
        if (!/^ResizeObserver loop/.test(message)) window.__frangeCardError(message)
    })
    window.addEventListener('unhandledrejection', event => window.__frangeCardError(event.reason))
    """

    private static let messageHelpers = """
    document.addEventListener('frange-send-prompt', event => {
        if ((!navigator.userActivation || navigator.userActivation.isActive) && typeof event.detail === 'string')
            window.webkit.messageHandlers.sendPrompt.postMessage({text: event.detail})
    })
    document.addEventListener('frange-open-link', event => {
        if ((!navigator.userActivation || navigator.userActivation.isActive) && typeof event.detail === 'string')
            window.webkit.messageHandlers.openLink.postMessage({url: event.detail})
    })
    document.addEventListener('DOMContentLoaded', () => {
        const resize = () => window.webkit.messageHandlers.resize.postMessage({height: Math.max(document.body.scrollHeight, document.body.offsetHeight)})
        new ResizeObserver(resize).observe(document.body)
        resize()
    })
    document.addEventListener('frange-report-height', () => {
        if (document.body)
            window.webkit.messageHandlers.resize.postMessage({height: Math.max(document.body.scrollHeight, document.body.offsetHeight)})
    })
    document.addEventListener('frange-card-error', event => {
        window.webkit.messageHandlers.cardError.postMessage({message: String(event.detail || '').slice(0, 200)})
    })
    window.addEventListener('load', () => {
        const resize = () => window.webkit.messageHandlers.resize.postMessage({height: Math.max(document.body.scrollHeight, document.body.offsetHeight)})
        setTimeout(resize, 60)
        setTimeout(resize, 400)
    })
    """

    @MainActor
    final class Coordinator: NSObject, WKNavigationDelegate, WKScriptMessageHandler {
        enum Handler: String, CaseIterable { case sendPrompt, openLink, resize, cardError }

        var document: WebDocument?
        var allowInitial = false
        var sendPrompt: ((String) -> Void)?
        var openLink: ((URL) -> Void)?
        var resize: ((Double) -> Void)?
        var cardError: (() -> Void)?

        func webView(_ webView: WKWebView, decidePolicyFor navigationAction: WKNavigationAction) async -> WKNavigationActionPolicy {
            guard allowInitial, navigationAction.targetFrame?.isMainFrame == true,
                  navigationAction.navigationType == .other,
                  navigationAction.request.url?.absoluteString == "about:blank" else { return .cancel }
            allowInitial = false
            return .allow
        }

        func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
            guard message.frameInfo.isMainFrame, let handler = Handler(rawValue: message.name),
                  let value = message.body as? [String: Any], value.count == 1 else { return }
            switch handler {
            case .sendPrompt:
                guard let text = value["text"] as? String, text.utf16.count <= 2_000,
                      !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { return }
                sendPrompt?(text)
            case .openLink:
                guard let text = value["url"] as? String, let parts = URLComponents(string: text),
                      parts.scheme?.lowercased() == "https", let host = parts.host, !host.isEmpty,
                      parts.user == nil, parts.password == nil, let url = parts.url else { return }
                openLink?(url)
            case .resize:
                guard let height = value["height"] as? Double, height.isFinite else { return }
                resize?(min(1600, max(80, height)))
            case .cardError:
                // The page-supplied message never reaches the UI — the flag alone is shown.
                cardError?()
            }
        }
    }
}

#if os(iOS)
extension EmbeddedWebView: UIViewRepresentable {
    func makeUIView(context: Context) -> WKWebView { makeView(coordinator: context.coordinator) }
    func updateUIView(_ view: WKWebView, context: Context) { update(view, coordinator: context.coordinator) }
    static func dismantleUIView(_ view: WKWebView, coordinator: Coordinator) { dismantle(view) }
}
#elseif os(macOS)
extension EmbeddedWebView: NSViewRepresentable {
    func makeNSView(context: Context) -> WKWebView { makeView(coordinator: context.coordinator) }
    func updateNSView(_ view: WKWebView, context: Context) { update(view, coordinator: context.coordinator) }
    static func dismantleNSView(_ view: WKWebView, coordinator: Coordinator) { dismantle(view) }
}
#endif
