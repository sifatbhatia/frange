import SwiftUI
import UIKit

/// Hosts one Lynx page as a first-class SwiftUI view.
///
/// The sizing is the part that matters: a Lynx page lays itself out against the size the host
/// hands it, and `.exact` modes mean "use preferredLayoutWidth/Height" — left unset, the page laid
/// out in a ~70pt box at the top-left corner. So the page is created only once SwiftUI has given
/// the container real bounds, and every later bounds change (rotation, keyboard, tab bar) is pushed
/// into the page and re-laid out.
struct LynxHost: UIViewRepresentable {
    let route: String

    func makeUIView(context: Context) -> LynxContainer {
        LynxContainer(route: route)
    }

    func updateUIView(_ container: LynxContainer, context: Context) {
        container.update(route: route)
    }
}

final class LynxContainer: UIView {
    private var route: String
    private var lynxView: LynxView?
    private var laidOutSize: CGSize = .zero

    init(route: String) {
        self.route = route
        super.init(frame: .zero)
        backgroundColor = UIColor(FrangePalette.canvas)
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

    @objc private func reduceMotionDidChange() {
        lynxView?.updateGlobalProps(with: ["route": route, "reduceMotion": UIAccessibility.isReduceMotionEnabled])
    }

    func update(route next: String) {
        guard next != route else { return }
        route = next
        // Route change without a rebuild: hand the bundle new data rather than tearing the engine
        // down, so a running turn keeps its connection.
        lynxView?.updateGlobalProps(with: ["route": next, "reduceMotion": UIAccessibility.isReduceMotionEnabled])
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
            builder.config = LynxConfig(provider: BundleProvider())
            builder.screenSize = screen
            builder.fontScale = 1.0
        }
        view.frame = bounds
        view.layoutWidthMode = .exact
        view.layoutHeightMode = .exact
        view.preferredLayoutWidth = size.width
        view.preferredLayoutHeight = size.height
        addSubview(view)
        lynxView = view
        laidOutSize = size
        // `route` travels as init data: the bundle decides what to show, the shell does not
        // hardcode screens it cannot see.
        view.loadTemplate(fromURL: "main.lynx", initData: LynxTemplateData(dictionary: ["route": route, "reduceMotion": UIAccessibility.isReduceMotionEnabled]))
    }
}
