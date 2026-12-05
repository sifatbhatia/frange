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

    var body: some View {
        EmbeddedWebView(document: document, sendPrompt: sendPrompt, openLink: { url in
            openURL(url)
        }, resize: { height in measuredHeight = height })
        .frame(maxWidth: .infinity)
        .frame(height: min(1400, max(120, measuredHeight ?? initialHeight)))
        .cardFrame()
        .accessibilityLabel("Interactive content")
    }
}

struct WebDocument: Equatable {
    let source: String
    let interactive: Bool

    static func activity(_ content: ActivityContent) -> WebDocument {
        let functions = (content.jsFunctions ?? [:]).sorted { $0.key < $1.key }.map {
            "window[\(jsString($0.key))] = \($0.value);"
        }
        let expressions = (content.jsExpressions ?? [:]).sorted { $0.key < $1.key }.map {
            "try { window[\(jsString($0.key))] = (\($0.value)); } catch {}"
        }
        return make(html: content.html ?? "", css: content.css ?? "", script: (functions + expressions).joined(separator: "\n"), interactive: true)
    }

    static func preview(_ html: String) -> WebDocument { make(html: html, css: "", script: "", interactive: true) }

    private static func jsString(_ text: String) -> String {
        guard let data = try? JSONEncoder().encode(text) else { return "\"\"" }
        return String(decoding: data, as: UTF8.self).replacingOccurrences(of: "<", with: "\\u003c")
    }

    private static func make(html: String, css: String, script: String, interactive: Bool) -> WebDocument {
        return WebDocument(source: """
        <!doctype html><html><head><meta charset="utf-8">
        <meta name="viewport" content="width=device-width,initial-scale=1">
        <meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline' 'unsafe-eval' https: blob:; style-src 'unsafe-inline' https:; img-src data: blob: https:; font-src data: https:; connect-src https:; media-src data: blob: https:; frame-src 'none'; form-action 'none'; base-uri 'none'">
        <script type="importmap">{"imports":{"three":"https://cdn.jsdelivr.net/npm/three@0.170.0/build/three.module.js","echarts":"https://cdn.jsdelivr.net/npm/echarts@5.5.1/dist/echarts.esm.min.js","chart.js":"https://cdn.jsdelivr.net/npm/chart.js@4.4.7/dist/chart.umd.min.js"}}</script>
        <style>html,body{margin:0;padding:0;background:#1A1918;color:#D6D3C8;font-family:system-ui,sans-serif}*{box-sizing:border-box}\(css)</style>
        </head><body>\(html)<script>\(script)</script></body></html>
        """, interactive: interactive)
    }
}

private struct EmbeddedWebView {
    let document: WebDocument
    let sendPrompt: ((String) -> Void)?
    let openLink: (URL) -> Void
    let resize: (Double) -> Void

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

    @MainActor private static let messageWorld = WKContentWorld.world(name: "Frange")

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
    """

    private static let messageHelpers = """
    document.addEventListener('frange-send-prompt', event => {
        if (navigator.userActivation?.isActive && typeof event.detail === 'string')
            window.webkit.messageHandlers.sendPrompt.postMessage({text: event.detail})
    })
    document.addEventListener('frange-open-link', event => {
        if (navigator.userActivation?.isActive && typeof event.detail === 'string')
            window.webkit.messageHandlers.openLink.postMessage({url: event.detail})
    })
    document.addEventListener('DOMContentLoaded', () => {
        const resize = () => window.webkit.messageHandlers.resize.postMessage({height: Math.max(document.body.scrollHeight, document.body.offsetHeight)})
        new ResizeObserver(resize).observe(document.body)
        resize()
    })
    """

    @MainActor
    final class Coordinator: NSObject, WKNavigationDelegate, WKScriptMessageHandler {
        enum Handler: String, CaseIterable { case sendPrompt, openLink, resize }

        var document: WebDocument?
        var allowInitial = false
        var sendPrompt: ((String) -> Void)?
        var openLink: ((URL) -> Void)?
        var resize: ((Double) -> Void)?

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
