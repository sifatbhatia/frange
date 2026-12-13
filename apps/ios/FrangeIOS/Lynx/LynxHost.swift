import SwiftUI
import UIKit

/// Hosts one Lynx page as a first-class SwiftUI view.
///
/// The sizing is the part that matters: a Lynx page lays itself out against the constraints the
/// host gives it, so the view reports its exact bounds rather than leaving the page to guess. That
/// keeps the transcript's scroll position sane across rotation and keyboard changes.
struct LynxHost: UIViewRepresentable {
    let route: String

    func makeUIView(context: Context) -> LynxView {
        let view = LynxView { builder in
            builder.config = LynxConfig(provider: BundleProvider())
            builder.fontScale = 1.0
        }
        view.layoutWidthMode = .exact
        view.layoutHeightMode = .exact
        // `route` travels as init data: the bundle decides what to show, the shell does not
        // hardcode screens it cannot see.
        view.loadTemplate(fromURL: "main.lynx", initData: LynxTemplateData(dictionary: ["route": route]))
        return view
    }

    func updateUIView(_ view: LynxView, context: Context) {
        guard context.coordinator.route != route else { return }
        context.coordinator.route = route
        // Route change without a rebuild: hand the bundle new data rather than tearing the engine
        // down, so a running turn keeps its connection.
        view.updateGlobalProps(with: ["route": route])
    }

    func makeCoordinator() -> Coordinator { Coordinator(route: route) }

    final class Coordinator {
        var route: String
        init(route: String) { self.route = route }
    }
}