#if os(iOS)
import SwiftUI
import UIKit

/// The screenshot's image type: UIImage on iOS, NSImage on macOS.
typealias PlatformImage = UIImage
/// The captured window's safe area.
typealias PlatformInsets = UIEdgeInsets

extension Image {
    init(platformImage: PlatformImage) { self.init(uiImage: platformImage) }
}

extension UIImage {
    /// The bitmap the report uploads.
    var bitmap: CGImage? { cgImage }
    /// Width in pixels.
    var pixelWidth: Int { Int(size.width * scale) }
    var pixelHeight: Int { Int(size.height * scale) }
}

extension Color {
    static let feedbackBackground = Color(uiColor: .systemBackground)
    static let feedbackGroupedBackground = Color(uiColor: .systemGroupedBackground)
    static let feedbackCellBackground = Color(uiColor: .secondarySystemGroupedBackground)
}

extension UIColor {
    static let feedbackRed = UIColor(red: 1, green: 0x3b / 255, blue: 0x30 / 255, alpha: 1)
}

enum FeedbackPasteboard {
    @MainActor static func copy(_ string: String) { UIPasteboard.general.string = string }
}
#elseif os(macOS)
import AppKit
import SwiftUI

typealias PlatformImage = NSImage
typealias PlatformInsets = NSEdgeInsets

extension Image {
    init(platformImage: PlatformImage) { self.init(nsImage: platformImage) }
}

extension NSImage {
    /// The bitmap the report uploads, at the capture's full resolution.
    var bitmap: CGImage? {
        var rect = CGRect(origin: .zero, size: size)
        return cgImage(forProposedRect: &rect, context: nil, hints: nil)
    }
    var pixelWidth: Int { bitmap?.width ?? Int(size.width) }
    var pixelHeight: Int { bitmap?.height ?? Int(size.height) }
}

extension Color {
    static let feedbackBackground = Color(nsColor: .textBackgroundColor)
    static let feedbackGroupedBackground = Color(nsColor: .windowBackgroundColor)
    static let feedbackCellBackground = Color(nsColor: .controlBackgroundColor)
}

extension NSColor {
    static let feedbackRed = NSColor(srgbRed: 1, green: 0x3b / 255, blue: 0x30 / 255, alpha: 1)
}

enum FeedbackPasteboard {
    @MainActor static func copy(_ string: String) {
        NSPasteboard.general.clearContents()
        NSPasteboard.general.setString(string, forType: .string)
    }
}
#endif
