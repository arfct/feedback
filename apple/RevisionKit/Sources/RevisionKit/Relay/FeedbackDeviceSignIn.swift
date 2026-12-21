import Foundation

/// Runs GitHub's device grant through the relay until the tester has entered the code.
public struct FeedbackDeviceSignIn: Sendable {
    public typealias Sleep = @Sendable (Duration) async throws -> Void

    let relay: FeedbackRelay
    let sleep: Sleep
    let now: @Sendable () -> ContinuousClock.Instant

    public init(relay: FeedbackRelay, sleep: @escaping Sleep = { try await Task.sleep(for: $0) }, now: @escaping @Sendable () -> ContinuousClock.Instant = { .now }) {
        self.relay = relay
        self.sleep = sleep
        self.now = now
    }

    /// Polls at the code's interval, adding 5 seconds (or GitHub's new interval) on
    /// `slow_down`, until a token arrives, the code expires or the tester declines.
    /// Cancelling the task stops it.
    public func waitForToken(_ code: FeedbackDeviceCode) async throws -> String {
        var interval = max(1, code.interval)
        let deadline = now() + .seconds(code.expiresIn)
        while now() < deadline {
            try await sleep(.seconds(interval))
            try Task.checkCancellation()
            switch try await relay.pollDeviceFlow(deviceCode: code.deviceCode) {
            case .token(let token): return token
            case .pending: continue
            case .slowDown(let next): interval = max(interval + 5, next ?? 0)
            case .expired: throw FeedbackError.signInFailed("The code expired. Sign in again.")
            case .denied: throw FeedbackError.signInFailed("GitHub sign-in was cancelled.")
            }
        }
        throw FeedbackError.signInFailed("The code expired. Sign in again.")
    }
}
