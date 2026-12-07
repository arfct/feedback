import Foundation

/// User-facing text that is still a draft, kept here so it changes in one edit.
public enum FeedbackCopy {
    /// The sent screen for a report kept in the relay's inbox.
    public static func inboxSent(number: Int) -> String {
        "Sent to the team's inbox as report #\(number). It becomes a GitHub issue if the team accepts it."
    }
}
