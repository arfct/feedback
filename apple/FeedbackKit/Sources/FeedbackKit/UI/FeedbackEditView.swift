#if canImport(UIKit)
import SwiftUI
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

/// The edit screen: the screenshot at 90% over the dimmed app, comments as
/// floating bubbles, and one toolbar.
struct FeedbackEditView: View {
    @Bindable var model: FeedbackSheetModel
    @State private var keyboard = KeyboardTracker()
    @State private var sizes: [String: CGSize] = [:]
    @State private var liveRegion: CGRect?
    @State private var liveMarkup: FeedbackMarkup?
    @State private var confirmDiscard = false
    @FocusState private var editing: Bool

    nonisolated static let toolbarHeight: CGFloat = 56
    static let dragThreshold: CGFloat = 8

    var draft: FeedbackDraft { model.draft }

    var body: some View {
        GeometryReader { geo in
            let layout = Layout(size: geo.size, insets: model.insets, image: model.screenshot.size)
            let focusedFrame = draft.focused.map { bubbleFrame($0, layout: layout) }
            let lift = zip2(focusedFrame, keyboard.top).map { BubbleLayout.lift(for: $0, keyboardTop: $1) } ?? 0
            ZStack(alignment: .topLeading) {
                Image(uiImage: model.screenshot)
                    .resizable()
                    .frame(width: geo.size.width, height: geo.size.height)
                    .blur(radius: 24, opaque: true)
                    .overlay(Color.black.opacity(0.6))
                    .contentShape(Rectangle())
                    .onTapGesture { collapse() }
                    .accessibilityHidden(true)
                Group {
                    canvas(layout)
                    ForEach(Array(draft.comments.enumerated()), id: \.offset) { index, _ in
                        bubble(index, layout: layout)
                    }
                }
                .offset(y: -lift)
                toolbar
                    .frame(width: layout.toolbar.width, height: layout.toolbar.height)
                    .offset(x: layout.toolbar.minX, y: layout.toolbar.minY)
                    .opacity(keyboard.top == nil ? 1 : 0)
                if let status = draft.status, draft.focused == nil {
                    Text(status)
                        .font(.footnote)
                        .padding(.horizontal, 12).padding(.vertical, 6)
                        .background(.regularMaterial, in: Capsule())
                        .frame(width: layout.size.width)
                        .offset(y: layout.toolbar.minY - 40)
                        .allowsHitTesting(false)
                }
            }
        }
        .ignoresSafeArea()
        // When the canvas lifts above the keyboard it passes under the status bar.
        .statusBarHidden(keyboard.top != nil)
        .onChange(of: model.draft.focused) { _, focused in editing = focused != nil }
        .onAppear { if draft.focused != nil { editing = true } }
        .confirmationDialog("Discard this feedback?", isPresented: $confirmDiscard, titleVisibility: .visible) {
            Button("Discard", role: .destructive) { model.close() }
            Button("Keep editing", role: .cancel) {}
        }
    }

    // MARK: Layout

    struct Layout {
        let size: CGSize
        let image: CGRect
        let toolbar: CGRect
        let bubbles: CGRect

        init(size: CGSize, insets: UIEdgeInsets, image: CGSize) {
            self.size = size
            let toolbarWidth = min(size.width - 24, 440)
            let toolbarY = size.height - max(insets.bottom, 12) - FeedbackEditView.toolbarHeight
            toolbar = CGRect(x: (size.width - toolbarWidth) / 2, y: toolbarY, width: toolbarWidth, height: FeedbackEditView.toolbarHeight)
            let top = max(insets.top, 20)
            self.image = EditLayout.screenshot(image: image, in: size, top: top, toolbarTop: toolbarY)
            bubbles = CGRect(x: 10, y: top, width: size.width - 20, height: toolbarY - 8 - top)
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

    func canvasGesture(size: CGSize) -> some Gesture {
        DragGesture(minimumDistance: 0)
            .onChanged { value in
                let a = normalized(value.startLocation, size), b = normalized(value.location, size)
                let moved = hypot(value.translation.width, value.translation.height) > Self.dragThreshold
                switch draft.tool {
                case .comment:
                    liveRegion = moved && draft.focused == nil ? rect(a, b) : nil
                case .draw(let tool):
                    guard moved || liveMarkup != nil else { return }
                    if tool == .pen {
                        var shape = liveMarkup ?? FeedbackMarkup(tool: .pen, points: [a])
                        shape.points.append(b)
                        liveMarkup = shape
                    } else {
                        liveMarkup = FeedbackMarkup(tool: tool, points: [a, b])
                    }
                }
            }
            .onEnded { value in
                let a = normalized(value.startLocation, size), b = normalized(value.location, size)
                let moved = hypot(value.translation.width, value.translation.height) > Self.dragThreshold
                switch draft.tool {
                case .comment:
                    if moved { model.draft.drag(from: a, to: b) } else { model.draft.tap(x: a.x, y: a.y) }
                case .draw:
                    if let shape = liveMarkup { model.draft.addMarkup(shape) } else { collapse() }
                }
                liveRegion = nil
                liveMarkup = nil
            }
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
            let size = sizes[key(index)] ?? CGSize(width: expandedWidth(layout), height: 132)
            var anchor = spot(index, layout: layout)
            if let h = c.h { anchor.y += h * layout.image.height }
            return BubbleLayout.frame(anchor: anchor, size: size, in: layout.bubbles)
        }
        let size = sizes[key(index)] ?? CGSize(width: 30, height: 30)
        return BubbleLayout.pinned(anchor: spot(index, layout: layout), size: size, inset: CGPoint(x: 15, y: 15), in: layout.bubbles)
    }

