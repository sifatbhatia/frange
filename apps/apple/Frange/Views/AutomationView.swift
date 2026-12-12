import FrangeKit
import SwiftUI

private let automationGroups: [(key: String, label: String)] = [
    ("all", "All"),
    ("scheduled", "Scheduled"),
    ("running", "Running"),
    ("needs_you", "Needs you"),
    ("review", "Review"),
    ("done", "Done"),
    ("paused", "Paused"),
]

struct AutomationView: View {
    let client: BridgeClient
    var showsCloseButton = true
    @Environment(\.dismiss) private var dismiss

    @State private var allItems: [AutomationItem] = []
    @State private var selectedGroup = "all"
    @State private var includeArchived = false
    @State private var sourceSummary = "Loading automation sources…"
    @State private var error: String?
    @State private var loading = false
    @State private var hasLoaded = false
    @State private var loadFailed = false
    @State private var busy = false
    @State private var loadVersion = 0
    @State private var selectedItem: AutomationItem?
    @State private var selectedDetail: KanbanTaskDetail?
    @State private var showNewJob = false

    private var filtered: [AutomationItem] {
        AutomationParser.filterByGroup(allItems, group: selectedGroup)
    }

    var body: some View {
        NavigationStack {
            VStack(alignment: .leading, spacing: 0) {
                VStack(alignment: .leading, spacing: 8) {
                    Text(sourceSummary)
                        .font(.caption.monospaced())
                        .foregroundStyle(Theme.textFaint)
                    if let error {
                        Text(error).font(.footnote).foregroundStyle(Theme.error)
                    }
                    ScrollView(.horizontal, showsIndicators: false) {
                        HStack(spacing: 10) {
                            ForEach(automationGroups, id: \.key) { g in
                                Button(g.label) { selectedGroup = g.key }
                                    .font(.caption.monospaced())
                                    .foregroundStyle(selectedGroup == g.key ? Theme.accent : Theme.textDim)
                            }
                        }
                    }
                    Toggle("Show archived", isOn: $includeArchived)
                        .font(.footnote)
                        .foregroundStyle(Theme.textDim)
                }
                .padding(.horizontal, 16)
                .padding(.vertical, 10)
                Hairline()

                if loadFailed && allItems.isEmpty {
                    VStack(alignment: .leading, spacing: 10) {
                        Text("Automation couldn’t load.")
                            .font(.caption.monospaced())
                            .foregroundStyle(Theme.error)
                        Button("Retry") { Task { await load() } }
                            .font(.footnote)
                            .foregroundStyle(Theme.accent)
                    }
                    .padding(20)
                    Spacer()
                } else if hasLoaded && !loading && filtered.isEmpty {
                    Text("No automation items in this view.")
                        .font(.caption.monospaced())
                        .foregroundStyle(Theme.textFaint)
                        .padding(20)
                    Spacer()
                } else {
                    List(filtered) { item in
                        HStack {
                            VStack(alignment: .leading, spacing: 3) {
                                Text("\(item.sourceBadge)  ·  \(item.statusBadge)")
                                    .font(.caption2.monospaced())
                                    .foregroundStyle(Theme.accent)
                                Text(item.title)
                                    .font(.body)
                                    .foregroundStyle(Theme.textBright)
                                    .lineLimit(1)
                                Text(item.subtitle)
                                    .font(.caption.monospaced())
                                    .foregroundStyle(Theme.textDim)
                                    .lineLimit(2)
                            }
                            Spacer()
                            if item.isCron, let jobId = item.jobId {
                                Button(item.toggleLabel) {
                                    Task { await toggleCron(item, jobId: jobId) }
                                }
                                .disabled(busy)
                                .font(.footnote)
                                .foregroundStyle(Theme.accent)
                            }
                        }
                        .contentShape(Rectangle())
                        .onTapGesture { selectedItem = item }
                        .listRowBackground(Theme.raised)
                    }
                    .scrollContentBackground(.hidden)
                }
            }
            .background(Theme.canvas)
            .navigationTitle("Automation")
            .toolbar {
                if showsCloseButton {
                    ToolbarItem(placement: .cancellationAction) { Button("Done") { dismiss() } }
                }
                ToolbarItemGroup(placement: .primaryAction) {
                    Button("+ New job") { showNewJob = true }
                    Button("Refresh") { Task { await load() } }
                }
            }
            .task(id: includeArchived) { await load() }
            .sheet(item: $selectedItem) { item in
                AutomationDetailSheet(
                    client: client,
                    item: item,
                    onChanged: { Task { await load() } }
                )
            }
            .sheet(isPresented: $showNewJob) {
                NewCronJobSheet(client: client, onCreated: { Task { await load() } })
            }
        }
        #if os(macOS)
        .frame(minWidth: 560, minHeight: 460)
        #endif
    }

