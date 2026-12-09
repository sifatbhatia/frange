import FrangeKit
import SwiftUI

func botPresenceColor(_ state: BotPresenceState) -> Color {
    switch state {
    case .working: return Color(red: 0x84 / 255.0, green: 0xC4 / 255.0, blue: 0x8B / 255.0)
    case .needsAnswer: return Color(red: 0xE0 / 255.0, green: 0xB4 / 255.0, blue: 0x62 / 255.0)
    case .idle: return Color(red: 0x7D / 255.0, green: 0x7A / 255.0, blue: 0x72 / 255.0)
    case .unknown: return Color(red: 0x4A / 255.0, green: 0x48 / 255.0, blue: 0x43 / 255.0)
    case .none: return .clear
    }
}

struct BotDetailView: View {
    @State private var model: BotDetailModel
    let livePresence: BotPresenceState?
    let onOpenDm: () -> Void

    @State private var skillsExpanded = false
    @State private var toolsetsExpanded = false
    @State private var mcpExpanded = false
    @State private var cronExpanded = true
    @State private var soulExpanded = false
    @State private var editorExpanded = false
    @State private var createExpanded = false

    init(
        client: BridgeClient,
        profile: String,
        title: String,
        canonicalId: String?,
        livePresence: BotPresenceState?,
        onOpenDm: @escaping () -> Void
    ) {
        self.livePresence = livePresence
        self.onOpenDm = onOpenDm
        _model = State(initialValue: BotDetailModel(
            client: client,
            profile: profile,
            title: title,
            canonicalId: canonicalId,
            initialPresence: livePresence ?? .unknown
        ))
    }

