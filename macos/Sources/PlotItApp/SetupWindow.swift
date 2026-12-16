import SwiftUI

struct SetupWindow: View {
    let model: CompanionModel
    var updater: AppUpdater? = nil
    var onDone: (() -> Void)? = nil
    @State private var step = 0
    @State private var editor = MachineEditor()
    @State private var pendingStep: Int?
    @State private var reviewUnsavedChanges = false
    @Environment(\.dismiss) private var dismiss
    private let steps = [SetupStep(id: 0, title: "Plotter setup", symbol: "cable.connector"), SetupStep(id: 1, title: "Configure agent apps", symbol: "square.stack.3d.up"), SetupStep(id: 2, title: "Test connection", symbol: "checkmark.seal")]
    init(model: CompanionModel, updater: AppUpdater? = nil, initialStep: Int? = nil, onDone: (() -> Void)? = nil) { self.model = model; self.updater = updater; self.onDone = onDone; _step = State(initialValue: initialStep ?? model.setupTab) }
    private func requestStep(_ target: Int) {
        editor.pencilAdvance = nil
        guard target != step else { return }
        if editor.hasChanges { pendingStep = target; reviewUnsavedChanges = true }
        else { step = target }
    }
    private func saveAndAdvance(to target: Int) async {
        guard editor.validationMessage == nil, !editor.remoteChanged, model.serviceAvailable else { return }
        editor.applyCustomPaper()
        if editor.needsSave {
            guard await model.save(editor.draft, expectedDigest: editor.configDigest) else { return }
            if let status = model.status { editor.receive(status, force: true) }
        }
        step = target
    }
    var body: some View {
        HStack(spacing: 0) {
            VStack(alignment: .leading, spacing: 18) {
                VStack(alignment: .leading, spacing: 8) {
                    PlotItAppIcon().frame(width: 48, height: 48)
                    Text("PlotIt MCP").font(.title2.weight(.semibold))
                }
                VStack(alignment: .leading, spacing: 4) {
                    ForEach(steps) { item in navigationButton(item) }
                }
                Spacer()
                if updater != nil {
                    navigationButton(SetupStep(id: 3, title: "App settings", symbol: "gearshape"))
                }
                Text("Local connection\nNo PlotIt account required").font(.caption).foregroundStyle(.secondary)
            }.padding(22).frame(width: 225).background(.quaternary.opacity(0.3))
            Divider()
            VStack(alignment: .leading, spacing: 0) {
                ScrollView {
                    VStack(alignment: .leading, spacing: 20) {
                        switch step {
                        case 0: MachineSetup(model: model, editor: editor)
                        case 1: AgentSetupView(model: model)
                        case 3:
                            Text("App settings").font(.title2.weight(.semibold))
                            if let updater { UpdateControls(updater: updater) }
                        default: ConnectionTestView(model: model)
                        }
                    }.padding(28).frame(maxWidth: .infinity, alignment: .leading)
                }
                if let error = model.error {
                    Label(error, systemImage: "exclamationmark.circle.fill").font(.callout).foregroundStyle(.red).textSelection(.enabled).padding(.horizontal, 24).padding(.bottom, 12)
                } else if let notice = model.notice {
                    Label(notice, systemImage: "checkmark.circle").font(.callout).foregroundStyle(.secondary).padding(.horizontal, 24).padding(.bottom, 12)
                }
                Divider()
                HStack {
                    if model.busy { ProgressView().controlSize(.small); Text("Working…").font(.caption).foregroundStyle(.secondary) }
                    Spacer()
                    if (1...2).contains(step) { Button("Back") { requestStep(step - 1) }.disabled(model.busy) }
                    if step < 2 {
                        Button(editor.needsSave ? "Save & Continue" : "Continue") { Task { await saveAndAdvance(to: step + 1) } }
                            .buttonStyle(.borderedProminent).tint(.plotItSetupAccent).keyboardShortcut(.defaultAction)
                            .disabled(model.busy || !model.serviceAvailable || editor.validationMessage != nil || editor.remoteChanged)
                    } else { Button("Done") { if let onDone { onDone() } else { dismiss() } }.buttonStyle(.borderedProminent).tint(.plotItSetupAccent).keyboardShortcut(.defaultAction).disabled(model.busy) }
                }.padding(.horizontal, 28).padding(.vertical, 16)
            }.frame(minWidth: 520, maxWidth: .infinity)
        }
        .simultaneousGesture(
            TapGesture().onEnded { editor.pencilAdvance = nil },
            including: editor.pencilAdvance == nil ? .none : .all
        )
        .frame(minWidth: 746, minHeight: 680)
        .sheet(item: Binding(get: { model.agentChange }, set: { model.agentChange = $0 })) { change in ConfigurationReview(model: model, change: change) }
        .task { await model.loadAgents(); await model.loadDevices() }
        .onChange(of: model.status, initial: true) { _, status in if let status { editor.receive(status) } }
        .onChange(of: editor.hasChanges, initial: true) { _, value in model.setupHasChanges = value }
        .onDisappear { model.setupHasChanges = false }
        .onChange(of: step) { _, value in model.setupTab = value }
        .onChange(of: model.setupTab) { _, value in requestStep(value) }
        .confirmationDialog("Save your machine changes before continuing?", isPresented: $reviewUnsavedChanges) {
            Button("Save & Continue") { if let target = pendingStep { Task { await saveAndAdvance(to: target) } } }.disabled(editor.validationMessage != nil || editor.remoteChanged || model.busy)
            Button("Discard Changes", role: .destructive) { if let status = model.status { editor.receive(status, force: true) }; if let target = pendingStep { step = target } }
            Button("Keep Editing", role: .cancel) { model.setupTab = step }
        } message: { Text("Your paper, pen calibration and machine settings have unsaved changes.") }
    }