    private func load() async {
        let version = loadVersion + 1
        loadVersion = version
        let archived = includeArchived
        loading = true
        error = nil
        do {
            let snap = try await client.automationList(includeArchived: archived)
            guard version == loadVersion else { return }
            allItems = snap.items
            sourceSummary = AutomationParser.buildSourceSummary(snap)
            hasLoaded = true
            loadFailed = false
        } catch let err {
            guard version == loadVersion else { return }
            loadFailed = true
            error = "Couldn’t load automation — \(BridgeFailure.friendly(err, host: client.host))"
        }
        if version == loadVersion { loading = false }
    }

    private func toggleCron(_ item: AutomationItem, jobId: String) async {
        guard !busy else { return }
        busy = true
        defer { busy = false }
        do {
            var params: [String: JSONValue] = [
                "action": .string(item.enabled ? "pause" : "resume"),
                "job_id": .string(jobId),
            ]
            if let scoped = item.scopedProfile { params["profile"] = .string(scoped) }
            try await client.automationCron(params)
            await load()
        } catch let err {
            error = "Couldn’t update job — \(BridgeFailure.friendly(err, host: client.host))"
        }
    }
}

private struct AutomationDetailSheet: View {
    let client: BridgeClient
    let item: AutomationItem
    let onChanged: () -> Void
    @Environment(\.dismiss) private var dismiss
    @State private var detail: KanbanTaskDetail?
    @State private var detailLoading = false
    @State private var detailFailed = false
    @State private var error: String?

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 12) {
                    Text("\(item.sourceBadge)  ·  \(item.statusBadge)")
                        .font(.caption.monospaced())
                        .foregroundStyle(Theme.textFaint)
                    if let error {
                        Text(error).font(.footnote).foregroundStyle(Theme.error)
                    }
                    if item.isCron {
                        Text(item.subtitle).font(.caption.monospaced()).foregroundStyle(Theme.text)
                        if let preview = item.promptPreview {
                            Text("Prompt preview (read-only):")
                                .font(.caption.monospaced())
                                .foregroundStyle(Theme.textFaint)
                            Text(preview).font(.callout).foregroundStyle(Theme.textDim)
                        }
                        if let jobId = item.jobId {
                            Button("Remove job", role: .destructive) {
                                Task { await removeJob(jobId) }
                            }
                            .padding(.top, 8)
                        }
                    } else if let d = detail {
                        if !d.base.parentIds.isEmpty {
                            Text("Parents: \(d.base.parentIds.joined(separator: ", "))")
                                .font(.caption.monospaced())
                        }
                        if !d.base.childIds.isEmpty {
                            Text("Children: \(d.base.childIds.joined(separator: ", "))")
                                .font(.caption.monospaced())
                        }
                        if let bodyText = d.body {
                            Text(bodyText).font(.callout).foregroundStyle(Theme.text)
                        }
                        if let res = d.result {
                            Text("Result: \(res)").font(.callout).foregroundStyle(Theme.textDim)
                        }
                        ForEach(d.runs) { run in
                            Text("\(run.header): \(run.detail)")
                                .font(.caption.monospaced())
                                .foregroundStyle(Theme.textDim)
                        }
                    } else if detailLoading {
                        Text("Loading task detail…")
                            .font(.caption.monospaced())
                            .foregroundStyle(Theme.textFaint)
                    } else if detailFailed {
                        VStack(alignment: .leading, spacing: 8) {
                            Text("Couldn’t load task detail.")
                                .font(.caption.monospaced())
                                .foregroundStyle(Theme.error)
                            Button("Retry") { Task { await loadDetail() } }
                                .font(.footnote)
                                .foregroundStyle(Theme.accent)
                        }
                    } else {
                        Text("No task detail is available.")
                            .font(.caption.monospaced())
                            .foregroundStyle(Theme.textFaint)
                    }
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(20)
            }
            .background(Theme.canvas)
            .navigationTitle(item.title)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Close") { dismiss() } }
            }
            .task { await loadDetail() }
        }
    }

    private func loadDetail() async {
        guard item.isKanban, let board = item.boardSlug, let tid = item.taskId else { return }
        detailLoading = true
        detailFailed = false
        error = nil
        defer { detailLoading = false }
        do {
            detail = try await client.automationKanbanTaskDetail(boardSlug: board, taskId: tid)
        } catch let err {
            detailFailed = true
            error = "Couldn’t load task detail — \(BridgeFailure.friendly(err, host: client.host))"
        }
    }

    private func removeJob(_ jobId: String) async {
        do {
            var params: [String: JSONValue] = ["action": .string("remove"), "job_id": .string(jobId)]
            if let scoped = item.scopedProfile { params["profile"] = .string(scoped) }
            try await client.automationCron(params)
            onChanged()
            dismiss()
        } catch let err {
            error = "Couldn’t remove job — \(BridgeFailure.friendly(err, host: client.host))"
        }
    }
}

