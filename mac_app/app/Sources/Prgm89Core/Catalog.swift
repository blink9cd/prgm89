import Foundation

/// Shared constants for the Prgm89 URL scheme and desktop window.
public enum AppConfig {
  public static let scheme = "prgm89"
  public static let host = "app"
  public static let appName = "PRGM-89"
  public static let supportFolder = "Prgm89"
  public static let windowAutosave = "Prgm89MainWindow"
  public static let startURLString = "prgm89://app/mac_app/app_page.html"
  public static let maxArchiveBytes = 512 * 1024
  public static let maxSkinBytes = 4 * 1024 * 1024
}

/// One entry in the dynamically served `user-catalog.json` response.
public struct CatalogItem: Codable, Equatable, Sendable {
  public let name: String
  public let url: String

  public init(name: String, url: String) {
    self.name = name
    self.url = url
  }
}

/// JSON payload returned by `prgm89://app/user-catalog.json`.
public struct UserCatalog: Codable, Equatable, Sendable {
  public let games: [CatalogItem]
  public let skins: [CatalogItem]
  public let defaultSkinUrl: String?
  public let defaultGameUrl: String?

  public init(
    games: [CatalogItem],
    skins: [CatalogItem],
    defaultSkinUrl: String?,
    defaultGameUrl: String?
  ) {
    self.games = games
    self.skins = skins
    self.defaultSkinUrl = defaultSkinUrl
    self.defaultGameUrl = defaultGameUrl
  }
}

/// Return the HTTP Content-Type header value for a bundled web file extension.
public func mimeType(for pathExtension: String) -> String {
  switch pathExtension.lowercased() {
  case "html", "htm": return "text/html; charset=utf-8"
  case "js", "mjs": return "text/javascript; charset=utf-8"
  case "css": return "text/css; charset=utf-8"
  case "json": return "application/json; charset=utf-8"
  case "svg": return "image/svg+xml"
  case "png": return "image/png"
  default: return "application/octet-stream"
  }
}

/// Validate that a requested user asset filename is a single safe path component.
public func isSafeFilename(_ name: String) -> Bool {
  guard !name.isEmpty, name != ".", name != ".." else { return false }
  return !name.contains("/") && !name.contains("\\") && !name.contains("\0")
}

/// Validate that a relative user asset path contains only safe path segments.
public func isSafeRelativePath(_ path: String) -> Bool {
  guard !path.isEmpty, !path.hasPrefix("/"), !path.hasSuffix("/"), !path.contains("\\") else {
    return false
  }
  return path.split(separator: "/", omittingEmptySubsequences: false).allSatisfy { segment in
    isSafeFilename(String(segment))
  }
}

/// Resolve a bundled regular file under ``webRoot``, rejecting traversal and symlink escapes.
public func resolveBundledFile(webRoot: URL, relativePath: String) -> URL? {
  guard isSafeRelativePath(relativePath) else { return nil }
  let resolvedRoot = webRoot.resolvingSymlinksInPath().standardizedFileURL
  let candidate = resolvedRoot.appendingPathComponent(relativePath, isDirectory: false)
  let resolvedTarget = candidate.resolvingSymlinksInPath().standardizedFileURL
  guard resolvedTarget.path.hasPrefix(directoryPrefix(resolvedRoot)) else { return nil }
  guard (try? resolvedTarget.resourceValues(forKeys: [.isRegularFileKey]).isRegularFile) == true
  else {
    return nil
  }
  return resolvedTarget
}

/// Resolve a nested regular file under ``baseDir``, rejecting traversal and symlink escapes.
public func resolveUserFile(baseDir: URL, relativePath: String) -> URL? {
  guard isSafeRelativePath(relativePath) else { return nil }
  let resolvedBase = baseDir.resolvingSymlinksInPath().standardizedFileURL
  let candidate = resolvedBase.appendingPathComponent(relativePath, isDirectory: false)
  let resolvedTarget = candidate.resolvingSymlinksInPath().standardizedFileURL
  guard resolvedTarget.path.hasPrefix(directoryPrefix(resolvedBase)) else { return nil }
  guard (try? resolvedTarget.resourceValues(forKeys: [.isRegularFileKey]).isRegularFile) == true
  else {
    return nil
  }
  return resolvedTarget
}

/// Build a ``UserCatalog`` by recursively enumerating ``skinsDir`` and ``gamesDir``.
public func buildUserCatalog(skinsDir: URL, gamesDir: URL) -> UserCatalog {
  let skinPaths = listMatchingFiles(in: skinsDir, extensions: ["skn"])
  let gamePaths = listMatchingFiles(in: gamesDir, extensions: ["89g", "89p"])

  let skins = skinPaths.map { relPath in
    CatalogItem(
      name: (relPath as NSString).deletingPathExtension,
      url: makeAssetURL(prefix: "user-skins", relativePath: relPath)
    )
  }
  let games = gamePaths.map { relPath in
    CatalogItem(
      name: relPath,
      url: makeAssetURL(prefix: "user-games", relativePath: relPath)
    )
  }

  let preferredSkin =
    skins.first {
      $0.name.localizedCaseInsensitiveContains("classictitanium")
        && !$0.name.localizedCaseInsensitiveContains("compact")
    }
    ?? skins.first { $0.name.localizedCaseInsensitiveContains("ultra sharp") }
  return UserCatalog(
    games: games,
    skins: skins,
    defaultSkinUrl: (preferredSkin ?? skins.first)?.url,
    defaultGameUrl: games.first?.url
  )
}

/// Asset category accepted by the native Drop-to-Library handler.
public enum LibraryAssetKind: String, Sendable {
  case game
  case skin
}

