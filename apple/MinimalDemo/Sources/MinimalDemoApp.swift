import Revision
import SwiftUI

@main
struct MinimalDemoApp: App {
    init() {
        #if DEBUG
        // A local `wrangler dev` of the relay, unless REVISION_RELAY says otherwise.
        let relay = ProcessInfo.processInfo.environment["REVISION_RELAY"].flatMap(URL.init(string:))
            ?? URL(string: "http://127.0.0.1:8787")!
        #else
        let relay = RevisionRelay.defaultURL
        #endif
        Revision.configure(relay: relay)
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
