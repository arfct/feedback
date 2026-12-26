#if os(iOS) || os(macOS)
import SwiftUI
#if os(iOS)
import UIKit

/// Where the software keyboard's top edge is, in window coordinates; nil when it's down.
@MainActor @Observable
final class KeyboardTracker {
    var top: CGFloat?
    @ObservationIgnored private var tokens: [NSObjectProtocol] = []

    init() {
        let center = NotificationCenter.default
        tokens.append(center.addObserver(forName: UIResponder.keyboardWillChangeFrameNotification, object: nil, queue: .main) { [weak self] note in
            let frame = (note.userInfo?[UIResponder.keyboardFrameEndUserInfoKey] as? CGRect) ?? .null
            MainActor.assumeIsolated { self?.update(frame) }
        })
        tokens.append(center.addObserver(forName: UIResponder.keyboardWillHideNotification, object: nil, queue: .main) { [weak self] _ in
            MainActor.assumeIsolated { self?.update(.null) }
        })
    }

    private func update(_ frame: CGRect) {
        let screenHeight = UIApplication.shared.connectedScenes.compactMap { ($0 as? UIWindowScene)?.screen.bounds.height }.first ?? 0
        let top: CGFloat? = frame.isNull || frame.minY >= screenHeight - 1 ? nil : frame.minY
        withAnimation(.snappy) { self.top = top }
    }
}
#else
/// The Mac has no software keyboard to lift the canvas above.
@MainActor @Observable
final class KeyboardTracker {
    let top: CGFloat? = nil
}
#endif

/// The edit screen: the report's screenshots in a strip on whichever side of
/// the canvas has room to spare (down the left on a portrait phone, across the
/// top when the space is wider than the screenshot, as on the iPhone Duo), the
/// selected one at 90% over the dimmed app, comments as numbered pins, and the system's bars: Close and Send in the navigation bar,
/// the tools in the bottom bar (down the side where the system puts it there).
struct RevisionEditView: View {
    @Bindable var model: RevisionSheetModel
    @State private var keyboard = KeyboardTracker()
    @State private var sizes: [String: CGSize] = [:]
    @State private var liveRegion: CGRect?
    @State private var liveMarkup: RevisionMarkup?
    /// The part of the screen the bars leave free, in window coordinates.
    @State private var free: CGRect?
    @State private var pencilSeen = false
    @State private var strokeStart: TimeInterval?
    @FocusState private var editing: Bool

    static let dragThreshold: CGFloat = 8

    var draft: RevisionDraft { model.draft }
    var pencil: Bool { pencilSeen || ApplePencil.likely }

    var body: some View {
        NavigationStack {
            ZStack {
                // Measures the space inside the bars; frozen while the keyboard is up.
                Color.clear
                    .onGeometryChange(for: CGRect.self) { $0.frame(in: .global) } action: { rect in
                        if keyboard.top == nil { free = rect }
                    }
                GeometryReader { geo in
                    screen(Layout(size: geo.size, free: free ?? fallbackFree(geo.size), image: model.screenshot.size))
                }
                .ignoresSafeArea()
            }
            .ignoresSafeArea(.keyboard)
            .toolbar { toolbar }
            #if os(iOS)
            .toolbarVisibility(keyboard.top == nil ? .automatic : .hidden, for: .navigationBar, .bottomBar)
            #endif
        }
        #if os(iOS)
        // When the canvas lifts above the keyboard it passes under the status bar.
        .statusBarHidden(keyboard.top != nil)
        #endif
        .onChange(of: model.draft.focused) { _, focused in editing = focused != nil }
        .onAppear { if draft.focused != nil { editing = true } }
        .confirmationDialog("Discard this feedback?", isPresented: $model.confirmDiscard, titleVisibility: .visible) {
            Button("Discard", role: .destructive) { model.close() }
            Button("Keep editing", role: .cancel) {}
        }
    }

