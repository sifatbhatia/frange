import FrangeKit
import SwiftUI

/// Providers & Models: the gateway's provider inventory, key save/disconnect,
/// custom OpenAI-compatible endpoints and the ordered fallback chain. All writes
/// go through the bridge to the gateway — keys are never stored by Interfrange.
/// The main list is YOUR providers (connected or configured); the full catalog of
/// unconfigured providers lives behind "Add provider", same as the other apps.
struct ProvidersView: View {
    let client: BridgeClient
    @State private var providers: [ProviderInventoryRow]?
    @State private var providersNote = ""
    @State private var defaultModel: String?
    @State private var defaultProvider: String?
    @State private var refreshing = false
    @State private var custom: [CustomEndpoint]?
    @State private var customNote = ""
    @State private var customSheet = false
    @State private var customEditing: CustomEndpoint?
    @State private var fallback: [FallbackEntry]?
    @State private var fallbackNote = ""
    @State private var fallbackBusy = false
    @State private var newFallbackProvider = ""
    @State private var newFallbackModel = ""

    /// Connected or user-configured providers, sorted by name — the rows worth seeing.
    private var mine: [ProviderInventoryRow] {
        (providers ?? [])
            .filter { $0.authenticated == true || $0.isUserDefined == true }
            .sorted { $0.name.lowercased() < $1.name.lowercased() }
    }

    /// The catalog minus what is already set up: neither authenticated nor user-defined.
    private var candidates: [ProviderInventoryRow] {
        let taken = Set(mine.map(\.slug))
        return (providers ?? [])
            .filter { $0.authenticated != true && $0.isUserDefined != true && !taken.contains($0.slug) }
            .sorted { $0.name.lowercased() < $1.name.lowercased() }
    }

    private func detail(for provider: ProviderInventoryRow) -> String {
        let count = provider.modelCount ?? provider.models?.count ?? 0
        var text = (provider.authenticated == true ? "connected" : "not connected")
            + "  ·  " + (count == 1 ? "1 model" : "\(count) models")
        if provider.authenticated != true, let warning = provider.warning, !warning.isEmpty {
            text += "  ·  " + warning
        }
        return text
    }

    private func customDetail(_ endpoint: CustomEndpoint) -> String {
        var text = endpoint.baseUrl ?? ""
        if let keyEnv = endpoint.keyEnv, !keyEnv.isEmpty { text += "  ·  " + keyEnv }
        if let model = endpoint.model, !model.isEmpty { text += "  ·  " + model }
        return text
    }

