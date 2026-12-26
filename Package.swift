// swift-tools-version: 6.0
import PackageDescription

// Revision, the feedback sheet for iOS and macOS, for apps that depend on this repo by git URL:
//   .package(url: "https://github.com/arfct/revision", branch: "main")
// SwiftPM only reads a Package.swift at a repository's root, so this one points at
// the sources in apple/Revision, which keeps its own Package.swift for working there.
// Keep the two in step.
let package = Package(
    name: "Revision",
    platforms: [.iOS("26.0"), .macOS("26.0")],
    products: [
        .library(name: "Revision", targets: ["Revision"]),
    ],
    targets: [
        .target(name: "Revision", path: "apple/Revision/Sources/Revision"),
        // The tests read ../fixtures relative to their own file, so they find the
        // repo's fixtures/ from either package.
        .testTarget(name: "RevisionTests", dependencies: ["Revision"], path: "apple/Revision/Tests/RevisionTests"),
    ]
)
