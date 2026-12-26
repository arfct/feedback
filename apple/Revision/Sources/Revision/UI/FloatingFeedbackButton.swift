#if os(iOS)
import SwiftUI
import UIKit

/// The tester's own choices from Feedback settings, kept on the device.
@MainActor
enum RevisionPreferences {
    static let defaults = UserDefaults.standard
    private static let prefix = "com.artifact.revision."

    /// Triggers the tester turned off. They can only narrow what the app enables.
    static var disabledTriggers: RevisionTriggers {
        get { RevisionTriggers(rawValue: defaults.integer(forKey: prefix + "disabledTriggers")) }
        set { defaults.set(newValue.rawValue, forKey: prefix + "disabledTriggers") }
    }

    /// The microphone was on when the tester last chose, so drawing with
    /// Apple Pencil turns it on again.
    static var listens: Bool {
        get { defaults.bool(forKey: prefix + "listens") }
        set { defaults.set(newValue, forKey: prefix + "listens") }
    }

    static var placement: FloatingButtonLayout.Placement {
        get {
            let fallback = FloatingButtonLayout.Placement.default
            let side = defaults.string(forKey: prefix + "buttonSide").flatMap(FloatingButtonLayout.Side.init(rawValue:)) ?? fallback.side
            let fraction = defaults.object(forKey: prefix + "buttonFraction") as? Double
            return .init(side: side, fraction: fraction.map { CGFloat($0) } ?? fallback.fraction)
        }
        set {
            defaults.set(newValue.side.rawValue, forKey: prefix + "buttonSide")
            defaults.set(Double(newValue.fraction), forKey: prefix + "buttonFraction")
        }
    }
}

/// The floating feedback button: a round red button a shake puts over the
/// app. It first rests at the bottom of the left edge. It drags anywhere and
/// settles against the left edge, or the right once it's past two thirds of
/// the way across (or flung that way), keeping the height it was dropped at,
/// or the bottom when dropped in the bottom quarter; thrown off any edge of the screen
/// (`FloatingButtonLayout.flingExit`), it flies off and hides, as "Hide
/// button" does, until the next shake or `Revision.showButton()`. A tap
/// turns it into a menu (take a screenshot, feedback settings, hide the
/// button).
///
/// Each time it appears from hidden it flies in fast from a side of the
/// screen, ricochets, falls into the bottom-left corner, and opens its menu (`FloatingButtonEntrance`),
/// unless Reduce Motion is on.
///
/// It lives in a window of its own above the app's, which never becomes key
/// and passes every touch outside the button through. The capture draws only
/// the app's key window, so the button is never in the screenshot.
@MainActor
@Observable
final class FloatingButtonController {
    private(set) var shown = false
    var menuOpen = false
    var placement = RevisionPreferences.placement
    /// The button's frame, or the menu's while it's open, in window coordinates; touches elsewhere pass through.
    @ObservationIgnored var hitFrame: CGRect = .zero

    @ObservationIgnored private var window: PassthroughWindow?
    /// Bumped when the button appears from hidden; the view plays the entrance once per bump.
    private(set) var entrances = 0
    /// Cleared when an entrance finishes or the tester takes the button; a rotation leaves it set.
    @ObservationIgnored var entrancePending = false
    /// A throw for the view to play as if the tester had flung the button (debug hook).
    var pendingFling: CGVector?

    func show() {
        if !shown {
            log.info("feedback button shown")
            if !UIAccessibility.isReduceMotionEnabled {
                entrancePending = true
                entrances += 1
            }
        }
        shown = true
        guard window == nil else {
            window?.isHidden = Revision.presenter.isPresenting || RevisionSettingsPresenter.shared.isPresenting
            return
        }
        let scenes = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }
        guard let scene = scenes.first(where: { $0.activationState == .foregroundActive }) ?? scenes.first else {
            log.error("no scene to show the feedback button in")
            return
        }
        let host = UIHostingController(rootView: FloatingFeedbackButton(controller: self))
        host.view.backgroundColor = .clear
        let overlay = PassthroughWindow(windowScene: scene)
        overlay.controller = self
        overlay.windowLevel = .alert
        overlay.tintColor = .label
        overlay.rootViewController = host
        overlay.isHidden = Revision.presenter.isPresenting
        window = overlay
    }

    func hide() {
        if shown { log.info("feedback button hidden") }
        shown = false
        menuOpen = false
        window?.isHidden = true
        window?.rootViewController = nil
        window = nil
    }

    func openMenu() {
        if !shown { show() }
        withAnimation(.spring(response: 0.34, dampingFraction: 0.82)) { menuOpen = true }
        log.info("feedback button menu opened")
    }

    func closeMenu() {
        withAnimation(.spring(response: 0.3, dampingFraction: 0.9)) { menuOpen = false }
    }

    func place(_ placement: FloatingButtonLayout.Placement) {
        self.placement = placement
        RevisionPreferences.placement = placement
    }

    /// Steps aside while the sheet or settings are up.
    func setCovered(_ covered: Bool) {
        menuOpen = false
        window?.isHidden = covered || !shown
    }

    /// "Add this screen": captures the app as a shake does. The button lives in
    /// a window of its own, so it's never in the capture.
    func addThisScreen() {
        Revision.addScreen(reason: "feedback button")
        closeMenu()
    }

    /// "Send feedback": the sheet on the screenshots collected so far.
    func sendFeedback() {
        menuOpen = false
        window?.isHidden = true
        Revision.presenter.presentTray(reason: "feedback button")
        if !Revision.presenter.isPresenting { setCovered(false) }
    }

    func openSettings() {
        menuOpen = false
        Revision.presentSettings()
    }
}

