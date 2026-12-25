#if os(iOS) || os(macOS)
import SwiftUI

/// The confirmation step: a summary of each screenshot sent with its markers
/// and drawing, the numbered comments, the optional whole-screen message, the
/// sender row and the final Send.
struct RevisionConfirmView: View {
    @Bindable var model: RevisionSheetModel
    @FocusState private var messageFocused: Bool
    @Environment(\.openURL) private var openURL

    var draft: RevisionDraft { model.draft }

    /// The pages this report sends: all of them, or the selected one when the relay names no `maxScreenshots`.
    var sent: [Int] { draft.pagesToSend(maxScreenshots: model.maxScreenshots).filter { model.shots.indices.contains($0) } }

    /// The comments sent, numbered across the report.
    var listed: [(number: Int, comment: RevisionComment)] {
        sent.flatMap { page in
            draft.pages[page].comments.enumerated().map { (draft.number(offsetOf: page) + $0.offset + 1, $0.element) }
        }
    }

    var body: some View {
        VStack(spacing: 0) {
            header
            ScrollView {
                VStack(alignment: .leading, spacing: 18) {
                    summary
                    if !listed.isEmpty { commentList }
                    if let options = model.options {
                        RevisionOptionsView(options: options)
                            .disabled(model.sending)
                            .task(id: "\(options.destination?.product ?? "") \(model.login ?? "")") { await model.loadDestination() }
                            .onChange(of: options.destination) { model.error = nil }
                    }
                    if isLocal { localNote } else { message }
                    sender
                }
                .padding(.horizontal, 20)
                .padding(.bottom, 24)
                .frame(maxWidth: 560)
                .frame(maxWidth: .infinity)
            }
            .scrollDismissesKeyboard(.interactively)
            .safeAreaInset(edge: .bottom, spacing: 0) {
                // Send stays in reach on small phones, above the keyboard when it's up.
                VStack(spacing: 8) {
                    if let error = model.error {
                        Text(error)
                            .font(.callout)
                            .foregroundStyle(.red)
                            .frame(maxWidth: .infinity, alignment: .leading)
                            .fixedSize(horizontal: false, vertical: true)
                    }
                    sendButton
                }
                .padding(.horizontal, 20)
                .padding(.top, 10)
                .padding(.bottom, 8)
                .frame(maxWidth: 560)
                .frame(maxWidth: .infinity)
                .background(Color.revisionGroupedBackground.opacity(model.options == nil ? 0.92 : 1))
            }
        }
        .background(Color.revisionGroupedBackground.ignoresSafeArea())
    }

    /// A local agent alone takes no GitHub account.
    var needsNoAccount: Bool {
        guard let destination = model.options?.destination else { return false }
        return !destination.isLocal && destination.hosted == nil
    }

    var isLocal: Bool { model.options?.destination?.isLocal == true }

    /// A local destination takes the picture alone, so anything written stays behind.
    @ViewBuilder
    var localNote: some View {
        if draft.hasContent {
            Text("Only the picture and its drawings are included, not the written comments.")
                .font(.footnote)
                .foregroundStyle(.secondary)
                .fixedSize(horizontal: false, vertical: true)
        }
    }

    var header: some View {
        ZStack {
            Text("Send feedback").font(.headline)
            HStack {
                Button {
                    model.backToEdit()
                } label: {
                    Label("Back", systemImage: "chevron.left")
                        .labelStyle(.titleAndIcon)
                }
                .disabled(model.sending)
                Spacer()
            }
        }
        .padding(.horizontal, 16)
        .frame(height: 48)
    }

    /// Each screenshot sent, side by side, centred; scrolls when they don't fit.
    var summary: some View {
        let row = HStack(spacing: 12) {
            ForEach(sent, id: \.self) { page in
                let image = model.shots[page].image
                AnnotatedScreenshot(image: image, draft: draft, badge: 18, showFocus: false, page: page)
                    .aspectRatio(image.size, contentMode: .fit)
                    .modifier(DeviceCorners(model: model))   // on the image itself, not the row
                    .shadow(color: .black.opacity(0.15), radius: 8, y: 2)
                    .frame(height: 230)
                    .accessibilityLabel(RevisionLimits.screenshotSummary(comments: draft.pages[page].comments.count, drawings: draft.pages[page].markup.count))
            }
        }
        .padding(.vertical, 8)
        return ViewThatFits(in: .horizontal) {
            row.frame(maxWidth: .infinity)
            ScrollView(.horizontal, showsIndicators: false) { row }
        }
        .padding(.top, 4)
    }

