// swift-tools-version: 5.9
import PackageDescription

let package = Package(
    name: "FrangeKit",
    platforms: [.iOS(.v17), .macOS(.v14)],
    products: [.library(name: "FrangeKit", targets: ["FrangeKit"])],
    targets: [
        .target(name: "FrangeKit"),
        .testTarget(
            name: "FrangeKitTests",
            dependencies: ["FrangeKit"],
            resources: [.process("Resources")]
        ),
    ]
)
