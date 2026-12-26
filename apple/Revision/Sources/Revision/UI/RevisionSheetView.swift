#if os(iOS) || os(macOS)
import SwiftUI

/// The pen and the box, the same red in light and dark mode: they are saved into the filed
/// screenshot. Markers and filled buttons take `Revision.theme`.
extension Color {
    static let revisionInk = Color(.sRGB, red: 1, green: 0x3b / 255, blue: 0x30 / 255)
}

/// A comment's area: an accent line with an on-accent edge on both sides, so it reads on any screenshot.
struct NoteOutline: View {
    var cornerRadius: CGFloat = 4
    var weight: CGFloat = 3
    var dash: [CGFloat] = []
    var fill: Double = 0

    var body: some View {
        let shape = RoundedRectangle(cornerRadius: cornerRadius)
        shape
            .fill(Color.revisionAccent.opacity(fill))
            .strokeBorder(Color.revisionOnAccent, lineWidth: weight + 3)
            .overlay(shape.inset(by: 1.5).strokeBorder(Color.revisionAccent, style: StrokeStyle(lineWidth: weight, dash: dash)))
            .padding(-1.5)
    }
}

/// The drawings, in normalized coordinates, over an image of `size`.
struct MarkupLayer: View {
    let shapes: [RevisionMarkup]
    let imageWidth: Int

    var body: some View {
        Canvas { context, size in
            let scale = size.width / CGFloat(max(1, imageWidth))
            let weight = RevisionImageEncoder.weight(forWidth: imageWidth) * scale
            for shape in shapes {
                let points = shape.points.map { CGPoint(x: $0.x * size.width, y: $0.y * size.height) }
                switch shape.tool {
                case .pen:
                    var path = Path()
                    path.addLines(points)
                    context.stroke(path, with: .color(.revisionInk), style: StrokeStyle(lineWidth: weight, lineCap: .round, lineJoin: .round))
                case .box, .redact:
                    let r = shape.rect
                    let rect = CGRect(x: r.minX * size.width, y: r.minY * size.height, width: r.width * size.width, height: r.height * size.height)
                    if shape.tool == .redact {
                        context.fill(Path(rect), with: .color(.black))
                    } else {
                        context.stroke(Path(rect), with: .color(.revisionInk), style: StrokeStyle(lineWidth: weight, lineJoin: .round))
                    }
                }
            }
        }
        .allowsHitTesting(false)
    }
}

/// A comment's number: a circle, or a pin with one square corner on its point.
struct CommentBadge: View {
    let number: Int
    var size: CGFloat = 26
    var focused = false
    var corner: BubbleLayout.Corner?

    var body: some View {
        Text("\(number)")
            .font(.system(size: size * 0.5, weight: .bold, design: .rounded))
            .monospacedDigit()
            .foregroundStyle(Color.revisionOnAccent)
            .frame(width: size, height: size)
            .background(shape.fill(Color.revisionAccent))
            .overlay(shape.strokeBorder(Color.revisionOnAccent, lineWidth: max(1.5, size / 12)))
            .shadow(color: .black.opacity(0.3), radius: 2, y: 1)
            .scaleEffect(focused ? 1.15 : 1, anchor: scaleAnchor)
    }

    var shape: UnevenRoundedRectangle {
        let r = size / 2, point: CGFloat = 2
        return UnevenRoundedRectangle(
            topLeadingRadius: corner == .topLeft ? point : r,
            bottomLeadingRadius: corner == .bottomLeft ? point : r,
            bottomTrailingRadius: corner == .bottomRight ? point : r,
            topTrailingRadius: corner == .topRight ? point : r,
            style: .continuous)
    }

    /// Grows from its point, so the point stays put.
    var scaleAnchor: UnitPoint {
        switch corner {
        case .bottomLeft: .bottomLeading
        case .bottomRight: .bottomTrailing
        case .topLeft: .topLeading
        case .topRight: .topTrailing
        case nil: .center
        }
    }
}

/// Numbered pins and regions over the screenshot.
enum BadgeMode { case all, focusedOnly }