final class PassthroughWindow: UIWindow {
    weak var controller: FloatingButtonController?

    override var canBecomeKey: Bool { false }

    override func hitTest(_ point: CGPoint, with event: UIEvent?) -> UIView? {
        guard let controller, controller.menuOpen || controller.hitFrame.contains(point) else { return nil }
        return super.hitTest(point, with: event)
    }
}

private let buttonSize: CGFloat = 56
private let edgeMargin: CGFloat = 12
private let menuWidth: CGFloat = 236
private let rowHeight: CGFloat = 50
private let menuPadding: CGFloat = 6

struct FloatingFeedbackButton: View {
    @Bindable var controller: FloatingButtonController
    @State private var dragOrigin: CGPoint?
    @State private var dragStart: CGPoint?
    @State private var bounceOrigin: CGPoint?
    /// Set while the button flies off after a throw.
    @State private var flingOrigin: CGPoint?
    @State private var area: CGRect = .zero

    private struct Item: Identifiable {
        let id: String
        let symbol: String
        var enabled = true
        let action: @MainActor (FloatingButtonController) -> Void
    }

    /// "Send feedback", with the count once there are screenshots.
    static func sendFeedbackLabel(count: Int) -> String {
        count == 0 ? "Send feedback" : "Send feedback (\(count))"
    }

    /// "Add this screen", or why it can't once five are collected.
    static func addScreenLabel(count: Int) -> String {
        count >= RevisionLimits.maxScreenshots ? "Limit reached: \(RevisionLimits.maxScreenshots) screenshots" : "Add this screen"
    }

    private var count: Int { Revision.tray.count }

    private var items: [Item] {
        [
            Item(id: Self.addScreenLabel(count: count), symbol: "camera", enabled: count < RevisionLimits.maxScreenshots) { $0.addThisScreen() },
            Item(id: Self.sendFeedbackLabel(count: count), symbol: "bubble.left") { $0.sendFeedback() },
            Item(id: "Feedback settings", symbol: "gearshape") { $0.openSettings() },
            Item(id: "Hide button", symbol: "xmark") { $0.hide() },
        ]
    }