    var commentList: some View {
        VStack(alignment: .leading, spacing: 0) {
            ForEach(Array(listed.enumerated()), id: \.offset) { index, item in
                let comment = item.comment
                HStack(alignment: .firstTextBaseline, spacing: 10) {
                    CommentBadge(number: item.number, size: 22)
                        .alignmentGuide(.firstTextBaseline) { $0[VerticalAlignment.center] + 5 }
                    VStack(alignment: .leading, spacing: 2) {
                        Text(comment.text)
                            .font(.body)
                        if let subject = comment.subject {
                            Text(subject.prefix(1).uppercased() + subject.dropFirst())
                                .font(.footnote)
                                .foregroundStyle(.secondary)
                        }
                    }
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .fixedSize(horizontal: false, vertical: true)
                }
                .padding(.vertical, 10)
                .padding(.horizontal, 14)
                if index < listed.count - 1 { Divider().padding(.leading, 46) }
            }
        }
        .background(RoundedRectangle(cornerRadius: 12).fill(Color.revisionCellBackground))
    }

    var message: some View {
        TextField(listed.isEmpty ? "What happened?" : "Anything about the whole screen?", text: $model.draft.message, axis: .vertical)
            .lineLimit(3...8)
            .focused($messageFocused)
            .padding(14)
            .background(RoundedRectangle(cornerRadius: 12).fill(Color.revisionCellBackground))
    }

