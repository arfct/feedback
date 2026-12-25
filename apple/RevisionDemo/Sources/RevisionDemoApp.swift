#if DEBUG
@_spi(Debug) import RevisionKit
#else
import RevisionKit
#endif
import OSLog
import SwiftUI

let demoLog = Logger(subsystem: "com.artifact.revision", category: "Demo")

@main
struct RevisionDemoApp: App {
    @State private var tab: DemoTab = .today

    init() {
        #if DEBUG
        let relay = DebugHooks.relay ?? FeedbackRelay.defaultURL
        #else
        let relay = FeedbackRelay.defaultURL
        #endif
        Feedback.triggers = [.screenshot, .shake, .pencil]
        #if DEBUG
        if DebugHooks.flag("FEEDBACK_ANY_TOUCH") { Feedback.letAnyTouchDraw() }
        #endif
        // "feedback" is this repo's own product in the relay's PRODUCTS.
        Feedback.configure(product: "feedback", relay: relay)
        demoLog.info("launched relay=\(relay.absoluteString, privacy: .public)")
    }

    var body: some Scene {
        WindowGroup {
            ContentView(tab: $tab)
                .onAppear {
                    Feedback.route = { "/\(tab.rawValue)" }
                    #if DEBUG
                    DebugHooks.run(tab: $tab)
                    #endif
                }
        }
    }
}
