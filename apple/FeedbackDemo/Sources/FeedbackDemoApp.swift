import FeedbackKit
import OSLog
import SwiftUI

let demoLog = Logger(subsystem: "com.artifact.feedback", category: "Demo")

@main
struct FeedbackDemoApp: App {
    @State private var tab: DemoTab = .today

    init() {
        #if DEBUG
        let relay = DebugHooks.relay ?? FeedbackRelay.defaultURL
        #else
        let relay = FeedbackRelay.defaultURL
        #endif
        // "feedback" is this repo's own product in the relay's PRODUCTS.
        Feedback.configure(product: "feedback", relay: relay)
        demoLog.info("launched relay=\(relay.absoluteString, privacy: .public)")
    }

    var body: some Scene {
        WindowGroup {
            ContentView(tab: $tab)
                .feedbackOnShake()
                .onAppear {
                    Feedback.route = { "/\(tab.rawValue)" }
                    #if DEBUG
                    DebugHooks.run(tab: $tab)
                    #endif
                }
        }
    }
}
