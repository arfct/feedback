import Revision
import SwiftUI

@main
struct MinimalDemoApp: App {
    init() {
        #if DEBUG
        // REVISION_RELAY in the environment overrides Info.plist.
        Revision.configure(relay: ProcessInfo.processInfo.environment["REVISION_RELAY"].flatMap(URL.init(string:)))
        #else
        Revision.configure()
        #endif
    }

    var body: some Scene {
        WindowGroup {
            VStack(spacing: 24) {
                Text("Minimal Demo").font(.largeTitle.bold())
                Button("Send feedback") { Revision.present() }
                    .buttonStyle(.borderedProminent)
            }
            .padding(40)
            .frame(minWidth: 360, minHeight: 240)
            #if DEBUG
            .task { await DebugHooks.run() }
            #endif
        }
    }
}
