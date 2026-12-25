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
        Revision.triggers = [.screenshot, .shake, .pencil]
        #if DEBUG
        if DebugHooks.flag("REVISION_ANY_TOUCH") { Revision.letAnyTouchDraw() }
        #endif
        #if DEBUG
        Revision.configure(relay: DebugHooks.relay)
        #else
        Revision.configure()
        #endif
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
