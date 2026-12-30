import Foundation
import Prgm89Core
import XCTest

final class LibrarySaveTests: XCTestCase {
  func testSanitizeLibraryFilename() {
    XCTAssertEqual(
      sanitizeLibraryFilename("Demo Game.89p", kind: .game),
      .success("Demo Game.89p")
    )
    XCTAssertEqual(
      sanitizeLibraryFilename("bad:name?.89g", kind: .game),
      .success("bad_name_.89g")
    )
    XCTAssertEqual(
      sanitizeLibraryFilename("TI89.SKN", kind: .skin),
      .success("TI89.skn")
    )
    XCTAssertEqual(
      sanitizeLibraryFilename("../evil.89p", kind: .game),
      .failure(.invalidFilename)
    )
    XCTAssertEqual(
      sanitizeLibraryFilename("a..b.89p", kind: .game),
      .failure(.invalidFilename)
    )
    XCTAssertEqual(
      sanitizeLibraryFilename("a\0b.89p", kind: .game),
      .failure(.invalidFilename)
    )
    XCTAssertEqual(
      sanitizeLibraryFilename(".hidden.89p", kind: .game),
      .failure(.invalidFilename)
    )
    XCTAssertEqual(
      sanitizeLibraryFilename("   .89p", kind: .game),
      .failure(.invalidFilename)
    )
    XCTAssertEqual(
      sanitizeLibraryFilename("readme.txt", kind: .game),
      .failure(.disallowedExtension)
    )
    XCTAssertEqual(
      sanitizeLibraryFilename("game.89p", kind: .skin),
      .failure(.disallowedExtension)
    )
  }

  func testSaveLibraryAssetWritesFiles() throws {
    let tmp = FileManager.default.temporaryDirectory.appendingPathComponent(
      "prgm89_save_lib_\(UUID().uuidString)", isDirectory: true)
    try FileManager.default.createDirectory(at: tmp, withIntermediateDirectories: true)
    defer { try? FileManager.default.removeItem(at: tmp) }

    let savedGame = try saveLibraryAsset(
      supportRoot: tmp,
      kind: .game,
      rawName: "quest.89g",
      data: Data("game-bytes".utf8)
    )
    XCTAssertEqual(savedGame.lastPathComponent, "quest.89g")
    XCTAssertEqual(try Data(contentsOf: savedGame), Data("game-bytes".utf8))

    let savedSkin = try saveLibraryAsset(
      supportRoot: tmp,
      kind: .skin,
      rawName: "Classic.skn",
      data: Data("skin-bytes".utf8)
    )
    XCTAssertEqual(savedSkin.lastPathComponent, "Classic.skn")
  }

  func testSaveLibraryAssetRejectsInvalidInputs() throws {
    let tmp = FileManager.default.temporaryDirectory.appendingPathComponent(
      "prgm89_save_lib_err_\(UUID().uuidString)", isDirectory: true)
    try FileManager.default.createDirectory(at: tmp, withIntermediateDirectories: true)
    defer { try? FileManager.default.removeItem(at: tmp) }

    XCTAssertThrowsError(
      try saveLibraryAsset(supportRoot: tmp, kind: .game, rawName: "a.89p", data: Data())
    ) { err in
      XCTAssertEqual(err as? SaveToLibraryError, .emptyPayload)
    }
    XCTAssertThrowsError(
      try saveLibraryAsset(
        supportRoot: tmp,
        kind: .game,
        rawName: "huge.89g",
        data: Data(repeating: 1, count: AppConfig.maxArchiveBytes + 1)
      )
    ) { err in
      XCTAssertEqual(err as? SaveToLibraryError, .fileTooLarge(limit: AppConfig.maxArchiveBytes))
    }
    XCTAssertThrowsError(
      try saveLibraryAsset(
        supportRoot: tmp,
        kind: .skin,
        rawName: "huge.skn",
        data: Data(repeating: 1, count: AppConfig.maxSkinBytes + 1)
      )
    ) { err in
      XCTAssertEqual(err as? SaveToLibraryError, .fileTooLarge(limit: AppConfig.maxSkinBytes))
    }

    let outside = tmp.appendingPathComponent("outside.89g")
    try Data("x".utf8).write(to: outside)
    let gamesDir = tmp.appendingPathComponent("games", isDirectory: true)
    try FileManager.default.createDirectory(at: gamesDir, withIntermediateDirectories: true)
    try FileManager.default.createSymbolicLink(
      at: gamesDir.appendingPathComponent("link.89g"),
      withDestinationURL: outside
    )
    XCTAssertThrowsError(
      try saveLibraryAsset(
        supportRoot: tmp,
        kind: .game,
        rawName: "link.89g",
        data: Data("overwrite".utf8)
      )
    ) { err in
      XCTAssertEqual(err as? SaveToLibraryError, .pathEscape)
    }
  }
}
