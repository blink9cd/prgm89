import Cocoa
import Foundation
import Prgm89Core
import UniformTypeIdentifiers
import WebKit

@MainActor
func makeOpenPanel(allowsMultiple: Bool, extensions: [String]) -> NSOpenPanel {
  let panel = NSOpenPanel()
  panel.canChooseFiles = true
  panel.canChooseDirectories = false
  panel.allowsMultipleSelection = allowsMultiple
  let types = extensions.compactMap { UTType(filenameExtension: $0) }
  if !types.isEmpty {
    panel.allowedContentTypes = types
  }
  return panel
}

@MainActor
func makeSavePanel(suggestedFilename: String) -> NSSavePanel {
  let finalName =
    suggestedFilename.lowercased().hasSuffix(".png")
    ? suggestedFilename
    : "\(suggestedFilename).png"
  let panel = NSSavePanel()
  panel.canCreateDirectories = true
  panel.nameFieldStringValue = finalName
  panel.allowedContentTypes = [.png]
  return panel
}

private struct LibrarySaveRequest {
  let kind: LibraryAssetKind
  let name: String
  let base64: String
}

/// Bridges host file-system dialogs and Library persistence to the WKWebView player.
@MainActor
struct PlayerBridge {
  weak var webView: WKWebView?

  private static let pngSignature: [UInt8] = [
    0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A,
  ]

  func reloadCatalog() {
    webView?.evaluateJavaScript("window.__prgm89ReloadCatalog?.();", completionHandler: nil)
  }

  func handleSavePngMessage(_ body: Any) {
    guard
      let payload = body as? [String: Any],
      let base64 = payload["base64"] as? String
    else {
      deliverErrorToPlayer("Could not encode PNG screenshot for saving.")
      return
    }
    let maxBase64Bytes = ((AppConfig.maxSkinBytes + 2) / 3) * 4
    guard
      base64.utf8.count <= maxBase64Bytes,
      let data = Data(base64Encoded: base64),
      data.count >= Self.pngSignature.count,
      data.starts(with: Self.pngSignature)
    else {
      deliverErrorToPlayer("Could not encode PNG screenshot for saving.")
      return
    }
    let rawName = (payload["filename"] as? String) ?? "prgm89-lcd.png"
    let baseName = (rawName as NSString).lastPathComponent
    let sanitized =
      (baseName.isEmpty || baseName == "." || baseName == "..")
      ? "prgm89-lcd.png"
      : baseName
    let filename = sanitized.lowercased().hasSuffix(".png") ? sanitized : "\(sanitized).png"
    let panel = makeSavePanel(suggestedFilename: filename)
    guard panel.runModal() == .OK, let destURL = panel.url else { return }
    do {
      try data.write(to: destURL, options: .atomic)
    } catch {
      deliverErrorToPlayer("Could not save PNG: \(error.localizedDescription)")
    }
  }

  func handleSaveToLibraryMessage(_ body: Any) {
    let rawName = (body as? [String: Any])?["name"] as? String ?? ""
    guard let request = parseLibrarySaveRequest(body) else {
      deliverLibrarySaveResult(
        succeeded: false,
        name: rawName,
        error: "Could not decode file for Library storage."
      )
      return
    }
    guard let data = decodeLibraryAssetData(request) else { return }
    do {
      let savedURL = try saveLibraryAsset(
        supportRoot: appSupportRoot(),
        kind: request.kind,
        rawName: request.name,
        data: data
      )
      reloadCatalog()
      deliverLibrarySaveResult(succeeded: true, name: savedURL.lastPathComponent)
    } catch let libError as SaveToLibraryError {
      deliverLibrarySaveResult(
        succeeded: false,
        name: request.name,
        error: formatSaveToLibraryError(libError)
      )
    } catch {
      deliverLibrarySaveResult(
        succeeded: false,
        name: request.name,
        error: "Could not save file to Library: \(error.localizedDescription)"
      )
    }
  }

