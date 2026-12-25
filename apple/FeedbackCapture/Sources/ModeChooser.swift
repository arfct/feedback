import AppKit
import SwiftUI

/// Hosts a SwiftUI view in a titled window of this app.
@MainActor
func makeWindow<Content: View>(_ title: String, size: CGSize, @ViewBuilder content: () -> Content) -> NSWindow {
    let host = NSHostingController(rootView: content())
    host.sizingOptions = [.preferredContentSize]
    let window = NSWindow(contentRect: CGRect(origin: .zero, size: size), styleMask: [.titled, .closable], backing: .buffered, defer: false)
    window.contentViewController = host
    window.title = title
    window.isReleasedWhenClosed = false
    window.center()
    return window
}

/// The three-way chooser the hotkey opens under the pointer. A second press of
/// the hotkey, or Return, picks the last mode used.
@MainActor
final class ModeChooser {
    private var panel: NSPanel?
    private var continuation: CheckedContinuation<CaptureMode?, Never>?
    private var monitor: Any?
    var isOpen: Bool { panel != nil }

    func run(last: CaptureMode, at point: CGPoint = NSEvent.mouseLocation) async -> CaptureMode? {
        await withCheckedContinuation { continuation in
            self.continuation = continuation
            let view = ModeChooserView(last: last) { [weak self] mode in self?.finish(mode) }
            let host = NSHostingView(rootView: view)
            let size = host.fittingSize
            let panel = ChooserPanel(contentRect: CGRect(x: point.x - size.width / 2, y: point.y - size.height - 12, width: size.width, height: size.height), styleMask: [.nonactivatingPanel, .borderless], backing: .buffered, defer: false)
            panel.contentView = host
            panel.isOpaque = false
            panel.backgroundColor = .clear
            panel.hasShadow = true
            panel.level = .popUpMenu
            panel.isReleasedWhenClosed = false
            panel.onKey = { [weak self] code in
                switch code {
                case 53: self?.finish(nil)
                case 36, 76: self?.finish(last)
                case 13: self?.finish(.window) // W
                case 15: self?.finish(.region) // R
                case 1: self?.finish(.screen) // S
                default: break
                }
            }
            if let screen = NSScreen.screens.first(where: { $0.frame.contains(point) }) {
                panel.setFrameOrigin(CGPoint(
                    x: min(max(panel.frame.minX, screen.visibleFrame.minX + 8), screen.visibleFrame.maxX - size.width - 8),
                    y: min(max(panel.frame.minY, screen.visibleFrame.minY + 8), screen.visibleFrame.maxY - size.height - 8)
                ))
            }
            self.panel = panel
            NSApp.activate()
            panel.makeKeyAndOrderFront(nil)
            monitor = NSEvent.addGlobalMonitorForEvents(matching: [.leftMouseDown, .rightMouseDown]) { [weak self] _ in
                MainActor.assumeIsolated { self?.finish(nil) }
            }
        }
    }

    /// The hotkey again while the chooser is open: repeat the last mode.
    func repeatLast(_ mode: CaptureMode) { finish(mode) }

    private func finish(_ mode: CaptureMode?) {
        if let monitor { NSEvent.removeMonitor(monitor) }
        monitor = nil
        panel?.orderOut(nil)
        panel = nil
        continuation?.resume(returning: mode)
        continuation = nil
    }
}

final class ChooserPanel: NSPanel {
    var onKey: ((UInt16) -> Void)?
    override var canBecomeKey: Bool { true }
    override func keyDown(with event: NSEvent) { onKey?(event.keyCode) }
}

struct ModeChooserView: View {
    let last: CaptureMode
    let choose: (CaptureMode) -> Void

    var body: some View {
        HStack(spacing: 6) {
            ForEach(CaptureMode.allCases, id: \.self) { mode in
                Button { choose(mode) } label: {
                    VStack(spacing: 6) {
                        Image(systemName: mode.symbol).font(.system(size: 22, weight: .regular))
                        Text(mode.rawValue.capitalized).font(.callout)
                    }
                    .frame(width: 84, height: 70)
                    .background(mode == last ? Color.accentColor.opacity(0.18) : .clear, in: .rect(cornerRadius: 12))
                    .contentShape(.rect)
                }
                .buttonStyle(.plain)
                .help(mode == last ? "\(mode.title) (press the shortcut again)" : mode.title)
            }
        }
        .padding(8)
        .glassEffect(.regular, in: .rect(cornerRadius: 20))
        .padding(1)
    }
}
