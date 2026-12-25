import SwiftUI

/// The sheet's two theme colours. The accent fills comment markers, the Send and Done buttons,
/// the selected tool and the floating button; the on-accent colour is their text, glyph and edge.
///
/// ```swift
/// Revision.theme = RevisionTheme(accent: .indigo, onAccent: .white)
/// ```
///
/// The accent is only ever a fill with an on-accent edge, so a light accent such as the default
/// lime, with a contrast near 1.2 to 1 on white, still reads on a white sheet or screenshot.
/// Pick an on-accent colour with a contrast of at least 4.5 to 1 against the accent.
/// The pen and the box stay red: they are saved into the filed screenshot.
public struct RevisionTheme: Sendable {
    public var accent: Color
    public var onAccent: Color

    /// Defaults to Revision lime `#c6ff00` and ink `#0b0d12`.
    public init(
        accent: Color = Color(.sRGB, red: 0xc6 / 255, green: 1, blue: 0),
        onAccent: Color = Color(.sRGB, red: 0x0b / 255, green: 0x0d / 255, blue: 0x12 / 255)
    ) {
        self.accent = accent
        self.onAccent = onAccent
    }
}

@MainActor
extension Color {
    static var revisionAccent: Color { Revision.theme.accent }
    static var revisionOnAccent: Color { Revision.theme.onAccent }
}
