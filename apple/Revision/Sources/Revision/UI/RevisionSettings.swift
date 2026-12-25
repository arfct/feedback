#if os(iOS)
import SwiftUI
import UIKit

/// What Feedback settings shows and changes.
@MainActor
@Observable
final class RevisionSettingsModel {
    /// What the app enables; the tester can turn these off and on again.
    let offered: RevisionTriggers
    var disabled: RevisionTriggers
    var buttonShown: Bool
    var login: String?
    let product: String
    let relayHost: String
    @ObservationIgnored var onClose: () -> Void = {}
    @ObservationIgnored private let tokens: any RevisionTokenStore

    init(config: Revision.Configuration) {
        offered = Revision.triggers
        disabled = RevisionPreferences.disabledTriggers
        buttonShown = Revision.isButtonShown
        tokens = config.tokens
        login = config.tokens.token() == nil ? nil : config.tokens.login()
        product = config.relay.product.hasPrefix("app:") ? String(config.relay.product.dropFirst(4)) : config.relay.product
        relayHost = config.relay.baseURL.host ?? config.relay.baseURL.absoluteString
    }

    func isOn(_ trigger: RevisionTriggers) -> Bool { !disabled.contains(trigger) }

    func set(_ trigger: RevisionTriggers, on: Bool) {
        if on { disabled.remove(trigger) } else { disabled.insert(trigger) }
        RevisionPreferences.disabledTriggers = disabled
        let off = [disabled.contains(.shake) ? "shake" : nil, disabled.contains(.screenshot) ? "screenshot" : nil, disabled.contains(.pencil) ? "pencil" : nil].compactMap { $0 }
        log.info("settings: triggers off=\(off.isEmpty ? "none" : off.joined(separator: ","), privacy: .public)")
    }

    func setButton(_ shown: Bool) {
        buttonShown = shown
        // The button shows once settings close.
        if !shown { Revision.hideButton() }
    }

    func signOut() {
        tokens.clear()
        login = nil
        log.info("settings: signed out")
    }
}

/// Shows Feedback settings as a page sheet from a window of its own, so the
/// app's own presentations are left alone.
@MainActor
final class RevisionSettingsPresenter: NSObject, UIAdaptivePresentationControllerDelegate {
    static let shared = RevisionSettingsPresenter()

    private var window: UIWindow?
    private var model: RevisionSettingsModel?

    var isPresenting: Bool { window != nil }

    func owns(_ candidate: UIWindow) -> Bool { candidate === window }

    func present(config: Revision.Configuration) {
        guard window == nil else { return }
        let scenes = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }
        guard let scene = scenes.first(where: { $0.activationState == .foregroundActive }) ?? scenes.first else {
            log.error("no scene to show settings in")
            return
        }
        let model = RevisionSettingsModel(config: config)
        model.onClose = { [weak self] in self?.dismiss() }
        let overlay = UIWindow(windowScene: scene)
        overlay.windowLevel = .alert + 1
        overlay.tintColor = .label
        let root = UIViewController()
        root.view.backgroundColor = .clear
        overlay.rootViewController = root
        overlay.makeKeyAndVisible()
        let host = UIHostingController(rootView: RevisionSettingsView(model: model))
        host.modalPresentationStyle = .pageSheet
        host.presentationController?.delegate = self
        window = overlay
        self.model = model
        Revision.button.setCovered(true)
        root.present(host, animated: true)
        log.info("settings opened")
    }

    func dismiss() {
        guard let window else { return }
        window.rootViewController?.dismiss(animated: true) { [weak self] in self?.finish() }
    }

    nonisolated func presentationControllerDidDismiss(_ presentationController: UIPresentationController) {
        MainActor.assumeIsolated { finish() }
    }

    private func finish() {
        guard let window else { return }
        window.isHidden = true
        window.rootViewController = nil
        self.window = nil
        let showButton = model?.buttonShown ?? false
        model = nil
        if showButton { Revision.showButton() }
        Revision.button.setCovered(false)
        log.info("settings closed")
    }
}

struct RevisionSettingsView: View {
    @Bindable var model: RevisionSettingsModel

    var body: some View {
        NavigationStack {
            Form {
                if !model.offered.isDisjoint(with: [.shake, .screenshot, .pencil]) {
                    Section {
                        if model.offered.contains(.shake) {
                            Toggle("Shake for the feedback button", isOn: binding(.shake))
                            .tint(.revisionAccent)
                        }
                        if model.offered.contains(.screenshot) {
                            Toggle("Screenshots open feedback", isOn: binding(.screenshot))
                            .tint(.revisionAccent)
                        }
                        if model.offered.contains(.pencil) {
                            Toggle("Drawing with Apple Pencil opens feedback", isOn: binding(.pencil))
                            .tint(.revisionAccent)
                        }
                    } header: {
                        Text("Ways in")
                    } footer: {
                        Text("Send Feedback in the app's own settings works either way.")
                    }
                }
                Section {
                    Toggle("Show the feedback button", isOn: $model.buttonShown)
                            .tint(.revisionAccent)
                } footer: {
                    if model.offered.contains(.shake) { Text("Shake the phone to bring it back.") }
                }
                Section {
                    HStack {
                        Text(model.login.map { "@\($0)" } ?? "Not signed in")
                        Spacer()
                        if model.login != nil {
                            Button("Sign out", role: .destructive) { model.signOut() }
                        }
                    }
                } header: {
                    Text("GitHub")
                } footer: {
                    if model.login == nil { Text("You sign in when you send, to get replies through GitHub.") }
                }
                Section("About") {
                    LabeledContent("Product", value: model.product)
                    LabeledContent("Relay", value: model.relayHost)
                }
            }
            .navigationTitle("Feedback settings")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .confirmationAction) {
                    Button("Done") { model.onClose() }
                }
            }
        }
        .tint(.primary)
    }

    private func binding(_ trigger: RevisionTriggers) -> Binding<Bool> {
        Binding(get: { model.isOn(trigger) }, set: { model.set(trigger, on: $0) })
    }
}
#endif