    @ViewBuilder
    var sender: some View {
        VStack(alignment: .leading, spacing: 8) {
            switch model.signIn {
            case .code(let code):
                deviceCode(code)
            case .starting:
                HStack(spacing: 8) {
                    ProgressView()
                    Text("Signing in…").foregroundStyle(.secondary)
                }
            case .idle, .failed:
                if needsNoAccount || (model.login != nil && isLocal) {
                    EmptyView()
                } else if let login = model.login {
                    HStack {
                        Text("Sending as **@\(login)**")
                        Spacer()
                        Button("Sign out") { model.signOut() }
                    }
                    if let assignee = model.assignee, model.canAssign {
                        Text("Hold Send to assign it to @\(assignee).")
                            .font(.footnote)
                            .foregroundStyle(.secondary)
                    }
                } else {
                    Button {
                        model.startSignIn()
                    } label: {
                        Label("Sign in with GitHub", systemImage: "person.crop.circle")
                    }
                    .buttonStyle(.bordered)
                    Text(model.options == nil
                        ? "Replies reach you through GitHub only when you're signed in."
                        : "Sending to a product needs a sign-in. Copying and saving don't.")
                        .font(.footnote)
                        .foregroundStyle(.secondary)
                        .fixedSize(horizontal: false, vertical: true)
                }
                if case .failed(let message) = model.signIn {
                    Text(message).font(.footnote).foregroundStyle(.red)
                }
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    func deviceCode(_ code: RevisionDeviceCode) -> some View {
        VStack(alignment: .leading, spacing: 10) {
            Text("Enter this code on GitHub to sign in:")
                .font(.subheadline)
            Text(code.userCode)
                .font(.system(.title, design: .monospaced).weight(.semibold))
                .textSelection(.enabled)
                .accessibilityLabel("Code \(code.userCode.map(String.init).joined(separator: " "))")
            HStack {
                Button {
                    RevisionPasteboard.copy(code.userCode)
                    if let url = URL(string: code.verificationURI) { openURL(url) }
                } label: {
                    Label("Copy code and open GitHub", systemImage: "arrow.up.forward.app")
                        .foregroundStyle(Color.revisionOnAccent)
                }
                .buttonStyle(.borderedProminent)
                .tint(.revisionAccent)
                Spacer()
                Button("Cancel") { model.cancelSignIn() }
            }
            HStack(spacing: 6) {
                ProgressView().controlSize(.small)
                Text("Waiting for GitHub…").font(.footnote).foregroundStyle(.secondary)
            }
        }
        .padding(14)
        .background(RoundedRectangle(cornerRadius: 12).fill(Color.revisionCellBackground))
    }

    var sendButton: some View {
        Button {
            messageFocused = false
            Task { await model.send() }
        } label: {
            HStack {
                if model.sending { ProgressView().tint(.revisionOnAccent) }
                Text(model.sendTitle)
                    .font(.body.weight(.semibold))
            }
            .foregroundStyle(Color.revisionOnAccent)
            .frame(maxWidth: .infinity)
            .padding(.vertical, 6)
        }
        .buttonStyle(.borderedProminent)
        .buttonBorderShape(.capsule)
        .tint(.revisionAccent)
        .overlay(Capsule().strokeBorder(Color.revisionOnAccent.opacity(model.canSend ? 1 : 0.3), lineWidth: 1.5).allowsHitTesting(false))
        .disabled(!model.canSend)
        // A long press offers Send and assign to a sender who can push.
        .contextMenu {
            if let assignee = model.assignee, model.canAssign, model.canSend {
                Button("Send", systemImage: "paperplane") {
                    messageFocused = false
                    Task { await model.send() }
                }
                Button("Send and assign to @\(assignee)", systemImage: "person.crop.circle.badge.checkmark") {
                    messageFocused = false
                    Task { await model.send(assign: true) }
                }
            }
        }
    }
}

/// Rounds the summary with the display's corners at the size it's drawn.
private struct DeviceCorners: ViewModifier {
    let model: RevisionSheetModel
    @State private var width: CGFloat = 0

    func body(content: Content) -> some View {
        let shape = RoundedRectangle(cornerRadius: model.corner(drawnWidth: width), style: .continuous)
        content
            .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { width = $0 }
            .clipShape(shape)
            .overlay(shape.strokeBorder(Color.secondary.opacity(0.3), lineWidth: 1))
    }
}

/// After sending: "Sent." and the issue link, or the inbox text when the
/// relay kept the report in its inbox.
struct RevisionSentView: View {
    let model: RevisionSheetModel
    let receipt: RevisionReceipt

    var body: some View {
        RevisionFinishedView(model: model, title: outcome?.title ?? "Sent.") {
            if let outcome {
                ForEach(outcome.lines, id: \.self) { Text($0).multilineTextAlignment(.center).padding(.horizontal, 32) }
            }
            if let assignee = receipt.assignee {
                Text(receipt.assigned == true ? "Assigned to @\(assignee)." : "GitHub didn't assign @\(assignee).")
                    .font(.subheadline)
                    .foregroundStyle(.secondary)
            }
            if receipt.isInbox {
                if outcome == nil {
                    Text(inboxText)
                        .font(.body)
                        .multilineTextAlignment(.center)
                        .fixedSize(horizontal: false, vertical: true)
                        .padding(.horizontal, 32)
                }
            } else if let url = receipt.issue.flatMap(URL.init(string:)) {
                Link(destination: url) {
                    Label(receipt.isLocal ? "Review #\(receipt.number) (local)" : "Issue #\(receipt.number)", systemImage: "arrow.up.right.square")
                }
                .font(.body.weight(.medium))
            }
            if let title = receipt.title {
                Text(title)
                    .font(.footnote)
                    .foregroundStyle(.secondary)
                    .multilineTextAlignment(.center)
                    .padding(.horizontal, 32)
            }
        }
    }

    /// What happened at each place, when a local agent was one of them.
    var outcome: ReportOutcome? { model.options?.outcome }

    /// A report sent to one adapter, such as Slack, never becomes an issue by itself.
    var inboxText: String {
        if let adapter = model.sentAdapter, adapter != "inbox" { return "Report \(receipt.number), for \(ReportDestination.adapterName(adapter))." }
        return RevisionCopy.inboxSent(number: receipt.number, signedIn: model.signedIn)
    }
}

/// The last step: a check mark, what happened, and Done.
struct RevisionFinishedView<Detail: View>: View {
    let model: RevisionSheetModel
    let title: String
    @ViewBuilder let detail: Detail

    var body: some View {
        VStack(spacing: 16) {
            Spacer()
            Image(systemName: "checkmark")
                .font(.system(size: 28, weight: .bold))
                .foregroundStyle(Color.revisionOnAccent)
                .frame(width: 60, height: 60)
                .background(Circle().fill(Color.revisionAccent))
                .overlay(Circle().strokeBorder(Color.revisionOnAccent, lineWidth: 2))
            Text(title)
                .font(.title.weight(.semibold))
            detail
            Spacer()
            Button {
                model.close()
            } label: {
                Text("Done").font(.body.weight(.semibold)).foregroundStyle(Color.revisionOnAccent).frame(maxWidth: .infinity).padding(.vertical, 6)
            }
            .buttonStyle(.borderedProminent)
            .buttonBorderShape(.capsule)
            .tint(.revisionAccent)
            .overlay(Capsule().strokeBorder(Color.revisionOnAccent, lineWidth: 1.5).allowsHitTesting(false))
            .padding(.horizontal, 24)
            .padding(.bottom, 12)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .background(Color.revisionGroupedBackground.ignoresSafeArea())
    }
}
#endif