  func deliverFileToPlayer(_ fileURL: URL) {
    let ext = fileURL.pathExtension.lowercased()
    guard fileURL.isFileURL, ["89g", "89p", "skn"].contains(ext) else {
      deliverErrorToPlayer("Unsupported file type: \(fileURL.lastPathComponent)")
      return
    }
    let isSkin = ext == "skn"
    let limit = isSkin ? AppConfig.maxSkinBytes : AppConfig.maxArchiveBytes
    let limitLabel = isSkin ? "4 MB maximum skin" : "512 KB maximum archive"

    let resolvedURL = fileURL.resolvingSymlinksInPath()
    guard
      let values = try? resolvedURL.resourceValues(forKeys: [.isRegularFileKey, .fileSizeKey]),
      values.isRegularFile == true
    else {
      deliverErrorToPlayer("Could not read file: \(fileURL.lastPathComponent)")
      return
    }
    if let fileSize = values.fileSize, fileSize > limit {
      deliverErrorToPlayer("File exceeds the \(limitLabel) size.")
      return
    }
    guard let handle = try? FileHandle(forReadingFrom: resolvedURL) else {
      deliverErrorToPlayer("Could not read file: \(fileURL.lastPathComponent)")
      return
    }
    defer { try? handle.close() }
    let data: Data
    do {
      data = try handle.read(upToCount: limit + 1) ?? Data()
    } catch {
      deliverErrorToPlayer("Could not read file: \(fileURL.lastPathComponent)")
      return
    }
    if data.count > limit {
      deliverErrorToPlayer("File exceeds the \(limitLabel) size.")
      return
    }

    let kind = isSkin ? "skin" : "archive"
    let encoded = data.base64EncodedString()
    let nameArg: String
    if let jsonData = try? JSONSerialization.data(withJSONObject: [fileURL.lastPathComponent]),
      let jsonArray = String(data: jsonData, encoding: .utf8)
    {
      nameArg = ", \(jsonArray)[0]"
    } else {
      nameArg = ""
    }
    let script =
      "window.__prgm89OpenFromHost && window.__prgm89OpenFromHost('\(kind)', '\(encoded)'\(nameArg));"
    webView?.evaluateJavaScript(script, completionHandler: nil)
  }

  func deliverErrorToPlayer(_ message: String) {
    guard
      let jsonData = try? JSONSerialization.data(withJSONObject: [message]),
      let jsonArray = String(data: jsonData, encoding: .utf8)
    else {
      return
    }
    let script = "window.__prgm89HostError && window.__prgm89HostError(\(jsonArray)[0]);"
    webView?.evaluateJavaScript(script, completionHandler: nil)
  }

  private func parseLibrarySaveRequest(_ body: Any) -> LibrarySaveRequest? {
    guard
      let payload = body as? [String: Any],
      let kindRaw = payload["kind"] as? String,
      let kind = LibraryAssetKind(rawValue: kindRaw),
      let name = payload["name"] as? String,
      let base64 = payload["base64"] as? String
    else {
      return nil
    }
    return LibrarySaveRequest(kind: kind, name: name, base64: base64)
  }

  private func decodeLibraryAssetData(_ request: LibrarySaveRequest) -> Data? {
    let limit = request.kind == .skin ? AppConfig.maxSkinBytes : AppConfig.maxArchiveBytes
    let maxBase64Bytes = ((limit + 2) / 3) * 4
    guard request.base64.utf8.count <= maxBase64Bytes else {
      deliverLibrarySaveResult(
        succeeded: false,
        name: request.name,
        error: formatSaveToLibraryError(.fileTooLarge(limit: limit))
      )
      return nil
    }
    guard let data = Data(base64Encoded: request.base64) else {
      deliverLibrarySaveResult(
        succeeded: false,
        name: request.name,
        error: "Could not decode file for Library storage."
      )
      return nil
    }
    return data
  }

  private func formatSaveToLibraryError(_ error: SaveToLibraryError) -> String {
    switch error {
    case .invalidFilename:
      return "Invalid filename for Library storage."
    case .disallowedExtension:
      return "Unsupported file extension for Library storage."
    case .emptyPayload:
      return "Cannot save an empty file to Library."
    case .fileTooLarge(let limit):
      let label = limit == AppConfig.maxSkinBytes ? "4 MB maximum skin" : "512 KB maximum archive"
      return "File exceeds the \(label) size."
    case .pathEscape:
      return "Blocked unsafe destination path for Library storage."
    }
  }

  private func deliverLibrarySaveResult(
    succeeded: Bool,
    name: String,
    error: String? = nil
  ) {
    let payload: [Any] = [succeeded, name, error ?? ""]
    guard
      let jsonData = try? JSONSerialization.data(withJSONObject: payload),
      let jsonArray = String(data: jsonData, encoding: .utf8)
    else {
      return
    }
    let callback = "window.__prgm89LibrarySaveResult"
    let args = "\(jsonArray)[0], \(jsonArray)[1], \(jsonArray)[2]"
    let script = "\(callback) && \(callback)(\(args));"
    webView?.evaluateJavaScript(script, completionHandler: nil)
  }
}
