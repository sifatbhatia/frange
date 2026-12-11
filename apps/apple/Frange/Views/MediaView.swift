import AVFoundation
import AVKit
import FrangeKit
import SwiftUI
import UniformTypeIdentifiers
#if os(iOS)
import QuickLook
import UIKit
#elseif os(macOS)
import AppKit
#endif

/// `frange-media:` blocks: images render inline (tap → full-window viewer),
/// audio gets a compact player row, everything else a `name · size` chip with
/// Open / Save. Fetches go through `MediaStore.shared` (bearer authed, cached per
/// id). Failures are one quiet line.
struct MediaBlockView: View {
    let name: String
    let ref: MediaRef

    var body: some View {
        if ref.isImage {
            MediaImageView(ref: ref)
        } else if ref.isAudio {
            MediaAudioView(ref: ref)
        } else if ref.isVideo {
            MediaVideoView(ref: ref)
        } else {
            MediaChipView(ref: ref)
        }
    }
}

private func mediaError(_ name: String) -> some View {
    Text("Couldn’t load \(name)")
        .font(.system(.footnote, design: .monospaced))
        .foregroundStyle(Theme.textFaint)
}

private func swiftImage(_ image: PlatformImage) -> Image {
    #if os(iOS)
    Image(uiImage: image)
    #elseif os(macOS)
    Image(nsImage: image)
    #endif
}

private let mediaLabel = Font.system(.footnote, design: .monospaced)

private func mediaFileLabel(_ ref: MediaRef) -> String {
    let size = MediaRef.formatBytes(ref.size)
    return size.isEmpty ? ref.name : "\(ref.name) · \(size)"
}

// ── image ─────────────────────────────────────────────────────────────────

private struct MediaImageView: View {
    let ref: MediaRef
    @State private var image: PlatformImage?
    @State private var failed = false
    @State private var unsupported = false
    @State private var viewer = false

    var body: some View {
        Group {
            if let image {
                swiftImage(image)
                    .resizable()
                    .aspectRatio(contentMode: .fit)
                    .frame(maxWidth: .infinity, maxHeight: 480)
                    .clipShape(RoundedRectangle(cornerRadius: 10, style: .continuous))
                    .overlay(
                        RoundedRectangle(cornerRadius: 10, style: .continuous)
                            .strokeBorder(Theme.border, lineWidth: 1)
                            .allowsHitTesting(false))
                    .contentShape(Rectangle())
                    .onTapGesture { viewer = true }
                    .accessibilityLabel("Image, \(ref.name)")
                    .accessibilityAddTraits(.isButton)
            } else if failed {
                mediaError(ref.name)
            } else if unsupported {
                MediaChipView(ref: ref)
            } else {
                LoadingLabel(text: "Loading \(ref.name)…")
            }
        }
        .task(id: ref.id) {
            guard image == nil, !failed, !unsupported else { return }
            do {
                image = try await MediaStore.shared.image(ref)
                unsupported = image == nil
            }
            catch { failed = true }
        }
        #if os(iOS)
        .sheet(isPresented: $viewer) {
            if let image { MediaImageViewer(ref: ref, image: image) }
        }
        #elseif os(macOS)
        .sheet(isPresented: $viewer) {
            if let image { MediaImageViewer(ref: ref, image: image).frame(minWidth: 560, minHeight: 420) }
        }
        #endif
    }
}

/// Full-window viewer: pinch / double-tap zoom on a dark canvas, top bar with
/// name + ShareLink (+ Save on macOS) + Close.
private struct MediaImageViewer: View {
    let ref: MediaRef
    let image: PlatformImage
    @Environment(\.dismiss) private var dismiss
    @State private var scale: CGFloat = 1
    @GestureState private var pinch: CGFloat = 1
    @State private var fileURL: URL?