    private func navigationButton(_ item: SetupStep) -> some View {
        Button { requestStep(item.id) } label: {
            HStack(spacing: 9) {
                Image(systemName: item.symbol).frame(width: 20)
                Text(item.title).font(.callout.weight(step == item.id ? .semibold : .regular))
            }
            .foregroundStyle(step == item.id ? Color.plotItMagenta : .primary)
            .padding(10)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(step == item.id ? Color.plotItMagenta.opacity(0.1) : .clear, in: .rect(cornerRadius: 8))
        }
        .buttonStyle(.plain)
        .accessibilityAddTraits(step == item.id ? .isSelected : [])
    }

}
private struct SetupStep: Identifiable { let id: Int; let title: String; let symbol: String }

private struct FullRowDisclosureStyle: DisclosureGroupStyle {
    func makeBody(configuration: Configuration) -> some View {
        VStack(alignment: .leading, spacing: 10) {
            Button {
                withAnimation { configuration.isExpanded.toggle() }
            } label: {
                HStack(spacing: 6) {
                    Image(systemName: "chevron.right")
                        .font(.caption.weight(.semibold))
                        .rotationEffect(.degrees(configuration.isExpanded ? 90 : 0))
                        .foregroundStyle(.secondary).accessibilityHidden(true)
                    configuration.label
                    Spacer(minLength: 0)
                }.frame(maxWidth: .infinity, alignment: .leading).contentShape(.rect)
            }.buttonStyle(.plain)
                .accessibilityValue(configuration.isExpanded ? "Expanded" : "Collapsed")
            if configuration.isExpanded { configuration.content }
        }
    }
}

struct SectionHeading: View {
    let title: String
    let subtitle: String
    var body: some View { VStack(alignment: .leading, spacing: 8) { Text(title).font(.title2.weight(.semibold)); Text(subtitle).font(.callout).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true) } }
}

