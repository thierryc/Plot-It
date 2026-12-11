import SwiftUI

@MainActor
struct PencilSetupControls: View {
    let model: CompanionModel
    let editor: MachineEditor
    let readiness: String

    @State private var corner = PencilCorner.topLeft
    @State private var session: String?
    @State private var sessionDigest: String?
    @State private var status: PencilSetupStatus?
    @State private var feedback = ""
    @State private var lowering = false
    @State private var raises = 0
    @State private var sequence = 0
    @State private var received = 0
    @State private var starting = false
    @State private var stopping = false
    @State private var advanceAfterStop = false
    @FocusState private var keysFocused: Bool

    private var ready: Bool {
        model.armed && model.serviceAvailable && !model.active && !model.busy &&
        !editor.needsSave && !editor.remoteChanged
    }

    private var canApplyReading: Bool {
        guard let reading = editor.pencilReading, session == nil, !model.active, !model.busy,
              model.serviceAvailable, !editor.needsSave, !editor.remoteChanged,
              reading.configDigest == editor.configDigest else { return false }
        return reading.height != editor.draft.penUp && reading.height != editor.draft.penDown
    }

    var body: some View {
        PlotterSetupSection("Pencil Setup", icon: "pencil.and.outline") {
            HStack(alignment: .top, spacing: 20) {
                VStack(alignment: .leading, spacing: 8) {
                    Text("Paper corner").font(.subheadline.weight(.semibold))
                    Grid(horizontalSpacing: 6, verticalSpacing: 6) {
                        GridRow {
                            cornerButton(.topLeft)
                            cornerButton(.topRight)
                        }
                        GridRow {
                            cornerButton(.bottomLeft)
                            cornerButton(.bottomRight)
                        }
                    }
                    .padding(6)
                    .overlay(RoundedRectangle(cornerRadius: 8).strokeBorder(.quaternary))
                    .accessibilityElement(children: .contain)
                    .accessibilityLabel("Paper corners")
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                VStack(alignment: .leading, spacing: 8) {
                    LabeledContent("Current height") {
                        heightText(status?.height)
                            .font(.body.weight(.semibold))
                    }
                    Divider()
                    LabeledContent("Last recorded") {
                        heightText(editor.pencilReading?.height)
                    }
                    if let reading = editor.pencilReading, let guidance = readingGuidance(reading) {
                        Text(guidance).font(.caption).foregroundStyle(.secondary)
                    }
                }
                .frame(maxWidth: .infinity, alignment: .leading)
            }
            Text("Hold ↓ to lower · Tap ↑ to raise · Space to stop and record")
                .font(.caption)
                .foregroundStyle(.secondary)
                .focusable()
                .focused($keysFocused)
                .onKeyPress(keys: [.downArrow, .upArrow, .space, .escape], phases: .all, action: keyPressed)
            Divider()
            HStack(spacing: 8) {
                Button("Start") { start() }
                    .buttonStyle(.borderedProminent).tint(.plotItSetupAccent)
                    .disabled(!ready || session != nil)
                Button("Stop & Record", systemImage: "stop.fill") { stop(recordHeight: true) }
                    .disabled(session == nil || stopping)
                Spacer()
                Button("Use as Pen Down", systemImage: "checkmark") { applyReading() }
                    .disabled(!canApplyReading)
            }
            .buttonStyle(.bordered)
            .labelStyle(.titleAndIcon)
            if let advance = editor.pencilAdvance {
                PencilAdvanceProgress(advance: advance)
            }
            if session != nil || !feedback.isEmpty || !ready {
                Text(session == nil && !ready && feedback.isEmpty ? readiness : feedback)
                    .font(.caption).foregroundStyle(.secondary)
                    .fixedSize(horizontal: false, vertical: true)
            }
        }
        .onChange(of: keysFocused) { _, hasFocus in
            // Releasing focus releases the key. Losing the window ends the run.
            if !hasFocus && lowering { lowering = false; updateInput() }
        }
        .onReceive(NotificationCenter.default.publisher(for: NSApplication.didResignActiveNotification)) { _ in endInteraction() }
        .onReceive(NotificationCenter.default.publisher(for: NSWindow.didResignKeyNotification)) { _ in endInteraction() }
        .onDisappear { endInteraction() }
        .onChange(of: ready) { _, isReady in
            if !isReady { editor.pencilAdvance = nil }
        }
        .onChange(of: editor.configDigest) { editor.pencilAdvance = nil }
        .task(id: editor.pencilAdvance) {
            guard let advance = editor.pencilAdvance else { return }
            do { try await ContinuousClock().sleep(until: advance.deadline) }
            catch { return }
            guard !Task.isCancelled, let next = editor.takePencilAdvance(advance) else { return }
            if ready && session == nil { corner = next }
        }
        .task(id: session) {
            guard let id = session else { return }
            while !Task.isCancelled && session == id {
                try? await Task.sleep(for: .milliseconds(220))
                if !Task.isCancelled && !starting && !stopping { await sendInput(id) }
            }
        }
    }

    private func endInteraction() {
        advanceAfterStop = false
        editor.pencilAdvance = nil
        stop()
    }

    private func cornerButton(_ value: PencilCorner) -> some View {
        let selected = corner == value
        return Button {
            editor.pencilAdvance = nil
            corner = value
            lowering = false
            if session != nil { keysFocused = true; updateInput() }
        } label: {
            Text(value.title)
                .fontWeight(selected ? .semibold : .regular)
                .lineLimit(1)
                .frame(minWidth: 81, maxWidth: .infinity)
        }
        .buttonStyle(.bordered)
        .overlay {
            if selected {
                RoundedRectangle(cornerRadius: 5)
                    .strokeBorder(Color.plotItMagenta.opacity(0.75))
                    .allowsHitTesting(false)
                    .accessibilityHidden(true)
            }
        }
        .accessibilityAddTraits(selected ? .isSelected : [])
        .disabled(stopping)
    }

    private func heightText(_ value: Double?) -> some View {
        Text(value.map(percent) ?? "—")
            .monospacedDigit()
            .accessibilityLabel(value.map(percent) ?? "Unavailable")
    }

    private func keyPressed(_ press: KeyPress) -> KeyPress.Result {
        guard session != nil else { return .ignored }
        if press.phase == .repeat || stopping { return .handled }
        if press.key == .downArrow {
            lowering = press.phase == .down
            updateInput()
        } else if press.phase == .down {
            if press.key == .upArrow { raises += 1; updateInput() }
            else { stop(recordHeight: press.key == .space) }
        }
        return .handled
    }

    private func start() {
        editor.pencilAdvance = nil
        guard ready, session == nil, let digest = editor.configDigest else { return }
        let id = UUID().uuidString
        session = id
        sessionDigest = digest
        starting = true
        lowering = false
        raises = 0
        sequence = 0
        received = 0
        status = nil
        feedback = "Starting…"
        keysFocused = true
        Task {
            defer { starting = false }
            do {
                let next = try await model.pencilSetup(["action": "start", "id": id, "corner": corner.rawValue], expectedDigest: digest)
                if stopping || session != id {
                    _ = try? await model.pencilSetup(["action": "stop", "id": id])
                } else { accept(next, id: id) }
            } catch { fail(error, id: id) }
        }
    }

    private func updateInput() {
        if let id = session, !starting, !stopping { Task { await sendInput(id) } }
    }

    private func sendInput(_ id: String) async {
        guard session == id, !starting, !stopping else { return }
        sequence += 1
        let issued = sequence
        do {
            let next = try await model.pencilSetup(["action": "input", "id": id, "corner": corner.rawValue,
                "sequence": issued, "down": lowering, "raises": raises])
            guard !stopping, issued > received, session == id else { return }
            received = issued
            accept(next, id: id)
        } catch {
            if !stopping && issued > received { fail(error, id: id) }
        }
    }

    private func stop(recordHeight: Bool = false) {
        editor.pencilAdvance = nil
        guard let id = session, !stopping else { return }
        stopping = true
        advanceAfterStop = recordHeight
        lowering = false
        feedback = "Stopping and lifting"
        Task {
            do {
                var next = try await model.pencilSetup(["action": "stop", "id": id, "recordHeight": recordHeight])
                if next?.active == true { accept(next, id: id) }
                while next?.active == true && session == id {
                    try await Task.sleep(for: .milliseconds(180))
                    next = try await model.pencilSetup(["action": "status", "id": id])
                }
                guard session == id else { return }
                accept(next, id: id)
                if advanceAfterStop, next?.phase == "stopped", next?.error == nil,
                   next?.recordedHeight != nil, let nextCorner = corner.next {
                    editor.pencilAdvance = PencilCornerAdvance(corner: nextCorner, started: .now)
                }
                advanceAfterStop = false
                await model.refresh()
            } catch { fail(error, id: id) }
        }
    }

    private func accept(_ next: PencilSetupStatus?, id: String) {
        guard session == id else { return }
        status = next
        if let height = next?.recordedHeight, let digest = sessionDigest {
            editor.pencilReading = PencilHeightReading(height: height, configDigest: digest)
        }
        feedback = next?.error ?? next?.description ?? "Pencil Setup ended."
        if next?.active != true { session = nil; stopping = false }
    }

    private func percent(_ height: Double) -> String {
        (height / 100).formatted(.percent.precision(.fractionLength(0...2)))
    }

    private func readingGuidance(_ reading: PencilHeightReading) -> String? {
        if reading.height == editor.draft.penDown && !editor.needsSave { return "Current Pen down setting" }
        if reading.configDigest != editor.configDigest { return "Record again for the current machine settings." }
        if reading.height == editor.draft.penUp { return "Lower the pencil before recording a Pen down position." }
        return nil
    }

    private func applyReading() {
        editor.pencilAdvance = nil
        guard canApplyReading, let reading = editor.pencilReading else { return }
        Task {
            await model.perform("apply_pencil_height", ["height": reading.height, "expectedConfigDigest": reading.configDigest],
                success: "Pen down saved at \(percent(reading.height)).")
        }
    }

    private func fail(_ error: Error, id: String) {
        guard session == id else { return }
        advanceAfterStop = false
        accept(nil, id: id)
        feedback = error.localizedDescription
        Task { _ = try? await model.pencilSetup(["action": "stop", "id": id]) }
    }
}

private struct PencilAdvanceProgress: View {
    let advance: PencilCornerAdvance

    var body: some View {
        TimelineView(.animation(minimumInterval: 0.08)) { _ in
            HStack(spacing: 10) {
                Text("Next corner: \(advance.corner.title)")
                    .font(.caption)
                    .foregroundStyle(.secondary)
                ProgressView(value: advance.progress(at: .now))
                    .controlSize(.small)
                    .tint(.secondary)
                    .accessibilityLabel("Time until next corner")
            }
        }
    }
}