    var body: some View {
        ZStack(alignment: .top) {
            Color.black.ignoresSafeArea()
            ScrollView([.horizontal, .vertical]) {
                swiftImage(image)
                    .resizable()
                    .aspectRatio(contentMode: .fit)
                    .scaleEffect(scale * pinch)
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
            }
            .gesture(
                MagnificationGesture()
                    .updating($pinch) { value, state, _ in state = value }
                    .onEnded { value in scale = min(8, max(0.5, scale * value)) })
            .onTapGesture(count: 2) { withAnimation { scale = scale > 1 ? 1 : 2.5 } }

            HStack(spacing: 14) {
                Text(ref.name)
                    .font(mediaLabel)
                    .foregroundStyle(Theme.textDim)
                    .lineLimit(1)
                Spacer()
                if let fileURL {
                    ShareLink(item: fileURL) {
                        Text("Share").font(mediaLabel).foregroundStyle(Theme.accent)
                    }
                }
                #if os(macOS)
                Button("Save") { saveFile() }
                    .font(mediaLabel).buttonStyle(InterfrangeAction(tint: Theme.textDim))
                #endif
                Button("Close") { dismiss() }
                    .font(mediaLabel).buttonStyle(InterfrangeAction(tint: Theme.textDim))
                    .keyboardShortcut(.cancelAction)
            }
            .padding(.horizontal, 14)
            .padding(.vertical, 10)
            .background(.black.opacity(0.35))
        }
        #if os(iOS)
        .persistentSystemOverlays(.hidden)
        #endif
        .task { fileURL = try? await MediaStore.shared.file(ref) }
    }

    #if os(macOS)
    private func saveFile() {
        guard let fileURL else { return }
        let panel = NSSavePanel()
        panel.nameFieldStringValue = ref.name
        guard panel.runModal() == .OK, let destination = panel.url else { return }
        try? FileManager.default.removeItem(at: destination)
        try? FileManager.default.copyItem(at: fileURL, to: destination)
    }
    #endif
}

// ── audio ─────────────────────────────────────────────────────────────────

private struct MediaAudioView: View {
    let ref: MediaRef
    @State private var player: AVPlayer?
    @State private var playing = false
    @State private var time: Double = 0
    @State private var duration: Double = 0
    @State private var failed = false
    private let ticker = Timer.publish(every: 0.25, on: .main, in: .common).autoconnect()

    var body: some View {
        Group {
            if failed {
                mediaError(ref.name)
            } else {
                HStack(spacing: 10) {
                    Button { toggle() } label: {
                        Image(systemName: playing ? "pause.fill" : "play.fill")
                            .foregroundStyle(Theme.accent)
                    }
                    .buttonStyle(.plain)
                    .disabled(player == nil)
                    .accessibilityLabel(playing ? "Pause \(ref.name)" : "Play \(ref.name)")
                    Text(clock(time))
                        .font(mediaLabel).foregroundStyle(Theme.textDim)
                    Slider(
                        value: Binding(get: { time }, set: { seek($0) }),
                        in: 0...max(duration, 0.01))
                        .tint(Theme.accent)
                    Text(clock(duration))
                        .font(mediaLabel).foregroundStyle(Theme.textDim)
                }
                .padding(.horizontal, 12)
                .padding(.vertical, 8)
                .background(Theme.raised)
                .clipShape(RoundedRectangle(cornerRadius: 10, style: .continuous))
                .overlay(
                    RoundedRectangle(cornerRadius: 10, style: .continuous)
                        .strokeBorder(Theme.border, lineWidth: 1))
            }
        }
        .task(id: ref.id) {
            guard player == nil, !failed else { return }
            do {
                let url = try await MediaStore.shared.file(ref)
                player = AVPlayer(url: url)
                if let item = player?.currentItem,
                   let loaded = try? await item.asset.load(.duration).seconds,
                   loaded.isFinite {
                    duration = loaded
                }
            } catch { failed = true }
        }
        .onReceive(ticker) { _ in
            guard let player else { return }
            let now = player.currentTime().seconds
            if now.isFinite { time = now }
            if let d = player.currentItem?.duration.seconds, d.isFinite { duration = d }
            playing = player.rate > 0
        }
        .onDisappear { player?.pause() }
    }

    private func toggle() {
        guard let player else { return }
        if playing {
            player.pause()
        } else {
            if duration > 0, time >= duration - 0.05 { player.seek(to: .zero) }
            player.play()
        }
        playing = player.rate > 0
    }

    private func seek(_ value: Double) {
        time = value
        player?.seek(to: CMTime(seconds: value, preferredTimescale: 600))
    }

    private func clock(_ seconds: Double) -> String {
        let total = max(0, Int(seconds.rounded()))
        return String(format: "%d:%02d", total / 60, total % 60)
    }
}

