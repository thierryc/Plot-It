import XCTest
import AppKit
import SwiftUI
@testable import PlotItApp

final class UISnapshotTests: XCTestCase {
    @MainActor
    func testCalibrationGuide() throws {
        _ = NSApplication.shared
        let model = CompanionModel()
        model.isPreview = true
        model.status = CompanionStatus(version: "preview", configured: true, config: Machine(penUp: 30.18, penDown: 60),
                                       armed: false, agents: [], preparing: false)
        model.status?.penHeightGuide = PenHeightGuide(
            ticks: ["30.18%", "34%", "38%", "42%", "46%", "50%", "54%", "58%", "60%"],
            step: "+4 points per tick from 34% to 58%")
        let panel = PenHeightSheetControls(model: model).padding(20).frame(width: 480)
        try capture(panel, name: "calibration", size: NSSize(width: 480, height: 0), activeControls: true)
        try capture(panel, name: "calibration-dark", size: NSSize(width: 480, height: 0), colorScheme: .dark, activeControls: true)
    }

    @MainActor
    func testNativeViewsRenderAtTheirSupportedSizes() throws {
        _ = NSApplication.shared
        if ProcessInfo.processInfo.environment["PLOTIT_ACTIVE_CAPTURES"] == "1" { NSApp.setActivationPolicy(.regular) }
        let model = CompanionModel(); model.isPreview = true; model.serviceAvailable = true
        model.status = CompanionStatus(version: "0.1.0", configured: false, config: Machine(), armed: false, agents: [], preparing: false)
        model.status?.paperPresets = [PaperPreset(name: "A4 portrait", width: 210, height: 297), PaperPreset(name: "US Letter portrait", width: 215.9, height: 279.4)]
        model.status?.controlBlocker = "Save your machine settings."
        model.agents = [
            AgentInstallation(id: "codex", path: "~/.codex/config.toml", configured: true),
            AgentInstallation(id: "claude-code", path: "~/.claude.json", configured: false),
            AgentInstallation(id: "claude-desktop", path: "~/Library/Application Support/Claude/claude_desktop_config.json", configured: false)
        ]
        model.entry = ServerEntry(command: "/Applications/PlotIt MCP.app/Contents/MacOS/plotit-mcp", args: [])
        let updater = AppUpdater(model: model)
        for step in 0...2 {
            try capture(SetupWindow(model: model, updater: updater, initialStep: step), name: "setup-\(step)", size: NSSize(width: 746, height: 680))
        }
        try capture(SetupWindow(model: model, updater: updater, initialStep: 3), name: "app-settings", size: NSSize(width: 746, height: 680))
        try capture(MenuPanel(model: model), name: "menu", size: NSSize(width: 336, height: 0))
        model.status?.config.widthMm = 222
        model.status?.config.heightMm = 333
        try capture(SetupWindow(model: model), name: "setup-custom", size: NSSize(width: 746, height: 680))
        try capture(SetupWindow(model: model), name: "setup-dark", size: NSSize(width: 746, height: 680), colorScheme: .dark)
        model.status?.configured = true
        model.status?.armed = false
        model.status?.controlBlocker = "Connect your plotter."
        model.status?.config.profile = "xylodraw"
        model.setupHasChanges = false
        model.devices = [Device(path: "/dev/cu.plotit-preview", manufacturer: "EBB", vendorId: "04d8", productId: "fd92")]
        try capture(SetupWindow(model: model, initialStep: 0), name: "setup-disconnected", size: NSSize(width: 746, height: 680), activeControls: true)
        try capture(SetupWindow(model: model, initialStep: 0), name: "setup-disconnected-dark", size: NSSize(width: 746, height: 680), colorScheme: .dark, activeControls: true)
        model.connectionChanging = true
        try capture(SetupWindow(model: model, initialStep: 0), name: "setup-connecting-dark", size: NSSize(width: 746, height: 680), colorScheme: .dark, activeControls: true)
        model.connectionChanging = false
        let preview = ProcessInfo.processInfo.environment["PLOTIT_PREVIEW_PATH"]
        model.status?.lastJob = Job(id: "snapshot", status: "finished", previewPath: preview, durationMs: 518962)
        try capture(MenuPanel(model: model), name: "menu-disconnected", size: NSSize(width: 336, height: 0))
        model.status?.runner = RunnerSnapshot(connected: true, firmware: "3.1.7", status: "idle", origin: "unset")
        model.status?.armed = false
        try capture(SetupWindow(model: model, initialStep: 0), name: "setup-origin-required-dark", size: NSSize(width: 746, height: 680), colorScheme: .dark, activeControls: true)
        model.status?.runner?.origin = "explicit"
        model.status?.runner?.motorsOn = true
        model.status?.armed = true
        model.status?.controlBlocker = nil
        model.status?.configDigest = "preview"
        model.status?.paperLoadingPosition = PaperLoadingPosition(x: 204, y: 6)
        try capture(PaperLoadingSetup(model: model), name: "setup-paper-loading-position", size: NSSize(width: 410, height: 264), activeControls: true)
        try capture(SetupWindow(model: model, initialStep: 0), name: "setup-connected", size: NSSize(width: 746, height: 680))
        try capture(SetupWindow(model: model, initialStep: 0), name: "setup-connected-dark", size: NSSize(width: 746, height: 680), colorScheme: .dark, activeControls: true)
        let editor = MachineEditor()
        let savedStatus = try XCTUnwrap(model.status)
        editor.receive(savedStatus)
        editor.slidePenHeight(.up, value: 29.42)
        editor.slidePenHeight(.down, value: 51.68)
        let machine = MachineSetup(model: model, editor: editor).padding(16)
        try capture(machine, name: "setup-editable-pen-heights", size: NSSize(width: 500, height: 1050), activeControls: true)
        editor.receive(savedStatus, force: true)
        editor.pencilReading = PencilHeightReading(height: 55.5, configDigest: "preview")
        let pencil = PencilSetupControls(model: model, editor: editor, readiness: "")
            .padding(20)
        try capture(pencil, name: "pencil-reading", size: NSSize(width: 520, height: 260))
        try capture(pencil, name: "pencil-reading-dark", size: NSSize(width: 520, height: 260), colorScheme: .dark)
        editor.pencilAdvance = PencilCornerAdvance(corner: .topRight, started: .now - .seconds(2))
        try capture(pencil, name: "pencil-auto-next", size: NSSize(width: 520, height: 300))
        try capture(MenuPanel(model: model), name: "menu-connected", size: NSSize(width: 336, height: 0))
        try capture(MenuPanel(model: model), name: "menu-connected-dark", size: NSSize(width: 336, height: 0), colorScheme: .dark)
        model.status?.runner?.motorsOn = false
        model.status?.runner?.origin = "unset"
        model.status?.armed = false
        try capture(MenuPanel(model: model), name: "menu-motors-released", size: NSSize(width: 336, height: 0))
        model.status?.lastJob = Job(id: "snapshot", status: "running", previewPath: preview, durationMs: 120000)
        model.status?.runner = RunnerSnapshot(connected: true, jobId: "snapshot", status: "running", origin: "explicit", elapsedMs: 30000, progress: ProgressSnapshot(completed: 45, total: 100))
        try capture(MenuPanel(model: model), name: "menu-running", size: NSSize(width: 336, height: 0))
        try capture(MenuPanel(model: model), name: "menu-running-dark", size: NSSize(width: 336, height: 0), colorScheme: .dark)
    }
    @MainActor
    private func capture<Content: View>(_ content: Content, name: String, size: NSSize,
                                        colorScheme: ColorScheme = .light, activeControls: Bool = false) throws {
        let screenCapture = ProcessInfo.processInfo.environment["PLOTIT_SCREENSHOT_HELPER"] != nil
        let view = NSHostingView(rootView: content.environment(\.colorScheme, colorScheme)
            .transformEnvironment(\.appearsActive) { if activeControls || screenCapture { $0 = true } }
            .background(colorScheme == .dark ? Color.black : Color.white))
        let size = NSSize(width: size.width, height: size.height == 0 ? ceil(view.fittingSize.height) : size.height)
        let window = CaptureWindow(contentRect: NSRect(origin: .zero, size: size), styleMask: [.borderless], backing: .buffered, defer: false)
        window.isReleasedWhenClosed = false
        window.appearance = NSAppearance(named: colorScheme == .dark ? .darkAqua : .aqua)
        window.contentView = view; view.frame = NSRect(origin: .zero, size: size)
        if ProcessInfo.processInfo.environment["PLOTIT_ACTIVE_CAPTURES"] == "1" {
            window.makeKeyAndOrderFront(nil)
            NSApp.activate(ignoringOtherApps: true)
            RunLoop.main.run(until: Date().addingTimeInterval(0.2))
        }
        view.layoutSubtreeIfNeeded(); view.displayIfNeeded()
        if let helper = ProcessInfo.processInfo.environment["PLOTIT_SCREENSHOT_HELPER"],
           let path = ProcessInfo.processInfo.environment["PLOTIT_CAPTURE_DIR"] {
            try FileManager.default.createDirectory(atPath: path, withIntermediateDirectories: true)
            let destination = URL(fileURLWithPath: path).appendingPathComponent("\(name).png")
            let process = Process()
            process.executableURL = URL(fileURLWithPath: "/usr/bin/python3")
            process.arguments = [helper, "--window-id", String(window.windowNumber), "--path", destination.path]
            try process.run(); process.waitUntilExit()
            XCTAssertEqual(process.terminationStatus, 0)
            XCTAssertGreaterThan(try Data(contentsOf: destination).count, 1000)
            window.close()
            return
        }
        guard let bitmap = view.bitmapImageRepForCachingDisplay(in: view.bounds) else { return XCTFail("Cannot render \(name)") }
        view.cacheDisplay(in: view.bounds, to: bitmap)
        let flattened = NSImage(size: size)
        flattened.lockFocus()
        NSColor.white.setFill()
        NSBezierPath(rect: NSRect(origin: .zero, size: size)).fill()
        bitmap.draw(in: NSRect(origin: .zero, size: size))
        flattened.unlockFocus()
        let representation = try XCTUnwrap(NSBitmapImageRep(data: try XCTUnwrap(flattened.tiffRepresentation)))
        let data = try XCTUnwrap(representation.representation(using: .png, properties: [:]))
        XCTAssertGreaterThan(data.count, 1000)
        if let path = ProcessInfo.processInfo.environment["PLOTIT_CAPTURE_DIR"] {
            try FileManager.default.createDirectory(atPath: path, withIntermediateDirectories: true)
            try data.write(to: URL(fileURLWithPath: path).appendingPathComponent("\(name).png"))
        }
        window.close()
    }
}

private final class CaptureWindow: NSWindow {
    override var canBecomeKey: Bool { true }
    override var canBecomeMain: Bool { true }
}
