import FrangeKit
import SwiftUI
#if os(iOS)
import UIKit
#elseif os(macOS)
import AppKit
#endif

// Exact Interfrange palette tokens
private let colCanvas = Color(red: 0x12 / 255.0, green: 0x11 / 255.0, blue: 0x10 / 255.0)
private let colCharcoal = Color(red: 0x1A / 255.0, green: 0x19 / 255.0, blue: 0x18 / 255.0)
private let colRaised = Color(red: 0x23 / 255.0, green: 0x22 / 255.0, blue: 0x20 / 255.0)
private let colBorder = Color(red: 0x30 / 255.0, green: 0x2E / 255.0, blue: 0x2B / 255.0)
private let colTextBright = Color(red: 0xEF / 255.0, green: 0xEB / 255.0, blue: 0xDF / 255.0)
private let colTextDim = Color(red: 0x9A / 255.0, green: 0x97 / 255.0, blue: 0x8D / 255.0)
private let colTextFaint = Color(red: 0x6E / 255.0, green: 0x6C / 255.0, blue: 0x65 / 255.0)
private let colSky = Color(red: 0x8D / 255.0, green: 0xB8 / 255.0, blue: 0xE8 / 255.0)
private let colError = Color(red: 0xE0 / 255.0, green: 0x7B / 255.0, blue: 0x6A / 255.0)
private let colSage = Color(red: 0xB5 / 255.0, green: 0xC9 / 255.0, blue: 0x9A / 255.0)

private func browserSwiftImage(_ image: PlatformImage) -> Image {
    #if os(iOS)
    Image(uiImage: image)
    #elseif os(macOS)
    Image(nsImage: image)
    #endif
}

private func browserPixelSize(_ image: PlatformImage) -> CGSize {
    #if os(iOS)
    CGSize(width: image.size.width * image.scale, height: image.size.height * image.scale)
    #elseif os(macOS)
    image.size
    #endif
}

private func decodePlatformImage(_ data: Data) -> PlatformImage? {
    #if os(iOS)
    UIImage(data: data)
    #elseif os(macOS)
    NSImage(data: data)
    #endif
}

/// Quiet editorial inline live browser card + full-screen interactive takeover sheet
/// styled with the Interfrange warm charcoal & sky palette.
struct BrowserLiveCardView: View {
    let content: BrowserLiveContent
    let client: BridgeClient

    @State private var image: PlatformImage?
    @State private var lastEtag: String?
    @State private var liveTitle: String = ""
    @State private var liveUrl: String = ""
    @State private var liveLabel: String = ""
    @State private var expanded = false

    private var framePath: String {
        content.frameUrl ?? "/api/browser/live/\(content.sessionId)/frame"
    }

    private var statusPath: String {
        content.statusUrl ?? "/api/browser/live/\(content.sessionId)/status"
    }

    private var inputPath: String {
        content.inputUrl ?? "/api/browser/live/\(content.sessionId)/input"
    }

    private var headline: String {
        if !content.active, !liveTitle.isEmpty { return liveTitle }
        if !liveLabel.isEmpty { return liveLabel }
        if !liveTitle.isEmpty { return liveTitle }
        return "Browser"
    }

    private var ok: Bool { content.success != false }