private struct NewCronJobSheet: View {
    let client: BridgeClient
    let onCreated: () -> Void
    @Environment(\.dismiss) private var dismiss
    @State private var name = ""
    @State private var schedule = "0 9 * * *"
    @State private var deliver = "local"
    @State private var prompt = ""
    @State private var error: String?
    @State private var busy = false

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    TextField("Name (optional)", text: $name)
                    TextField("Schedule (e.g. 0 9 * * *)", text: $schedule)
                    TextField("Deliver (local or inbox)", text: $deliver)
                    TextField("Prompt", text: $prompt, axis: .vertical)
                        .lineLimit(3...6)
                }
                if let error {
                    Section { Text(error).foregroundStyle(Theme.error) }
                }
            }
            .scrollContentBackground(.hidden)
            .background(Theme.canvas)
            .navigationTitle("New scheduled job")
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Create") { Task { await create() } }
                        .disabled(busy || schedule.trimmingCharacters(in: .whitespaces).isEmpty || prompt.trimmingCharacters(in: .whitespaces).isEmpty)
                }
            }
        }
        #if os(macOS)
        .frame(minWidth: 400, minHeight: 320)
        #endif
    }

    private func create() async {
        busy = true
        error = nil
        do {
            var params: [String: JSONValue] = [
                "action": .string("add"),
                "schedule": .string(schedule.trimmingCharacters(in: .whitespacesAndNewlines)),
                "prompt": .string(prompt.trimmingCharacters(in: .whitespacesAndNewlines)),
            ]
            let n = name.trimmingCharacters(in: .whitespacesAndNewlines)
            if !n.isEmpty { params["name"] = .string(n) }
            let d = deliver.trimmingCharacters(in: .whitespacesAndNewlines)
            if !d.isEmpty { params["deliver"] = .string(d) }
            try await client.automationCron(params)
            onCreated()
            dismiss()
        } catch let err {
            error = "Couldn’t create job — \(BridgeFailure.friendly(err, host: client.host))"
        }
        busy = false
    }
}
