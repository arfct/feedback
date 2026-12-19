import AppKit

#if DEBUG
MainActor.assumeIsolated { DemoHook.prepare() }
#endif
let app = NSApplication.shared
let controller = MainActor.assumeIsolated { AppController() }
app.delegate = controller
app.run()
