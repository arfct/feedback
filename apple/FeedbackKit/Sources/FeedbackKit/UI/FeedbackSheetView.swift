#if canImport(UIKit)
import SwiftUI
import UIKit

/// The sheet's ink and comment colour, the same in light and dark mode.
extension Color {
    static let feedbackInk = Color(red: 1, green: 0x3b / 255, blue: 0x30 / 255)
    static let feedbackPin = Color(red: 0x53 / 255, green: 0x19 / 255, blue: 0xe7 / 255)
}

/// The drawings, in normalized coordinates, over an image of `size`.
struct MarkupLayer: View {
    let shapes: [FeedbackMarkup]
    let imageWidth: Int

    var body: some View {
        Canvas { context, size in
            let scale = size.width / CGFloat(max(1, imageWidth))
            let weight = FeedbackImageEncoder.weight(forWidth: imageWidth) * scale
            for shape in shapes {
                let points = shape.points.map { CGPoint(x: $0.x * size.width, y: $0.y * size.height) }
                switch shape.tool {
                case .pen:
                    var path = Path()
                    path.addLines(points)
                    context.stroke(path, with: .color(.feedbackInk), style: StrokeStyle(lineWidth: weight, lineCap: .round, lineJoin: .round))
                case .box, .redact:
                    let r = shape.rect
                    let rect = CGRect(x: r.minX * size.width, y: r.minY * size.height, width: r.width * size.width, height: r.height * size.height)
                    if shape.tool == .redact {
                        context.fill(Path(rect), with: .color(.black))
                    } else {
                        context.stroke(Path(rect), with: .color(.feedbackInk), style: StrokeStyle(lineWidth: weight, lineJoin: .round))
                    }
                }
            }
        }
        .allowsHitTesting(false)
    }
}

/// A comment's number in a circle.
struct CommentBadge: View {
    let number: Int
    var size: CGFloat = 26
    var focused = false

    var body: some View {
        Text("\(number)")
            .font(.system(size: size * 0.5, weight: .bold, design: .rounded))
            .monospacedDigit()
            .foregroundStyle(.white)
            .frame(width: size, height: size)
            .background(Circle().fill(Color.feedbackPin))
            .overlay(Circle().strokeBorder(.white, lineWidth: max(1.5, size / 12)))
            .shadow(color: .black.opacity(0.3), radius: 2, y: 1)
            .scaleEffect(focused ? 1.15 : 1)
    }
}

/// Numbered pins and regions over the screenshot.
enum BadgeMode { case all, focusedOnly }

struct CommentMarkers: View {
    let comments: [FeedbackComment]
    var focused: Int?
    var badges: BadgeMode = .all
    var live: CGRect?
    var badge: CGFloat = 26

    var body: some View {
        GeometryReader { geo in
            let size = geo.size
            ZStack(alignment: .topLeading) {
                ForEach(Array(comments.enumerated()), id: \.offset) { index, comment in
                    if let w = comment.w, let h = comment.h {
                        let rect = CGRect(x: comment.x * size.width, y: comment.y * size.height, width: w * size.width, height: h * size.height)
                        RoundedRectangle(cornerRadius: 4)
                            .fill(Color.feedbackPin.opacity(0.12))
                            .strokeBorder(Color.feedbackPin, style: StrokeStyle(lineWidth: index == focused ? 3 : 2))
                            .frame(width: rect.width, height: rect.height)
                            .offset(x: rect.minX, y: rect.minY)
                        if badges == .all || index == focused {
                            CommentBadge(number: index + 1, size: badge, focused: index == focused)
                                .offset(x: rect.minX - badge / 2, y: rect.minY - badge / 2)
                        }
                    } else if badges == .all || index == focused {
                        CommentBadge(number: index + 1, size: badge, focused: index == focused)
                            .offset(x: comment.x * size.width - badge / 2, y: comment.y * size.height - badge / 2)
                    }
                }
                if let live {
                    RoundedRectangle(cornerRadius: 4)
                        .strokeBorder(Color.feedbackPin, style: StrokeStyle(lineWidth: 2, dash: [6, 4]))
                        .frame(width: live.width * size.width, height: live.height * size.height)
                        .offset(x: live.minX * size.width, y: live.minY * size.height)
                }
            }
        }
        .allowsHitTesting(false)
    }
}

/// The screenshot with its drawings and comment markers, at any size.
struct AnnotatedScreenshot: View {
    let image: UIImage
    let draft: FeedbackDraft
    var liveMarkup: FeedbackMarkup?
    var liveRegion: CGRect?
    var badge: CGFloat = 26
    var showFocus = true
    var badges: BadgeMode = .all

    var body: some View {
        Image(uiImage: image)
            .resizable()
            .overlay { MarkupLayer(shapes: draft.markup + (liveMarkup.map { [$0] } ?? []), imageWidth: Int(image.size.width * image.scale)) }
            .overlay { CommentMarkers(comments: draft.comments, focused: showFocus ? draft.focused : nil, badges: badges, live: liveRegion, badge: badge) }
    }
}

/// The root: the edit screen, then the confirmation step, then the receipt.
struct FeedbackSheetView: View {
    @Bindable var model: FeedbackSheetModel
    @State private var appeared = false

    var body: some View {
        ZStack {
            switch model.step {
            case .edit:
                FeedbackEditView(model: model)
                    .transition(.opacity)
            case .confirm:
                FeedbackConfirmView(model: model)
                    .transition(.move(edge: .trailing).combined(with: .opacity))
            case .sent(let receipt):
                FeedbackSentView(model: model, receipt: receipt)
                    .transition(.opacity)
            }
        }
        .opacity(appeared ? 1 : 0)
        .task {
            withAnimation(.easeOut(duration: 0.2)) { appeared = true }
            await model.start()
        }
    }
}
#endif
