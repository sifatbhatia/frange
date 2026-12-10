import FrangeKit
import SwiftUI
#if os(iOS)
import UIKit
#elseif os(macOS)
import AppKit
#endif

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

/// Hark-Pro-inspired inline live browser viewport card + expandable full-screen interactive takeover sheet.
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
        ZStack(alignment: .bottom) {
            RoundedRectangle(cornerRadius: 18, style: .continuous)
                .fill(Color(red: 0.055, green: 0.063, blue: 0.086))

            if let image {
                browserSwiftImage(image)
                    .resizable()
                    .aspectRatio(contentMode: .fill)
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
                    .clipped()
            } else {
                Text(content.active ? "Starting live browser…" : "Browser snapshot")
                    .font(.system(.caption, design: .monospaced))
                    .foregroundStyle(Theme.textDim)
            }

            // Bottom floating frosted status pill + circular expand button
            HStack(spacing: 8) {
                HStack(spacing: 8) {
                    if content.active {
                        ProgressView()
                            .controlSize(.small)
                            .tint(.green)
                    } else {
                        Image(systemName: ok ? "checkmark" : "exclamationmark.triangle.fill")
                            .font(.system(size: 13, weight: .bold))
                            .foregroundStyle(ok ? Color.green : Color.orange)
                    }

                    VStack(alignment: .leading, spacing: 1) {
                        Text(headline)
                            .font(.system(size: 13, weight: .medium))
                            .foregroundStyle(.white)
                            .lineLimit(1)
                        if !liveUrl.isEmpty {
                            Text(liveUrl.replacingOccurrences(of: "https://", with: "").replacingOccurrences(of: "http://", with: ""))
                                .font(.system(size: 10, design: .monospaced))
                                .foregroundStyle(Color.white.opacity(0.68))
                                .lineLimit(1)
                        }
                    }
                    Spacer(minLength: 0)
                }
                .padding(.horizontal, 12)
                .padding(.vertical, 8)
                .background(
                    Capsule(style: .continuous)
                        .fill(Color(red: 0.086, green: 0.094, blue: 0.118).opacity(0.92))
                        .overlay(Capsule(style: .continuous).stroke(Color.white.opacity(0.25), lineWidth: 1))
                )

                Button {
                    expanded = true
                } label: {
                    Image(systemName: "arrow.up.left.and.arrow.down.right")
                        .font(.system(size: 14, weight: .semibold))
                        .foregroundStyle(.white)
                        .frame(width: 40, height: 40)
                        .background(
                            Circle()
                                .fill(Color(red: 0.086, green: 0.094, blue: 0.118).opacity(0.92))
                                .overlay(Circle().stroke(Color.white.opacity(0.25), lineWidth: 1))
                        )
                }
                .buttonStyle(.plain)
            }
            .padding(10)
        }
        .aspectRatio(16.0 / 10.0, contentMode: .fit)
        .clipShape(RoundedRectangle(cornerRadius: 18, style: .continuous))
        .overlay(
            RoundedRectangle(cornerRadius: 18, style: .continuous)
                .stroke(Theme.border, lineWidth: 1)
        )
        .contentShape(RoundedRectangle(cornerRadius: 18, style: .continuous))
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
    @State private var browserOpen: Bool = true

    var body: some View {
        VStack(spacing: 8) {
            // Top bar
            HStack(spacing: 6) {
                chip("←") { sendInput(["type": .string("back")], hint: "Going back…") }
                chip("↻") { sendInput(["type": .string("reload")], hint: "Reloading…") }
                TextField("https://…", text: $urlDraft)
                    .textFieldStyle(.plain)
                    .font(.system(size: 12, design: .monospaced))
                    .foregroundStyle(.white)
                    .padding(.horizontal, 10)
                    .padding(.vertical, 8)
                    .background(RoundedRectangle(cornerRadius: 10).fill(Color(red: 0.09, green: 0.10, blue: 0.14)))
                    .overlay(RoundedRectangle(cornerRadius: 10).stroke(Color.white.opacity(0.2), lineWidth: 1))
                    .onSubmit {
                        let trimmed = urlDraft.trimmingCharacters(in: .whitespacesAndNewlines)
                        if !trimmed.isEmpty {
                            sendInput(["type": .string("navigate"), "url": .string(trimmed)], hint: "Navigating…")
                        }
                    }
                chip("Done", accent: true) { dismiss() }
            }

            // Live interactive viewport
            GeometryReader { geo in
                ZStack(alignment: .topTrailing) {
                    RoundedRectangle(cornerRadius: 14, style: .continuous)
                        .fill(Color(red: 0.025, green: 0.03, blue: 0.045))

                    if let image {
                        browserSwiftImage(image)
                            .resizable()
                            .aspectRatio(contentMode: .fit)
                            .frame(width: geo.size.width, height: geo.size.height)
                    } else {
                        Text("Waiting for browser frame…")
                            .font(.system(.caption, design: .monospaced))
                            .foregroundStyle(Theme.textDim)
                            .frame(maxWidth: .infinity, maxHeight: .infinity)
                    }

                    Text(browserOpen ? "● Interactive" : "Snapshot")
                        .font(.system(size: 11, weight: .medium))
                        .foregroundStyle(browserOpen ? Color.green : Color.gray)
                        .padding(.horizontal, 8)
                        .padding(.vertical, 4)
                        .background(Capsule().fill(Color.black.opacity(0.72)))
                        .padding(10)
                }
                .clipShape(RoundedRectangle(cornerRadius: 14, style: .continuous))
                .overlay(RoundedRectangle(cornerRadius: 14, style: .continuous).stroke(Color.white.opacity(0.18), lineWidth: 1))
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
                        hint: "Clicked (\(Int(nx * 100))%, \(Int(ny * 100))%)"
                    )
                }
            }

            // Bottom takeover input + quick keys
            HStack(spacing: 6) {
                TextField("Type into focused field…", text: $typeDraft)
                    .textFieldStyle(.plain)
                    .font(.system(size: 13))
                    .foregroundStyle(.white)
                    .padding(.horizontal, 10)
                    .padding(.vertical, 8)
                    .background(RoundedRectangle(cornerRadius: 10).fill(Color(red: 0.09, green: 0.10, blue: 0.14)))
                    .overlay(RoundedRectangle(cornerRadius: 10).stroke(Color.white.opacity(0.2), lineWidth: 1))
                    .onSubmit { submitType() }
                chip("↵") { submitType() }
                chip("⌫") { sendInput(["type": .string("key"), "key": .string("Backspace")], hint: "Backspace") }
                chip("↑") { sendInput(["type": .string("wheel"), "nx": .number(0.5), "ny": .number(0.5), "deltaY": .number(-420)], hint: "Scrolled up") }
                chip("↓") { sendInput(["type": .string("wheel"), "nx": .number(0.5), "ny": .number(0.5), "deltaY": .number(420)], hint: "Scrolled down") }
            }

            Text(statusText)
                .font(.system(size: 11, design: .monospaced))
                .foregroundStyle(Color.white.opacity(0.62))
                .frame(maxWidth: .infinity, alignment: .leading)
                .lineLimit(1)
        }
        .padding(12)
        .background(Color(red: 0.043, green: 0.051, blue: 0.071).ignoresSafeArea())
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

    private func chip(_ title: String, accent: Bool = false, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Text(title)
                .font(.system(size: 13, weight: .medium))
                .foregroundStyle(.white)
                .padding(.horizontal, 10)
                .padding(.vertical, 8)
                .background(RoundedRectangle(cornerRadius: 10).fill(accent ? Color(red: 0.12, green: 0.16, blue: 0.22) : Color(red: 0.09, green: 0.10, blue: 0.14)))
                .overlay(RoundedRectangle(cornerRadius: 10).stroke(accent ? Color.green.opacity(0.55) : Color.white.opacity(0.2), lineWidth: 1))
        }
        .buttonStyle(.plain)
    }

    private func submitType() {
        let t = typeDraft
        typeDraft = ""
        if t.isEmpty {
            sendInput(["type": .string("key"), "key": .string("Enter")], hint: "Enter")
        } else {
            sendInput(["type": .string("type"), "text": .string(t), "submit": .bool(true)], hint: "Typed text")
        }
    }

    private func sendInput(_ payload: [String: JSONValue], hint: String) {
        statusText = hint
        Task {
            let ok = await client.browserLiveInput(path: inputPath, payload: payload)
            if !ok {
                statusText = "Browser session closed (read-only snapshot)"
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
