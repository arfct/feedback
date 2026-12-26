import AppKit
import Revision
import SwiftUI

@MainActor @Observable
final class SettingsModel {
    var shortcut: Shortcut
    var recording = false
    var relay: String
    var remembered: [(bundleId: String, destination: ReportDestination)]
    var shortcutError: String?
    let settings: CaptureSettings
    /// Registers the new shortcut; false when another app holds it.
    var apply: (Shortcut) -> Bool = { _ in true }
    var relayChanged: () -> Void = {}
    var local = LocalRelay()
    /// Where the local relay answers, or why it can't be used.
    var localStatus = "Checking…"
    private var monitor: Any?

    init(settings: CaptureSettings) {
        self.settings = settings
        shortcut = settings.shortcut
        relay = settings.defaults.string(forKey: "relay") ?? ""
        remembered = settings.rememberedDestinations.sorted { $0.key < $1.key }.map { ($0.key, $0.value) }
    }

    func record() {
        recording = true
        shortcutError = nil
        monitor = NSEvent.addLocalMonitorForEvents(matching: .keyDown) { [weak self] event in
            let keyCode = event.keyCode
            let shortcut = Shortcut(event: event)
            let consumed = MainActor.assumeIsolated { self?.handle(keyCode: keyCode, shortcut: shortcut) ?? false }
            return consumed ? nil : event
        }
    }

    /// One key while recording. Always consumed.
    private func handle(keyCode: UInt16, shortcut: Shortcut?) -> Bool {
        defer { stop() }
        if keyCode == 53 { return true }
        guard let shortcut else {
            shortcutError = "Use Command, Option or Control with the key."
            return true
        }
        if apply(shortcut) {
            self.shortcut = shortcut
            settings.shortcut = shortcut
        } else {
            shortcutError = "\(shortcut.display) is taken by another app."
            _ = apply(self.shortcut)
        }
        return true
    }

    func stop() {
        recording = false
        if let monitor { NSEvent.removeMonitor(monitor) }
        monitor = nil
    }

    func reset() {
        if apply(.standard) {
            shortcut = .standard
            settings.shortcut = .standard
            shortcutError = nil
        }
    }

    func saveRelay() {
        settings.setRelay(relay)
        relayChanged()
    }

    func checkLocal() async {
        do throws(LocalRelay.Failure) {
            let relay = try await local.connect()
            localStatus = "Running at \(relay.url.host() ?? ""):\(relay.url.port ?? 0)"
        } catch {
            localStatus = error == .unproven ? "Another program is on its port" : "Not running"
        }
    }

    func forget(_ bundleId: String) {
        settings.forgetDestination(for: bundleId)
        remembered.removeAll { $0.bundleId == bundleId }
    }
}

struct SettingsView: View {
    @Bindable var model: SettingsModel
    @Bindable var account: Account
    var signIn: () -> Void

    var body: some View {
        Form {
            Section("Shortcut") {
                LabeledContent("Capture") {
                    HStack {
                        Button(model.recording ? "Type a shortcut" : model.shortcut.display) {
                            model.recording ? model.stop() : model.record()
                        }
                        .font(.system(.body, design: .rounded).weight(.medium))
                        if model.shortcut != .standard {
                            Button("Reset") { model.reset() }
                        }
                    }
                }
                if let error = model.shortcutError {
                    Text(error).foregroundStyle(.red).font(.callout)
                }
                Text("Opens the window, region and screen chooser under the pointer. Press it twice to repeat the last kind of capture.")
                    .font(.callout).foregroundStyle(.secondary)
            }
            Section("GitHub") {
                LabeledContent("Account") {
                    switch account.state {
                    case .signedIn(let login):
                        HStack { Text(login); Button("Sign Out") { account.signOut() } }
                    default:
                        Button("Sign In") { signIn() }
                    }
                }
            }
            Section("Destinations") {
                if model.remembered.isEmpty {
                    Text("The last destination you use for an app is remembered here.").foregroundStyle(.secondary)
                }
                ForEach(model.remembered, id: \.bundleId) { item in
                    LabeledContent(item.bundleId == CaptureSettings.noBundle ? "No app" : item.bundleId) {
                        HStack { Text(item.destination.title); Button("Forget") { model.forget(item.bundleId) } }
                    }
                }
            }
            Section("Relay") {
                TextField("Relay", text: $model.relay, prompt: Text(CaptureSettings.builtInRelay.absoluteString))
                    .onSubmit { model.saveRelay() }
                Text("Leave empty for \(CaptureSettings.builtInRelay.absoluteString). Press Return to save.")
                    .font(.callout).foregroundStyle(.secondary)
            }
            Section("Local agents") {
                LabeledContent("Local relay", value: model.localStatus)
                Text("Sends reports to an agent on this Mac. To start it: \(LocalRelay.startCommand)")
                    .font(.callout).foregroundStyle(.secondary)
            }
        }
        .task { await model.checkLocal() }
        .formStyle(.grouped)
        .frame(width: 480)
        .fixedSize(horizontal: false, vertical: true)
        .onDisappear { model.stop() }
    }
}