struct MachineSetup: View {
    let model: CompanionModel
    @Bindable var editor: MachineEditor
    @State private var advanced = false
    @State private var captureOrigin = false
    @State private var showPaperPosition = false
    @FocusState private var focusedPenHeight: PenHeight?
    private var papers: [PaperPreset] { model.status?.paperPresets ?? [] }
    private var canEdit: Bool { !model.active && !model.busy && model.serviceAvailable && !editor.remoteChanged }
    private var pencilReadiness: String {
        if editor.needsSave { return "Save your machine settings to use Pencil Setup." }
        if !model.connected { return "Connect the plotter to use Pencil Setup." }
        if model.status?.ready != true { return "Set the drawing origin to start Pencil Setup." }
        if model.active { return "Wait for the plotter to stop before starting." }
        return model.status?.controlBlocker ?? "Wait for the plotter to be ready."
    }
    var body: some View {
        VStack(alignment: .leading, spacing: 18) {
            SectionHeading(title: "Plotter setup", subtitle: "Connect the plotter, set the drawing origin, then check pencil contact at any paper corner.")
            if editor.remoteChanged {
                VStack(alignment: .leading, spacing: 8) {
                    Label("Settings changed in another window or agent.", systemImage: "arrow.triangle.2.circlepath").font(.callout)
                    Text("Reload the saved settings before making further changes.").font(.caption).foregroundStyle(.secondary)
                    Button("Reload Saved Settings") { if let status = model.status { editor.receive(status, force: true) } }
                }.padding(12).background(.quaternary, in: RoundedRectangle(cornerRadius: 8))
            }
            connectionControls
            PencilSetupControls(model: model, editor: editor, readiness: pencilReadiness)
            machineControls
            paperControls
            penHeightControls
            advancedControls
            HStack {
                Button("Save Settings") { editor.applyCustomPaper(); Task { await model.save(editor.draft, expectedDigest: editor.configDigest) } }
                    .disabled(!canEdit || editor.validationMessage != nil || !editor.needsSave)
                Spacer()
            }
            if editor.hasChanges { Text("Saving changes here disconnects the plotter and requires a new origin.").font(.caption).foregroundStyle(.secondary) }
            if let validation = editor.validationMessage, editor.penHeightValidation == nil { Label(validation, systemImage: "exclamationmark.circle").font(.caption).foregroundStyle(.red) }
            PenHeightSheetControls(model: model)
                .disabled(editor.needsSave || editor.remoteChanged || model.active || model.busy || !model.serviceAvailable)
            Text("Hardware profiles are experimental until independently tested on the matching machine.").font(.caption).foregroundStyle(.secondary)
        }
        .onChange(of: focusedPenHeight) { previous, _ in
            if let previous { editor.finishPenHeightEdit(previous) }
        }
        .onChange(of: editor.paperFormat) { editor.selectPaper(papers) }
        .onChange(of: editor.customWidth) { editor.applyCustomPaper() }
        .onChange(of: editor.customHeight) { editor.applyCustomPaper() }
        .sheet(isPresented: $showPaperPosition) {
            PaperLoadingSetup(model: model)
        }
        .confirmationDialog("Use the carriage’s current physical position as the origin?", isPresented: $captureOrigin) {
            Button("Set Origin") { Task { await model.perform("origin", success: "Origin established.") } }
        } message: { Text("Make sure the carriage is in the intended starting position and the paper is secured.") }
    }

