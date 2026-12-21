import Foundation

/// Which tool the sheet opens on, from `GET /v1/settings`.
public enum FeedbackReviewMode: String, Codable, Sendable {
    /// Tap to comment on a point, drag to comment on a region (the default).
    case pins
    /// The classic drawing sheet: it opens on the pen.
    case markup
}

/// Where the relay puts a report, from `GET /v1/settings`.
public enum FeedbackDestination: String, Codable, Sendable {
    /// Filed as a GitHub issue on arrival.
    case github
    /// Kept in the relay's inbox until someone on the team accepts it.
    case inbox
}

public struct FeedbackSettings: Decodable, Equatable, Sendable {
    public var reviewMode: FeedbackReviewMode
    public var webReview: Bool
    public var autoCreateIssues: Bool?
    /// The login "Send and assign" assigns to; nil when the product offers only Send.
    public var assignee: String?
    /// nil when the relay doesn't say (a relay from before the inbox) or names a destination this version doesn't know.
    public var destination: FeedbackDestination?
    /// How many screenshots one report may carry. nil from a relay that takes one,
    /// which keeps only the first `image` and files every comment on it.
    public var maxScreenshots: Int?

    public static let `default` = FeedbackSettings(reviewMode: .pins, webReview: true, autoCreateIssues: nil)

    public init(reviewMode: FeedbackReviewMode, webReview: Bool, autoCreateIssues: Bool?, assignee: String? = nil, destination: FeedbackDestination? = nil, maxScreenshots: Int? = nil) {
        self.maxScreenshots = maxScreenshots
        self.reviewMode = reviewMode
        self.webReview = webReview
        self.autoCreateIssues = autoCreateIssues
        self.assignee = assignee
        self.destination = destination
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        reviewMode = (try? c.decode(FeedbackReviewMode.self, forKey: .reviewMode)) ?? .pins
        webReview = (try? c.decode(Bool.self, forKey: .webReview)) ?? true
        autoCreateIssues = try? c.decode(Bool.self, forKey: .autoCreateIssues)
        assignee = (try? c.decode(String.self, forKey: .assignee)).flatMap { $0.isEmpty ? nil : $0 }
        destination = try? c.decode(FeedbackDestination.self, forKey: .destination)
        maxScreenshots = (try? c.decode(Int.self, forKey: .maxScreenshots)).flatMap { $0 >= 1 ? $0 : nil }
    }

    enum CodingKeys: String, CodingKey { case reviewMode, webReview, autoCreateIssues, assignee, destination, maxScreenshots }
}

/// What `POST /v1/reports` answers with `201`.
public struct FeedbackReceipt: Decodable, Equatable, Sendable {
    /// The issue's URL; nil for a report kept in the inbox, which has no issue yet.
    public var issue: String?
    /// The inbox entry's id; nil for a filed issue.
    public var entry: String?
    /// The issue number, or the inbox entry's per-product report number.
    public var number: Int
    public var title: String?
    /// `"sender"`, `"relay"` (formerly `"artifact-feedback"`), `"local"` from the disk server, or `"inbox"`.
    public var `as`: String
    public var screenshot: String?
    public var review: String?
    /// Send and assign only: the login the relay asked GitHub to assign.
    public var assignee: String?
    /// Send and assign only: false when GitHub filed the issue without the assignee.
    public var assigned: Bool?

    public init(issue: String?, entry: String? = nil, number: Int, title: String? = nil, as filer: String, screenshot: String? = nil, review: String? = nil, assignee: String? = nil, assigned: Bool? = nil) {
        self.issue = issue
        self.entry = entry
        self.number = number
        self.title = title
        self.as = filer
        self.screenshot = screenshot
        self.review = review
        self.assignee = assignee
        self.assigned = assigned
    }

    public var isLocal: Bool { self.as == "local" }
    /// Stored in the relay's inbox, not filed on GitHub.
    public var isInbox: Bool { self.as == "inbox" }
}

/// GitHub's device-code answer, passed through by `POST /v1/auth/device`.
public struct FeedbackDeviceCode: Decodable, Equatable, Sendable {
    public var deviceCode: String
    public var userCode: String
    public var verificationURI: String
    public var interval: Int
    public var expiresIn: Int

    public init(deviceCode: String, userCode: String, verificationURI: String, interval: Int, expiresIn: Int) {
        self.deviceCode = deviceCode
        self.userCode = userCode
        self.verificationURI = verificationURI
        self.interval = interval
        self.expiresIn = expiresIn
    }

    enum CodingKeys: String, CodingKey {
        case deviceCode = "device_code", userCode = "user_code", verificationURI = "verification_uri", interval, expiresIn = "expires_in"
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        deviceCode = try c.decode(String.self, forKey: .deviceCode)
        userCode = try c.decode(String.self, forKey: .userCode)
        verificationURI = (try? c.decode(String.self, forKey: .verificationURI)) ?? "https://github.com/login/device"
        interval = (try? c.decode(Int.self, forKey: .interval)) ?? 5
        expiresIn = (try? c.decode(Int.self, forKey: .expiresIn)) ?? 900
    }
}

/// One poll of the device grant.
public enum FeedbackDevicePoll: Equatable, Sendable {
    case token(String)
    case pending
    /// GitHub asks for a longer interval; it may name the new one.
    case slowDown(interval: Int?)
    case expired
    case denied
}

public struct FeedbackIdentity: Decodable, Equatable, Sendable {
    public var login: String
    public var canWrite: Bool
}

public enum FeedbackError: Error, Equatable, Sendable, LocalizedError {
    /// GitHub refused the sender's token (`401 invalid_token`): sign out and offer to send without it.
    case invalidToken
    /// `429`: this address sent 10 reports in 10 minutes.
    case rateLimited(retryAfter: Int?)
    /// Any other refusal, with the relay's error code and message.
    case rejected(status: Int, code: String?, message: String?)
    /// The relay answered with something that isn't the expected JSON.
    case badResponse(status: Int)
    case network(String)
    /// The report would be refused before it's sent (too many comments, no message).
    case invalidReport(String)
    case imageTooLarge
    case signInFailed(String)

    public var errorDescription: String? {
        switch self {
        case .invalidToken: "Your GitHub sign-in expired. Sign in again, or send without it."
        case .rateLimited(let seconds):
            if let seconds { "Too many reports from this device. Try again in \(seconds) seconds." } else { "Too many reports from this device. Try again later." }
        case .rejected(_, _, let message): message ?? "The feedback wasn't sent. Try again."
        case .badResponse: "The feedback wasn't sent. Try again."
        case .network: "The feedback wasn't sent. Check the connection and try again."
        case .invalidReport(let message): message
        case .imageTooLarge: "The screenshot is too large to send."
        case .signInFailed(let message): message
        }
    }
}