    private var effectivePresence: BotPresenceState {
        livePresence ?? model.presence
    }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 18) {
                VStack(alignment: .leading, spacing: 8) {
                    HStack(spacing: 10) {
                        Circle()
                            .fill(botPresenceColor(effectivePresence))
                            .frame(width: 10, height: 10)
                            .accessibilityLabel(BotDetailParser.presenceLabel(effectivePresence))
                        Text(model.title)
                            .font(.title2.weight(.semibold))
                            .foregroundStyle(Theme.textBright)
                    }
                    Text("profile: \(model.profile)")
                        .font(.caption.monospaced())
                        .foregroundStyle(Theme.textFaint)
                    Text(BotDetailParser.presenceLabel(effectivePresence))
                        .font(.caption.monospaced())
                        .foregroundStyle(Theme.textDim)
                    if !model.description.isEmpty {
                        Text(model.description)
                            .font(.subheadline)
                            .foregroundStyle(Theme.textDim)
                    }
                    Text(model.modelText)
                        .font(.caption.monospaced())
                        .foregroundStyle(Theme.textFaint)
                    HStack(spacing: 16) {
                        Button("Open DM", action: onOpenDm)
                            .foregroundStyle(Theme.accent)
                        Button("Edit persona") { editorExpanded.toggle() }
                            .foregroundStyle(Theme.textDim)
                        Button("+ New friend") { createExpanded.toggle() }
                            .foregroundStyle(Theme.textDim)
                    }
                    .padding(.top, 4)
                    if let error = model.error {
                        Text(error)
                            .font(.footnote)
                            .foregroundStyle(Theme.error)
                    }
                }

                if editorExpanded {
                    VStack(alignment: .leading, spacing: 10) {
                        Text("EDIT PERSONA, MODEL & FALLBACK")
                            .font(.caption.monospaced())
                            .foregroundStyle(Theme.textFaint)
                        TextField("Provider (e.g. nvidia)", text: $model.editProvider)
                            .textFieldStyle(.roundedBorder)
                        TextField("Model", text: $model.editModel)
                            .textFieldStyle(.roundedBorder)
                        TextField("Fallback provider", text: $model.editFallbackProvider)
                            .textFieldStyle(.roundedBorder)
                        TextField("Fallback model", text: $model.editFallbackModel)
                            .textFieldStyle(.roundedBorder)
                        Toggle("Seatable in groupchat rooms", isOn: $model.editSeatable)
                            .font(.footnote)
                        Text("SOUL.md").font(.caption.monospaced()).foregroundStyle(Theme.textFaint)
                        TextEditor(text: $model.editSoul)
                            .font(.caption.monospaced())
                            .frame(minHeight: 140)
                        HStack(spacing: 12) {
                            Button(model.savingConfig ? "Saving…" : "Save changes") {
                                Task { await model.saveConfig() }
                            }
                            .disabled(model.savingConfig)
                            .foregroundStyle(Theme.accent)
                            if let status = model.configStatus {
                                Text(status).font(.caption.monospaced()).foregroundStyle(Theme.accent)
                            }
                        }
                    }
                    .padding(14)
                    .background(Theme.raised)
                    .clipShape(RoundedRectangle(cornerRadius: 6))
                }

                if createExpanded {
                    VStack(alignment: .leading, spacing: 10) {
                        Text("CREATE NEW FRIEND / BOT")
                            .font(.caption.monospaced())
                            .foregroundStyle(Theme.textFaint)
                        TextField("Handle (lowercase, e.g. jordan)", text: $model.newBotName)
                            .textFieldStyle(.roundedBorder)
                        TextField("Provider", text: $model.newBotProvider)
                            .textFieldStyle(.roundedBorder)
                        TextField("Model", text: $model.newBotModel)
                            .textFieldStyle(.roundedBorder)
                        TextField("Fallback provider", text: $model.newBotFallbackProvider)
                            .textFieldStyle(.roundedBorder)
                        TextField("Fallback model", text: $model.newBotFallbackModel)
                            .textFieldStyle(.roundedBorder)
                        Toggle("Register as room-seatable", isOn: $model.newBotSeatable)
                            .font(.footnote)
                        Text("Persona / SOUL.md").font(.caption.monospaced()).foregroundStyle(Theme.textFaint)
                        TextEditor(text: $model.newBotSoul)
                            .font(.caption.monospaced())
                            .frame(minHeight: 100)
                        HStack(spacing: 12) {
                            Button(model.creatingBot ? "Creating…" : "Create friend") {
                                Task { await model.createBot() }
                            }
                            .disabled(model.creatingBot || model.newBotName.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
                            .foregroundStyle(Theme.accent)
                            if let status = model.createStatus {
                                Text(status).font(.caption.monospaced()).foregroundStyle(Theme.accent)
                            }
                        }
                    }
                    .padding(14)
                    .background(Theme.raised)
                    .clipShape(RoundedRectangle(cornerRadius: 6))
                }

                DisclosureGroup("SKILLS (\(model.skills.count))", isExpanded: $skillsExpanded) {
                    VStack(alignment: .leading, spacing: 6) {
                        ForEach(model.skills) { skill in
                            HStack {
                                Text(skill.name).font(.callout.monospaced()).foregroundStyle(Theme.text)
                                Spacer()
                                Text(skill.stateText).font(.caption.monospaced()).foregroundStyle(Theme.textFaint)
                            }
                        }
                    }
                    .padding(.top, 6)
                }

                DisclosureGroup("TOOLSETS (\(model.toolsets.count))", isExpanded: $toolsetsExpanded) {
                    VStack(alignment: .leading, spacing: 8) {
                        ForEach(model.toolsets) { ts in
                            VStack(alignment: .leading, spacing: 2) {
                                HStack {
                                    Text(ts.title).font(.callout).foregroundStyle(Theme.text)
                                    Spacer()
                                    Text(ts.detail).font(.caption.monospaced()).foregroundStyle(Theme.textFaint)
                                }
                                if ts.hasDescription {
                                    Text(ts.description).font(.footnote).foregroundStyle(Theme.textDim)
                                }
                            }
                        }
                    }
                    .padding(.top, 6)
                }

                DisclosureGroup("MCP SERVERS (\(model.mcpServers.count))", isExpanded: $mcpExpanded) {
                    VStack(alignment: .leading, spacing: 6) {
                        ForEach(model.mcpServers) { mcp in
                            HStack {
                                Text(mcp.name).font(.callout.monospaced()).foregroundStyle(Theme.text)
                                Spacer()
                                Text(mcp.detail).font(.caption.monospaced()).foregroundStyle(Theme.textFaint)
                            }
                        }
                    }
                    .padding(.top, 6)
                }

                DisclosureGroup("SCHEDULED JOBS (\(model.cronJobs.count))", isExpanded: $cronExpanded) {
                    VStack(alignment: .leading, spacing: 8) {
                        Text(model.cronNote)
                            .font(.footnote)
                            .foregroundStyle(Theme.textDim)
                        ForEach(model.cronJobs) { job in
                            HStack(alignment: .center) {
                                VStack(alignment: .leading, spacing: 2) {
                                    Text(job.title).font(.callout).foregroundStyle(Theme.text)
                                    Text(job.detail).font(.caption.monospaced()).foregroundStyle(Theme.textFaint)
                                }
                                Spacer()
                                Button(job.actionLabel) {
                                    Task { await model.toggleCron(job) }
                                }
                                .font(.footnote)
                                .foregroundStyle(Theme.accent)
                            }
                        }
                    }
                    .padding(.top, 6)
                }

                if !model.soul.isEmpty {
                    DisclosureGroup("SOUL", isExpanded: $soulExpanded) {
                        Text(model.soul)
                            .font(.caption.monospaced())
                            .foregroundStyle(Theme.textDim)
                            .textSelection(.enabled)
                            .padding(.top, 6)
                    }
                }
            }
            .frame(maxWidth: 720, alignment: .leading)
            .padding(24)
        }
        .background(Theme.canvas)
        .task(id: model.profile) {
            await model.load(refreshPresence: livePresence == nil)
        }
        .onChange(of: livePresence) { _, newValue in
            if let newValue { model.presence = newValue }
        }
    }
}