    var body: some View {
        VStack(spacing: 0) {
            ZStack {
                colCanvas
                if let image {
                    browserSwiftImage(image)
                        .resizable()
                        .aspectRatio(contentMode: .fill)
                        .frame(maxWidth: .infinity, maxHeight: .infinity)
                        .clipped()
                } else {
                    Text(content.active ? "Loading browser view…" : (ok ? "No preview captured" : "Browser step did not complete"))
                        .font(.system(size: 12, design: .monospaced))
                        .foregroundStyle(colTextFaint)
                }
            }
            .aspectRatio(16.0 / 10.0, contentMode: .fit)

            Rectangle()
                .fill(colBorder)
                .frame(height: 1)

            HStack(spacing: 10) {
                if content.active {
                    ProgressView()
                        .controlSize(.mini)
                        .tint(colTextDim)
                } else {
                    Text(ok ? "✓" : "!")
                        .font(.system(size: 12, design: .monospaced))
                        .foregroundStyle(ok ? colSage : colError)
                }

                VStack(alignment: .leading, spacing: 1) {
                    Text(headline)
                        .font(.system(size: 13))
                        .foregroundStyle(colTextBright)
                        .lineLimit(1)
                    if !liveUrl.isEmpty {
                        Text(liveUrl.replacingOccurrences(of: "https://", with: "").replacingOccurrences(of: "http://", with: ""))
                            .font(.system(size: 11, design: .monospaced))
                            .foregroundStyle(colTextFaint)
                            .lineLimit(1)
                    }
                }

                Spacer(minLength: 0)

                Button {
                    expanded = true
                } label: {
                    Text("Control")
                        .font(.system(size: 12, design: .monospaced))
                        .foregroundStyle(colSky)
                        .padding(.horizontal, 4)
                        .padding(.vertical, 2)
                }
                .buttonStyle(.plain)
            }
            .padding(.horizontal, 12)
            .padding(.vertical, 9)
            .background(colCharcoal)
        }
        .background(colCharcoal)
        .clipShape(RoundedRectangle(cornerRadius: 10, style: .continuous))
        .overlay(
            RoundedRectangle(cornerRadius: 10, style: .continuous)
                .stroke(colBorder, lineWidth: 1)
        )
        .contentShape(RoundedRectangle(cornerRadius: 10, style: .continuous))
        .onTapGesture { expanded = true }
        .onAppear { syncMetaFromContent() }
        .onChange(of: content) { _, _ in syncMetaFromContent() }
        .task(id: "\(content.sessionId)-\(content.active)-\(content.snapshotUrl ?? "")") {
            if content.active {
                var tick = 0
                while !Task.isCancelled {
                    let (data, etag) = await client.browserLiveFrame(path: framePath, ifNoneMatch: lastEtag)
                    lastEtag = etag
                    if let data, let decoded = decodePlatformImage(data) {
                        image = decoded
                    }
                    if tick % 2 == 0, let st = await client.browserLiveStatus(path: statusPath) {
                        if let t = st["title"]?.string, !t.isEmpty { liveTitle = t }
                        if let u = st["url"]?.string, !u.isEmpty { liveUrl = u }
                        if let l = st["label"]?.string, !l.isEmpty { liveLabel = l }
                    }
                    tick += 1
                    try? await Task.sleep(for: .milliseconds(700))
                }
            } else {
                let settled = (content.snapshotUrl?.isEmpty == false) ? content.snapshotUrl! : framePath
                let (data, _) = await client.browserLiveFrame(path: settled)
                if let data, let decoded = decodePlatformImage(data) {
                    image = decoded
                }
            }
        }
        #if os(iOS)
        .fullScreenCover(isPresented: $expanded) {
            BrowserTakeoverSheet(
                framePath: framePath,
                statusPath: statusPath,
                inputPath: inputPath,
                initialImage: image,
                initialUrl: liveUrl,
                initialTitle: headline,
                client: client,
                onImageUpdated: { image = $0 }
            )
        }
        #else
        .sheet(isPresented: $expanded) {
            BrowserTakeoverSheet(
                framePath: framePath,
                statusPath: statusPath,
                inputPath: inputPath,
                initialImage: image,
                initialUrl: liveUrl,
                initialTitle: headline,
                client: client,
                onImageUpdated: { image = $0 }
            )
            .frame(minWidth: 820, minHeight: 620)
        }
        #endif
    }

    private func syncMetaFromContent() {
        if let t = content.title, !t.isEmpty { liveTitle = t }
        if let u = content.url, !u.isEmpty { liveUrl = u }
        if let l = content.label, !l.isEmpty { liveLabel = l }
    }
}

private struct BrowserTakeoverSheet: View {
    let framePath: String
    let statusPath: String
    let inputPath: String
    let initialImage: PlatformImage?
    let initialUrl: String
    let initialTitle: String
    let client: BridgeClient
    let onImageUpdated: (PlatformImage) -> Void

    @Environment(\.dismiss) private var dismiss
    @State private var image: PlatformImage?
    @State private var urlDraft: String = ""
    @State private var typeDraft: String = ""
    @State private var statusText: String = "Tap page to click · scroll or type below"
    @State private var statusIsError: Bool = false
    @State private var browserOpen: Bool = true

