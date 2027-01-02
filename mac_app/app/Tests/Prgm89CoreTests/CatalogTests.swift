import Foundation
import Prgm89Core
import XCTest

final class CatalogTests: XCTestCase {
  func testMimeTypesCoverAllBundledExtensions() {
    XCTAssertEqual(mimeType(for: "html"), "text/html; charset=utf-8")
    XCTAssertEqual(mimeType(for: "HTM"), "text/html; charset=utf-8")
    XCTAssertEqual(mimeType(for: "js"), "text/javascript; charset=utf-8")
    XCTAssertEqual(mimeType(for: "mjs"), "text/javascript; charset=utf-8")
    XCTAssertEqual(mimeType(for: "css"), "text/css; charset=utf-8")
    XCTAssertEqual(mimeType(for: "json"), "application/json; charset=utf-8")
    XCTAssertEqual(mimeType(for: "svg"), "image/svg+xml")
    XCTAssertEqual(mimeType(for: "png"), "image/png")
    XCTAssertEqual(mimeType(for: "89g"), "application/octet-stream")
  }

  func testSafeFilenameRejectsTraversal() {
    XCTAssertTrue(isSafeFilename("ti89.skn"))
    XCTAssertFalse(isSafeFilename(""))
    XCTAssertFalse(isSafeFilename("."))
    XCTAssertFalse(isSafeFilename(".."))
    XCTAssertFalse(isSafeFilename("../secret"))
    XCTAssertFalse(isSafeFilename("a\\b"))
    XCTAssertFalse(isSafeFilename("bad\0name"))
  }

  func testSafeRelativePathAllowsNestedAndRejectsTraversal() {
    XCTAssertTrue(isSafeRelativePath("ti89.skn"))
    XCTAssertTrue(isSafeRelativePath("pack/sub/game.89g"))
    XCTAssertFalse(isSafeRelativePath(""))
    XCTAssertFalse(isSafeRelativePath("/etc/passwd"))
    XCTAssertFalse(isSafeRelativePath("pack/"))
    XCTAssertFalse(isSafeRelativePath("a//b.89g"))
    XCTAssertFalse(isSafeRelativePath("./a.89g"))
    XCTAssertFalse(isSafeRelativePath("a/../b.89g"))
    XCTAssertFalse(isSafeRelativePath("a\\b.89g"))
  }

  func testResolveUserFileAllowsNestedAndRejectsSymlinkEscape() throws {
    let tmp = FileManager.default.temporaryDirectory.appendingPathComponent(
      "prgm89_user_resolve_\(UUID().uuidString)", isDirectory: true)
    let gamesDir = tmp.appendingPathComponent("games", isDirectory: true)
    let nestedDir = gamesDir.appendingPathComponent("rpg", isDirectory: true)
    let outsideFile = tmp.appendingPathComponent("secret.89g")
    try FileManager.default.createDirectory(at: nestedDir, withIntermediateDirectories: true)
    defer { try? FileManager.default.removeItem(at: tmp) }

    let validFile = nestedDir.appendingPathComponent("quest.89g")
    try Data("g".utf8).write(to: validFile)
    try Data("s".utf8).write(to: outsideFile)
    let escapeLink = gamesDir.appendingPathComponent("escape.89g")
    try FileManager.default.createSymbolicLink(at: escapeLink, withDestinationURL: outsideFile)

    let resolved = resolveUserFile(baseDir: gamesDir, relativePath: "rpg/quest.89g")
    XCTAssertEqual(resolved?.lastPathComponent, "quest.89g")

    XCTAssertNil(resolveUserFile(baseDir: gamesDir, relativePath: "../secret.89g"))
    XCTAssertNil(resolveUserFile(baseDir: gamesDir, relativePath: "escape.89g"))
    XCTAssertNil(resolveUserFile(baseDir: gamesDir, relativePath: "rpg"))
    XCTAssertNil(resolveUserFile(baseDir: gamesDir, relativePath: "missing.89g"))

    let fsRoot = URL(fileURLWithPath: "/", isDirectory: true)
    XCTAssertNil(resolveUserFile(baseDir: fsRoot, relativePath: "nonexistent_ti89_file"))
  }