    var body: some View {
        Form {
            Section {
                Text("Keys go straight to Hermes on this PC. Custom endpoints and the fallback chain are written to your Hermes config.")
                    .font(.caption)
                    .foregroundStyle(Theme.textFaint)
            }
            if refreshing {
                Section {
                    LoadingLabel(text: "Refreshing providers — the first probe can take up to 20 seconds…")
                }
            }
            Section(mine.isEmpty ? "Connected" : "Connected  ·  \(mine.count)") {
                if !providersNote.isEmpty {
                    Text(providersNote).foregroundStyle(Theme.textDim)
                }
                if providers != nil {
                    if mine.isEmpty {
                        Text("No providers connected yet. Add one below — the key goes straight to Hermes on this PC.")
                            .foregroundStyle(Theme.textDim)
                    } else {
                        ForEach(mine, id: \.slug) { provider in
                            NavigationLink {
                                ProviderDetailView(
                                    client: client,
                                    provider: provider,
                                    defaultModel: defaultModel,
                                    defaultProvider: defaultProvider,
                                    onChanged: { Task { await loadInventory() } }
                                )
                            } label: {
                                VStack(alignment: .leading, spacing: 2) {
                                    HStack(spacing: 6) {
                                        Text(provider.name).foregroundStyle(Theme.text).lineLimit(1)
                                        if provider.isDefault == true {
                                            Text("★").foregroundStyle(Theme.accent).accessibilityLabel("default provider")
                                        }
                                    }
                                    Text(detail(for: provider)).font(.caption).foregroundStyle(Theme.textFaint).lineLimit(2)
                                }
                            }
                        }
                    }
                } else if providersNote.isEmpty {
                    Text("Loading…").foregroundStyle(Theme.textDim)
                }
            }
            Section {
                NavigationLink {
                    AddProviderView(client: client, candidates: candidates) {
                        Task { await loadInventory() }
                    }
                } label: {
                    Text("Add provider").foregroundStyle(Theme.accent)
                }
            }
            Section(custom.map { "Custom Endpoints  ·  \($0.count)" } ?? "Custom Endpoints") {
                if !customNote.isEmpty {
                    Text(customNote).foregroundStyle(Theme.textDim)
                }
                if let custom, custom.isEmpty {
                    Text("No custom endpoints.").foregroundStyle(Theme.textDim)
                } else if let custom {
                    ForEach(custom, id: \.name) { endpoint in
                        Button {
                            customEditing = endpoint
                            customSheet = true
                        } label: {
                            VStack(alignment: .leading, spacing: 2) {
                                Text(endpoint.name).foregroundStyle(Theme.text).lineLimit(1)
                                Text(customDetail(endpoint)).font(.caption).foregroundStyle(Theme.textFaint).lineLimit(2)
                            }
                        }
                        .accessibilityLabel("Edit \(endpoint.name)")
                    }
                } else if customNote.isEmpty {
                    Text("Loading…").foregroundStyle(Theme.textDim)
                }
                Button("Add custom endpoint") {
                    customEditing = nil
                    customSheet = true
                }
                .buttonStyle(.plain)
                .foregroundStyle(Theme.accent)
            }
            Section(fallback.map { "Fallback Chain  ·  \($0.count)" } ?? "Fallback Chain") {
                Text("Tried in order when the main model fails. An entry needs both a provider and a model.")
                    .font(.caption)
                    .foregroundStyle(Theme.textFaint)
                if !fallbackNote.isEmpty {
                    Text(fallbackNote).foregroundStyle(Theme.textDim)
                }
                if let fallback, fallback.isEmpty {
                    Text("No fallback providers.").foregroundStyle(Theme.textDim)
                } else if let fallback {
                    ForEach(Array(fallback.enumerated()), id: \.offset) { index, entry in
                        HStack {
                            VStack(alignment: .leading, spacing: 2) {
                                Text("\(index + 1). \(ModelNames.pretty(entry.model))").foregroundStyle(Theme.text).lineLimit(1)
                                Text(entry.provider + (entry.keyEnv.map { "  ·  " + $0 } ?? ""))
                                    .font(.caption).foregroundStyle(Theme.textFaint).lineLimit(1)
                            }
                            Spacer(minLength: 8)
                            Button { moveFallback(from: index, by: -1) } label: {
                                Image(systemName: "chevron.up").frame(minWidth: 28, minHeight: 28).contentShape(Rectangle())
                            }
                            .buttonStyle(.plain)
                            .foregroundStyle(index > 0 && !fallbackBusy ? Theme.accent : Theme.textFaint)
                            .disabled(index == 0 || fallbackBusy)
                            .accessibilityLabel("Move \(ModelNames.pretty(entry.model)) up")
                            Button { moveFallback(from: index, by: 1) } label: {
                                Image(systemName: "chevron.down").frame(minWidth: 28, minHeight: 28).contentShape(Rectangle())
                            }
                            .buttonStyle(.plain)
                            .foregroundStyle(index < fallback.count - 1 && !fallbackBusy ? Theme.accent : Theme.textFaint)
                            .disabled(index >= fallback.count - 1 || fallbackBusy)
                            .accessibilityLabel("Move \(ModelNames.pretty(entry.model)) down")
                            Button("Remove") { removeFallback(at: index) }
                                .buttonStyle(.plain)
                                .foregroundStyle(Theme.error)
                                .disabled(fallbackBusy)
                        }
                    }
                } else if fallbackNote.isEmpty {
                    Text("Loading…").foregroundStyle(Theme.textDim)
                }
                if fallback != nil {
                    HStack {
                        TextField("provider", text: $newFallbackProvider)
                            .autocorrectionDisabled()
                            #if os(iOS)
                            .textInputAutocapitalization(.never)
                            #endif
                            .disabled(fallbackBusy)
                        TextField("model", text: $newFallbackModel)
                            .autocorrectionDisabled()
                            #if os(iOS)
                            .textInputAutocapitalization(.never)
                            #endif
                            .disabled(fallbackBusy)
                        Button("Add") { addFallback() }
                            .buttonStyle(.plain)
                            .foregroundStyle(Theme.accent)
                            .disabled(newFallbackProvider.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
                                || newFallbackModel.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
                                || fallbackBusy)
                    }
                    .accessibilityLabel("Add fallback entry")
                }
            }
        }
        .scrollContentBackground(.hidden)
        .padding()
        .background { Theme.canvas.ignoresSafeArea() }
        .navigationTitle("Providers & Models")
        .toolbar {
            ToolbarItem(placement: .primaryAction) {
                Button { Task { await refresh() } } label: { Image(systemName: "arrow.clockwise") }
                    .accessibilityLabel("Refresh providers")
                    .disabled(refreshing)
            }
        }
        #if os(iOS)
        .toolbarBackground(Theme.sidebar, for: .navigationBar)
        .toolbarBackground(.visible, for: .navigationBar)
        #endif
        .sheet(isPresented: $customSheet) {
            CustomEndpointForm(client: client, existing: customEditing) { updated in
                custom = updated
                customNote = ""
            }
        }
        .task { await load() }
    }

