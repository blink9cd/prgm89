// swift-tools-version: 6.0
// Prgm89 macOS Dock app: a 100% region-tested core (catalog, MIME, path safety)
// and a thin AppKit + WKWebView executable target.
import PackageDescription

let package = Package(
  name: "Prgm89App",
  platforms: [.macOS(.v14)],
  products: [
    .executable(name: "Prgm89", targets: ["Prgm89App"])
  ],
  targets: [
    .target(name: "Prgm89Core"),
    .executableTarget(
      name: "Prgm89App",
      dependencies: ["Prgm89Core"]
    ),
    .testTarget(
      name: "Prgm89CoreTests",
      dependencies: ["Prgm89Core"]
    ),
  ]
)