  func testResolveBundledFileAllowsChildrenAndRejectsEscape() throws {
    let tmp = FileManager.default.temporaryDirectory.appendingPathComponent(
      "prgm89_bundled_resolve_\(UUID().uuidString)", isDirectory: true)
    let webRoot = tmp.appendingPathComponent("web", isDirectory: true)
    let srcDir = webRoot.appendingPathComponent("src", isDirectory: true)
    let outsideFile = tmp.appendingPathComponent("secret.js")
    try FileManager.default.createDirectory(at: srcDir, withIntermediateDirectories: true)
    defer { try? FileManager.default.removeItem(at: tmp) }

    let validFile = srcDir.appendingPathComponent("index.js")
    try Data("export {};\n".utf8).write(to: validFile)
    try Data("secret".utf8).write(to: outsideFile)
    let escapeLink = webRoot.appendingPathComponent("escape.js")
    try FileManager.default.createSymbolicLink(at: escapeLink, withDestinationURL: outsideFile)

    let valid = resolveBundledFile(webRoot: webRoot, relativePath: "src/index.js")
    XCTAssertEqual(valid?.lastPathComponent, "index.js")

    XCTAssertNil(resolveBundledFile(webRoot: webRoot, relativePath: "../secret.js"))
    XCTAssertNil(resolveBundledFile(webRoot: webRoot, relativePath: "escape.js"))
    XCTAssertNil(resolveBundledFile(webRoot: webRoot, relativePath: "src"))
    XCTAssertNil(resolveBundledFile(webRoot: webRoot, relativePath: "missing.js"))
  }

  func testBuildUserCatalogPrioritizesClassicTitaniumOverUltraSharp() throws {
    let tmp = FileManager.default.temporaryDirectory.appendingPathComponent(
      "prgm89_core_classic_\(UUID().uuidString)", isDirectory: true)
    let skinsDir = tmp.appendingPathComponent("skins", isDirectory: true)
    let gamesDir = tmp.appendingPathComponent("games", isDirectory: true)
    try FileManager.default.createDirectory(at: skinsDir, withIntermediateDirectories: true)
    try FileManager.default.createDirectory(at: gamesDir, withIntermediateDirectories: true)
    defer { try? FileManager.default.removeItem(at: tmp) }

    try Data("u".utf8).write(
      to: skinsDir.appendingPathComponent("TI89 Titanium Ultra Sharp.skn"))
    try Data("c".utf8).write(
      to: skinsDir.appendingPathComponent("TI89ClassicTitanium.skn"))
    try Data("k".utf8).write(
      to: skinsDir.appendingPathComponent("TI89ClassicTitaniumCompact.skn"))

    let catalog = buildUserCatalog(skinsDir: skinsDir, gamesDir: gamesDir)
    XCTAssertEqual(
      catalog.defaultSkinUrl,
      "prgm89://app/user-skins/TI89ClassicTitanium.skn"
    )
  }

  func testBuildUserCatalogPrioritizesUltraSharpAndEncodesJSON() throws {
    let tmp = FileManager.default.temporaryDirectory.appendingPathComponent(
      "prgm89_core_test_\(UUID().uuidString)", isDirectory: true)
    let skinsDir = tmp.appendingPathComponent("skins", isDirectory: true)
    let gamesDir = tmp.appendingPathComponent("games", isDirectory: true)
    try FileManager.default.createDirectory(at: skinsDir, withIntermediateDirectories: true)
    try FileManager.default.createDirectory(at: gamesDir, withIntermediateDirectories: true)
    defer { try? FileManager.default.removeItem(at: tmp) }

    try Data("a".utf8).write(to: skinsDir.appendingPathComponent("Classic.skn"))
    try Data("k".utf8).write(
      to: skinsDir.appendingPathComponent("TI89ClassicTitaniumCompact.skn"))
    try Data("b".utf8).write(to: skinsDir.appendingPathComponent("TI-89 Ultra Sharp.skn"))
    try Data("x".utf8).write(to: skinsDir.appendingPathComponent("readme.txt"))
    try Data("g1".utf8).write(to: gamesDir.appendingPathComponent("zeta.89g"))
    try Data("g2".utf8).write(to: gamesDir.appendingPathComponent("alpha.89p"))

    let catalog = buildUserCatalog(skinsDir: skinsDir, gamesDir: gamesDir)
    XCTAssertEqual(
      catalog.skins.map(\.name),
      ["Classic", "TI-89 Ultra Sharp", "TI89ClassicTitaniumCompact"]
    )
    XCTAssertEqual(catalog.games.map(\.name), ["alpha.89p", "zeta.89g"])
    XCTAssertEqual(catalog.defaultSkinUrl, "prgm89://app/user-skins/TI-89%20Ultra%20Sharp.skn")
    XCTAssertEqual(catalog.defaultGameUrl, "prgm89://app/user-games/alpha.89p")

    let encoded = try encodeUserCatalog(catalog)
    let decoded = try JSONDecoder().decode(UserCatalog.self, from: encoded)
    XCTAssertEqual(decoded, catalog)
  }

