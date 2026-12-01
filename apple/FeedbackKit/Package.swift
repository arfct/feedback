// swift-tools-version: 6.0
import PackageDescription

// The feedback sheet for iOS and macOS apps: capture of the app's own window,
// the sheet (comments, regions and drawing), the relay client and device-flow
// sign-in. The relay rules, multipart encoding and image flattening are plain
// Foundation/CoreGraphics, so `swift test` runs them on the Mac. The sheet is
// SwiftUI on both; capture and presentation are UIKit on iOS and AppKit on macOS.
let package = Package(
    name: "FeedbackKit",
    platforms: [.iOS("26.0"), .macOS("26.0")],
    products: [
        .library(name: "FeedbackKit", targets: ["FeedbackKit"]),
    ],
    targets: [
        .target(name: "FeedbackKit"),
        .testTarget(name: "FeedbackKitTests", dependencies: ["FeedbackKit"]),
    ]
)
