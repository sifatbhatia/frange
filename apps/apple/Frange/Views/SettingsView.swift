import FrangeKit
import SwiftUI

/// Settings: connection, sounds, scheduled jobs and skills — what Hermes runs for you.
/// Jobs and skills load when the sheet opens; the same RPC surface as the Windows app.
struct SettingsView: View {
    private struct Job: Identifiable {
        let id: String
        let name: String
        let detail: String
        let paused: Bool
    }

    private struct McpRow: Identifiable {
        let id: String
        let name: String
        let detail: String
        let disabled: Bool
        let configurable: Bool
    }

    private struct MachineRow: Identifiable {
        let id: String
        let name: String
        let status: String
        let detail: String
    }

    @Environment(\.dismiss) private var dismiss
    let client: BridgeClient
    @Bindable var settings: SettingsModel
    var showsCloseButton = true
    let changeAddress: @MainActor (String, String) async throws -> Void
    let disconnect: () -> Void
    @State private var showAddressEditor = false
    @State private var connection = "Checking…"
    @State private var machines: [MachineRow]?
    @State private var machinesNote = ""
    @State private var mcpServers: [McpRow]?
    @State private var mcpNote = ""
    @State private var jobs: [Job]?
    @State private var jobsNote = ""
    @State private var skills: [(String, [String])]?
    @State private var skillsNote = ""

