// swift-tools-version: 6.0
import PackageDescription

// Foundation-only helpers, testable on macOS or Linux with `swift test`.
// The diagnostics report is compiled here with FLH_SHARE_DIAGNOSTICS defined so
// its tests run; in the app it exists only in Debug with the local switch on.
let diagnostics: [SwiftSetting] = [.define("FLH_SHARE_DIAGNOSTICS")]

let package = Package(
    name: "ShareExtensionCore",
    platforms: [.macOS(.v13)],
    products: [.library(name: "ShareExtensionCore", targets: ["ShareExtensionCore"])],
    targets: [
        .target(
            name: "ShareExtensionCore",
            path: ".",
            exclude: [
                "Info.plist", "Package.swift", "ShareViewController.swift", "Tests",
                "Diagnostics/ShareDiagnosticsViewController.swift", "Diagnostics/Info-Diagnostics.plist",
                "Diagnostics/ShareDiagnostics.xcconfig",
            ],
            sources: ["ShareURL.swift", "Diagnostics/ShareDiagnosticsReport.swift"],
            swiftSettings: diagnostics
        ),
        .testTarget(name: "ShareExtensionCoreTests", dependencies: ["ShareExtensionCore"], path: "Tests", swiftSettings: diagnostics),
    ]
)