// ── video ─────────────────────────────────────────────────────────────────

/// Playable videos render in place with the system transport controls. If AVFoundation
/// cannot play the container (for example some WebM/MKV files), the view falls back
/// to the ordinary file chip instead of pretending the video is broken media.
private struct MediaVideoView: View {
    let ref: MediaRef
    @State private var player: AVPlayer?
    @State private var fileURL: URL?
    @State private var failed = false
    @State private var unsupported = false
    #if os(iOS)
    @State private var preview = false
    @State private var exporting = false
    @State private var exportData: Data?
    #endif

    var body: some View {
        if unsupported {
            MediaChipView(ref: ref)
        } else {
            VStack(alignment: .leading, spacing: 8) {
                Group {
                    if let player {
                        VideoPlayer(player: player)
                            .frame(maxWidth: .infinity)
                            .aspectRatio(16.0 / 9.0, contentMode: .fit)
                            .background(Color.black)
                            .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
                            .overlay(
                                RoundedRectangle(cornerRadius: 12, style: .continuous)
                                    .strokeBorder(Theme.border, lineWidth: 1)
                                    .allowsHitTesting(false))
                    } else if failed {
                        mediaError(ref.name)
                    } else {
                        LoadingLabel(text: "Loading \(ref.name)…")
                    }
                }

                HStack(spacing: 10) {
                    Text(mediaFileLabel(ref))
                        .font(mediaLabel)
                        .foregroundStyle(Theme.textDim)
                        .lineLimit(1)
                        .truncationMode(.middle)
                    Spacer()
                    Button("Open") { open() }
                        .font(mediaLabel).buttonStyle(InterfrangeAction(tint: Theme.accent))
                        .disabled(fileURL == nil)
                        .accessibilityLabel("Open \(ref.name)")
                    Button("Save") { save() }
                        .font(mediaLabel).buttonStyle(InterfrangeAction(tint: Theme.textDim))
                        .accessibilityLabel("Save \(ref.name)")
                }
            }
            .task(id: ref.id) {
                guard player == nil, !failed, !unsupported else { return }
                do {
                    let url = try await MediaStore.shared.file(ref)
                    fileURL = url
                    let asset = AVURLAsset(url: url)
                    if try await asset.load(.isPlayable) {
                        player = AVPlayer(playerItem: AVPlayerItem(asset: asset))
                    } else {
                        unsupported = true
                    }
                } catch {
                    failed = true
                }
            }
            .onDisappear { player?.pause() }
            #if os(iOS)
            .sheet(isPresented: $preview) {
                if let fileURL { QuickLookView(url: fileURL) }
            }
            .fileExporter(
                isPresented: $exporting,
                document: exportData.map(MediaDocument.init),
                contentType: .data,
                defaultFilename: ref.name
            ) { _ in }
            #endif
        }
    }

    private func open() {
        guard let fileURL else { return }
        player?.pause()
        #if os(iOS)
        preview = true
        #elseif os(macOS)
        NSWorkspace.shared.open(fileURL)
        #endif
    }

    private func save() {
        player?.pause()
        #if os(iOS)
        Task { @MainActor in exportData = try? await MediaStore.shared.data(ref); exporting = exportData != nil }
        #elseif os(macOS)
        guard let fileURL else { return }
        let panel = NSSavePanel()
        panel.nameFieldStringValue = ref.name
        guard panel.runModal() == .OK, let destination = panel.url else { return }
        try? FileManager.default.removeItem(at: destination)
        try? FileManager.default.copyItem(at: fileURL, to: destination)
        #endif
    }
}

// ── files ─────────────────────────────────────────────────────────────────

private struct MediaChipView: View {
    let ref: MediaRef
    @State private var fileURL: URL?
    @State private var failed = false
    #if os(iOS)
    @State private var preview = false
    @State private var exporting = false
    @State private var exportData: Data?
    #endif