    private func load() async {
        await loadInventory()
        await loadCustom()
        await loadFallback()
    }

    private func loadInventory() async {
        do {
            let inventory = try await client.providers()
            providers = inventory.providers ?? []
            defaultModel = inventory.model
            defaultProvider = inventory.provider
            providersNote = ""
        } catch {
            providersNote = "Couldn't load providers — \(error.localizedDescription)"
        }
    }

    /// Manual refresh: probes every provider live on the gateway — slow once, cached after.
    private func refresh() async {
        refreshing = true
        defer { refreshing = false }
        do {
            let inventory = try await client.providers(refresh: true)
            providers = inventory.providers ?? []
            defaultModel = inventory.model
            defaultProvider = inventory.provider
            providersNote = ""
        } catch {
            providersNote = "Couldn't refresh providers — \(error.localizedDescription)"
        }
    }

    private func loadCustom() async {
        do {
            custom = try await client.customEndpoints()
            customNote = ""
        } catch {
            customNote = "Couldn't load custom endpoints — \(error.localizedDescription)"
        }
    }

    private func loadFallback() async {
        do {
            fallback = try await client.fallbackChain()
            fallbackNote = ""
        } catch {
            fallbackNote = "Couldn't load the fallback chain — \(error.localizedDescription)"
        }
    }

    // Every fallback mutation writes the whole chain; the answer is the stored list.

    private func moveFallback(from index: Int, by delta: Int) {
        guard var entries = fallback else { return }
        let target = index + delta
        guard entries.indices.contains(index), entries.indices.contains(target) else { return }
        entries.swapAt(index, target)
        fallback = entries
        writeFallback(entries)
    }

    private func removeFallback(at index: Int) {
        guard var entries = fallback, entries.indices.contains(index) else { return }
        entries.remove(at: index)
        fallback = entries
        writeFallback(entries)
    }

    private func addFallback() {
        let provider = newFallbackProvider.trimmingCharacters(in: .whitespacesAndNewlines)
        let model = newFallbackModel.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !provider.isEmpty, !model.isEmpty, var entries = fallback else { return }
        entries.append(FallbackEntry(provider: provider, model: model))
        fallback = entries
        newFallbackProvider = ""
        newFallbackModel = ""
        writeFallback(entries)
    }

    private func writeFallback(_ entries: [FallbackEntry]) {
        fallbackBusy = true
        fallbackNote = ""
        Task {
            do {
                fallback = try await client.writeFallbackChain(entries)
            } catch {
                fallbackNote = "Couldn't save the fallback chain — \(error.localizedDescription)"
                await loadFallback()
            }
            fallbackBusy = false
        }
    }
}

/// One connected provider: its models with a default-model action on each, the
/// API-key paste box (or the OAuth note), and disconnect with confirmation.
private struct ProviderDetailView: View {
    let client: BridgeClient
    let onChanged: () -> Void
    @Environment(\.dismiss) private var dismiss
    @State private var row: ProviderInventoryRow
    @State private var starredModel: String?
    @State private var key = ""
    @State private var note = ""
    @State private var noteIsError = false
    @State private var busy = false
    @State private var confirmDisconnect = false