struct CommentMarkers: View {
    let comments: [RevisionComment]
    var focused: Int?
    var badges: BadgeMode = .all
    var live: CGRect?
    var badge: CGFloat = 26
    /// Comments on earlier screenshots: numbers run across the report.
    var numberOffset = 0

    var body: some View {
        GeometryReader { geo in
            let size = geo.size
            ZStack(alignment: .topLeading) {
                ForEach(Array(comments.enumerated()), id: \.offset) { index, comment in
                    if let w = comment.w, let h = comment.h {
                        let rect = CGRect(x: comment.x * size.width, y: comment.y * size.height, width: w * size.width, height: h * size.height)
                        NoteOutline(weight: index == focused ? 3 : 2, fill: 0.12)
                            .frame(width: rect.width, height: rect.height)
                            .offset(x: rect.minX, y: rect.minY)
                        if badges == .all || index == focused {
                            pin(index, at: rect.origin, in: size)
                        }
                    } else if badges == .all || index == focused {
                        pin(index, at: CGPoint(x: comment.x * size.width, y: comment.y * size.height), in: size)
                    }
                }
                if let live {
                    NoteOutline(weight: 2, dash: [6, 4])
                        .frame(width: live.width * size.width, height: live.height * size.height)
                        .offset(x: live.minX * size.width, y: live.minY * size.height)
                }
            }
        }
        .allowsHitTesting(false)
    }

    func pin(_ index: Int, at point: CGPoint, in size: CGSize) -> some View {
        let placed = BubbleLayout.pin(anchor: point, size: CGSize(width: badge, height: badge), in: CGRect(origin: .zero, size: size))
        return CommentBadge(number: numberOffset + index + 1, size: badge, focused: index == focused, corner: placed.corner)
            .offset(x: placed.frame.minX, y: placed.frame.minY)
    }
}

/// The screenshot with its drawings and comment markers, at any size.
struct AnnotatedScreenshot: View {
    let image: PlatformImage
    let draft: RevisionDraft
    var liveMarkup: RevisionMarkup?
    var liveRegion: CGRect?
    var badge: CGFloat = 26
    var showFocus = true
    var badges: BadgeMode = .all
    /// The draft's page to draw; nil draws the selected one.
    var page: Int?

    var body: some View {
        let index = page ?? draft.selected
        let shown = draft.pages.indices.contains(index) ? draft.pages[index] : RevisionDraft.Page()
        let selected = index == draft.selected
        Image(platformImage: image)
            .resizable()
            .overlay { MarkupLayer(shapes: shown.markup + (selected ? liveMarkup.map { [$0] } ?? [] : []), imageWidth: image.pixelWidth) }
            .overlay { CommentMarkers(comments: shown.comments, focused: showFocus && selected ? draft.focused : nil, badges: badges, live: selected ? liveRegion : nil, badge: badge, numberOffset: draft.number(offsetOf: index)) }
    }
}

/// The root: the edit screen, then the confirmation step, then the receipt.
struct RevisionSheetView: View {
    @Bindable var model: RevisionSheetModel
    @State private var appeared = false

    var body: some View {
        ZStack {
            switch model.step {
            case .edit:
                RevisionEditView(model: model)
                    .transition(.opacity)
            case .confirm:
                RevisionConfirmView(model: model)
                    .transition(.move(edge: .trailing).combined(with: .opacity))
            case .sent(let receipt):
                RevisionSentView(model: model, receipt: receipt)
                    .transition(.opacity)
            case .finished(let result):
                RevisionFinishedView(model: model, title: result.title) {
                    Text(result.detail)
                        .font(.body)
                        .multilineTextAlignment(.center)
                        .fixedSize(horizontal: false, vertical: true)
                        .padding(.horizontal, 32)
                }
                .transition(.opacity)
            }
        }
        // Unfilled controls take the label colour: the accent is only ever a fill.
        .tint(.primary)
        .opacity(appeared ? 1 : 0)
        .task {
            withAnimation(.easeOut(duration: 0.2)) { appeared = true }
            await model.start()
        }
    }
}
#endif