    func screen(_ layout: Layout) -> some View {
        let focusedFrame = draft.focused.map { bubbleFrame($0, layout: layout) }
        let lift = zip2(focusedFrame, keyboard.top).map { BubbleLayout.lift(for: $0, keyboardTop: $1) } ?? 0
        return ZStack(alignment: .topLeading) {
            Image(platformImage: model.screenshot)
                .resizable()
                .frame(width: layout.size.width, height: layout.size.height)
                .blur(radius: 24, opaque: true)
                .overlay(Color.black.opacity(0.6))
                .contentShape(Rectangle())
                .onTapGesture { collapse() }
                .accessibilityHidden(true)
            ScreenshotStrip(model: model, vertical: layout.column, onBeforeChange: { collapse() })
                .frame(width: layout.strip.width, height: layout.strip.height)
                .offset(x: layout.strip.minX, y: layout.strip.minY)
                .opacity(keyboard.top == nil ? 1 : 0)
            Group {
                canvas(layout)
                ForEach(Array(draft.comments.enumerated()), id: \.offset) { index, _ in
                    bubble(index, layout: layout)
                }
            }
            .offset(y: -lift)
            if let status = notice, draft.focused == nil {
                Text(status)
                    .font(.footnote)
                    .lineLimit(2)
                    .truncationMode(.head)
                    .padding(.horizontal, 12).padding(.vertical, 6)
                    .background(.regularMaterial, in: Capsule())
                    .frame(width: layout.free.width)
                    .offset(x: layout.free.minX, y: layout.free.maxY - 40)
                    .allowsHitTesting(false)
            }
        }
    }

    /// What the line above the tools says: a limit, or the words being heard.
    var notice: String? {
        #if os(iOS)
        draft.status ?? model.caption
        #else
        draft.status
        #endif
    }

    /// Before the first measurement: the window's safe area less a bar at each end.
    func fallbackFree(_ size: CGSize) -> CGRect {
        let i = model.insets
        return CGRect(x: i.left, y: i.top + 44, width: size.width - i.left - i.right, height: max(0, size.height - i.top - 44 - max(i.bottom, 12) - 50))
    }

    // MARK: Layout

    struct Layout {
        let size: CGSize
        let free: CGRect
        let image: CGRect
        let bubbles: CGRect
        /// Where the thumbnails go: above the canvas, or down its left, whichever
        /// leaves the screenshot larger.
        let strip: CGRect
        let column: Bool

        /// The thumbnails above the canvas.
        static let stripHeight: CGFloat = 76
        /// The thumbnails down the left of the canvas.
        static let columnWidth: CGFloat = ScreenshotStrip.columnThumbWidth + 22

        /// The strip goes on the side the selected screenshot, fitted, leaves
        /// free; recomputed whenever the space or the screenshot changes.
        init(size: CGSize, free: CGRect, image: CGSize) {
            self.size = size
            self.free = free
            let column = EditLayout.stripOnLeft(image: image, in: free, stripHeight: Self.stripHeight, columnWidth: Self.columnWidth)
            self.column = column
            var canvas = free
            if column {
                strip = CGRect(x: free.minX, y: free.minY, width: Self.columnWidth, height: free.height)
                canvas.origin.x += Self.columnWidth
                canvas.size.width = max(0, canvas.width - Self.columnWidth)
            } else {
                strip = CGRect(x: free.minX, y: free.minY, width: free.width, height: Self.stripHeight)
                canvas.origin.y += Self.stripHeight
                canvas.size.height = max(0, canvas.height - Self.stripHeight)
            }
            self.image = EditLayout.screenshot(image: image, in: canvas)
            bubbles = free.insetBy(dx: 10, dy: 0)
        }
    }

    func zip2<A, B>(_ a: A?, _ b: B?) -> (A, B)? {
        guard let a, let b else { return nil }
        return (a, b)
    }

    // MARK: Canvas