    var body: some View {
        GeometryReader { geo in
            let area = CGRect(origin: .zero, size: geo.size).insetBy(dx: edgeMargin, dy: edgeMargin)
            let rest = FloatingButtonLayout.origin(in: area, button: buttonSize, placement: controller.placement)
            let origin = flingOrigin ?? dragOrigin ?? bounceOrigin ?? (controller.entrancePending ? CGPoint(x: area.minX - buttonSize * 2, y: area.minY) : rest)
            let menuSize = CGSize(width: menuWidth, height: rowHeight * CGFloat(items.count) + menuPadding * 2)
            let menu = FloatingButtonLayout.menu(in: area, button: buttonSize, origin: origin, size: menuSize)
            let open = controller.menuOpen
            let frame = open ? menu : CGRect(origin: origin, size: CGSize(width: buttonSize, height: buttonSize))
            let global = geo.frame(in: .global).origin
            let alignment = Self.anchor(origin: origin, area: area)
            // The whole window, in the same space as `area`.
            let insets = geo.safeAreaInsets
            let screen = CGRect(x: -insets.leading, y: -insets.top, width: geo.size.width + insets.leading + insets.trailing, height: geo.size.height + insets.top + insets.bottom)

            ZStack(alignment: .topLeading) {
                if open {
                    Color.black.opacity(0.18)
                        .ignoresSafeArea()
                        .contentShape(Rectangle())
                        .onTapGesture { controller.closeMenu() }
                        .transition(.opacity)
                }
                ZStack(alignment: alignment) {
                    RoundedRectangle(cornerRadius: open ? 20 : buttonSize / 2, style: .continuous)
                        .fill(open ? AnyShapeStyle(.regularMaterial) : AnyShapeStyle(Color.revisionAccent))
                        .shadow(color: .black.opacity(0.22), radius: 8, y: 3)
                    if open {
                        VStack(spacing: 0) {
                            ForEach(items) { item in
                                Button {
                                    item.action(controller)
                                } label: {
                                    Label(item.id, systemImage: item.symbol)
                                        .font(.body)
                                        .foregroundStyle(.primary)
                                        .frame(maxWidth: .infinity, minHeight: rowHeight, alignment: .leading)
                                        .padding(.horizontal, 16)
                                        .contentShape(Rectangle())
                                }
                                .buttonStyle(.plain)
                                .labelStyle(MenuLabelStyle())
                                .disabled(!item.enabled)
                                .opacity(item.enabled ? 1 : 0.45)
                            }
                        }
                        .padding(.vertical, menuPadding)
                        .frame(width: menuSize.width, height: menuSize.height)
                        .transition(.opacity)
                    } else {
                        Image(systemName: "bubble.left.fill")
                            .font(.system(size: 24, weight: .semibold))
                            .foregroundStyle(Color.revisionOnAccent)
                            .frame(width: buttonSize, height: buttonSize)
                            .overlay(Circle().strokeBorder(Color.revisionOnAccent, lineWidth: 1.5))
                            .transition(.opacity)
                    }
                }
                .frame(width: frame.width, height: frame.height, alignment: alignment)
                .clipShape(RoundedRectangle(cornerRadius: open ? 20 : buttonSize / 2, style: .continuous))
                .offset(x: frame.minX, y: frame.minY)
                .accessibilityElement(children: open ? .contain : .ignore)
                .accessibilityLabel(open ? "" : count == 0 ? "Feedback" : "Feedback, \(count) screenshot\(count == 1 ? "" : "s")")
                .accessibilityAddTraits(open ? [] : .isButton)
                .gesture(open || flingOrigin != nil ? nil : drag(area: area, rest: rest, screen: screen))
                .onTapGesture { if !open && flingOrigin == nil { controller.openMenu() } }
                if !open && count > 0 {
                    // The count, on the button's top corner toward the middle of the screen.
                    let left = origin.x + buttonSize / 2 > area.midX
                    Text("\(count)")
                        .font(.caption.weight(.bold))
                        .monospacedDigit()
                        .foregroundStyle(Color.revisionOnAccent)
                        .frame(minWidth: 22, minHeight: 22)
                        .background(Circle().fill(Color.revisionAccent))
                        .overlay(Circle().strokeBorder(Color.revisionOnAccent, lineWidth: 1.5))
                        .offset(x: left ? origin.x - 6 : origin.x + buttonSize - 16, y: origin.y - 6)
                        .allowsHitTesting(false)
                        .accessibilityHidden(true)
                        .transition(.opacity)
                }
            }
            .onChange(of: frame, initial: true) { _, new in
                controller.hitFrame = new.offsetBy(dx: global.x, dy: global.y)
            }
            .onChange(of: area, initial: true) { _, new in self.area = new }
            .onChange(of: controller.pendingFling) { _, velocity in
                guard let velocity else { return }
                controller.pendingFling = nil
                let from = dragOrigin ?? bounceOrigin ?? rest
                if !fling(from: from, velocity: velocity, screen: screen) {
                    log.info("feedback button throw \(Int(velocity.dx), privacy: .public),\(Int(velocity.dy), privacy: .public) stays on screen")
                }
            }
        }
        .task(id: controller.entrances) { await playEntrance() }
    }

