import SwiftUI
import WebKit

struct TerminalSession: Identifiable {
    let id: String
    let bridge = UserDefaults.standard.string(forKey: "interfrange.bridge.url")

    var page: URL? {
        guard let bridge, let base = URL(string: bridge),
              ["http", "https"].contains(base.scheme?.lowercased() ?? ""),
              base.host != nil, base.user == nil, base.password == nil,
              base.query == nil, base.fragment == nil else { return nil }
        return base.appendingPathComponent("terminal")
    }
}

struct AgentTerminal: View {
    let session: TerminalSession
    @State private var failed = false

    var body: some View {
        if let url = session.page, !failed {
            TerminalWebView(session: session, url: url, failed: $failed)
        } else {
            ContentUnavailableView {
                Label("Terminal unavailable", systemImage: "terminal")
            } description: {
                Text("Check your PC connection and update the Interfrange bridge.")
            } actions: {
                Button("Reconnect") { failed = false }
            }
        }
    }
}

private struct TerminalWebView: UIViewRepresentable {
    let session: TerminalSession
    let url: URL
    @Binding var failed: Bool

    func makeCoordinator() -> Coordinator { Coordinator(self) }

    func makeUIView(context: Context) -> WKWebView {
        let config = WKWebViewConfiguration()
        config.websiteDataStore = .nonPersistent()
        let view = WKWebView(frame: .zero, configuration: config)
        view.navigationDelegate = context.coordinator
        view.isOpaque = false
        view.scrollView.isScrollEnabled = false
        view.load(URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData))
        return view
    }

    func updateUIView(_ view: WKWebView, context: Context) {}

    static func dismantleUIView(_ view: WKWebView, coordinator: Coordinator) {
        view.navigationDelegate = nil
        view.stopLoading()
    }

    @MainActor final class Coordinator: NSObject, WKNavigationDelegate {
        let owner: TerminalWebView
        init(_ owner: TerminalWebView) { self.owner = owner }

        func webView(_ view: WKWebView, decidePolicyFor action: WKNavigationAction,
                     decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
            decisionHandler(action.targetFrame?.isMainFrame == true && action.request.url == owner.url ? .allow : .cancel)
        }

        func webView(_ view: WKWebView, didFinish navigation: WKNavigation!) {
            guard view.url == owner.url,
                  owner.session.bridge == UserDefaults.standard.string(forKey: "interfrange.bridge.url"),
                  let token = FrangeHost.readToken(), !token.isEmpty else {
                owner.failed = true
                return
            }
            view.callAsyncJavaScript("window.interfrangeConnect(threadID, token)",
                                     arguments: ["threadID": owner.session.id, "token": token],
                                     in: nil, in: .page) { [weak self] result in
                if case .failure = result { self?.owner.failed = true }
            }
        }

        func webView(_ view: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
            owner.failed = true
        }

        func webView(_ view: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
            owner.failed = true
        }

        func webViewWebContentProcessDidTerminate(_ view: WKWebView) { owner.failed = true }
    }
}
