import XCTest
import Sparkle
@testable import PlotItApp

final class ModelsTests: XCTestCase {
    @MainActor
    func testPencilCountdownAdvancesOnceAndIgnoresCancelledOrReplacedTimers() {
        let editor = MachineEditor()
        let start = ContinuousClock.now
        let advance = PencilCornerAdvance(corner: .topRight, started: start)
        XCTAssertEqual(PencilCorner.allCases.compactMap(\.next), [.topRight, .bottomRight, .bottomLeft])
        XCTAssertEqual(advance.progress(at: start - .seconds(1)), 0)
        XCTAssertEqual(advance.progress(at: start + .milliseconds(2500)), 0.5)
        XCTAssertEqual(advance.progress(at: advance.deadline + .seconds(1)), 1)

        editor.pencilAdvance = advance
        XCTAssertNil(editor.takePencilAdvance(advance, at: start + .seconds(4)))
        editor.pencilAdvance = nil
        XCTAssertNil(editor.takePencilAdvance(advance, at: advance.deadline))

        let replacement = PencilCornerAdvance(corner: .bottomRight, started: start + .seconds(1))
        editor.pencilAdvance = replacement
        XCTAssertNil(editor.takePencilAdvance(advance, at: replacement.deadline))
        XCTAssertEqual(editor.takePencilAdvance(replacement, at: replacement.deadline), .bottomRight)
        XCTAssertNil(editor.takePencilAdvance(replacement, at: replacement.deadline))
    }

    @MainActor
    func testSparkleDefaultsAndExplicitDisabledChoicePersistWithoutStartingUpdater() throws {
        let identifier = "cx.ap.plotit.tests.\(UUID().uuidString)"
        let directory = FileManager.default.temporaryDirectory.appendingPathComponent("\(identifier).app")
        let contents = directory.appendingPathComponent("Contents")
        try FileManager.default.createDirectory(at: contents, withIntermediateDirectories: true)
        defer {
            UserDefaults.standard.removePersistentDomain(forName: identifier)
            try? FileManager.default.removeItem(at: directory)
        }
        let plist: [String: Any] = ["CFBundleIdentifier": identifier, "CFBundleName": "Update settings test", "CFBundleVersion": "1", "CFBundlePackageType": "APPL", "SUEnableAutomaticChecks": true, "SUAutomaticallyUpdate": true]
        try PropertyListSerialization.data(fromPropertyList: plist, format: .xml, options: 0).write(to: contents.appendingPathComponent("Info.plist"))
        let bundle = try XCTUnwrap(Bundle(url: directory))
        func makeUpdater() -> SPUUpdater {
            SPUUpdater(hostBundle: bundle, applicationBundle: bundle, userDriver: SPUStandardUserDriver(hostBundle: bundle, delegate: nil), delegate: nil)
        }
        let updater = makeUpdater()
        XCTAssertTrue(updater.automaticallyChecksForUpdates)
        XCTAssertTrue(updater.automaticallyDownloadsUpdates)
        AppUpdater.setAutomaticUpdates(false, for: updater)
        let relaunchedUpdater = makeUpdater()
        XCTAssertFalse(relaunchedUpdater.automaticallyChecksForUpdates)
        XCTAssertFalse(relaunchedUpdater.automaticallyDownloadsUpdates)
        AppUpdater.setAutomaticUpdates(true, for: relaunchedUpdater)
        let enabledUpdater = makeUpdater()
        XCTAssertTrue(enabledUpdater.automaticallyChecksForUpdates)
        XCTAssertTrue(enabledUpdater.automaticallyDownloadsUpdates)
    }
    @MainActor
    func testAutomaticUpdatesDefaultOnAndToggleBothChecksAndDownloads() {
        let model = CompanionModel(); model.isPreview = true
        let updater = AppUpdater(model: model)
        XCTAssertTrue(updater.automaticUpdates)
        updater.setAutomaticUpdates(false)
        XCTAssertFalse(updater.automaticChecks)
        XCTAssertFalse(updater.automaticDownloads)
        updater.setAutomaticUpdates(true)
        XCTAssertTrue(updater.automaticUpdates)
        XCTAssertTrue(updater.automaticChecks)
        XCTAssertTrue(updater.automaticDownloads)
        XCTAssertFalse(updater.enabled)
    }
    @MainActor
    func testConnectionToggleRequiresIdleWorkButCanReleaseUSBWithUnsavedEdits() {
        let model = CompanionModel(); model.isPreview = true; model.serviceAvailable = true
        model.status = CompanionStatus(version: "0.1.0", configured: true, config: Machine(), armed: false, agents: [], preparing: false)
        XCTAssertTrue(model.canChangeConnection)
        model.setupHasChanges = true; XCTAssertFalse(model.canChangeConnection)
        model.status?.runner = RunnerSnapshot(connected: true, status: "idle", origin: "explicit")
        XCTAssertTrue(model.canChangeConnection)
        model.status?.runner?.status = "paused"; XCTAssertFalse(model.canChangeConnection)
        model.status?.runner?.status = "idle"
        model.updateReservationGranted = true; XCTAssertFalse(model.canChangeConnection)
        model.updateReservationGranted = false
        model.serviceAvailable = false; XCTAssertFalse(model.canChangeConnection)
    }
    @MainActor
    func testToolbarUsesDisconnectedSymbolEvenIfPlotTelemetryIsStale() {
        XCTAssertEqual(PlotItConnectionSymbol(connected: false, plotting: true), .disconnected)
        XCTAssertEqual(PlotItConnectionSymbol(connected: true, plotting: false), .connected)
        XCTAssertEqual(PlotItConnectionSymbol(connected: true, plotting: true), .plotting)
        for connected in [false, true] {
            let icon = PlotItIcons.menuBar(connected: connected, plotting: false)
            XCTAssertTrue(icon.isTemplate)
            XCTAssertEqual(icon.size, NSSize(width: 24, height: 18))
        }
    }
    @MainActor
    func testUpdatesWaitForEveryUnsettledStateAndDrafts() {
        let model = CompanionModel(); model.isPreview = true
        let updater = AppUpdater(model: model); updater.start()
        XCTAssertFalse(updater.enabled)
        XCTAssertNotNil(model.updateBlocker)
        model.serviceAvailable = true
        model.status = CompanionStatus(version: "0.1.0", configured: true, config: Machine(), armed: false, agents: [], preparing: false)
        XCTAssertNil(model.updateBlocker)
        for state in ["starting", "running", "pausing", "paused", "tool-change", "returning", "stopping"] {
            model.status?.runner = RunnerSnapshot(connected: true, status: state, origin: "explicit")
            XCTAssertNotNil(model.updateBlocker, state)
        }
        model.status?.runner = nil
        model.status?.preparing = true; XCTAssertNotNil(model.updateBlocker)
        model.status?.preparing = false
        model.busy = true; XCTAssertNotNil(model.updateBlocker); model.busy = false
        model.setupHasChanges = true; XCTAssertNotNil(model.updateBlocker); model.setupHasChanges = false
        XCTAssertNil(model.updateBlocker)
    }