    func expandedWidth(_ layout: Layout) -> CGFloat { min(300, layout.bubbles.width) }

    @ViewBuilder
    func bubble(_ index: Int, layout: Layout) -> some View {
        let frame = bubbleFrame(index, layout: layout)
        Group {
            if index == draft.focused {
                expandedBubble(index).frame(width: expandedWidth(layout))
            } else {
                collapsedBubble(index)
            }
        }
        .fixedSize(horizontal: index != draft.focused, vertical: true)
        .onGeometryChange(for: CGSize.self) { $0.size } action: { sizes[key(index)] = $0 }
        .offset(x: frame.minX, y: frame.minY)
    }

    func collapsedBubble(_ index: Int) -> some View {
        let text = draft.comments[index].text
        return Button {
            model.draft.focus(index)
            editing = model.draft.focused != nil
        } label: {
            HStack(spacing: 6) {
                CommentBadge(number: index + 1, size: 20)
                if !text.isEmpty {
                    Text(text.replacingOccurrences(of: "\n", with: " "))
                        .font(.footnote)
                        .lineLimit(1)
                        .frame(maxWidth: 150, alignment: .leading)
                        .foregroundStyle(.primary)
                }
            }
            .padding(.leading, 5)
            .padding(.trailing, text.isEmpty ? 5 : 10)
            .padding(.vertical, 5)
            .background(.regularMaterial, in: Capsule())
            .shadow(color: .black.opacity(0.25), radius: 6, y: 2)
        }
        .buttonStyle(.plain)
        .accessibilityLabel("Comment \(index + 1)\(text.isEmpty ? "" : ": \(text)")")
        .accessibilityHint("Edit")
    }

    func expandedBubble(_ index: Int) -> some View {
        let region = draft.comments[index].isRegion
        return VStack(alignment: .leading, spacing: 8) {
            HStack(spacing: 8) {
                CommentBadge(number: index + 1, size: 22)
                Text(region ? "Area" : "Point")
                    .font(.subheadline.weight(.semibold))
                    .foregroundStyle(.secondary)
                Spacer()
                Button(role: .destructive) {
                    model.draft.deleteFocused()
                } label: {
                    Image(systemName: "trash")
                        .frame(width: 32, height: 32)
                }
                .accessibilityLabel("Delete comment \(index + 1)")
            }
            TextField("What's wrong here?", text: $model.draft.focusedText, axis: .vertical)
                .lineLimit(1...5)
                .focused($editing)
                .submitLabel(.done)
            HStack {
                if let status = draft.status {
                    Text(status).font(.caption).foregroundStyle(.red)
                }
                Spacer()
                Button("Done") { collapse() }
                    .font(.subheadline.weight(.semibold))
            }
        }
        .padding(12)
        .background(RoundedRectangle(cornerRadius: 16).fill(Color(uiColor: .systemBackground)))
        .overlay(RoundedRectangle(cornerRadius: 16).strokeBorder(Color.feedbackPin.opacity(0.5), lineWidth: 1))
        .shadow(color: .black.opacity(0.3), radius: 12, y: 4)
    }

    // MARK: Toolbar

    var toolbar: some View {
        HStack(spacing: 2) {
            toolbarButton("xmark", label: "Cancel") {
                if draft.hasContent || draft.canUndo { confirmDiscard = true } else { model.close() }
            }
            Divider().frame(height: 26).padding(.horizontal, 2)
            toolButton(.comment, symbol: "text.bubble", label: "Comment")
            toolButton(.draw(.pen), symbol: "scribble", label: "Pen")
            toolButton(.draw(.box), symbol: "rectangle", label: "Box")
            toolButton(.draw(.redact), symbol: "rectangle.fill", label: "Redact")
            toolbarButton("arrow.uturn.backward", label: "Undo") { model.draft.undo() }
                .disabled(!draft.canUndo)
            Spacer(minLength: 4)
            Button {
                collapse()
                model.goToConfirm()
            } label: {
                Text("Send")
                    .font(.body.weight(.semibold))
                    .padding(.horizontal, 6)
            }
            .buttonStyle(.borderedProminent)
            .buttonBorderShape(.capsule)
            .tint(.feedbackPin)
        }
        .padding(.horizontal, 8)
        .glassEffect(.regular, in: Capsule())
    }

    func toolbarButton(_ symbol: String, label: String, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Image(systemName: symbol)
                .font(.system(size: 17, weight: .medium))
                .frame(width: 38, height: 38)
        }
        .buttonStyle(.plain)
        .foregroundStyle(.primary)
        .accessibilityLabel(label)
    }

    func toolButton(_ tool: FeedbackDraft.Tool, symbol: String, label: String) -> some View {
        let selected = draft.tool == tool
        return Button {
            model.draft.select(tool)
            editing = model.draft.focused != nil
        } label: {
            Image(systemName: symbol)
                .font(.system(size: 17, weight: .medium))
                .foregroundStyle(selected ? Color.white : Color.primary)
                .frame(width: 38, height: 38)
                .background(Circle().fill(selected ? Color.feedbackPin : .clear))
        }
        .buttonStyle(.plain)
        .accessibilityLabel(label)
        .accessibilityAddTraits(selected ? .isSelected : [])
    }
}
#endif
