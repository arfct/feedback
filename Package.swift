// swift-tools-version: 6.0
import PackageDescription

// FeedbackKit, the feedback sheet for iOS and macOS, for apps that depend on this repo by git URL:
//   .package(url: "https://github.com/arfct/feedback", branch: "main")
// SwiftPM only reads a Package.swift at a repository's root, so this one points at
// the sources in apple/FeedbackKit, which keeps its own Package.swift for working there.
// Keep the two in step.
let package = Package(
    name: "FeedbackKit",
    platforms: [.iOS("26.0"), .macOS("26.0")],
    products: [
        .library(name: "FeedbackKit", targets: ["FeedbackKit"]),
    ],
    targets: [
        .target(name: "FeedbackKit", path: "apple/FeedbackKit/Sources/FeedbackKit"),
        // The tests read ../fixtures relative to their own file, so they find the
        // repo's fixtures/ from either package.
        .testTarget(name: "FeedbackKitTests", dependencies: ["FeedbackKit"], path: "apple/FeedbackKit/Tests/FeedbackKitTests"),
    ]
)
