import CoreGraphics
#if canImport(UIKit)
import UIKit
#endif

/// The screen's corner radius, so the screenshot on the sheet has the device's corners.
public enum DisplayCorner {
    /// Used when the screen doesn't expose its radius (the key is gone in some
    /// future iOS): close to recent iPhones' corners.
    public static let fallback: CGFloat = 55

    /// The radius for a screenshot drawn at `drawnWidth` from a screen `screenWidth`
    /// points wide: the display's radius times the same scale. Square-cornered
    /// screens (radius 0) stay square.
    public static func scaled(_ radius: CGFloat, drawnWidth: CGFloat, screenWidth: CGFloat) -> CGFloat {
        guard radius > 0, screenWidth > 0, drawnWidth > 0 else { return 0 }
        return radius * drawnWidth / screenWidth
    }

    #if canImport(UIKit)
    /// The display's corner radius in points: 0 on square-cornered screens such as
    /// the iPhone SE. It looks the screen up in `DisplayCorners`, the table measured
    /// in arfct/squircle, and reads the private key only for screens the table
    /// doesn't know; `fallback` when neither answers.
    @MainActor
    public static func radius(of screen: UIScreen?) -> CGFloat {
        guard let screen else { return fallback }
        if let radius = DisplayCorners.radius(for: screen) { return radius }
        return privateRadius(of: screen) ?? fallback
    }

    /// PRIVATE API: UIKit has no public way to ask for this. It reads UIScreen's
    /// `_displayCornerRadius` with key-value coding, only after checking the screen
    /// responds to it, so a missing key gives nil instead of an exception.
    @MainActor
    static func privateRadius(of screen: UIScreen) -> CGFloat? {
        let key = ["_display", "Corner", "Radius"].joined()
        guard screen.responds(to: NSSelectorFromString(key)),
              let value = screen.value(forKey: key) as? NSNumber
        else { return nil }
        let radius = CGFloat(value.doubleValue)
        return radius.isFinite && radius >= 0 ? radius : nil
    }
    #endif
}
