import AppKit
import RevisionKit
import SwiftUI

/// GitHub sign-in through the relay's device flow, the same token store the sheet reads.
@MainActor @Observable
final class Account {
    enum State: Equatable {
        case signedOut
        case starting
        case waiting(FeedbackDeviceCode)
        case signedIn(String)
        case failed(String)
    }

    var state: State = .signedOut
    private(set) var tokens: any FeedbackTokenStore
    private(set) var relayURL: URL
    private var task: Task<Void, Never>?

    init(relay: URL, tokens: any FeedbackTokenStore) {
        self.relayURL = relay
        self.tokens = tokens
        refresh()
    }

    var token: String? { tokens.token() }
    var login: String? { tokens.login() }

    func use(relay: URL, tokens: any FeedbackTokenStore) {
        relayURL = relay
        self.tokens = tokens
        refresh()
    }

    func refresh() {
        if case .waiting = state { return }
        state = tokens.token() == nil ? .signedOut : .signedIn(tokens.login() ?? "GitHub")
    }

    /// The device flow: a code to enter at github.com/login/device, polled until GitHub answers.
    func signIn() {
        task?.cancel()
        state = .starting
        let relay = FeedbackRelay(product: "feedback", baseURL: relayURL)
        task = Task {
            do {
                let code = try await relay.startDeviceFlow()
                state = .waiting(code)
                let token = try await FeedbackDeviceSignIn(relay: relay).waitForToken(code)
                let identity = try? await relay.whoami(token: token)
                tokens.save(token: token, login: identity?.login)
                state = .signedIn(identity?.login ?? "GitHub")
                log.info("signed in as \(identity?.login ?? "-", privacy: .public)")
            } catch is CancellationError {
                state = .signedOut
            } catch {
                state = .failed((error as? FeedbackError)?.errorDescription ?? "GitHub sign-in didn't finish.")
            }
        }
    }

    func cancel() {
        task?.cancel()
        task = nil
        refresh()
    }

    func signOut() {
        task?.cancel()
        tokens.clear()
        state = .signedOut
    }
}

struct SignInView: View {
    @Bindable var account: Account
    var close: () -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            Text("Sign in with GitHub").font(.title3.weight(.semibold))
            Text("Reports from Feedback Capture are filed as you. The relay checks that you can read the product's repository.")
                .foregroundStyle(.secondary)
                .fixedSize(horizontal: false, vertical: true)
            switch account.state {
            case .signedOut:
                Button("Get a Code") { account.signIn() }.keyboardShortcut(.defaultAction)
            case .starting:
                ProgressView().controlSize(.small)
            case .waiting(let code):
                Text("Enter this code at \(code.verificationURI):")
                Text(code.userCode)
                    .font(.system(size: 30, weight: .semibold, design: .monospaced))
                    .textSelection(.enabled)
                HStack {
                    Button("Copy Code and Open GitHub") {
                        NSPasteboard.general.clearContents()
                        NSPasteboard.general.setString(code.userCode, forType: .string)
                        if let url = URL(string: code.verificationURI) { NSWorkspace.shared.open(url) }
                    }
                    .keyboardShortcut(.defaultAction)
                    ProgressView().controlSize(.small)
                    Text("Waiting for GitHub").foregroundStyle(.secondary)
                }
            case .signedIn(let login):
                Label("Signed in as \(login)", systemImage: "checkmark.circle.fill").foregroundStyle(.green)
            case .failed(let message):
                Text(message).foregroundStyle(.red)
                Button("Try Again") { account.signIn() }
            }
            HStack {
                if case .signedIn = account.state {
                    Button("Sign Out") { account.signOut() }
                }
                Spacer()
                Button("Done") {
                    if case .waiting = account.state { account.cancel() }
                    close()
                }
                .keyboardShortcut(.cancelAction)
            }
        }
        .padding(22)
        .frame(width: 420)
    }
}