    var body: some View {
        HStack(spacing: 10) {
            Text(label)
                .font(mediaLabel)
                .foregroundStyle(Theme.textDim)
                .lineLimit(1)
                .truncationMode(.middle)
            Spacer()
            if failed {
                mediaError(ref.name)
            } else {
                Button("Open") { open() }
                    .font(mediaLabel).buttonStyle(InterfrangeAction(tint: Theme.accent))
                    .disabled(fileURL == nil)
                    .accessibilityLabel("Open \(ref.name)")
                Button("Save") { save() }
                    .font(mediaLabel).buttonStyle(InterfrangeAction(tint: Theme.textDim))
                    .accessibilityLabel("Save \(ref.name)")
            }
        }
        .padding(.horizontal, 12)
        .padding(.vertical, 8)
        .background(Theme.raised)
        .clipShape(RoundedRectangle(cornerRadius: 10, style: .continuous))
        .overlay(
            RoundedRectangle(cornerRadius: 10, style: .continuous)
                .strokeBorder(Theme.border, lineWidth: 1))
        .task(id: ref.id) {
            guard fileURL == nil, !failed else { return }
            do { fileURL = try await MediaStore.shared.file(ref) }
            catch { failed = true }
        }
        #if os(iOS)
        .sheet(isPresented: $preview) {
            if let fileURL { QuickLookView(url: fileURL) }
        }
        .fileExporter(
            isPresented: $exporting,
            document: exportData.map(MediaDocument.init),
            contentType: .data,
            defaultFilename: ref.name
        ) { _ in }
        #endif
    }

    private var label: String {
        mediaFileLabel(ref)
    }

    private func open() {
        guard let fileURL else { return }
        #if os(iOS)
        preview = true
        #elseif os(macOS)
        NSWorkspace.shared.open(fileURL)
        #endif
    }

    private func save() {
        #if os(iOS)
        Task { @MainActor in exportData = try? await MediaStore.shared.data(ref); exporting = exportData != nil }
        #elseif os(macOS)
        guard let fileURL else { return }
        let panel = NSSavePanel()
        panel.nameFieldStringValue = ref.name
        guard panel.runModal() == .OK, let destination = panel.url else { return }
        try? FileManager.default.removeItem(at: destination)
        try? FileManager.default.copyItem(at: fileURL, to: destination)
        #endif
    }
}

#if os(iOS)
/// `fileExporter` needs a FileDocument; the bytes are already fetched.
private struct MediaDocument: FileDocument {
    static var readableContentTypes: [UTType] { [.data] }
    var data: Data
    init(data: Data) { self.data = data }
    init(configuration: ReadConfiguration) throws { data = configuration.file.regularFileContents ?? Data() }
    func fileWrapper(configuration _: WriteConfiguration) throws -> FileWrapper { FileWrapper(regularFileWithContents: data) }
}

/// A shared sheet for file chips, videos and Markdown links. The sheet keeps
/// interactive swipe dismissal and supplies an explicit exit for VoiceOver too.
struct QuickLookView: View {
    let url: URL
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            QuickLookController(url: url)
                .navigationTitle(url.lastPathComponent)
                .navigationBarTitleDisplayMode(.inline)
                .toolbar {
                    ToolbarItem(placement: .confirmationAction) {
                        Button("Done") { dismiss() }
                    }
                }
        }
        .presentationDragIndicator(.visible)
    }
}

private struct QuickLookController: UIViewControllerRepresentable {
    let url: URL

    func makeCoordinator() -> Coordinator { Coordinator(url: url) }

    func makeUIViewController(context: Context) -> QLPreviewController {
        let controller = QLPreviewController()
        controller.dataSource = context.coordinator
        return controller
    }

    func updateUIViewController(_: QLPreviewController, context _: Context) {}

    final class Coordinator: NSObject, QLPreviewControllerDataSource {
        let url: URL
        init(url: URL) { self.url = url }
        func numberOfPreviewItems(in _: QLPreviewController) -> Int { 1 }
        func previewController(_: QLPreviewController, previewItemAt _: Int) -> QLPreviewItem { url as NSURL }
    }
}
#endif

/// Inline `frange-media:` links open like the chip's Open button: download the
/// file, then QuickLook (iOS) or the default app (macOS).
enum MediaOpener {
    @MainActor static func open(_ url: URL) async -> URL? {
        guard let ref = MediaRef.parse(url.absoluteString) else { return nil }
        guard let file = try? await MediaStore.shared.file(ref) else { return nil }
        #if os(macOS)
        NSWorkspace.shared.open(file)
        return nil
        #else
        return file
        #endif
    }
}
