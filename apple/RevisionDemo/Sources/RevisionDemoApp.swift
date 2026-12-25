#if DEBUG
@_spi(Debug) import Revision
#else
import Revision
#endif
import OSLog
import SwiftUI

let demoLog = Logger(subsystem: "com.artifact.revision", category: "Demo")

@main
struct RevisionDemoApp: App {
    @State private var tab: DemoTab = .today

    init() {
        #if DEBUG
        let relay = DebugHooks.relay ?? RevisionRelay.defaultURL
        #else
        let relay = RevisionRelay.defaultURL
        #endif
        Revision.triggers = [.screenshot, .shake, .pencil]
        #if DEBUG
        if DebugHooks.flag("REVISION_ANY_TOUCH") { Revision.letAnyTouchDraw() }
        #endif
        // "feedback" is this repo's own product in the relay's PRODUCTS.
        Revision.configure(product: "feedback", relay: relay)
        demoLog.info("launched relay=\(relay.absoluteString, privacy: .public)")
    }

    var body: some Scene {
        WindowGroup {
            ContentView(tab: $tab)
                .onAppear {
                    Revision.route = { "/\(tab.rawValue)" }
                    #if DEBUG
                    DebugHooks.run(tab: $tab)
                    #endif
                }
        }
    }
}