    init(client: BridgeClient, provider: ProviderInventoryRow, defaultModel: String?, defaultProvider: String?, onChanged: @escaping () -> Void) {
        self.client = client
        self.onChanged = onChanged
        _row = State(initialValue: provider)
        let isDefaultProvider = provider.isDefault == true || defaultProvider == provider.slug
        _starredModel = State(initialValue: isDefaultProvider ? defaultModel : nil)
    }

    private var apiKey: Bool { row.authType == nil || row.authType == "api_key" }

    var body: some View {
        Form {
            Section {
                Text(row.authenticated == true ? "Connected" : "Not connected")
                    .foregroundStyle(row.authenticated == true ? Theme.textDim : Theme.error)
                if let warning = row.warning, !warning.isEmpty {
                    Text(warning).font(.caption).foregroundStyle(Theme.textFaint)
                }
            }
            Section((row.models?.count ?? 0) > 0 ? "Models  ·  \(row.models?.count ?? 0)" : "Models") {
                let models = row.models ?? []
                if models.isEmpty {
                    Text(row.authenticated == true ? "No models reported. Refresh providers to probe again." : "Connect first — the models appear once the key is saved.")
                        .foregroundStyle(Theme.textDim)
                } else {
                    ForEach(models, id: \.self) { model in
                        HStack {
                            Text(ModelNames.pretty(model)).foregroundStyle(Theme.text).lineLimit(1)
                            if starredModel == model {
                                Text("★").foregroundStyle(Theme.accent).accessibilityLabel("default model")
                            }
                            Spacer(minLength: 8)
                            if starredModel != model {
                                Button("Set as default") { Task { await setDefault(model) } }
                                    .buttonStyle(.plain)
                                    .foregroundStyle(Theme.accent)
                                    .disabled(busy)
                            }
                        }
                    }
                    Text("New chats use the default. Existing chats keep their model.")
                        .font(.caption)
                        .foregroundStyle(Theme.textFaint)
                }
            }
            Section("API Key") {
                if apiKey {
                    SecureField(row.keyEnv ?? "API key", text: $key)
                        .autocorrectionDisabled()
                        #if os(iOS)
                        .textInputAutocapitalization(.never)
                        #endif
                    Button("Save key") { Task { await saveKey() } }
                        .buttonStyle(.plain)
                        .foregroundStyle(Theme.accent)
                        .disabled(key.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || busy)
                    Text("The key is saved to your Hermes profile and never stored by Interfrange.")
                        .font(.caption)
                        .foregroundStyle(Theme.textFaint)
                } else {
                    Text("This provider uses OAuth. Run `hermes model` on the PC to sign in, then refresh.")
                        .foregroundStyle(Theme.textDim)
                }
            }
            if row.authenticated == true {
                Section {
                    Button("Disconnect", role: .destructive) { confirmDisconnect = true }
                        .disabled(busy)
                }
            }
            if !note.isEmpty {
                Section {
                    Text(note).foregroundStyle(noteIsError ? Theme.error : Theme.textDim)
                }
            }
        }
        .scrollContentBackground(.hidden)
        .padding()
        .background { Theme.canvas.ignoresSafeArea() }
        .navigationTitle(row.name)
        #if os(iOS)
        .toolbarBackground(Theme.sidebar, for: .navigationBar)
        .toolbarBackground(.visible, for: .navigationBar)
        #endif
        .confirmationDialog("Disconnect \(row.name)?", isPresented: $confirmDisconnect, titleVisibility: .visible) {
            Button("Disconnect", role: .destructive) { Task { await disconnect() } }
            Button("Cancel", role: .cancel) {}
        } message: {
            Text("The key is removed from your Hermes profile on the PC.")
        }
    }