    private var connectionControls: some View {
        PlotterSetupSection("Connection and origin", icon: "cable.connector") {
            HStack(alignment: .firstTextBaseline, spacing: 12) {
                VStack(alignment: .leading, spacing: 3) {
                    Label(model.connected ? "Connected" : "Disconnected",
                        systemImage: model.connected ? "checkmark.circle.fill" : "circle")
                        .foregroundStyle(model.connected ? Color.primary : .secondary)
                    if model.connected, let firmware = model.status?.runner?.firmware {
                        Text("Firmware \(firmware)").font(.caption).foregroundStyle(.secondary)
                    }
                }
                Spacer()
                if model.connected {
                    PlotterConnectionButton(model: model).buttonStyle(.bordered)
                } else {
                    PlotterConnectionButton(model: model)
                        .buttonStyle(.borderedProminent)
                        .tint(.plotItSetupAccent)
                        .disabled(editor.needsSave || !editor.validPaper || editor.remoteChanged)
                }
            }
            if model.connected {
                Divider()
                VStack(alignment: .leading, spacing: 8) {
                    HStack(alignment: .firstTextBaseline, spacing: 12) {
                        Label(model.status?.ready == true ? "Origin set" : "Origin required",
                            systemImage: model.status?.ready == true ? "checkmark.circle" : "scope")
                            .font(.subheadline.weight(.medium))
                        Spacer()
                        HStack(spacing: 8) {
                            Button("Set Origin…", systemImage: "scope") { captureOrigin = true }
                                .help("Set the carriage’s current position as the drawing origin")
                            Button("Return to Origin", systemImage: "arrow.uturn.backward") {
                                Task { await model.returnToOrigin() }
                            }
                            .disabled(!model.canReturnToOrigin || editor.needsSave)
                            .help("Raise the pencil and move the carriage to the drawing origin")
                        }
                        .buttonStyle(.bordered)
                        .labelStyle(.titleAndIcon)
                        .disabled(!canEdit)
                    }
                    if model.status?.ready != true {
                        Text("Position the carriage at your drawing origin, then choose Set Origin.")
                            .font(.caption).foregroundStyle(.secondary)
                    }
                }
            } else if editor.needsSave {
                Text("Review the machine and paper settings below, then save to connect.")
                    .font(.caption).foregroundStyle(.secondary)
            }
            Divider()
            HStack(alignment: .firstTextBaseline, spacing: 12) {
                VStack(alignment: .leading, spacing: 3) {
                    Text("Paper-loading position").font(.subheadline.weight(.medium))
                    Text(model.status?.paperLoadingPosition?.coordinates ?? "Not set")
                        .font(.caption).foregroundStyle(.secondary).monospacedDigit()
                }
                Spacer()
                Button("Set Position…") { showPaperPosition = true }
                    .buttonStyle(.bordered)
                    .disabled(!model.canReturnToOrigin || editor.needsSave || editor.remoteChanged)
                    .help("Choose and save where the raised carriage should go when loading paper")
            }
        }
    }

    private var machineControls: some View {
        PlotterSetupSection("Machine and USB", icon: "desktopcomputer") {
            settingsPicker("Machine", selection: $editor.draft.profile) {
                ForEach(Machine.profiles, id: \.0) { item in Text(item.1).tag(item.0) }
            }
            Divider()
            settingsPicker("USB device", selection: $editor.draft.device) {
                Text("Auto-detect one EBB plotter").tag("")
                ForEach(model.devices) { device in Text(device.path).tag(device.id) }
                if !editor.draft.device.isEmpty && !model.devices.contains(where: { $0.path == editor.draft.device }) {
                    Text("\(editor.draft.device) · unavailable").tag(editor.draft.device)
                }
            }
            Divider()
            HStack(alignment: .firstTextBaseline, spacing: 12) {
                Text(model.deviceHint).font(.caption).foregroundStyle(.secondary)
                    .fixedSize(horizontal: false, vertical: true)
                Spacer()
                Button("Refresh Devices", systemImage: "arrow.clockwise") { Task { await model.loadDevices() } }
                    .buttonStyle(.bordered).labelStyle(.titleAndIcon).disabled(model.loadingDevices)
            }
        }
        .disabled(!canEdit)
    }

    private var paperControls: some View {
        PlotterSetupSection("Paper and orientation", icon: "doc") {
            settingsPicker("Paper format", selection: $editor.paperFormat) {
                ForEach(papers) { paper in Text(paper.name).tag(paper.id) }
                Divider()
                Text("Custom…").tag("custom")
            }
            Divider()
            if editor.paperFormat == "custom" {
                LabeledContent("Dimensions") {
                    HStack(spacing: 6) {
                        TextField("Width", text: $editor.customWidth).accessibilityLabel("Paper width in millimetres")
                        Text("×").foregroundStyle(.secondary)
                        TextField("Height", text: $editor.customHeight).accessibilityLabel("Paper height in millimetres")
                        Text("mm").foregroundStyle(.secondary)
                    }
                    .frame(maxWidth: 190)
                }
            } else {
                LabeledContent("Dimensions", value: "\(editor.draft.widthMm.formatted()) × \(editor.draft.heightMm.formatted()) mm")
            }
            Divider()
            settingsPicker("Machine orientation", selection: $editor.draft.rotation) {
                ForEach([0, 90, 180, 270], id: \.self) { Text("\($0)°").tag($0) }
            }
            PaperOriginDiagram(rotation: editor.draft.rotation)
        }
        .disabled(!canEdit)
    }

