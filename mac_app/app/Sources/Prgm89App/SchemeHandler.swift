import Foundation
import Prgm89Core
import WebKit

func appSupportRoot() -> URL {
  if let envDir = ProcessInfo.processInfo.environment["PRGM89_SUPPORT_DIR"]?
    .trimmingCharacters(in: .whitespacesAndNewlines),
    !envDir.isEmpty
  {
    return URL(fileURLWithPath: envDir, isDirectory: true)
  }
  if let plistDir = (Bundle.main.object(forInfoDictionaryKey: "Prgm89SupportDir") as? String)?
    .trimmingCharacters(in: .whitespacesAndNewlines),
    !plistDir.isEmpty
  {
    return URL(fileURLWithPath: plistDir, isDirectory: true)
  }
  let base =
    FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask).first
    ?? FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent(
      "Library/Application Support", isDirectory: true)
  return base.appendingPathComponent(AppConfig.supportFolder, isDirectory: true)
}

func ensureSupportFolders() {
  let root = appSupportRoot()
  for sub in ["skins", "games"] {
    let dir = root.appendingPathComponent(sub, isDirectory: true)
    try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
  }
}

final class Prgm89SchemeHandler: NSObject, WKURLSchemeHandler {
  private let webRoot: URL

  init(webRoot: URL) {
    self.webRoot = webRoot.standardizedFileURL
    super.init()
  }

  func webView(_ webView: WKWebView, start urlSchemeTask: WKURLSchemeTask) {
    guard let url = urlSchemeTask.request.url, url.host == AppConfig.host else {
      finish(task: urlSchemeTask, status: 404, mime: "text/plain", data: Data("Not Found".utf8))
      return
    }
    let relPath = url.path.trimmingCharacters(in: CharacterSet(charactersIn: "/"))
    if relPath == "user-catalog.json" {
      let root = appSupportRoot()
      let catalog = buildUserCatalog(
        skinsDir: root.appendingPathComponent("skins", isDirectory: true),
        gamesDir: root.appendingPathComponent("games", isDirectory: true)
      )
      finish(
        task: urlSchemeTask,
        status: 200,
        mime: "application/json; charset=utf-8",
        data: (try? encodeUserCatalog(catalog)) ?? Data("{}".utf8)
      )
      return
    }
    if relPath.hasPrefix("user-skins/") {
      let name = String(relPath.dropFirst("user-skins/".count))
      serveUserFile(task: urlSchemeTask, subfolder: "skins", relativePath: name)
      return
    }
    if relPath.hasPrefix("user-games/") {
      let name = String(relPath.dropFirst("user-games/".count))
      serveUserFile(task: urlSchemeTask, subfolder: "games", relativePath: name)
      return
    }
    let bundledPath = relPath.isEmpty ? "mac_app/app_page.html" : relPath
    serveBundledFile(task: urlSchemeTask, relativePath: bundledPath)
  }

  func webView(_ webView: WKWebView, stop urlSchemeTask: WKURLSchemeTask) {
    // Synchronous responses finish immediately; no in-flight work to cancel.
  }

  private func serveUserFile(task: WKURLSchemeTask, subfolder: String, relativePath: String) {
    guard isSafeRelativePath(relativePath) else {
      finish(task: task, status: 403, mime: "text/plain", data: Data("Forbidden".utf8))
      return
    }
    let baseDir = appSupportRoot().appendingPathComponent(subfolder, isDirectory: true)
    guard let fileURL = resolveUserFile(baseDir: baseDir, relativePath: relativePath) else {
      finish(task: task, status: 404, mime: "text/plain", data: Data("Not Found".utf8))
      return
    }
    let maxBytes = subfolder == "skins" ? AppConfig.maxSkinBytes : AppConfig.maxArchiveBytes
    if let size = (try? fileURL.resourceValues(forKeys: [.fileSizeKey]))?.fileSize,
      size > maxBytes
    {
      finish(task: task, status: 413, mime: "text/plain", data: Data("Payload Too Large".utf8))
      return
    }
    guard let handle = try? FileHandle(forReadingFrom: fileURL) else {
      finish(task: task, status: 404, mime: "text/plain", data: Data("Not Found".utf8))
      return
    }
    defer { try? handle.close() }
    let data: Data
    do {
      data = try handle.read(upToCount: maxBytes + 1) ?? Data()
    } catch {
      finish(task: task, status: 404, mime: "text/plain", data: Data("Not Found".utf8))
      return
    }
    if data.count > maxBytes {
      finish(task: task, status: 413, mime: "text/plain", data: Data("Payload Too Large".utf8))
      return
    }
    finish(task: task, status: 200, mime: "application/octet-stream", data: data)
  }

  private func serveBundledFile(task: WKURLSchemeTask, relativePath: String) {
    guard
      let target = resolveBundledFile(webRoot: webRoot, relativePath: relativePath),
      let handle = try? FileHandle(forReadingFrom: target)
    else {
      finish(task: task, status: 404, mime: "text/plain", data: Data("Not Found".utf8))
      return
    }
    defer { try? handle.close() }
    let data: Data
    do {
      data = try handle.read(upToCount: AppConfig.maxSkinBytes + 1) ?? Data()
    } catch {
      finish(task: task, status: 404, mime: "text/plain", data: Data("Not Found".utf8))
      return
    }
    if data.count > AppConfig.maxSkinBytes {
      finish(task: task, status: 413, mime: "text/plain", data: Data("Payload Too Large".utf8))
      return
    }
    finish(task: task, status: 200, mime: mimeType(for: target.pathExtension), data: data)
  }

  private func finish(task: WKURLSchemeTask, status: Int, mime: String, data: Data) {
    guard let url = task.request.url else { return }
    let headers = [
      "Content-Type": mime,
      "Content-Length": String(data.count),
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    ]
    if let response = HTTPURLResponse(
      url: url, statusCode: status, httpVersion: "HTTP/1.1", headerFields: headers
    ) {
      task.didReceive(response)
    }
    task.didReceive(data)
    task.didFinish()
  }
}
