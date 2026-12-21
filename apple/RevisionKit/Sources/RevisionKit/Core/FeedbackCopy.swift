import Foundation

/// User-facing text that is still a draft, kept here so it changes in one edit.
public enum FeedbackCopy {
    /// The sent screen for a report kept in the relay's inbox. A signed-in
    /// sender is mentioned in the issue if the team accepts the report; an
    /// anonymous sender hears nothing further, so the line says nothing more.
    public static func inboxSent(number: Int, signedIn: Bool) -> String {
        signedIn ? "Report \(number). If it becomes an issue, you are mentioned there." : "Report \(number)."
    }
}
