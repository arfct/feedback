import AppKit
@preconcurrency import ScreenCaptureKit

/// One picture, with what is known about where it came from.
struct Capture: @unchecked Sendable {
    var image: CGImage
    /// Pixels per point of the display it came from.
    var scale: CGFloat
    var screen: NSScreen?
    /// The app the picture is of: the frontmost app recorded before capture,
    /// or the owner of the window picked instead.
    var app: CapturedApp?
    var windowTitle: String?
    var mode: CaptureMode
    var capturedAt = Date()
}

enum CaptureFailure: Error {
    case cancelled
    case noPermission
    case failed(String)
}

/// ScreenCaptureKit captures. This app's own windows are left out of every filter.
@MainActor
final class ScreenCapturer {
    let ownPID = ProcessInfo.processInfo.processIdentifier

    func capture(_ mode: CaptureMode, app: CapturedApp?) async throws(CaptureFailure) -> Capture {
        let content: SCShareableContent
        do {
            content = try await SCShareableContent.excludingDesktopWindows(true, onScreenWindowsOnly: true)
        } catch {
            log.error("shareable content refused: \(String(describing: error), privacy: .public)")
            throw .noPermission
        }
        switch mode {
        case .window: return try await captureWindow(content: content, app: app)
        case .region: return try await captureRegion(content: content, app: app)
        case .screen: return try await captureScreen(content: content, app: app)
        }
    }

    // MARK: Window

    private func captureWindow(content: SCShareableContent, app: CapturedApp?) async throws(CaptureFailure) -> Capture {
        // Front to back, as the window server orders them; SCShareableContent has no order.
        let order = (CGWindowListCopyWindowInfo([.optionOnScreenOnly, .excludeDesktopElements], kCGNullWindowID) as? [[String: Any]] ?? [])
            .compactMap { $0[kCGWindowNumber as String] as? CGWindowID }
        let byID = Dictionary(content.windows.map { ($0.windowID, $0) }, uniquingKeysWith: { a, _ in a })
        let candidates = order.compactMap { byID[$0] }.filter { window in
            window.windowLayer == 0 && window.isOnScreen && window.frame.width > 40 && window.frame.height > 40
                && window.owningApplication?.processID != ownPID
        }
        guard !candidates.isEmpty else { throw .failed("No windows to capture.") }
        // The recorded app's front window is preselected; a click on another changes it.
        let preselected = candidates.first { $0.owningApplication?.processID == app?.processID } ?? candidates[0]
        let chooser = WindowChooser(candidates: candidates.map { .init(id: $0.windowID, frame: $0.frame, appName: $0.owningApplication?.applicationName ?? "") }, preselected: preselected.windowID)
        guard let chosenID = await chooser.run(), let window = byID[chosenID] else { throw .cancelled }
        try? await Task.sleep(for: .milliseconds(120))

        let filter = SCContentFilter(desktopIndependentWindow: window)
        let scale = CGFloat(filter.pointPixelScale)
        let config = Self.configuration(size: filter.contentRect.size, scale: scale)
        config.ignoreShadowsSingleWindow = true
        let image = try await Self.image(filter: filter, config: config)
        var owner = app
        if let pid = window.owningApplication?.processID, pid != app?.processID, let running = NSRunningApplication(processIdentifier: pid) {
            owner = CapturedApp(running)
        }
        log.info("captured window \(window.windowID, privacy: .public) of \(owner?.bundleId ?? "-", privacy: .public) \(image.width, privacy: .public)x\(image.height, privacy: .public)")
        return Capture(image: image, scale: scale, screen: Self.screen(containingCG: window.frame), app: owner, windowTitle: window.title, mode: .window)
    }

    // MARK: Region

    private func captureRegion(content: SCShareableContent, app: CapturedApp?) async throws(CaptureFailure) -> Capture {
        guard let rect = await RegionSelector().run(),
              let screen = NSScreen.screens.first(where: { $0.frame.contains(CGPoint(x: rect.midX, y: rect.midY)) }) else { throw .cancelled }
        try? await Task.sleep(for: .milliseconds(120))
        guard let display = Self.display(for: screen, in: content) else { throw .failed("The display could not be found.") }
        // sourceRect is in the display's points, from its top-left corner.
        let source = CGRect(x: rect.minX - screen.frame.minX, y: screen.frame.maxY - rect.maxY, width: rect.width, height: rect.height)
        let filter = SCContentFilter(display: display, excludingApplications: Self.own(in: content), exceptingWindows: [])
        let scale = screen.backingScaleFactor
        let config = Self.configuration(size: source.size, scale: scale)
        config.sourceRect = source
        let image = try await Self.image(filter: filter, config: config)
        log.info("captured region \(Int(source.width), privacy: .public)x\(Int(source.height), privacy: .public) on display \(display.displayID, privacy: .public)")
        return Capture(image: image, scale: scale, screen: screen, app: app, windowTitle: nil, mode: .region)
    }

    // MARK: Screen

    private func captureScreen(content: SCShareableContent, app: CapturedApp?) async throws(CaptureFailure) -> Capture {
        let pointer = NSEvent.mouseLocation
        guard let screen = NSScreen.screens.first(where: { $0.frame.contains(pointer) }) ?? NSScreen.main,
              let display = Self.display(for: screen, in: content) else { throw .failed("The display could not be found.") }
        let filter = SCContentFilter(display: display, excludingApplications: Self.own(in: content), exceptingWindows: [])
        let scale = screen.backingScaleFactor
        let config = Self.configuration(size: screen.frame.size, scale: scale)
        let image = try await Self.image(filter: filter, config: config)
        log.info("captured display \(display.displayID, privacy: .public) \(image.width, privacy: .public)x\(image.height, privacy: .public)")
        return Capture(image: image, scale: scale, screen: screen, app: app, windowTitle: nil, mode: .screen)
    }