    private func saveKey() async {
        let trimmed = key.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return }
        busy = true
        note = ""
        do {
            _ = try await client.saveProviderKey(slug: row.slug, apiKey: trimmed)
            key = ""
            note = "Key saved."
            noteIsError = false
            await reloadRow()
            onChanged()
        } catch {
            note = "Couldn't save the key — \(error.localizedDescription)"
            noteIsError = true
        }
        busy = false
    }

    /// Re-reads the cached inventory so the status and model list reflect the new key.
    private func reloadRow() async {
        if let inventory = try? await client.providers(),
           let fresh = (inventory.providers ?? []).first(where: { $0.slug == row.slug }) {
            row = fresh
        }
    }

    private func setDefault(_ model: String) async {
        busy = true
        note = ""
        do {
            try await client.setDefaultModel(model: model, provider: row.slug)
            starredModel = model
            note = "Default model set — new chats use it."
            noteIsError = false
            onChanged()
        } catch {
            note = "Couldn't set the default — \(error.localizedDescription)"
            noteIsError = true
        }
        busy = false
    }

    private func disconnect() async {
        busy = true
        do {
            try await client.disconnectProvider(slug: row.slug)
            onChanged()
            dismiss()
        } catch {
            note = "Couldn't disconnect — \(error.localizedDescription)"
            noteIsError = true
        }
        busy = false
    }
}

/// The unconfigured-catalog picker. Picking a provider swaps in the key-entry
/// form inside the same page; saving pops back to the inventory, which reloads.
private struct AddProviderView: View {
    let client: BridgeClient
    let candidates: [ProviderInventoryRow]
    let onSaved: () -> Void
    @Environment(\.dismiss) private var dismiss
    @State private var selected: ProviderInventoryRow?
    @State private var key = ""
    @State private var note = ""
    @State private var saving = false

    private func detail(for provider: ProviderInventoryRow) -> String {
        provider.authType == nil || provider.authType == "api_key" ? "paste a key" : "sign in on the PC"
    }

    var body: some View {
        Form {
            if let provider = selected {
                Section(provider.name) {
                    if provider.authType == nil || provider.authType == "api_key" {
                        SecureField(provider.keyEnv ?? "API key", text: $key)
                            .autocorrectionDisabled()
                            #if os(iOS)
                            .textInputAutocapitalization(.never)
                            #endif
                        Button("Save key") { Task { await save(provider) } }
                            .buttonStyle(.plain)
                            .foregroundStyle(Theme.accent)
                            .disabled(key.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || saving)
                        Text("The key is saved to your Hermes profile and never stored by Interfrange.")
                            .font(.caption)
                            .foregroundStyle(Theme.textFaint)
                    } else {
                        Text("This provider uses OAuth. Run `hermes model` on the PC to sign in, then refresh.")
                            .foregroundStyle(Theme.textDim)
                    }
                    if !note.isEmpty {
                        Text(note).foregroundStyle(Theme.error)
                    }
                    Button("Choose a different provider") {
                        selected = nil
                        key = ""
                        note = ""
                    }
                    .buttonStyle(.plain)
                    .foregroundStyle(Theme.textDim)
                    .disabled(saving)
                }
            } else {
                Section {
                    if candidates.isEmpty {
                        Text("Every provider in the catalog is already set up.").foregroundStyle(Theme.textDim)
                    } else {
                        ForEach(candidates, id: \.slug) { provider in
                            Button {
                                selected = provider
                            } label: {
                                VStack(alignment: .leading, spacing: 2) {
                                    Text(provider.name).foregroundStyle(Theme.text).lineLimit(1)
                                    Text(detail(for: provider)).font(.caption).foregroundStyle(Theme.textFaint)
                                }
                            }
                            .accessibilityLabel("Add \(provider.name)")
                        }
                    }
                }
            }
        }
        .scrollContentBackground(.hidden)
        .padding()
        .background { Theme.canvas.ignoresSafeArea() }
        .navigationTitle(selected?.name ?? "Add provider")
        #if os(iOS)
        .toolbarBackground(Theme.sidebar, for: .navigationBar)
        .toolbarBackground(.visible, for: .navigationBar)
        #endif
    }

    private func save(_ provider: ProviderInventoryRow) async {
        let trimmed = key.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return }
        saving = true
        note = ""
        do {
            _ = try await client.saveProviderKey(slug: provider.slug, apiKey: trimmed)
            onSaved()
            dismiss()
        } catch {
            note = "Couldn't save the key — \(error.localizedDescription)"
        }
        saving = false
    }
}