    func canvas(_ layout: Layout) -> some View {
        AnnotatedScreenshot(image: model.screenshot, draft: draft, liveMarkup: liveMarkup, liveRegion: liveRegion, badges: .focusedOnly)
            .frame(width: layout.image.width, height: layout.image.height)
            .clipShape(RoundedRectangle(cornerRadius: model.corner(drawnWidth: layout.image.width), style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: model.corner(drawnWidth: layout.image.width), style: .continuous).strokeBorder(.white.opacity(0.25), lineWidth: 1))
            .shadow(color: .black.opacity(0.35), radius: 18, y: 6)
            .contentShape(Rectangle())
            .gesture(canvasGesture(size: layout.image.size))
            .accessibilityLabel("Screenshot")
            .accessibilityHint(draft.tool == .comment ? "Tap to comment on a point, drag to comment on an area." : "Drag to draw.")
            .offset(x: layout.image.minX, y: layout.image.minY)
    }

    /// Apple Pencil draws with the selected drawing tool, or the pen while
    /// commenting; a finger uses the selected tool.
    func canvasGesture(size: CGSize) -> CanvasTouches {
        CanvasTouches { touch in
            if touch.isPencil, !pencilSeen { pencilSeen = true }
            let a = normalized(touch.start, size), b = normalized(touch.location, size)
            let moved = touch.distance > Self.dragThreshold
            switch tool(for: touch) {
            case .comment:
                liveRegion = moved && draft.focused == nil ? rect(a, b) : nil
            case .draw(let tool):
                if strokeStart == nil { strokeStart = RevisionSheetModel.now }
                model.drawing = true
                guard moved || liveMarkup != nil else { return }
                if tool == .pen {
                    var shape = liveMarkup ?? RevisionMarkup(tool: .pen, points: [a])
                    shape.points.append(b)
                    liveMarkup = shape
                } else {
                    liveMarkup = RevisionMarkup(tool: tool, points: [a, b])
                }
            }
        } onEnded: { touch in
            let a = normalized(touch.start, size), b = normalized(touch.location, size)
            let moved = touch.distance > Self.dragThreshold
            switch tool(for: touch) {
            case .comment:
                if moved { model.draft.drag(from: a, to: b) } else { model.draft.tap(x: a.x, y: a.y) }
            case .draw:
                collapse()
                if let shape = liveMarkup {
                    let now = RevisionSheetModel.now
                    model.draft.addInk(shape, start: strokeStart ?? now, end: now)
                }
            }
            endStroke()
        } onCancelled: {
            endStroke()
        }
    }

    func endStroke() {
        liveRegion = nil
        liveMarkup = nil
        strokeStart = nil
        model.drawing = false
    }

    func tool(for touch: CanvasTouches.Touch) -> RevisionDraft.Tool {
        touch.isPencil && draft.tool == .comment ? .draw(.pen) : draft.tool
    }

    func normalized(_ p: CGPoint, _ size: CGSize) -> CGPoint {
        CGPoint(x: min(1, max(0, p.x / max(1, size.width))), y: min(1, max(0, p.y / max(1, size.height))))
    }

    func rect(_ a: CGPoint, _ b: CGPoint) -> CGRect {
        CGRect(x: min(a.x, b.x), y: min(a.y, b.y), width: abs(a.x - b.x), height: abs(a.y - b.y))
    }

    func collapse() {
        if model.draft.collapse() { editing = false }
    }

    // MARK: Bubbles

    func key(_ index: Int) -> String { "\(index)-\(index == draft.focused)" }

    /// The comment's spot on screen: the pin, or the region's top-left corner.
    func spot(_ index: Int, layout: Layout) -> CGPoint {
        let c = draft.comments[index]
        return CGPoint(x: layout.image.minX + c.x * layout.image.width, y: layout.image.minY + c.y * layout.image.height)
    }

    /// Collapsed bubbles sit on their spot; the expanded one opens beside a pin or below a region.
    func bubbleFrame(_ index: Int, layout: Layout) -> CGRect {
        let c = draft.comments[index]
        if index == draft.focused {
            let size = sizes[key(index)] ?? CGSize(width: expandedWidth(layout), height: 84)
            var anchor = spot(index, layout: layout)
            if let h = c.h { anchor.y += h * layout.image.height }
            return BubbleLayout.frame(anchor: anchor, size: size, in: layout.bubbles)
        }
        return pin(index, layout: layout).frame
    }

