import SwiftUI

struct PairingView: View {
    @Bindable var model: PairingModel
    #if os(iOS)
    @State private var scanning = false
    #endif

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 18) {
                HStack(spacing: 8) {
                    Emblem()
                    Text("Frange").font(.system(.title2, design: .monospaced)).foregroundStyle(Theme.textBright)
                }
                .accessibilityAddTraits(.isHeader)
                Text("Connect to the bridge running next to Hermes.")
                    .foregroundStyle(Theme.textDim)
                Hairline()

                TextField("Bridge address", text: $model.host, prompt: Text("100.x.x.x:8787"))
                    .frangePairingField()
                    .accessibilityLabel("Bridge address")
                SecureField("Bridge token", text: $model.token)
                    .frangePairingField()
                    .accessibilityLabel("Bridge token")
                    .onSubmit { Task { await model.connect() } }

                HStack {
                    Button("Connect") { Task { await model.connect() } }.buttonStyle(FrangeAction())
                    if model.busy { LoadingLabel(text: "Connecting…") }
                }
                .disabled(model.busy)

                if let error = model.error {
                    Text(error).font(.subheadline).foregroundStyle(Theme.error)
                }
                Hairline()
                TextField("Pairing link", text: $model.link)
                    .frangePairingField()
                    .accessibilityLabel("Pairing link")
                    .onSubmit { model.applyLink(model.link) }
                HStack {
                    Button("Use pairing link") { model.applyLink(model.link) }.buttonStyle(FrangeAction()).disabled(model.link.isEmpty)
                    #if os(iOS)
                    Spacer()
                    Button { scanning = true } label: { Label("Scan QR", systemImage: "qrcode.viewfinder") }
                        .buttonStyle(FrangeAction())
                    #endif
                }
                .disabled(model.busy)
                Button("Explore demo") { model.startDemo() }
                    .buttonStyle(FrangeAction(tint: Theme.textDim))
                    .disabled(model.busy)
            }
            .padding(26)
            .frame(maxWidth: 490)
            .frame(maxWidth: .infinity, alignment: .center)
        }
        .frangeHideBottomScrollEdge()
        .background(Theme.canvas, ignoresSafeAreaEdges: .all)
        .foregroundStyle(Theme.text)
        #if os(iOS)
        .sheet(isPresented: $scanning) {
            NavigationStack {
                QRScanner { code in
                    scanning = false
                    model.applyLink(code)
                }
                .navigationTitle("Scan pairing code")
                .toolbar { ToolbarItem(placement: .cancellationAction) { Button("Cancel") { scanning = false } } }
                .toolbarBackground(Theme.sidebar, for: .navigationBar)
                .toolbarBackground(.visible, for: .navigationBar)
            }
            .background { Theme.canvas.ignoresSafeArea() }
            .presentationBackground(Theme.canvas)
        }
        #endif
    }
}

private extension View {
    func frangePairingField() -> some View {
        self
            .textFieldStyle(.plain)
            .font(.system(.body, design: .monospaced))
            .autocorrectionDisabled()
            #if os(iOS)
            .textInputAutocapitalization(.never)
            #endif
            .padding(10)
            .background(Theme.raised)
            .overlay(Rectangle().strokeBorder(Theme.border, lineWidth: 1))
    }
}