    /// Flies the button in from a side and lets it bounce to the bottom,
    /// a frame at a time, then settles it where `FloatingButtonLayout.drop` puts it.
    @MainActor
    private func playEntrance() async {
        guard controller.entrancePending else { return }
        // Wait for the first layout.
        while area.isEmpty {
            try? await Task.sleep(for: .milliseconds(16))
            if Task.isCancelled { return }
        }
        var entrance = FloatingButtonEntrance(area: area, button: buttonSize)
        log.info("feedback button entrance")
        bounceOrigin = entrance.position
        let clock = ContinuousClock()
        var last = clock.now
        while !entrance.done && dragStart == nil && !controller.menuOpen && controller.shown {
            try? await Task.sleep(for: .milliseconds(8))
            if Task.isCancelled {
                bounceOrigin = nil
                return
            }
            let now = clock.now
            let seconds = Double((now - last).components.attoseconds) / 1e18 + Double((now - last).components.seconds)
            last = now
            entrance.step(seconds, in: area)
            bounceOrigin = entrance.position
        }
        controller.entrancePending = false
        if dragStart != nil {
            bounceOrigin = nil
            return
        }
        log.info("feedback button entrance done after \(String(format: "%.2f", entrance.elapsed), privacy: .public)s, \(entrance.bounces, privacy: .public) bounces")
        controller.place(entrance.placement)
        withAnimation(.spring(response: 0.35, dampingFraction: 0.72)) { bounceOrigin = nil }
        // The entrance ends with the menu open, so the tester sees what the button does.
        try? await Task.sleep(for: .milliseconds(350))
        if !Task.isCancelled && dragStart == nil && controller.shown && !controller.menuOpen { controller.openMenu() }
    }

    /// Throws the button off the screen when `velocity` from `from` (its top
    /// left) is a throw past an edge, then hides it as "Hide button" does.
    /// False when it isn't, and the button should settle.
    private func fling(from: CGPoint, velocity: CGVector, screen: CGRect) -> Bool {
        let center = CGPoint(x: from.x + buttonSize / 2, y: from.y + buttonSize / 2)
        guard let edge = FloatingButtonLayout.flingExit(center: center, velocity: velocity, bounds: screen) else { return false }
        let target = FloatingButtonLayout.flingTarget(origin: from, velocity: velocity, bounds: screen, button: buttonSize, edge: edge)
        let distance = hypot(target.x - from.x, target.y - from.y)
        let speed = max(1, hypot(velocity.dx, velocity.dy))
        let duration = min(0.35, max(0.12, distance / speed))
        log.info("feedback button flung off the \(edge.rawValue, privacy: .public) edge at \(Int(speed), privacy: .public) pt/s")
        controller.entrancePending = false
        bounceOrigin = nil
        dragStart = nil
        var start = Transaction()
        start.disablesAnimations = true
        withTransaction(start) {
            flingOrigin = from
            dragOrigin = nil
        }
        withAnimation(.easeOut(duration: duration)) {
            flingOrigin = target
        } completion: {
            controller.hide()
            flingOrigin = nil
        }
        return true
    }

    private func drag(area: CGRect, rest: CGPoint, screen: CGRect) -> some Gesture {
        DragGesture(minimumDistance: 4, coordinateSpace: .global)
            .onChanged { value in
                let start = dragStart ?? bounceOrigin ?? rest
                bounceOrigin = nil
                if dragStart == nil { dragStart = start }
                dragOrigin = FloatingButtonLayout.clamp(
                    in: area, button: buttonSize,
                    origin: CGPoint(x: start.x + value.translation.width, y: start.y + value.translation.height)
                )
            }
            .onEnded { value in
                let released = dragOrigin ?? rest
                if fling(from: released, velocity: CGVector(dx: value.velocity.width, dy: value.velocity.height), screen: screen) { return }
                let placement = FloatingButtonLayout.drop(in: area, button: buttonSize, origin: released, velocityX: value.velocity.width)
                controller.place(placement)
                withAnimation(.spring(response: 0.35, dampingFraction: 0.72)) { dragOrigin = nil }
                dragStart = nil
            }
    }

    /// The corner the menu keeps from the button, so the morph grows out of it.
    static func anchor(origin: CGPoint, area: CGRect) -> Alignment {
        let right = origin.x + buttonSize / 2 >= area.midX
        let bottom = origin.y + buttonSize / 2 > area.midY
        switch (right, bottom) {
        case (true, true): return .bottomTrailing
        case (true, false): return .topTrailing
        case (false, true): return .bottomLeading
        case (false, false): return .topLeading
        }
    }
}

private struct MenuLabelStyle: LabelStyle {
    func makeBody(configuration: Configuration) -> some View {
        HStack(spacing: 14) {
            configuration.icon
                .foregroundStyle(.primary)
                .frame(width: 24)
            configuration.title
        }
    }
}

extension UIWindow {
    /// Turns a shake into `Revision`'s shake trigger, which shows the floating
    /// button when `Revision.activeTriggers` contains `.shake`.
    override open func motionEnded(_ motion: UIEvent.EventSubtype, with event: UIEvent?) {
        super.motionEnded(motion, with: event)
        if motion == .motionShake {
            log.info("shake detected")
            Revision.trigger(.shake, reason: "shake")
        }
    }
}
#endif