    /// A closed comment's pin: one corner on its spot, bottom-left unless an edge
    /// of the screenshot is in the way.
    func pin(_ index: Int, layout: Layout) -> (frame: CGRect, corner: BubbleLayout.Corner) {
        BubbleLayout.pin(anchor: spot(index, layout: layout), size: CGSize(width: Self.pinSize, height: Self.pinSize), in: layout.image)
    }

    static let pinSize: CGFloat = 28

    /// The tools: the bottom bar on iOS, the middle of the window's toolbar on the Mac.
    #if os(iOS)
    static let toolsPlacement: ToolbarItemPlacement = .bottomBar
    #else
    static let toolsPlacement: ToolbarItemPlacement = .principal
    #endif

    func expandedWidth(_ layout: Layout) -> CGFloat { min(300, layout.bubbles.width) }

    @ViewBuilder
    func bubble(_ index: Int, layout: Layout) -> some View {
        let frame = bubbleFrame(index, layout: layout)
        Group {
            if index == draft.focused {
                expandedBubble(index).frame(width: expandedWidth(layout))
            } else {
                collapsedBubble(index, corner: pin(index, layout: layout).corner)
            }
        }
        .fixedSize(horizontal: index != draft.focused, vertical: true)
        .onGeometryChange(for: CGSize.self) { $0.size } action: { sizes[key(index)] = $0 }
        .offset(x: frame.minX, y: frame.minY)
    }

    /// A closed comment shows only its number.
    func collapsedBubble(_ index: Int, corner: BubbleLayout.Corner) -> some View {
        let text = draft.comments[index].text
        return Button {
            model.draft.focus(index)
            editing = model.draft.focused != nil
        } label: {
            CommentBadge(number: draft.numberOffset + index + 1, size: Self.pinSize, corner: corner)
                .shadow(color: .black.opacity(0.25), radius: 6, y: 2)
        }
        .buttonStyle(.plain)
        .accessibilityLabel("Comment \(draft.numberOffset + index + 1)\(text.isEmpty ? "" : ": \(text)")")
        .accessibilityHint("Edit")
    }

    /// The open comment: its text, and down the top-right a menu with Delete
    /// comment above a checkmark that closes it. Its number shows on the
    /// screenshot, so the bubble doesn't repeat it.
    func expandedBubble(_ index: Int) -> some View {
        HStack(alignment: .top, spacing: 8) {
            VStack(alignment: .leading, spacing: 6) {
                TextField("Comment \(draft.numberOffset + index + 1)", text: $model.draft.focusedText, axis: .vertical)
                    .lineLimit(2...5)
                    .focused($editing)
                    .submitLabel(.done)
                if let status = draft.status {
                    Text(status).font(.caption).foregroundStyle(.red)
                }
            }
            .padding(.top, 5)
            VStack(spacing: 4) {
                Menu {
                    Button("Delete comment", systemImage: "trash", role: .destructive) {
                        model.draft.deleteFocused()
                    }
                } label: {
                    Image(systemName: "ellipsis")
                        .font(.body.weight(.medium))
                        .frame(width: 32, height: 32)
                        .contentShape(Rectangle())
                }
                .foregroundStyle(.secondary)
                .accessibilityLabel("More for comment \(draft.numberOffset + index + 1)")
                Button { collapse() } label: {
                    Image(systemName: "checkmark")
                        .font(.body.weight(.semibold))
                        .foregroundStyle(Color.revisionOnAccent)
                        .frame(width: 32, height: 32)
                        .background(Circle().fill(Color.revisionAccent))
                        .overlay(Circle().strokeBorder(Color.revisionOnAccent, lineWidth: 1.5))
                }
                .buttonStyle(.plain)
                .accessibilityLabel("Done")
            }
        }
        .padding(.leading, 12).padding(.trailing, 8).padding(.vertical, 8)
        .background(RoundedRectangle(cornerRadius: 16).fill(Color.revisionBackground))
        .overlay(NoteOutline(cornerRadius: 16, weight: 2))
        .shadow(color: .black.opacity(0.3), radius: 12, y: 4)
    }

