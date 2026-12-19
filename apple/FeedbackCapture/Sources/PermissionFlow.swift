import AppKit
import SwiftUI

/// The first-capture window that explains Screen Recording, and the window
/// offered when it is refused or missing.
@MainActor
final class PermissionFlow {
    enum Choice { case request, systemPicker, cancel }

    enum Stage { case explain, refused }

    private var window: NSWindow?
    private var continuation: CheckedContinuation<Choice, Never>?
    private var closeObserver: NSObjectProtocol?

    static let settingsURL = URL(string: "x-apple.systempreferences:com.apple.settings.PrivacySecurity.extension?Privacy_ScreenCapture")!

    /// Whether this app may capture the screen now, without asking.
    static var granted: Bool { CGPreflightScreenCaptureAccess() }

    func ask(_ stage: Stage) async -> Choice {
        await withCheckedContinuation { continuation in
            self.continuation = continuation
            let window = makeWindow("Feedback Capture", size: CGSize(width: 460, height: 300)) {
                PermissionView(stage: stage) { [weak self] choice in self?.finish(choice) }
            }
            window.identifier = NSUserInterfaceItemIdentifier("permission")
            closeObserver = NotificationCenter.default.addObserver(forName: NSWindow.willCloseNotification, object: window, queue: .main) { [weak self] _ in
                MainActor.assumeIsolated { self?.finish(.cancel) }
            }
            self.window = window
            NSApp.activate()
            window.makeKeyAndOrderFront(nil)
        }
    }

    private func finish(_ choice: Choice) {
        guard let continuation else { return }
        self.continuation = nil
        if let closeObserver { NotificationCenter.default.removeObserver(closeObserver) }
        closeObserver = nil
        window?.orderOut(nil)
        window = nil
        continuation.resume(returning: choice)
    }
}

struct PermissionView: View {
    let stage: PermissionFlow.Stage
    let choose: (PermissionFlow.Choice) -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            HStack(alignment: .top, spacing: 14) {
                Image(systemName: stage == .explain ? "rectangle.dashed.badge.record" : "lock.rectangle")
                    .font(.system(size: 34))
                    .foregroundStyle(.tint)
                    .frame(width: 44)
                VStack(alignment: .leading, spacing: 8) {
                    Text(stage == .explain ? "Allow Screen Recording" : "Screen Recording is off")
                        .font(.title3.weight(.semibold))
                    if stage == .explain {
                        Text("To capture another app's window with its real pixels, macOS asks you to allow Screen Recording for Feedback Capture. It takes one picture each time you choose Capture, and never records video.")
                        Text("After you allow it in System Settings, quit and reopen Feedback Capture.")
                            .foregroundStyle(.secondary)
                    } else {
                        Text("Feedback Capture can't take pictures of the screen until Screen Recording is on for it in System Settings.")
                        Text("You can still capture now: the system picker lets you choose one window or display for this picture, with no standing permission.")
                            .foregroundStyle(.secondary)
                    }
                }
                .fixedSize(horizontal: false, vertical: true)
            }
            HStack {
                if stage == .refused {
                    Button("Open System Settings") { NSWorkspace.shared.open(PermissionFlow.settingsURL) }
                }
                Spacer()
                Button("Cancel", role: .cancel) { choose(.cancel) }
                    .keyboardShortcut(.cancelAction)
                if stage == .explain {
                    Button("Use the System Picker") { choose(.systemPicker) }
                    Button("Continue") { choose(.request) }
                        .keyboardShortcut(.defaultAction)
                } else {
                    Button("Use the System Picker") { choose(.systemPicker) }
                        .keyboardShortcut(.defaultAction)
                }
            }
        }
        .padding(22)
        .frame(width: 480)
    }
}
