#if os(iOS)
@preconcurrency import AVFoundation
import SwiftUI
import UIKit

struct QRScanner: UIViewControllerRepresentable {
    var found: (String) -> Void

    func makeUIViewController(context: Context) -> ScannerController { ScannerController(found: found) }
    func updateUIViewController(_ controller: ScannerController, context: Context) { controller.found = found }

    @MainActor
    final class ScannerController: UIViewController, AVCaptureMetadataOutputObjectsDelegate {
        var found: (String) -> Void
        private let capture = Capture()
        private var preview: AVCaptureVideoPreviewLayer?
        private var status: UILabel?
        private var visible = false
        private var reported = false

        init(found: @escaping (String) -> Void) {
            self.found = found
            super.init(nibName: nil, bundle: nil)
        }

        @available(*, unavailable)
        required init?(coder: NSCoder) { nil }

        override func viewDidLoad() {
            super.viewDidLoad()
            view.backgroundColor = .black
            let label = UILabel()
            label.translatesAutoresizingMaskIntoConstraints = false
            label.text = "Point the camera at the bridge pairing code."
            label.textColor = .white
            label.font = .preferredFont(forTextStyle: .body)
            label.adjustsFontForContentSizeCategory = true
            label.numberOfLines = 0
            label.textAlignment = .center
            label.backgroundColor = UIColor.black.withAlphaComponent(0.7)
            view.addSubview(label)
            NSLayoutConstraint.activate([
                label.centerXAnchor.constraint(equalTo: view.centerXAnchor),
                label.leadingAnchor.constraint(greaterThanOrEqualTo: view.leadingAnchor, constant: 20),
                label.trailingAnchor.constraint(lessThanOrEqualTo: view.trailingAnchor, constant: -20),
                label.bottomAnchor.constraint(equalTo: view.safeAreaLayoutGuide.bottomAnchor, constant: -20)
            ])
            status = label
            Task { await configure() }
        }

        override func viewDidLayoutSubviews() {
            super.viewDidLayoutSubviews()
            preview?.frame = view.bounds
        }

        override func viewWillAppear(_ animated: Bool) {
            super.viewWillAppear(animated)
            visible = true
            if preview != nil, !reported { capture.setRunning(true) }
        }

        override func viewWillDisappear(_ animated: Bool) {
            super.viewWillDisappear(animated)
            visible = false
            capture.setRunning(false)
        }

        private func configure() async {
            let authorized: Bool
            switch AVCaptureDevice.authorizationStatus(for: .video) {
            case .authorized: authorized = true
            case .notDetermined: authorized = await AVCaptureDevice.requestAccess(for: .video)
            default: authorized = false
            }
            guard authorized else {
                status?.text = "Allow camera access in Settings, or use a pairing link."
                return
            }
            guard let device = AVCaptureDevice.default(for: .video), let input = try? AVCaptureDeviceInput(device: device) else {
                status?.text = "The camera is unavailable. Use a pairing link instead."
                return
            }

            let session = capture.session
            let output = AVCaptureMetadataOutput()
            guard session.canAddInput(input), session.canAddOutput(output) else {
                status?.text = "Couldn’t open the camera. Use a pairing link instead."
                return
            }
            session.addInput(input)
            session.addOutput(output)
            guard output.availableMetadataObjectTypes.contains(.qr) else {
                status?.text = "This camera can’t scan QR codes. Use a pairing link instead."
                return
            }
            output.setMetadataObjectsDelegate(self, queue: .main)
            output.metadataObjectTypes = [.qr]
            let layer = AVCaptureVideoPreviewLayer(session: session)
            layer.frame = view.bounds
            layer.videoGravity = .resizeAspectFill
            view.layer.insertSublayer(layer, at: 0)
            preview = layer
            if visible { capture.setRunning(true) }
        }

        nonisolated func metadataOutput(
            _ output: AVCaptureMetadataOutput, didOutput metadataObjects: [AVMetadataObject], from connection: AVCaptureConnection
        ) {
            guard let code = (metadataObjects.first as? AVMetadataMachineReadableCodeObject)?.stringValue else { return }
            Task { @MainActor [weak self] in
                guard let self, self.visible, !self.reported else { return }
                self.reported = true
                self.capture.setRunning(false)
                self.found(code)
            }
        }
    }
}

private final class Capture: @unchecked Sendable {
    let session = AVCaptureSession()
    private let queue = DispatchQueue(label: "app.frange.camera")

    func setRunning(_ running: Bool) {
        queue.async { [self] in
            if running, !session.isRunning { session.startRunning() }
            else if !running, session.isRunning { session.stopRunning() }
        }
    }
}
#endif