/// Validation and safety errors thrown when saving a user asset into the Library.
public enum SaveToLibraryError: Error, Equatable, Sendable {
  case invalidFilename
  case disallowedExtension
  case emptyPayload
  case fileTooLarge(limit: Int)
  case pathEscape
}

/// Validate and sanitize a single library filename against traversal and extension rules.
public func sanitizeLibraryFilename(
  _ rawName: String,
  kind: LibraryAssetKind
) -> Result<String, SaveToLibraryError> {
  let trimmed = rawName.trimmingCharacters(in: .whitespacesAndNewlines)
  guard
    isSafeFilename(trimmed),
    !trimmed.contains("\0"),
    !trimmed.contains(".."),
    !trimmed.hasPrefix(".")
  else {
    return .failure(.invalidFilename)
  }
  let nsName = trimmed as NSString
  let ext = nsName.pathExtension.lowercased()
  let allowed: Set<String> = kind == .skin ? ["skn"] : ["89g", "89p"]
  guard allowed.contains(ext) else {
    return .failure(.disallowedExtension)
  }
  let rawStem = nsName.deletingPathExtension
  var stem = ""
  for scalar in rawStem.unicodeScalars {
    let val = scalar.value
    let isSafe =
      (val >= 0x30 && val <= 0x39)
      || (val >= 0x41 && val <= 0x5A)
      || (val >= 0x61 && val <= 0x7A)
      || val == 0x20 || val == 0x2D || val == 0x2E || val == 0x5F
    stem.append(isSafe ? Character(scalar) : "_")
  }
  let cleanStem = stem.trimmingCharacters(in: CharacterSet(charactersIn: ". "))
  return .success("\(cleanStem).\(ext)")
}

/// Persist a validated game or skin asset into `<supportRoot>/{games,skins}/`.
public func saveLibraryAsset(
  supportRoot: URL,
  kind: LibraryAssetKind,
  rawName: String,
  data: Data
) throws -> URL {
  guard !data.isEmpty else {
    throw SaveToLibraryError.emptyPayload
  }
  let limit = kind == .skin ? AppConfig.maxSkinBytes : AppConfig.maxArchiveBytes
  guard data.count <= limit else {
    throw SaveToLibraryError.fileTooLarge(limit: limit)
  }
  let safeName = try sanitizeLibraryFilename(rawName, kind: kind).get()
  let subfolder = kind == .skin ? "skins" : "games"
  let targetDir = supportRoot.appendingPathComponent(subfolder, isDirectory: true)
  try FileManager.default.createDirectory(at: targetDir, withIntermediateDirectories: true)
  let resolvedDir = targetDir.resolvingSymlinksInPath().standardizedFileURL
  let candidate = resolvedDir.appendingPathComponent(safeName, isDirectory: false)
  let resolvedDest = candidate.resolvingSymlinksInPath().standardizedFileURL
  guard resolvedDest.path.hasPrefix(directoryPrefix(resolvedDir)) else {
    throw SaveToLibraryError.pathEscape
  }
  try data.write(to: resolvedDest, options: .atomic)
  return resolvedDest
}

/// Encode ``catalog`` as UTF-8 JSON bytes.
public func encodeUserCatalog(_ catalog: UserCatalog) throws -> Data {
  let encoder = JSONEncoder()
  encoder.outputFormatting = [.sortedKeys]
  return try encoder.encode(catalog)
}

private func directoryPrefix(_ url: URL) -> String {
  url.path.hasSuffix("/") ? url.path : url.path + "/"
}

private func percentEncodePathSegment(_ segment: String) -> String {
  var result = ""
  for byte in segment.utf8 {
    let isUnreserved =
      (byte >= 0x30 && byte <= 0x39)
      || (byte >= 0x41 && byte <= 0x5A)
      || (byte >= 0x61 && byte <= 0x7A)
      || byte == 0x2D || byte == 0x2E || byte == 0x5F || byte == 0x7E
    if isUnreserved {
      result.append(Character(UnicodeScalar(byte)))
    } else {
      result.append(String(format: "%%%02X", byte))
    }
  }
  return result
}

private func makeAssetURL(prefix: String, relativePath: String) -> String {
  let encoded =
    relativePath
    .split(separator: "/")
    .map { percentEncodePathSegment(String($0)) }
    .joined(separator: "/")
  return "\(AppConfig.scheme)://\(AppConfig.host)/\(prefix)/\(encoded)"
}

private func listMatchingFiles(in directory: URL, extensions: Set<String>) -> [String] {
  let root = directory.resolvingSymlinksInPath().standardizedFileURL
  let rootPrefix = directoryPrefix(root)
  var isDir: ObjCBool = false
  guard
    FileManager.default.fileExists(atPath: root.path, isDirectory: &isDir),
    isDir.boolValue,
    let enumerator = FileManager.default.enumerator(
      at: root,
      includingPropertiesForKeys: [.isRegularFileKey],
      options: [.skipsHiddenFiles]
    )
  else {
    return []
  }
  var matches: [String] = []
  for case let fileURL as URL in enumerator {
    guard
      (try? fileURL.resourceValues(forKeys: [.isRegularFileKey]).isRegularFile) == true,
      extensions.contains(fileURL.pathExtension.lowercased())
    else {
      continue
    }
    let resolvedPath = fileURL.resolvingSymlinksInPath().standardizedFileURL.path
    if resolvedPath.hasPrefix(rootPrefix) {
      matches.append(String(resolvedPath.dropFirst(rootPrefix.count)))
    }
  }
  return matches.sorted {
    $0.localizedCaseInsensitiveCompare($1) == .orderedAscending
  }
}