    // MARK: The system picker

    private var picker: PickerSession?

    /// `SCContentSharingPicker`: the system's own picker, which needs no standing permission.
    func captureWithSystemPicker(app: CapturedApp?) async throws(CaptureFailure) -> Capture {
        let session = PickerSession()
        picker = session
        defer { picker = nil }
        guard let filter = await session.run() else { throw .cancelled }
        let scale = CGFloat(filter.pointPixelScale)
        let config = Self.configuration(size: filter.contentRect.size, scale: scale)
        config.ignoreShadowsSingleWindow = true
        let image = try await Self.image(filter: filter, config: config)
        var owner = app
        var title: String?
        var mode = CaptureMode.screen
        if let window = filter.includedWindows.first {
            mode = .window
            title = window.title
            if let pid = window.owningApplication?.processID, let running = NSRunningApplication(processIdentifier: pid) { owner = CapturedApp(running) }
        } else if let first = filter.includedApplications.first, let running = NSRunningApplication(processIdentifier: first.processID) {
            owner = CapturedApp(running)
        }
        log.info("captured through the system picker \(image.width, privacy: .public)x\(image.height, privacy: .public) app=\(owner?.bundleId ?? "-", privacy: .public)")
        return Capture(image: image, scale: scale, screen: NSScreen.main, app: owner, windowTitle: title, mode: mode)
    }

    // MARK: Shared

    static func configuration(size: CGSize, scale: CGFloat) -> SCStreamConfiguration {
        let config = SCStreamConfiguration()
        config.width = max(1, Int((size.width * scale).rounded()))
        config.height = max(1, Int((size.height * scale).rounded()))
        config.showsCursor = false
        config.captureResolution = .best
        config.scalesToFit = false
        return config
    }

    static func image(filter: SCContentFilter, config: SCStreamConfiguration) async throws(CaptureFailure) -> CGImage {
        do {
            return try await SCScreenshotManager.captureImage(contentFilter: filter, configuration: config)
        } catch {
            log.error("capture failed: \(String(describing: error), privacy: .public)")
            if (error as NSError).code == SCStreamError.userDeclined.rawValue { throw .noPermission }
            throw .failed(error.localizedDescription)
        }
    }

    static func own(in content: SCShareableContent) -> [SCRunningApplication] {
        content.applications.filter { $0.processID == ProcessInfo.processInfo.processIdentifier }
    }

    static func displayID(of screen: NSScreen) -> CGDirectDisplayID? {
        (screen.deviceDescription[NSDeviceDescriptionKey("NSScreenNumber")] as? NSNumber)?.uint32Value
    }

    static func display(for screen: NSScreen, in content: SCShareableContent) -> SCDisplay? {
        let id = displayID(of: screen)
        return content.displays.first { $0.displayID == id }
    }

    /// The window server's coordinates (top-left of the main display, y down) to AppKit's (y up).
    static func appKitRect(fromCG rect: CGRect) -> CGRect {
        let height = NSScreen.screens.first?.frame.height ?? 0
        return CGRect(x: rect.minX, y: height - rect.maxY, width: rect.width, height: rect.height)
    }

    static func screen(containingCG rect: CGRect) -> NSScreen? {
        let frame = appKitRect(fromCG: rect)
        return NSScreen.screens.max { $0.frame.intersection(frame).area < $1.frame.intersection(frame).area }
    }
}

private extension CGRect {
    var area: CGFloat { isNull ? 0 : width * height }
}

/// Carries a filter from the picker's callback to the main actor; it is read once there.
struct FilterBox: @unchecked Sendable { let filter: SCContentFilter? }

/// Shows `SCContentSharingPicker` and waits for one choice.
@MainActor
final class PickerSession: NSObject, SCContentSharingPickerObserver {
    private var continuation: CheckedContinuation<FilterBox, Never>?

    func run() async -> SCContentFilter? {
        let picker = SCContentSharingPicker.shared
        var config = SCContentSharingPickerConfiguration()
        config.allowedPickerModes = [.singleWindow, .singleDisplay, .singleApplication]
        config.excludedBundleIDs = [Bundle.main.bundleIdentifier ?? ""]
        picker.defaultConfiguration = config
        picker.maximumStreamCount = 1
        picker.add(self)
        picker.isActive = true
        defer {
            picker.remove(self)
            picker.isActive = false
        }
        let box = await withCheckedContinuation { continuation in
            self.continuation = continuation
            picker.present()
        }
        return box.filter
    }

    private func finish(_ box: FilterBox) {
        continuation?.resume(returning: box)
        continuation = nil
    }

    nonisolated func contentSharingPicker(_ picker: SCContentSharingPicker, didCancelFor stream: SCStream?) {
        Task { @MainActor in self.finish(FilterBox(filter: nil)) }
    }

    nonisolated func contentSharingPicker(_ picker: SCContentSharingPicker, didUpdateWith filter: SCContentFilter, for stream: SCStream?) {
        let box = FilterBox(filter: filter)
        Task { @MainActor in self.finish(box) }
    }

    nonisolated func contentSharingPickerStartDidFailWithError(_ error: any Error) {
        log.error("system picker failed: \(String(describing: error), privacy: .public)")
        Task { @MainActor in self.finish(FilterBox(filter: nil)) }
    }
}
