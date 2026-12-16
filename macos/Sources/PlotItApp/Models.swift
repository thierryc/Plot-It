import Foundation

struct Machine: Codable, Equatable {
    var profile = "axidraw"
    var rotation = 90
    var servo = "standard"
    var penUp = 50.0
    var penDown = 60.0
    var speed = 35.0
    var travelSpeed = 60.0
    var widthMm = 210.0
    var heightMm = 297.0
    var firmware = "2.8.1"
    var device = ""
    static let profiles: [(String, String)] = [("axidraw", "AxiDraw A4"), ("axidraw-a3", "AxiDraw A3"), ("xylodraw", "XyloDraw"), ("nextdraw-8511", "NextDraw 8511"), ("nextdraw-1117", "NextDraw 1117"), ("nextdraw-2234", "NextDraw 2234")]
    var displayName: String { Self.profiles.first { $0.0 == profile }?.1 ?? profile }
}
enum PenHeight: CaseIterable {
    case up, down

    var title: String {
        switch self {
        case .up: "Pen up"
        case .down: "Pen down"
        }
    }

    var keyPath: WritableKeyPath<Machine, Double> {
        switch self {
        case .up: \Machine.penUp
        case .down: \Machine.penDown
        }
    }

    static func parse(_ text: String, locale: Locale = .current) -> Double? {
        var number = text.trimmingCharacters(in: .whitespacesAndNewlines)
        if number.hasSuffix("%") { number.removeLast() }
        let scanner = Scanner(string: number.trimmingCharacters(in: .whitespaces))
        scanner.locale = locale
        guard let value = scanner.scanDouble(), scanner.isAtEnd, value.isFinite, (0...100).contains(value) else { return nil }
        return value
    }
}
struct PaperPreset: Decodable, Equatable, Identifiable {
    let name: String
    let width: Double
    let height: Double
    var id: String { name }
    func matches(_ machine: Machine) -> Bool { abs(width - machine.widthMm) < 0.005 && abs(height - machine.heightMm) < 0.005 }
}
enum PaperDimension {
    static func parse(_ text: String) -> Double? {
        let scanner = Scanner(string: text.trimmingCharacters(in: .whitespacesAndNewlines))
        scanner.locale = Locale.current
        guard let value = scanner.scanDouble(), scanner.isAtEnd, value.isFinite, (1...1000).contains(value) else { return nil }
        return value
    }
}
struct RunnerSnapshot: Decodable, Equatable {
    var connected: Bool
    var firmware: String?
    var jobId: String?
    var status: String
    var origin: String
    var error: String?
    var elapsedMs: Double?
    var progress: ProgressSnapshot?
    var pencilSetup: PencilSetupStatus? = nil
    var motorsOn: Bool? = nil
}
struct PencilSetupStatus: Decodable, Equatable {
    var phase: String
    var height: Double?
    var recordedHeight: Double? = nil
    var error: String?
    var active: Bool { phase != "stopped" && phase != "failed" }
    var description: String {
        switch phase {
        case "positioning": "Moving with pencil raised"
        case "hovering": "Tracing the hover rectangle"
        case "spiral": "Tracing the spiral"
        case "stopping": "Stopping and lifting"
        case "stopped": "Stopped"
        default: "Setup interrupted"
        }
    }
}
struct ProgressSnapshot: Decodable, Equatable {
    var completed: Double?
    var total: Double?
    var fraction: Double?
    var progress: Double?
    var remainingMs: Double?
    var copy: Int?
    var copies: Int?
}
struct Job: Decodable, Equatable {
    var kind: String?
    var id: String
    var status: String
    var previewPath: String?
    var durationMs: Double?
    var drawingMm: Double?
    var error: String?
}
struct ConnectedAgent: Decodable, Identifiable, Equatable { var id: String; var name: String }
struct PaperLoadingPosition: Decodable, Equatable {
    let x: Double
    let y: Double

    var coordinates: String {
        let format = FloatingPointFormatStyle<Double>.number.precision(.fractionLength(0...2))
        return "X \(x.formatted(format)) · Y \(y.formatted(format)) mm"
    }
}

struct PenHeightGuide: Decodable, Equatable {
    let ticks: [String]
    let step: String
}

struct CompanionStatus: Decodable, Equatable {
    var version: String
    var configured: Bool
    var config: Machine
    var armed: Bool
    var runner: RunnerSnapshot?
    var agents: [ConnectedAgent]
    var lastJob: Job?
    var preparing: Bool
    var penHeightGuide: PenHeightGuide? = nil
    var paperPresets: [PaperPreset]?
    var controlBlocker: String?
    var configDigest: String?
    var paperLoadingPosition: PaperLoadingPosition? = nil
    var drawingActive: Bool {
        guard let runner else { return false }
        return !["idle", "pending", "finished", "stopped", "failed", "interrupted"].contains(runner.status)
    }
    var active: Bool { drawingActive || runner?.pencilSetup?.active == true }
    var ready: Bool { configured && runner?.connected == true && ["automatic", "explicit"].contains(runner?.origin ?? "unset") }
}
struct AgentInstallation: Decodable, Identifiable, Equatable {
    var id: String; var path: String; var configured: Bool; var cli: String?; var error: String?
    var name: String { ["codex": "Codex", "claude-code": "Claude Code", "claude-desktop": "Claude Desktop"][id] ?? id }
    var symbol: String { id == "claude-code" ? "terminal" : "bubble.left.and.text.bubble.right" }
    func matches(clientName: String) -> Bool {
        let name = clientName.lowercased()
        switch id {
        case "codex": return name.contains("codex")
        case "claude-code": return name.contains("claude-code") || name.contains("claude code")
        case "claude-desktop": return !name.contains("code") && (name.contains("claude-desktop") || name.contains("claude desktop") || name == "claude-ai")
        default: return false
        }
    }
}
struct AgentChange: Decodable, Identifiable {
    var id: String; var agent: String; var operation: String; var path: String; var before: String; var after: String; var conflict: Bool
    var entry: ServerEntry
    var command: [String]?
}
struct ServerEntry: Codable { var command: String; var args: [String] }
struct Device: Decodable, Identifiable {
    var path: String; var manufacturer: String?; var vendorId: String?; var productId: String?; var id: String { path }
    var compatible: Bool { vendorId?.lowercased() == "04d8" && productId?.lowercased() == "fd92" }
}

enum CompanionError: LocalizedError {
    case message(String)
    var errorDescription: String? { switch self { case .message(let text): return text } }
}