    private var penHeightControls: some View {
        PlotterSetupSection("Saved pen heights", icon: "slider.horizontal.3") {
            penHeightRow(.up)
            Divider()
            penHeightRow(.down)
            if let warning = editor.penHeightValidation {
                Label(warning, systemImage: "exclamationmark.circle")
                    .font(.caption).foregroundStyle(.red)
            }
            if model.connected {
                Divider()
                HStack {
                    Text("Test the saved heights").font(.caption).foregroundStyle(.secondary)
                    Spacer()
                    Button("Test Pen Up") { Task { await model.perform("pen", ["down": false]) } }
                    Button("Test Pen Down") { Task { await model.perform("pen", ["down": true]) } }
                }
                .buttonStyle(.bordered)
            }
        }
        .disabled(!canEdit)
    }

    private var advancedControls: some View {
        GroupBox {
            DisclosureGroup("Advanced machine settings", isExpanded: $advanced) {
                settingsPicker("Servo", selection: $editor.draft.servo) {
                    Text("Standard").tag("standard")
                    Text("Brushless").tag("brushless")
                }
                TextField("Offline firmware target", text: $editor.draft.firmware)
                TextField("Drawing speed · mm/s", value: $editor.draft.speed, format: .number)
                TextField("Travel speed · mm/s", value: $editor.draft.travelSpeed, format: .number)
            }
            .disclosureGroupStyle(FullRowDisclosureStyle())
            .padding(6)
        }
        .labeledContentStyle(PlotterSetupRowStyle())
        .disabled(!canEdit)
    }

    private func settingsPicker<Value: Hashable, Options: View>(
        _ title: String, selection: Binding<Value>, @ViewBuilder options: () -> Options
    ) -> some View {
        LabeledContent(title) {
            Picker(title, selection: selection, content: options)
                .labelsHidden().pickerStyle(.menu)
        }
    }

    private func penHeightRow(_ height: PenHeight) -> some View {
        let valid = editor.validPenHeight(height)
        return LabeledContent(height.title) {
            HStack(spacing: 8) {
                Slider(value: Binding(get: { editor.draft[keyPath: height.keyPath] },
                                      set: { editor.slidePenHeight(height, value: $0) }), in: 0...100)
                    .labelsHidden()
                    .accessibilityLabel(height.title)
                HStack(spacing: 4) {
                    TextField(height.title, text: Binding(
                        get: { editor.penHeightText(height, editing: focusedPenHeight == height) },
                        set: { editor.editPenHeight(height, text: $0) }
                    ))
                    .textFieldStyle(.roundedBorder)
                    .multilineTextAlignment(.trailing)
                    .monospacedDigit()
                    .frame(width: 74)
                    .overlay {
                        if !valid {
                            RoundedRectangle(cornerRadius: 5).strokeBorder(.red)
                                .allowsHitTesting(false).accessibilityHidden(true)
                        }
                    }
                    .focused($focusedPenHeight, equals: height)
                    .onSubmit {
                        if editor.validPenHeight(height) { focusedPenHeight = nil }
                    }
                    .submitScope()
                    .accessibilityLabel("\(height.title) percentage")
                    .accessibilityHint("Enter a value from 0 to 100 percent.")
                    Text("%").foregroundStyle(.secondary).accessibilityHidden(true)
                }
            }
            .frame(maxWidth: 246)
        }
    }
}

struct PlotterSetupSection<Content: View>: View {
    let title: String
    let icon: String
    let content: Content

    init(_ title: String, icon: String, @ViewBuilder content: () -> Content) {
        self.title = title
        self.icon = icon
        self.content = content()
    }

