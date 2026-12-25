#if os(iOS) || os(macOS)
import Foundation
import ImageIO

/// What the sheet hands to `Revision.submit` when Send is pressed: the
/// comments, numbered across the report with each one's screenshot index,
/// the message, and every screenshot with its drawings burned in.
public struct RevisionSubmission: Sendable {
    public var message: String
    /// Each comment's `image` is the index of its screenshot in `screenshots`.
    public var comments: [RevisionComment]
    public var screenshots: [ReportEnvelope.Screenshot]
    /// Send and assign.
    public var assign: Bool
    /// The signed-in sender's GitHub token, from the sheet's token store.
    public var token: String?
    /// The send step's choices; nil without `Revision.options`, and `app` is nil for None.
    public var app: ReportedApp?
    public var pageURL: URL?
    public var destination: ReportDestination?
    /// The page's context from the browser extension, when the person's address is still that page's.
    public var page: PageContext?

    public init(message: String, comments: [RevisionComment], screenshots: [ReportEnvelope.Screenshot], assign: Bool = false, token: String? = nil, app: ReportedApp? = nil, pageURL: URL? = nil, destination: ReportDestination? = nil, page: PageContext? = nil) {
        self.message = message
        self.comments = comments
        self.screenshots = screenshots
        self.assign = assign
        self.token = token
        self.app = app
        self.pageURL = pageURL
        self.destination = destination
        self.page = page
    }
}

extension Revision {
    public typealias Submit = @MainActor (RevisionSubmission) async throws(RevisionError) -> RevisionReceipt

    /// When set, the sheet's Send calls this instead of `POST /v1/reports`,
    /// and sends every screenshot in the tray. A capture app sets it to build
    /// a version 2 envelope and `RevisionRelay.send(_:attachments:)` it.
    /// Throwing `.invalidToken` signs the sheet out, as a v1 send does.
    public static var submit: Submit?

    /// How many screenshots the next report holds so far (up to five).
    public static var screenshotCount: Int { tray.count }

    /// Empties the collected screenshots and any kept draft.
    public static func discardScreenshots() { tray.clear() }
}

extension RevisionImageEncoder {
    /// Width and height in pixels of encoded PNG or JPEG data.
    static func pixelSize(_ data: Data) -> (Int, Int)? {
        guard let source = CGImageSourceCreateWithData(data as CFData, nil),
              let properties = CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [CFString: Any],
              let width = properties[kCGImagePropertyPixelWidth] as? Int,
              let height = properties[kCGImagePropertyPixelHeight] as? Int
        else { return nil }
        return (width, height)
    }
}
#endif