    // MARK: Toolbar

    @ToolbarContentBuilder
    var toolbar: some ToolbarContent {
        #if os(iOS)
        // On the Mac the window's own close button does this.
        ToolbarItem(placement: .cancellationAction) {
            Button(role: .close) {
                if model.requestClose() { model.close() }
            }
        }
        #endif
        ToolbarItem(placement: .confirmationAction) {
            Button("Send", systemImage: "paperplane") {
                collapse()
                model.goToConfirm()
            }
            .disabled(model.preparing)
            .buttonStyle(.glassProminent)
            .tint(.revisionAccent)
            .foregroundStyle(Color.revisionOnAccent)
        }
        ToolbarItemGroup(placement: Self.toolsPlacement) {
            toolButton(.comment, symbol: "text.bubble", label: "Comment")
            toolButton(.draw(.pen), symbol: ApplePencil.penSymbol(pencil: pencil), label: pencil ? "Pen, or draw with Apple Pencil" : "Pen")
            toolButton(.draw(.box), symbol: "rectangle", label: "Box")
            toolButton(.draw(.redact), symbol: "rectangle.fill", label: "Redact")
        }
        ToolbarSpacer(.fixed, placement: Self.toolsPlacement)
        ToolbarItem(placement: Self.toolsPlacement) {
            Button("Undo", systemImage: "arrow.uturn.backward") { model.draft.undo() }
                .disabled(!draft.canUndo)
        }
        #if os(iOS)
        if RevisionListener.isOffered {
            ToolbarSpacer(.fixed, placement: Self.toolsPlacement)
            ToolbarItem(placement: Self.toolsPlacement) {
                let on = model.listener.isOn
                Button { model.toggleListening() } label: { toolGlyph(on ? "microphone.fill" : "microphone", selected: on) }
                    .accessibilityLabel("Speak while you draw")
                    .accessibilityAddTraits(on ? .isSelected : [])
            }
        }
        #endif
    }

    func toolButton(_ tool: RevisionDraft.Tool, symbol: String, label: String) -> some View {
        let selected = draft.tool == tool
        return Button {
            model.draft.select(tool)
            editing = model.draft.focused != nil
        } label: {
            toolGlyph(symbol, selected: selected)
        }
        .accessibilityLabel(label)
        .accessibilityAddTraits(selected ? .isSelected : [])
    }

    /// A plain image, not a Label: the toolbar drops a Label's background, and the
    /// selected tool is the glyph on an accent disc.
    func toolGlyph(_ symbol: String, selected: Bool) -> some View {
        Image(systemName: symbol)
            .foregroundStyle(selected ? Color.revisionOnAccent : Color.primary)
            .frame(width: 36, height: 36)
            .background {
                if selected {
                    Circle().fill(Color.revisionAccent)
                        .overlay(Circle().strokeBorder(Color.revisionOnAccent, lineWidth: 1.5))
                }
            }
    }
}

/// The report's screenshots above the canvas, or down its left when
/// `vertical`: tap one to show it, the selected one's x removes it with its
/// comments, and "Add another" closes the sheet keeping the draft so the
/// tester can go to another screen.
struct ScreenshotStrip: View {
    @Bindable var model: RevisionSheetModel
    var vertical = false
    var onBeforeChange: () -> Void = {}

    static let thumbHeight: CGFloat = 60
    /// A thumbnail's width in the column.
    nonisolated static let columnThumbWidth: CGFloat = 46
    /// How far the remove x reaches past the thumbnail's top-right corner.
    static let removeOverhang: CGFloat = 6

    var body: some View {
        if vertical { column } else { row }
    }

