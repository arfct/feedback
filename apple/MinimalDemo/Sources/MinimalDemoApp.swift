import FeedbackKit
import SwiftUI

@main
struct MinimalDemoApp: App {
    init() {
        #if DEBUG
        // A local `wrangler dev` of the relay, unless FEEDBACK_RELAY says otherwise.
        let relay = ProcessInfo.processInfo.environment["FEEDBACK_RELAY"].flatMap(URL.init(string:))
            ?? URL(string: "http://127.0.0.1:8787")!
        #else
        let relay = FeedbackRelay.defaultURL
        #endif
        Feedback.configure(product: "demo", relay: relay)
    }

    var body: some Scene {
        WindowGroup {
            VStack(spacing: 24) {
                Text("Minimal Demo").font(.largeTitle.bold())
                Button("Send feedback") { Feedback.present() }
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