    var body: some View {
        GroupBox {
            VStack(alignment: .leading, spacing: 10) {
                content
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(6)
        } label: {
            Label {
                Text(title)
            } icon: {
                Image(systemName: icon).frame(width: 16)
            }
            .font(.headline)
        }
        .labeledContentStyle(PlotterSetupRowStyle())
    }
}

private struct PlotterSetupRowStyle: LabeledContentStyle {
    func makeBody(configuration: Configuration) -> some View {
        HStack(alignment: .firstTextBaseline, spacing: 12) {
            configuration.label
            Spacer(minLength: 8)
            configuration.content
        }
    }
}

extension Color {
    static let plotItSetupAccent = Color(red: 0.72, green: 0, blue: 0.46)
}

private struct CalibrationRuler: View {
    let guide: PenHeightGuide

    var body: some View {
        HStack(spacing: 20) {
            VStack(spacing: 0) {
                ForEach(guide.ticks.indices, id: \.self) { index in
                    let endpoint = index == 0 || index == guide.ticks.count - 1
                    HStack(spacing: 8) {
                        Text(guide.ticks[index])
                            .font(.callout.monospacedDigit().weight(endpoint ? .semibold : .regular))
                            .frame(width: 64, alignment: .trailing)
                        ZStack(alignment: .leading) {
                            Rectangle().frame(width: 2)
                                .padding(.top, index == 0 ? 10 : 0)
                                .padding(.bottom, index == guide.ticks.count - 1 ? 10 : 0)
                            Capsule().frame(width: endpoint ? 16 : 10, height: 2)
                        }.frame(width: 16, alignment: .leading)
                        Capsule().frame(width: 48, height: 2)
                    }
                    .frame(height: 20)
                    .foregroundStyle(endpoint ? Color.accentColor : Color.primary)
                }
            }
            .accessibilityElement(children: .ignore)
            .accessibilityLabel("Tick heights from top to bottom")
            .accessibilityValue(guide.ticks.joined(separator: ", "))
            VStack(alignment: .leading, spacing: 10) {
                Label("Start at \(guide.ticks.first ?? "") · Pen up", systemImage: "arrow.up.to.line")
                    .foregroundStyle(Color.accentColor)
                Spacer(minLength: 4)
                Text(guide.step).fixedSize(horizontal: false, vertical: true)
                Spacer(minLength: 4)
                Label("Finish at \(guide.ticks.last ?? "") · Pen down", systemImage: "arrow.down.to.line")
                    .foregroundStyle(Color.accentColor)
            }
            .font(.callout.weight(.medium))
            .frame(minHeight: CGFloat(guide.ticks.count) * 20)
        }
        .fixedSize(horizontal: false, vertical: true)
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(12)
        .background(.background, in: RoundedRectangle(cornerRadius: 8))
    }
}

struct PenHeightSheetControls: View {
    let model: CompanionModel

    var body: some View {
        PlotterSetupSection("Pen height calibration", icon: "ruler") {
            if let guide = model.status?.penHeightGuide {
                if guide.ticks.isEmpty {
                    Text(guide.step).foregroundStyle(.secondary)
                } else {
                    Text("Read each ruler from top to bottom using your saved heights.")
                    CalibrationRuler(guide: guide)
                    Text("Find the first continuous line at each corner and in the center. The second center column repeats the test in reverse.")
                        .font(.callout).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true)
                }
            }
            Button("Prepare Calibration Sheet") { Task { await model.perform("prepare_pen_height_sheet") } }
                .disabled(model.status?.configured != true || model.status?.preparing == true)
            if let job = model.status?.lastJob, job.kind == "pen-height-sheet" {
                if job.status == "preparing" {
                    ProgressView("Preparing sheet…")
                } else if job.status == "pending" {
                    if let path = job.previewPath { DrawingPreview(path: path).equatable() }
                    Button("Plot Calibration Sheet") { Task { await model.perform("start_job", ["id": job.id]) } }
                        .disabled(!model.armed)
                } else if let error = job.error {
                    Text(error).foregroundStyle(.red)
                }
            }
        }
    }
}