    @MainActor
    func testMachineEditorPreservesDraftAndDetectsConcurrentChanges() {
        let editor = MachineEditor()
        var status = CompanionStatus(version: "0.1.0", configured: true, config: Machine(), armed: false, agents: [], preparing: false)
        status.configDigest = "first"
        editor.receive(status)
        editor.draft.penUp = 42
        editor.receive(status)
        XCTAssertEqual(editor.draft.penUp, 42)
        XCTAssertTrue(editor.hasChanges)
        status.config.penUp = 35; status.configDigest = "second"
        editor.receive(status)
        XCTAssertEqual(editor.draft.penUp, 42)
        XCTAssertTrue(editor.remoteChanged)
        XCTAssertEqual(editor.configDigest, "first")
        editor.receive(status, force: true)
        XCTAssertEqual(editor.draft.penUp, 35)
        XCTAssertFalse(editor.hasChanges)
        XCTAssertFalse(editor.remoteChanged)
    }
    @MainActor
    func testUnconfiguredSetupNeedsSaveAndCustomValidationSurvivesStatusUpdates() {
        let editor = MachineEditor()
        let status = CompanionStatus(version: "0.1.0", configured: false, config: Machine(), armed: false, agents: [], preparing: false)
        editor.receive(status)
        XCTAssertTrue(editor.needsSave)
        editor.customWidth = ""
        editor.receive(status)
        XCTAssertFalse(editor.validPaper)
        XCTAssertEqual(editor.customWidth, "")
    }
    @MainActor
    func testPenHeightEntryUpdatesTheDraftAndSliderClearsInvalidText() {
        let editor = MachineEditor()
        let saved = CompanionStatus(version: "0.1.0", configured: true, config: Machine(), armed: false, agents: [], preparing: false)
        editor.receive(saved)
        let decimal = Locale.current.decimalSeparator ?? "."
        editor.editPenHeight(.up, text: "29\(decimal)42")
        XCTAssertEqual(editor.draft.penUp, 29.42)
        XCTAssertTrue(editor.needsSave)
        editor.finishPenHeightEdit(.up)
        XCTAssertNil(editor.validationMessage)

        editor.editPenHeight(.down, text: "101")
        editor.finishPenHeightEdit(.down)
        editor.receive(saved)
        XCTAssertEqual(editor.penHeightText(.down, editing: false), "101")
        XCTAssertEqual(editor.draft.penDown, 60)
        XCTAssertNotNil(editor.validationMessage)

        editor.slidePenHeight(.down, value: 51.68)
        XCTAssertEqual(editor.draft.penDown, 51.68)
        XCTAssertEqual(editor.penHeightText(.down, editing: false), "51\(decimal)68")
        XCTAssertNil(editor.validationMessage)

        editor.editPenHeight(.up, text: "")
        editor.receive(saved, force: true)
        XCTAssertEqual(editor.draft.penUp, 50)
        XCTAssertFalse(editor.hasChanges)
        XCTAssertNil(editor.validationMessage)
    }

