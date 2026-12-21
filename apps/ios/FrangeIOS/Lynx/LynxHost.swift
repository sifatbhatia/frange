import SwiftUI
import UIKit

/// Hosts the shared Lynx page as a first-class SwiftUI view.
///
/// The sizing is the part that matters: a Lynx page lays itself out against the size the host
/// hands it, and `.exact` modes mean "use preferredLayoutWidth/Height" — left unset, the page laid
/// out in a ~70pt box at the top-left corner. So the page is created only once SwiftUI has given
/// the container real bounds, and every later bounds change (rotation, keyboard, safe area) is
/// pushed into the page and re-laid out.
struct LynxHost: UIViewRepresentable {
    let route: String
    /// A pairing link delivered once per tap, without recreating the engine.
    var pairLink: String?
    let canvas: Color

    func makeUIView(context: Context) -> LynxContainer {
        LynxContainer(route: route, pairLink: pairLink, canvas: UIColor(canvas))
    }

    func updateUIView(_ container: LynxContainer, context: Context) {
        container.backgroundColor = UIColor(canvas)
        container.update(route: route, pairLink: pairLink)
    }
}

final class LynxContainer: UIView {
    private var route: String
    private var pairLink: String?
    private var lynxView: LynxView?
    private var laidOutSize: CGSize = .zero

    init(route: String, pairLink: String?, canvas: UIColor) {
        self.route = route
        self.pairLink = pairLink
        super.init(frame: .zero)
        backgroundColor = canvas
        NotificationCenter.default.addObserver(
            self,
            selector: #selector(reduceMotionDidChange),
            name: UIAccessibility.reduceMotionStatusDidChangeNotification,
            object: nil
        )
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { fatalError("init(coder:) is not used") }

    deinit {
        NotificationCenter.default.removeObserver(self)
    }

    private func props() -> [String: Any] {
        var props: [String: Any] = ["route": route, "reduceMotion": UIAccessibility.isReduceMotionEnabled, "attachments": true]
        if let pairLink { props["pairLink"] = pairLink }
        return props
    }

    @objc private func reduceMotionDidChange() {
        lynxView?.updateGlobalProps(with: props())
    }

    func update(route next: String, pairLink nextLink: String?) {
        // Data change without a rebuild: hand the bundle new data rather than tearing the
        // engine down, so a running turn keeps its connection.
        let changed = next != route || nextLink != pairLink
        route = next
        pairLink = nextLink
        if changed {
            lynxView?.updateGlobalProps(with: props())
        }
    }

    override func layoutSubviews() {
        super.layoutSubviews()
        let size = bounds.size
        guard size.width > 0, size.height > 0 else { return }

        guard let view = lynxView else {
            mount(size: size)
            return
        }
        guard size != laidOutSize else { return }
        laidOutSize = size
        view.frame = bounds
        view.preferredLayoutWidth = size.width
        view.preferredLayoutHeight = size.height
        view.triggerLayout()
    }

    private func mount(size: CGSize) {
        let screen = window?.windowScene?.screen.bounds.size ?? size
        let view = LynxView { builder in
            let config = LynxConfig(provider: BundleProvider())
            FrangeHost.install(in: config)
            builder.config = config
            builder.screenSize = screen
            builder.fontScale = 1.0
        }
        view.frame = bounds
        view.layoutWidthMode = .exact
        view.layoutHeightMode = .exact
        view.backgroundColor = .clear
        view.preferredLayoutWidth = size.width
        view.preferredLayoutHeight = size.height
        addSubview(view)
        lynxView = view
        laidOutSize = size
        // `route` and any opening pairing link travel as init data: the bundle decides what
        // to show, the shell does not hardcode screens it cannot see.
        view.loadTemplate(fromURL: "main.lynx", initData: LynxTemplateData(dictionary: props()))
    }
}
