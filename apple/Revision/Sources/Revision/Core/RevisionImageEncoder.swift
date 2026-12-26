import CoreGraphics
import Foundation
import ImageIO
import UniformTypeIdentifiers

/// A drawing on the screenshot, burned into the uploaded image. Points are
/// normalized to 0...1 of the image, so a drawing made at any display size
/// lands on the same pixels.
public struct RevisionMarkup: Equatable, Sendable {
    public enum Tool: String, Sendable, CaseIterable {
        case pen, box, redact
    }

    public var tool: Tool
    /// The pen's path, or a box's two corners.
    public var points: [CGPoint]
    /// The mark it belongs to (`SpeechAndInk`), when words may be matched to it.
    var mark: Int?

    public init(tool: Tool, points: [CGPoint]) {
        self.tool = tool
        self.points = points
    }

    /// A tap with a drawing tool leaves nothing to keep.
    public var isVisible: Bool {
        guard let first = points.first, let last = points.last else { return false }
        return tool == .pen ? points.count > 1 : first.x != last.x && first.y != last.y
    }

    /// The box's rectangle in normalized coordinates.
    public var rect: CGRect {
        guard let first = points.first, let last = points.last else { return .zero }
        return CGRect(x: min(first.x, last.x), y: min(first.y, last.y), width: abs(last.x - first.x), height: abs(last.y - first.y))
    }
}

/// Flattens the markup into the screenshot and encodes it under the relay's limit.
public enum RevisionImageEncoder {
    /// The web sheet's ink.
    public static let ink = CGColor(red: 1, green: 0x3b / 255, blue: 0x30 / 255, alpha: 1)

    /// The line weight for an image this wide, in its pixels (the web sheet's rule).
    public static func weight(forWidth width: Int) -> CGFloat {
        CGFloat(max(4, Int((Double(width) / 150).rounded())))
    }

    /// Draws markup into a context whose coordinates are the image's pixels, top-left origin.
    public static func draw(_ markup: [RevisionMarkup], in context: CGContext, size: CGSize, weight: CGFloat) {
        context.saveGState()
        context.setLineCap(.round)
        context.setLineJoin(.round)
        context.setLineWidth(weight)
        context.setStrokeColor(ink)
        for shape in markup {
            let points = shape.points.map { CGPoint(x: $0.x * size.width, y: $0.y * size.height) }
            switch shape.tool {
            case .pen:
                guard let first = points.first else { continue }
                context.beginPath()
                context.move(to: first)
                for p in points.dropFirst() { context.addLine(to: p) }
                context.strokePath()
            case .box, .redact:
                let r = shape.rect
                let rect = CGRect(x: r.minX * size.width, y: r.minY * size.height, width: r.width * size.width, height: r.height * size.height)
                if shape.tool == .redact {
                    context.setFillColor(CGColor(red: 0, green: 0, blue: 0, alpha: 1))
                    context.fill(rect)
                } else {
                    context.stroke(rect)
                }
            }
        }
        context.restoreGState()
    }

    /// The screenshot with its markup at `scale`, as one bitmap.
    public static func flatten(_ image: CGImage, markup: [RevisionMarkup], scale: CGFloat = 1) -> CGImage? {
        let width = max(1, Int((CGFloat(image.width) * scale).rounded()))
        let height = max(1, Int((CGFloat(image.height) * scale).rounded()))
        guard let context = CGContext(
            data: nil, width: width, height: height, bitsPerComponent: 8, bytesPerRow: 0,
            space: CGColorSpace(name: CGColorSpace.sRGB)!,
            bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue
        ) else { return nil }
        context.interpolationQuality = .high
        // CoreGraphics puts the origin at the bottom left; draw top-down like the screen.
        context.translateBy(x: 0, y: CGFloat(height))
        context.scaleBy(x: 1, y: -1)
        let size = CGSize(width: width, height: height)
        context.saveGState()
        context.translateBy(x: 0, y: size.height)
        context.scaleBy(x: 1, y: -1)
        context.draw(image, in: CGRect(origin: .zero, size: size))
        context.restoreGState()
        draw(markup, in: context, size: size, weight: weight(forWidth: image.width) * scale)
        return context.makeImage()
    }

    /// PNG when it fits, then JPEG at 0.85, shrinking to 70% each round, as the web sheet does.
    public static func encode(_ image: CGImage, markup: [RevisionMarkup], limit: Int = RevisionLimits.maxImageBytes) -> RevisionReport.Image? {
        var scale: CGFloat = 1
        for _ in 0..<4 {
            guard let flat = flatten(image, markup: markup, scale: scale) else { return nil }
            if let png = data(flat, type: .png), png.count <= limit { return .init(data: png, mimeType: "image/png") }
            if let jpeg = data(flat, type: .jpeg, quality: 0.85), jpeg.count <= limit { return .init(data: jpeg, mimeType: "image/jpeg") }
            scale *= 0.7
        }
        return nil
    }

    static func data(_ image: CGImage, type: UTType, quality: Double? = nil) -> Data? {
        let data = NSMutableData()
        guard let destination = CGImageDestinationCreateWithData(data, type.identifier as CFString, 1, nil) else { return nil }
        var options: [CFString: Any] = [:]
        if let quality { options[kCGImageDestinationLossyCompressionQuality] = quality }
        CGImageDestinationAddImage(destination, image, options as CFDictionary)
        guard CGImageDestinationFinalize(destination) else { return nil }
        return data as Data
    }
}