    var body: some View {
        VStack(spacing: 8) {
            HStack(spacing: 6) {
                keyBtn("←") { sendInput(["type": .string("back")], hint: "Back") }
                keyBtn("↻") { sendInput(["type": .string("reload")], hint: "Reloading…") }
                TextField("https://…", text: $urlDraft)
                    .textFieldStyle(.plain)
                    .font(.system(size: 12, design: .monospaced))
                    .foregroundStyle(colTextBright)
                    .padding(.horizontal, 10)
                    .padding(.vertical, 8)
                    .background(RoundedRectangle(cornerRadius: 8).fill(colRaised))
                    .overlay(RoundedRectangle(cornerRadius: 8).stroke(colBorder, lineWidth: 1))
                    .onSubmit {
                        let trimmed = urlDraft.trimmingCharacters(in: .whitespacesAndNewlines)
                        if !trimmed.isEmpty {
                            sendInput(["type": .string("navigate"), "url": .string(trimmed)], hint: "Navigating…")
                        }
                    }
                keyBtn("Done") { dismiss() }
            }

            GeometryReader { geo in
                ZStack {
                    RoundedRectangle(cornerRadius: 8, style: .continuous)
                        .fill(colCharcoal)

                    if let image {
                        browserSwiftImage(image)
                            .resizable()
                            .aspectRatio(contentMode: .fit)
                            .frame(width: geo.size.width, height: geo.size.height)
                    } else {
                        Text("Waiting for browser frame…")
                            .font(.system(size: 12, design: .monospaced))
                            .foregroundStyle(colTextFaint)
                            .frame(maxWidth: .infinity, maxHeight: .infinity)
                    }
                }
                .clipShape(RoundedRectangle(cornerRadius: 8, style: .continuous))
                .overlay(RoundedRectangle(cornerRadius: 8, style: .continuous).stroke(colBorder, lineWidth: 1))
                .contentShape(Rectangle())
                .onTapGesture(coordinateSpace: .local) { loc in
                    guard let image else { return }
                    let px = browserPixelSize(image)
                    let sw = geo.size.width, sh = geo.size.height
                    guard sw > 0, sh > 0, px.width > 0, px.height > 0 else { return }
                    let scale = min(sw / px.width, sh / px.height)
                    let rw = px.width * scale, rh = px.height * scale
                    let ox = (sw - rw) / 2.0, oy = (sh - rh) / 2.0
                    guard loc.x >= ox, loc.x <= ox + rw, loc.y >= oy, loc.y <= oy + rh else { return }
                    let nx = min(max((loc.x - ox) / rw, 0), 1)
                    let ny = min(max((loc.y - oy) / rh, 0), 1)
                    sendInput(
                        ["type": .string("click"), "nx": .number(nx), "ny": .number(ny)],
                        hint: "Click \(Int(nx * 100))%, \(Int(ny * 100))%"
                    )
                }
            }

            HStack(spacing: 6) {
                TextField("Type into focused field…", text: $typeDraft)
                    .textFieldStyle(.plain)
                    .font(.system(size: 13))
                    .foregroundStyle(colTextBright)
                    .padding(.horizontal, 10)
                    .padding(.vertical, 8)
                    .background(RoundedRectangle(cornerRadius: 8).fill(colRaised))
                    .overlay(RoundedRectangle(cornerRadius: 8).stroke(colBorder, lineWidth: 1))
                    .onSubmit { submitType() }
                keyBtn("↵") { submitType() }
                keyBtn("⌫") { sendInput(["type": .string("key"), "key": .string("Backspace")], hint: "Backspace") }
                keyBtn("↑") { sendInput(["type": .string("wheel"), "nx": .number(0.5), "ny": .number(0.5), "deltaY": .number(-420)], hint: "Scroll up") }
                keyBtn("↓") { sendInput(["type": .string("wheel"), "nx": .number(0.5), "ny": .number(0.5), "deltaY": .number(420)], hint: "Scroll down") }
            }

            HStack {
                Text(statusText)
                    .font(.system(size: 11, design: .monospaced))
                    .foregroundStyle(statusIsError ? colError : colTextFaint)
                    .lineLimit(1)
                Spacer()
                Text(browserOpen ? "interactive" : "snapshot")
                    .font(.system(size: 11, design: .monospaced))
                    .foregroundStyle(browserOpen ? colTextDim : colTextFaint)
            }
        }
        .padding(12)
        .background(colCanvas.ignoresSafeArea())
        .onAppear {
            image = initialImage
            urlDraft = initialUrl
        }
        .task {
            while !Task.isCancelled {
                await refresh(force: true)
                try? await Task.sleep(for: .milliseconds(750))
            }
        }
    }

    private func keyBtn(_ title: String, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Text(title)
                .font(.system(size: 12, design: .monospaced))
                .foregroundStyle(colSky)
                .padding(.horizontal, 10)
                .padding(.vertical, 8)
                .background(RoundedRectangle(cornerRadius: 8).fill(colRaised))
                .overlay(RoundedRectangle(cornerRadius: 8).stroke(colBorder, lineWidth: 1))
        }
        .buttonStyle(.plain)
    }

    private func submitType() {
        let t = typeDraft
        typeDraft = ""
        if t.isEmpty {
            sendInput(["type": .string("key"), "key": .string("Enter")], hint: "Enter")
        } else {
            sendInput(["type": .string("type"), "text": .string(t), "submit": .bool(true)], hint: "Typed")
        }
    }

    private func sendInput(_ payload: [String: JSONValue], hint: String) {
        statusText = hint
        statusIsError = false
        Task {
            let ok = await client.browserLiveInput(path: inputPath, payload: payload)
            if !ok {
                statusText = "Browser session closed (read-only snapshot)"
                statusIsError = true
            } else {
                await refresh(force: false)
            }
        }
    }

    private func refresh(force: Bool) async {
        let path = force ? "\(framePath)?refresh=1" : framePath
        let (data, _) = await client.browserLiveFrame(path: path)
        if let data, let decoded = decodePlatformImage(data) {
            image = decoded
            onImageUpdated(decoded)
        }
        if let st = await client.browserLiveStatus(path: statusPath) {
            if let u = st["url"]?.string, !u.isEmpty, urlDraft.isEmpty { urlDraft = u }
            browserOpen = (st["browserOpen"]?.bool == true) || (st["active"]?.bool == true)
        }
    }
}