    func testPenHeightParserAcceptsDecimalPercentages() {
        let en = Locale(identifier: "en_US")
        let fr = Locale(identifier: "fr_FR")
        XCTAssertEqual(PenHeight.parse("0", locale: en), 0)
        XCTAssertEqual(PenHeight.parse("100", locale: en), 100)
        XCTAssertEqual(PenHeight.parse(" 51.68% ", locale: en), 51.68)
        XCTAssertEqual(PenHeight.parse("29,42 %", locale: fr), 29.42)
        for text in ["", "-1", "100.01", "NaN", "51%%", "51 mm", "12 34"] {
            XCTAssertNil(PenHeight.parse(text, locale: en), text)
        }
    }

    @MainActor
    func testReturnToOriginRequiresIdleConnectedPlotterAndAnOrigin() {
        let model = CompanionModel()
        model.isPreview = true
        model.serviceAvailable = true
        model.status = CompanionStatus(version: "0.1.0", configured: true, config: Machine(), armed: true,
            runner: RunnerSnapshot(connected: true, status: "idle", origin: "unset", motorsOn: true), agents: [], preparing: false)
        XCTAssertFalse(model.canReturnToOrigin)
        XCTAssertTrue(model.canReleaseMotors)
        model.status?.runner?.origin = "explicit"
        XCTAssertTrue(model.canReturnToOrigin)
        XCTAssertFalse(model.canLoadPaper)
        model.status?.paperLoadingPosition = PaperLoadingPosition(x: 120, y: 5)
        XCTAssertTrue(model.canLoadPaper)
        model.status?.runner?.status = "running"
        XCTAssertFalse(model.canReturnToOrigin)
        XCTAssertFalse(model.canLoadPaper)
        XCTAssertFalse(model.canReleaseMotors)
        model.status?.runner?.status = "idle"
        model.busy = true
        XCTAssertFalse(model.canReturnToOrigin)
        XCTAssertFalse(model.canReleaseMotors)
        model.busy = false
        model.setupHasChanges = true
        XCTAssertFalse(model.canReturnToOrigin)
        model.setupHasChanges = false
        model.status?.runner?.motorsOn = false
        XCTAssertFalse(model.canReleaseMotors)
        model.status?.runner?.motorsOn = true
        model.status?.runner?.connected = false
        XCTAssertFalse(model.canReturnToOrigin)
        XCTAssertFalse(model.canReleaseMotors)
    }

    func testCustomPaperDimensionsRejectInvalidOrIncompleteInput() {
        XCTAssertEqual(PaperDimension.parse("215.9"), 215.9)
        XCTAssertEqual(PaperDimension.parse(" 297 "), 297)
        for value in ["", "-1", "0", "1001", "nan", "inf", "210 mm", "210 297"] { XCTAssertNil(PaperDimension.parse(value), value) }
    }
    func testPaperPresetMatchesDimensionsWithoutSwappingOrientation() {
        let preset = PaperPreset(name: "A4 portrait", width: 210, height: 297)
        var machine = Machine()
        XCTAssertTrue(preset.matches(machine))
        machine.widthMm = 297; machine.heightMm = 210
        XCTAssertFalse(preset.matches(machine))
        machine.widthMm = 215.9; machine.heightMm = 279.4
        XCTAssertFalse(preset.matches(machine))
    }
    func testReadinessRequiresConfigurationConnectionAndOrigin() {
        let json = """
        {"version":"0.1.0","configured":true,"config":{"profile":"axidraw","rotation":90,"servo":"standard","penUp":50,"penDown":60,"speed":35,"travelSpeed":60,"widthMm":210,"heightMm":297,"firmware":"2.8.1","device":""},"armed":false,"runner":{"connected":true,"status":"idle","origin":"unset"},"agents":[],"preparing":false}
        """
        var status = try! JSONDecoder().decode(CompanionStatus.self, from: Data(json.utf8))
        XCTAssertFalse(status.ready)
        status.runner?.origin = "explicit"
        XCTAssertTrue(status.ready)
        status.runner?.connected = false
        XCTAssertFalse(status.ready)
    }
    func testAcceptedAndSettledStatesAreDistinct() {
        var runner = RunnerSnapshot(connected: true, status: "pausing", origin: "explicit")
        var status = CompanionStatus(version: "0.1.0", configured: true, config: Machine(), armed: false, runner: runner, agents: [], preparing: false)
        XCTAssertTrue(status.active)
        runner.status = "finished"; status.runner = runner
        XCTAssertFalse(status.active)
    }
}