struct PaperOriginDiagram: View {
    let rotation: Int
    var body: some View {
        HStack(alignment: .center, spacing: 14) {
            ZStack(alignment: .topLeading) {
                RoundedRectangle(cornerRadius: 4).stroke(.secondary.opacity(0.4)).frame(width: 48, height: 64)
                Circle().fill(Color.plotItMagenta).frame(width: 5, height: 5).offset(x: 7, y: 7)
                Image(systemName: "arrow.right").font(.caption2).foregroundStyle(Color.plotItMagenta).offset(x: 16, y: 3)
                Image(systemName: "arrow.down").font(.caption2).foregroundStyle(Color.plotItMagenta).offset(x: 4, y: 17)
            }.accessibilityHidden(true)
            Text("Paper origin is the drawing’s starting point. Machine orientation (\(rotation)°) maps drawing coordinates to your plotter; it does not change the paper size.")
                .font(.caption).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true)
        }.padding(.vertical, 4)
    }
}

struct AgentSetupView: View {
    let model: CompanionModel
    @State private var advanced = false
    var body: some View {
        VStack(alignment: .leading, spacing: 18) {
            SectionHeading(title: "Bring your agent", subtitle: "Add PlotIt to the apps you use. Review the change before installing; your existing connections stay in place.")
            ForEach(model.agents) { agent in
                VStack(alignment: .leading, spacing: 12) {
                    HStack(spacing: 10) {
                        Image(systemName: agent.symbol).font(.title3).foregroundStyle(Color.plotItMagenta).frame(width: 26)
                        VStack(alignment: .leading, spacing: 3) {
                            Text(agent.name).font(.headline)
                            let live = model.serviceAvailable && model.status?.agents.contains { agent.matches(clientName: $0.name) } == true
                            Text(live ? "Agent connected" : agent.configured ? "Configured · open a new agent session" : "Ready to configure").font(.caption).foregroundStyle(live ? Color.green : Color.secondary)
                        }
                        Spacer()
                        if agent.configured { Image(systemName: "checkmark.circle.fill").foregroundStyle(Color.plotItMagenta).accessibilityLabel("Configured") }
                    }
                    HStack {
                        Button(agent.configured ? "Remove…" : "Install…") { Task { await model.previewChange(agent, operation: agent.configured ? "remove" : "install") } }
                        Button("Test Server") { Task { await model.testServer() } }
                        if agent.id != "claude-desktop" && agent.cli == nil { Button(agent.id == "codex" ? "Locate App…" : "Locate CLI…") { model.locate(agent) } }
                    }.disabled(model.busy)
                    if let error = agent.error { Text(error).font(.caption).foregroundStyle(.red) }
                }.padding(16).frame(maxWidth: .infinity, alignment: .leading).background(.quaternary.opacity(0.4), in: RoundedRectangle(cornerRadius: 10))
            }
            DisclosureGroup("Other clients & advanced setup", isExpanded: $advanced) {
                VStack(alignment: .leading, spacing: 10) {
                    Text("Use this standard stdio MCP configuration in another local agent app.").font(.caption).foregroundStyle(.secondary)
                    Text(model.configurationJSON).font(.system(.caption, design: .monospaced)).textSelection(.enabled).frame(maxWidth: .infinity, alignment: .leading)
                    Button("Copy Configuration", systemImage: "doc.on.doc") { model.copyConfiguration() }
                    Button("Choose Codex Configuration Folder…") { model.chooseCodexConfiguration() }
                }.padding(.top, 8)
            }
        }
    }
}

