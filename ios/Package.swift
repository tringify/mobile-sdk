// swift-tools-version:5.9
import PackageDescription

let package = Package(
    name: "TringifyMobile",
    platforms: [.iOS(.v15), .macOS(.v12)],
    products: [
        .library(name: "TringifyMobile", targets: ["TringifyMobile"]),
        .library(name: "TringifyCheckoutKit", targets: ["TringifyCheckoutKit"]),
    ],
    targets: [
        .target(name: "TringifyMobile", path: "Sources/TringifyMobile"),
        .target(name: "TringifyCheckoutKit", path: "Sources/TringifyCheckoutKit"),
    ]
)
