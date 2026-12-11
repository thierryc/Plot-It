import SwiftUI

@MainActor
struct PaperLoadingSetup: View {
    let model: CompanionModel
    @Environment(\.dismiss) private var dismiss
    @State private var position: PaperLoadingPosition?
    @State private var step = 10.0
    @State private var error: String?

    var body: some View {
        VStack(alignment: .leading, spacing: 16) {
            SectionHeading(title: "Paper-loading position",
                subtitle: "Move the raised carriage to a spot that leaves room to load paper, then save its position.")
            LabeledContent("Current position") {
                Text(position?.coordinates ?? "—").monospacedDigit()
            }
            HStack(alignment: .center, spacing: 24) {
                VStack(alignment: .leading, spacing: 8) {
                    Text("Step distance").font(.subheadline.weight(.medium))
                    Picker("Step distance", selection: $step) {
                        Text("1 mm").tag(1.0)
                        Text("10 mm").tag(10.0)
                        Text("25 mm").tag(25.0)
                    }
                    .pickerStyle(.segmented)
                    .labelsHidden()
                }
                VStack(spacing: 4) {
                    jogButton("Move up", icon: "arrow.up", x: 0, y: -1)
                    HStack(spacing: 4) {
                        jogButton("Move left", icon: "arrow.left", x: -1, y: 0)
                        jogButton("Move down", icon: "arrow.down", x: 0, y: 1)
                        jogButton("Move right", icon: "arrow.right", x: 1, y: 0)
                    }
                }
                .accessibilityElement(children: .contain)
                .accessibilityLabel("Move carriage")
            }
            .disabled(position == nil || !model.canReturnToOrigin)
            if let error {
                Label(error, systemImage: "exclamationmark.circle")
                    .font(.caption).foregroundStyle(.red)
                    .fixedSize(horizontal: false, vertical: true)
            }
            Divider()
            HStack {
                if model.busy { ProgressView().controlSize(.small).accessibilityLabel("Working") }
                Spacer()
                Button("Cancel", role: .cancel) { dismiss() }.disabled(model.busy)
                Button("Save Position") {
                    Task {
                        if await request(.save) {
                            model.notice = "Paper-loading position saved."
                            dismiss()
                        }
                    }
                }
                .buttonStyle(.borderedProminent).tint(.plotItSetupAccent)
                .disabled(position == nil || !model.canReturnToOrigin)
            }
        }
        .padding(24)
        .frame(width: 410)
        .interactiveDismissDisabled(model.busy)
        .task { await request(.read) }
    }

    private func jogButton(_ title: String, icon: String, x: Double, y: Double) -> some View {
        Button(title, systemImage: icon) {
            Task { await request(.jog(x: x * step, y: y * step)) }
        }
        .labelStyle(.iconOnly)
        .buttonStyle(.bordered)
        .help(title)
    }

    @discardableResult
    private func request(_ command: CompanionModel.PaperLoadingCommand) async -> Bool {
        guard !model.isPreview else { return false }
        do {
            guard let updated = try await model.paperLoadingPosition(command) else { return false }
            position = updated
            error = nil
            return true
        } catch {
            self.error = error.localizedDescription
            return false
        }
    }
}