struct ConnectionTestView: View {
    let model: CompanionModel
    var body: some View {
        VStack(alignment: .leading, spacing: 22) {
            SectionHeading(title: "Make the first connection", subtitle: "Check the local server, then open an agent app and ask it to find your plotter.")
            VStack(alignment: .leading, spacing: 16) {
                CheckRow(title: "Companion running", detail: model.serviceAvailable ? "Local service is available" : "Waiting for the local service", done: model.serviceAvailable)
                CheckRow(title: "MCP server tested", detail: "Checks initialization and the advertised tools", done: model.serverTestPassed)
                CheckRow(title: "Agent connected", detail: model.status?.agents.map(\.name).joined(separator: ", ").nilIfEmpty ?? "Waiting for an agent to load PlotIt", done: model.status?.agents.isEmpty == false)
                CheckRow(title: "Plotter ready", detail: model.status?.ready == true ? "USB connected and drawing origin established" : model.controlDetail, done: model.status?.ready == true)
            }.padding(18).background(.quaternary.opacity(0.4), in: RoundedRectangle(cornerRadius: 10))
            Button("Run Server Test", systemImage: "checkmark.seal") { Task { await model.testServer() } }.buttonStyle(.borderedProminent).tint(.plotItMagenta).disabled(model.busy || !model.serviceAvailable)
            VStack(alignment: .leading, spacing: 10) {
                Text("Try this in your agent").font(.headline)
                Text(CompanionModel.firstPrompt).font(.callout).textSelection(.enabled)
                Button("Copy First Prompt", systemImage: "doc.on.doc") { model.copyFirstPrompt() }
            }
            Toggle("Open PlotIt MCP at login", isOn: Binding(get: { model.loginEnabled }, set: model.setLogin))
        }
    }
}

struct CheckRow: View {
    let title: String; let detail: String; let done: Bool
    var body: some View {
        HStack(alignment: .top, spacing: 10) {
            Image(systemName: done ? "checkmark.circle.fill" : "circle.dashed").foregroundStyle(done ? Color.green : Color.secondary).font(.title3)
            VStack(alignment: .leading, spacing: 3) { Text(title).font(.subheadline.weight(.medium)); Text(detail).font(.caption).foregroundStyle(.secondary) }
        }.accessibilityElement(children: .combine)
    }
}

struct ConfigurationReview: View {
    let model: CompanionModel
    let change: AgentChange
    var body: some View {
        VStack(alignment: .leading, spacing: 18) {
            SectionHeading(title: change.conflict && change.id.isEmpty ? "A PlotIt connection already exists" : change.operation == "remove" ? "Remove this connection?" : "Add PlotIt to your agent", subtitle: change.conflict && change.id.isEmpty ? "This entry points to a different server. Review it before replacing." : "Only the PlotIt entry will change. Existing configuration is backed up before saving.")
            Text(change.path).font(.system(.caption, design: .monospaced)).textSelection(.enabled)
            ScrollView {
                Text(change.id.isEmpty ? change.before : change.operation == "remove" ? "Remove mcpServers.plotit / mcp_servers.plotit" : "Server: plotit\nCommand: \(change.entry.command)\nArguments: []\n\n" + (change.command?.joined(separator: " ") ?? "Update the PlotIt entry in the configuration file."))
                    .font(.system(.callout, design: .monospaced)).textSelection(.enabled).frame(maxWidth: .infinity, alignment: .leading).padding(14)
            }.frame(maxHeight: 220).background(.quaternary.opacity(0.5), in: RoundedRectangle(cornerRadius: 8))
            if let error = model.error { Text(error).font(.caption).foregroundStyle(.red) }
            HStack {
                Button("Cancel") { model.agentChange = nil }.keyboardShortcut(.cancelAction)
                Spacer()
                if change.id.isEmpty {
                    Button("Replace Existing Entry…", role: .destructive) { if let agent = model.agents.first(where: { $0.id == change.agent }) { Task { await model.previewChange(agent, operation: change.operation, replace: true) } } }
                } else {
                    Button(change.operation == "remove" ? "Remove Connection" : "Install Connection") { Task { await model.applyChange(change) } }.buttonStyle(.borderedProminent).tint(.plotItMagenta).keyboardShortcut(.defaultAction).disabled(model.busy)
                }
            }
        }.padding(28).frame(width: 570)
    }
}
private extension String { var nilIfEmpty: String? { isEmpty ? nil : self } }