    var body: some View {
        NavigationStack {
            Form {
                Section("Connection") {
                    Text("\(client.host)  ·  \(connection)")
                        .foregroundStyle(connection == "Connected" ? Theme.textDim : Theme.error)
                    Button("Change address or token") { showAddressEditor = true }
                        .foregroundStyle(Theme.accent)
                }
                Section {
                    NavigationLink {
                        ProvidersView(client: client)
                    } label: {
                        Text("Providers & Models").foregroundStyle(Theme.accent)
                    }
                    NavigationLink {
                        RefreshRuntimeView(client: client)
                    } label: {
                        Text("Refresh a chat's tools and prompt").foregroundStyle(Theme.accent)
                    }
                }
                Section("Sounds") {
                    Toggle("Play sounds", isOn: $settings.sounds)
                }
                #if os(iOS)
                Section("Appearance") {
                    Toggle("Experimental UI", isOn: $settings.experimentalUI)
                }
                #endif
                Section("Machines & Host") {
                    if !machinesNote.isEmpty {
                        Text(machinesNote).foregroundStyle(Theme.textDim)
                    } else if let machines, machines.isEmpty {
                        Text("No machines reported.").foregroundStyle(Theme.textDim)
                    } else if let machines {
                        ForEach(machines) { m in
                            VStack(alignment: .leading, spacing: 2) {
                                Text("\(m.name)  ·  \(m.status)")
                                    .foregroundStyle(m.status == "online" ? Theme.text : Theme.textDim)
                                Text(m.detail).font(.caption.monospaced()).foregroundStyle(Theme.textFaint)
                            }
                        }
                    } else {
                        Text("Loading…").foregroundStyle(Theme.textDim)
                    }
                }
                Section(mcpServers.map { "MCP Servers  ·  \($0.count)" } ?? "MCP Servers") {
                    if !mcpNote.isEmpty {
                        Text(mcpNote).foregroundStyle(Theme.textDim)
                    } else if let mcpServers, mcpServers.isEmpty {
                        Text("No MCP servers configured.").foregroundStyle(Theme.textDim)
                    } else if let mcpServers {
                        ForEach(mcpServers) { srv in
                            HStack(spacing: 10) {
                                VStack(alignment: .leading, spacing: 2) {
                                    Text(srv.name).font(.callout.monospaced()).foregroundStyle(srv.disabled ? Theme.textDim : Theme.text).lineLimit(1)
                                    Text(srv.detail).font(.caption.monospaced()).foregroundStyle(Theme.textFaint).lineLimit(1)
                                }
                                Spacer()
                                Button("test") {
                                    Task {
                                        _ = try? await client.testMcpServer(name: srv.name)
                                        await loadMcp()
                                    }
                                }
                                .buttonStyle(.plain)
                                .font(.caption.monospaced())
                                .foregroundStyle(Theme.textDim)
                                if srv.configurable {
                                    Button(srv.disabled ? "enable" : "disable") {
                                        Task {
                                            _ = try? await client.toggleMcpServer(name: srv.name, enabled: srv.disabled)
                                            await loadMcp()
                                        }
                                    }
                                    .buttonStyle(.plain)
                                    .font(.caption.monospaced())
                                    .foregroundStyle(Theme.accent)
                                }
                            }
                        }
                    } else {
                        Text("Loading…").foregroundStyle(Theme.textDim)
                    }
                }
                Section(jobs.map { "Scheduled Jobs  ·  \($0.count)" } ?? "Scheduled Jobs") {
                    if !jobsNote.isEmpty {
                        Text(jobsNote).foregroundStyle(Theme.textDim)
                    } else if let jobs, jobs.isEmpty {
                        Text("No scheduled jobs. Ask Hermes to schedule one.").foregroundStyle(Theme.textDim)
                    } else if let jobs {
                        ForEach(jobs) { job in
                            HStack {
                                VStack(alignment: .leading, spacing: 2) {
                                    Text(job.name).foregroundStyle(job.paused ? Theme.textDim : Theme.text).lineLimit(1)
                                    Text(job.detail).font(.caption).foregroundStyle(Theme.textFaint).lineLimit(1)
                                }
                                Spacer()
                                Button(job.paused ? "resume" : "pause") { toggle(job) }
                                    .buttonStyle(.plain)
                                    .foregroundStyle(Theme.accent)
                            }
                        }
                    } else {
                        Text("Loading…").foregroundStyle(Theme.textDim)
                    }
                }
                Section(skills.map { "Skills  ·  \($0.reduce(0) { $0 + $1.1.count })" } ?? "Skills") {
                    if !skillsNote.isEmpty {
                        Text(skillsNote).foregroundStyle(Theme.textDim)
                    } else if let skills, skills.isEmpty {
                        Text("No skills installed.").foregroundStyle(Theme.textDim)
                    } else if let skills {
                        ForEach(Array(skills.enumerated()), id: \.offset) { _, pair in
                            let (group, names) = pair
                            VStack(alignment: .leading, spacing: 2) {
                                Text(group).foregroundStyle(Theme.textDim)
                                Text(names.joined(separator: "  ·  ")).font(.caption).foregroundStyle(Theme.textFaint)
                            }
                        }
                    } else {
                        Text("Loading…").foregroundStyle(Theme.textDim)
                    }
                }
                Section {
                    Text("Ask Hermes to install or remove skills, change memory, or edit schedules — it takes effect everywhere.")
                        .font(.caption)
                        .foregroundStyle(Theme.textFaint)
                }
                Section {
                    Button("Disconnect bridge", role: .destructive, action: disconnect)
                }
            }
            .scrollContentBackground(.hidden)
            .padding()
            .background { Theme.canvas.ignoresSafeArea() }
            .navigationTitle("Settings")
            .toolbar {
                if showsCloseButton {
                    ToolbarItem(placement: .confirmationAction) { Button("Done") { dismiss() } }
                }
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
        .frame(minWidth: 380, minHeight: 420)
        #endif
        .task { await load() }
        .sheet(isPresented: $showAddressEditor) {
            ChangeBridgeAddressView(currentAddress: client.pairing.baseURL.absoluteString, changeAddress: changeAddress)
        }
    }

    private func load() async {
        if let health = try? await client.health(), health.ok == true {
            connection = "Connected"
        } else {
            connection = "Unreachable"
        }
        await loadMachines()
        await loadMcp()
        await loadJobs()
        do {
            let result: JSONValue? = try await client.rpc("skills.manage", params: ["action": .string("list")])
            if let groups = result?["skills"]?.object {
                skills = groups.map { pair in
                    (pair.key, (pair.value.array ?? []).compactMap(\.string))
                }.sorted { $0.0 < $1.0 }
                skillsNote = ""
            } else {
                skills = []
            }
        } catch {
            skillsNote = "Couldn't load skills — \(error.localizedDescription)"
        }
    }

    private func loadMachines() async {
        do {
            let res = try await client.systemMachines()
            let arr = res["machines"]?.array ?? []
            machines = arr.enumerated().map { idx, row in
                let name = row["name"]?.string ?? "local"
                let status = row["status"]?.string ?? "unknown"
                let plat = row["platform"]?.string ?? ""
                let profiles = Int(row["profilesCount"]?.number ?? 0)
                let rooms = Int(row["roomsCount"]?.number ?? 0)
                return MachineRow(id: row["id"]?.string ?? "\(idx)", name: name, status: status, detail: "\(plat)  ·  \(profiles) profiles  ·  \(rooms) rooms")
            }
            machinesNote = ""
        } catch {
            machinesNote = "Couldn't load machines — \(error.localizedDescription)"
        }
    }

    private func loadMcp() async {
        do {
            let res = try await client.mcpServers()
            let arr = res["servers"]?.array ?? []
            mcpServers = arr.compactMap { row in
                guard let name = row["name"]?.string, !name.isEmpty else { return nil }
                let status = row["status"]?.string ?? "configured"
                let transport = row["transport"]?.string ?? "stdio"
                let tools = Int(row["tools"]?.number ?? 0)
                let disabled = row["disabled"]?.bool == true
                let source = row["source"]?.string ?? "config"
                return McpRow(id: name, name: name, detail: "\(status)  ·  \(tools) tools  ·  \(transport)", disabled: disabled, configurable: source == "config")
            }
            mcpNote = ""
        } catch {
            mcpNote = "Couldn't load MCP servers — \(error.localizedDescription)"
        }
    }

    private func loadJobs() async {
        do {
            let result: JSONValue? = try await client.rpc("cron.manage", params: ["action": .string("list"), "include_disabled": .bool(true)])
            let rows = result?["jobs"]?.array ?? []
            jobs = rows.compactMap { row in
                guard let id = row["job_id"]?.string else { return nil }
                let name = row["name"]?.string ?? id
                let paused = row["enabled"]?.bool == false || row["state"]?.string == "paused"
                let schedule = row["schedule"]?.string ?? ""
                var detail = schedule + "  ·  " + (paused ? "paused" : "next \(Self.formatNext(row["next_run_at"]?.string))")
                if let last = row["last_status"]?.string, !last.isEmpty { detail += "  ·  last \(last)" }
                return Job(id: id, name: name, detail: detail, paused: paused)
            }
            jobsNote = ""
        } catch {
            jobsNote = "Couldn't load jobs — \(error.localizedDescription)"
        }
    }

    private func toggle(_ job: Job) {
        Task {
            let _: JSONValue? = try? await client.rpc("cron.manage", params: [
                "action": .string(job.paused ? "resume" : "pause"), "name": .string(job.id),
            ])
            await loadJobs()
        }
    }

    private static func formatNext(_ raw: String?) -> String {
        guard let raw else { return "—" }
        let iso = ISO8601DateFormatter()
        iso.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        guard let date = iso.date(from: raw) ?? ISO8601DateFormatter().date(from: raw) else { return "—" }
        let out = DateFormatter()
        out.dateFormat = "EEE HH:mm"
        return out.string(from: date)
    }
}

private struct ChangeBridgeAddressView: View {
    @Environment(\.dismiss) private var dismiss
    @State private var address: String
    @State private var token = ""
    @State private var busy = false
    @State private var error: String?
    let changeAddress: @MainActor (String, String) async throws -> Void

    init(currentAddress: String, changeAddress: @escaping @MainActor (String, String) async throws -> Void) {
        _address = State(initialValue: currentAddress)
        self.changeAddress = changeAddress
    }

    var body: some View {
        NavigationStack {
            Form {
                Section("Bridge address") {
                    TextField("100.x.x.x:8787 or name.ts.net:8787", text: $address)
                        .autocorrectionDisabled()
                        #if os(iOS)
                        .textInputAutocapitalization(.never)
                        .keyboardType(.URL)
                        #endif
                }
                Section {
                    SecureField("New token (optional)", text: $token)
                        .autocorrectionDisabled()
                        #if os(iOS)
                        .textInputAutocapitalization(.never)
                        #endif
                } footer: {
                    Text("Leave the token blank to keep the current one. The new connection is checked before it replaces your existing pairing.")
                }
                if let error {
                    Section { Text(error).foregroundStyle(Theme.error) }
                }
                if busy { Section { ProgressView("Checking connection…") } }
            }
            .scrollContentBackground(.hidden)
            .background { Theme.canvas.ignoresSafeArea() }
            .navigationTitle("Change connection")
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Cancel") { dismiss() }.disabled(busy)
                }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Connect") { Task { await save() } }
                        .disabled(busy || address.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
                }
            }
        }
        #if os(iOS)
        .presentationBackground(Theme.canvas)
        #endif
    }

    private func save() async {
        busy = true
        error = nil
        defer { busy = false }
        do {
            try await changeAddress(address, token)
            dismiss()
        } catch {
            if let failure = error as? BridgeFailure, case .unauthorized = failure {
                self.error = "The token wasn't accepted. Your existing pairing is unchanged."
            } else {
                self.error = "\(BridgeFailure.friendly(error, host: address)) Your existing pairing is unchanged."
            }
        }
    }
}