  func testBuildUserCatalogFallbackToFirstSkinAndMissingDirs() throws {
    let tmp = FileManager.default.temporaryDirectory.appendingPathComponent(
      "prgm89_core_fallback_\(UUID().uuidString)", isDirectory: true)
    let skinsDir = tmp.appendingPathComponent("skins", isDirectory: true)
    try FileManager.default.createDirectory(at: skinsDir, withIntermediateDirectories: true)
    defer { try? FileManager.default.removeItem(at: tmp) }

    try Data("a".utf8).write(to: skinsDir.appendingPathComponent("Default.skn"))
    let missingGames = tmp.appendingPathComponent("missing", isDirectory: true)
    let catalog = buildUserCatalog(skinsDir: skinsDir, gamesDir: missingGames)
    XCTAssertEqual(catalog.defaultSkinUrl, "prgm89://app/user-skins/Default.skn")
    XCTAssertNil(catalog.defaultGameUrl)

    let empty = buildUserCatalog(skinsDir: missingGames, gamesDir: missingGames)
    XCTAssertNil(empty.defaultSkinUrl)
    XCTAssertNil(empty.defaultGameUrl)
  }

  func testBuildUserCatalogRecursesSubfoldersAndSkipsDirectories() throws {
    let tmp = FileManager.default.temporaryDirectory.appendingPathComponent(
      "prgm89_core_nested_\(UUID().uuidString)", isDirectory: true)
    let skinsDir = tmp.appendingPathComponent("skins", isDirectory: true)
    let skinSub = skinsDir.appendingPathComponent("Retro Pack", isDirectory: true)
    let gamesDir = tmp.appendingPathComponent("games", isDirectory: true)
    let gameSub = gamesDir.appendingPathComponent("Action Games", isDirectory: true)
    let fakeGameDir = gamesDir.appendingPathComponent("not_a_file.89g", isDirectory: true)
    let fakeSkinDir = skinsDir.appendingPathComponent("not_a_skin.skn", isDirectory: true)
    for dir in [skinSub, gameSub, fakeGameDir, fakeSkinDir] {
      try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
    }
    defer { try? FileManager.default.removeItem(at: tmp) }

    try Data("s".utf8).write(to: skinSub.appendingPathComponent("Dark Mode.skn"))
    try Data("g".utf8).write(to: gameSub.appendingPathComponent("Space Quest.89g"))
    let outsideGame = tmp.appendingPathComponent("outside.89g")
    try Data("x".utf8).write(to: outsideGame)
    try FileManager.default.createSymbolicLink(
      at: gamesDir.appendingPathComponent("escape.89g"),
      withDestinationURL: outsideGame
    )

    let catalog = buildUserCatalog(skinsDir: skinsDir, gamesDir: gamesDir)
    let expectedSkin = CatalogItem(
      name: "Retro Pack/Dark Mode",
      url: "prgm89://app/user-skins/Retro%20Pack/Dark%20Mode.skn"
    )
    let expectedGame = CatalogItem(
      name: "Action Games/Space Quest.89g",
      url: "prgm89://app/user-games/Action%20Games/Space%20Quest.89g"
    )
    XCTAssertEqual(catalog.skins, [expectedSkin])
    XCTAssertEqual(catalog.games, [expectedGame])
  }
}