/// Add/edit sheet for one custom OpenAI-compatible endpoint. Saving or removing
/// answers the whole list, which the parent adopts.
private struct CustomEndpointForm: View {
    let client: BridgeClient
    let existing: CustomEndpoint?
    let onSaved: ([CustomEndpoint]) -> Void
    @Environment(\.dismiss) private var dismiss
    @State private var name: String
    @State private var baseUrl: String
    @State private var keyEnv: String
    @State private var model: String
    @State private var note = ""
    @State private var busy = false

    init(client: BridgeClient, existing: CustomEndpoint?, onSaved: @escaping ([CustomEndpoint]) -> Void) {
        self.client = client
        self.existing = existing
        self.onSaved = onSaved
        _name = State(initialValue: existing?.name ?? "")
        _baseUrl = State(initialValue: existing?.baseUrl ?? "")
        _keyEnv = State(initialValue: existing?.keyEnv ?? "")
        _model = State(initialValue: existing?.model ?? "")
    }

    private var canSave: Bool {
        !name.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
            && !baseUrl.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
            && !busy
    }

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    TextField("name", text: $name)
                        .autocorrectionDisabled()
                        #if os(iOS)
                        .textInputAutocapitalization(.never)
                        #endif
                    TextField("https://host/v1", text: $baseUrl)
                        .autocorrectionDisabled()
                        #if os(iOS)
                        .textInputAutocapitalization(.never)
                        .keyboardType(.URL)
                        #endif
                    TextField("KEY_ENV (optional)", text: $keyEnv)
                        .autocorrectionDisabled()
                        #if os(iOS)
                        .textInputAutocapitalization(.never)
                        #endif
                    TextField("model (optional)", text: $model)
                        .autocorrectionDisabled()
                        #if os(iOS)
                        .textInputAutocapitalization(.never)
                        #endif
                }
                if !note.isEmpty {
                    Section {
                        Text(note).foregroundStyle(Theme.error)
                    }
                }
                if existing != nil {
                    Section {
                        Button("Remove endpoint", role: .destructive) { Task { await remove() } }
                            .disabled(busy)
                    }
                }
            }
            .scrollContentBackground(.hidden)
            .background { Theme.canvas.ignoresSafeArea() }
            .navigationTitle(existing == nil ? "Add custom endpoint" : "Edit custom endpoint")
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) { Button("Save") { Task { await save() } }.disabled(!canSave) }
            }
            #if os(iOS)
            .toolbarBackground(Theme.sidebar, for: .navigationBar)
            .toolbarBackground(.visible, for: .navigationBar)
            #endif
        }
        .background { Theme.canvas.ignoresSafeArea() }
        #if os(iOS)
        .presentationBackground(Theme.canvas)
        #endif
        #if os(macOS)
        .frame(minWidth: 380, minHeight: 360)
        #endif
    }

    private func save() async {
        busy = true
        note = ""
        let trimmedName = name.trimmingCharacters(in: .whitespacesAndNewlines)
        let trimmedUrl = baseUrl.trimmingCharacters(in: .whitespacesAndNewlines)
        let trimmedKeyEnv = keyEnv.trimmingCharacters(in: .whitespacesAndNewlines)
        let trimmedModel = model.trimmingCharacters(in: .whitespacesAndNewlines)
        let endpoint = CustomEndpoint(
            name: trimmedName,
            baseUrl: trimmedUrl.isEmpty ? nil : trimmedUrl,
            keyEnv: trimmedKeyEnv.isEmpty ? nil : trimmedKeyEnv,
            model: trimmedModel.isEmpty ? nil : trimmedModel
        )
        do {
            let updated = try await client.saveCustomEndpoint(endpoint, originalName: existing?.name)
            onSaved(updated)
            dismiss()
        } catch {
            note = "Couldn't save the endpoint — \(error.localizedDescription)"
        }
        busy = false
    }

    private func remove() async {
        guard let existing else { return }
        busy = true
        note = ""
        do {
            let updated = try await client.removeCustomEndpoint(name: existing.name)
            onSaved(updated)
            dismiss()
        } catch {
            note = "Couldn't remove the endpoint — \(error.localizedDescription)"
        }
        busy = false
    }
}