    var row: some View {
        let shots = model.shots
        let selected = model.draft.selected
        return ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: 10) {
                ForEach(Array(shots.enumerated()), id: \.offset) { index, shot in
                    thumbnail(index, shot: shot, count: shots.count, selected: index == selected)
                }
                if model.canAddAnother {
                    Button {
                        onBeforeChange()
                        model.addAnother()
                    } label: {
                        VStack(spacing: 4) {
                            Image(systemName: "plus").font(.body.weight(.semibold))
                            Text("Add another screen").font(.caption2)
                        }
                        .foregroundStyle(.white)
                        .padding(.horizontal, 10)
                        .frame(height: Self.thumbHeight)
                        .background(RoundedRectangle(cornerRadius: 6).strokeBorder(.white.opacity(0.5), lineWidth: 1))
                        .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                    .padding(.top, Self.removeOverhang)
                }
            }
            .padding(.horizontal, 16)
            .frame(maxHeight: .infinity)
        }
        .scrollBounceBehavior(.basedOnSize)
    }

    /// Thumbnails stacked top to bottom, scrolling when they don't fit, with
    /// a compact Add another pinned below them.
    var column: some View {
        let shots = model.shots
        let selected = model.draft.selected
        return VStack(spacing: 8) {
            ScrollView(.vertical, showsIndicators: false) {
                VStack(spacing: 8) {
                    ForEach(Array(shots.enumerated()), id: \.offset) { index, shot in
                        thumbnail(index, shot: shot, count: shots.count, selected: index == selected)
                    }
                }
                .padding(.vertical, 6)
                .frame(maxWidth: .infinity)
            }
            .scrollBounceBehavior(.basedOnSize)
            .frame(maxHeight: .infinity, alignment: .top)
            if model.canAddAnother {
                Button {
                    onBeforeChange()
                    model.addAnother()
                } label: {
                    VStack(spacing: 2) {
                        Image(systemName: "plus").font(.body.weight(.semibold))
                        Text("Add").font(.caption2)
                    }
                    .foregroundStyle(.white)
                    .frame(width: Self.columnThumbWidth, height: Self.columnThumbWidth + 4)
                    .background(RoundedRectangle(cornerRadius: 6).strokeBorder(.white.opacity(0.5), lineWidth: 1))
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityLabel("Add another screen")
                // Lines up under the thumbnails, which leave room on the right for the x.
                .padding(.trailing, Self.removeOverhang)
                .padding(.bottom, 8)
            }
        }
        .padding(.leading, 6)
    }

    func thumbnail(_ index: Int, shot: RevisionTray.Shot, count: Int, selected: Bool) -> some View {
        let aspect = shot.image.size.width / max(1, shot.image.size.height)
        let size = vertical
            ? CGSize(width: Self.columnThumbWidth, height: Self.columnThumbWidth / max(0.01, aspect))
            : CGSize(width: Self.thumbHeight * aspect, height: Self.thumbHeight)
        return ZStack(alignment: .topTrailing) {
            Button {
                onBeforeChange()
                model.select(index)
            } label: {
                Image(platformImage: shot.image)
                    .resizable()
                    .aspectRatio(contentMode: .fill)
                    .frame(width: size.width, height: size.height)
                    .clipShape(RoundedRectangle(cornerRadius: 6))
                    .overlay(RoundedRectangle(cornerRadius: 6).strokeBorder(selected ? .white : .white.opacity(0.35), lineWidth: selected ? 2 : 1))
                    .opacity(selected ? 1 : 0.7)
            }
            .buttonStyle(.plain)
            .accessibilityLabel("Screenshot \(index + 1) of \(count)")
            .accessibilityAddTraits(selected ? .isSelected : [])
            // Room inside the strip for the x, so the scroll view doesn't clip it.
            .padding(.top, Self.removeOverhang).padding(.trailing, Self.removeOverhang)
            if selected && count > 1 {
                Button {
                    onBeforeChange()
                    model.remove(index)
                } label: {
                    Image(systemName: "xmark")
                        .font(.system(size: 10, weight: .bold))
                        .foregroundStyle(.white)
                        .frame(width: 22, height: 22)
                        // Removing is destructive: red, not the accent.
                        .background(Circle().fill(Color.revisionInk))
                        .overlay(Circle().strokeBorder(.white, lineWidth: 1.5))
                }
                .buttonStyle(.plain)
                .accessibilityLabel("Remove screenshot \(index + 1)")
            }
        }
    }
}
#endif
