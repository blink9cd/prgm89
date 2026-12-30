import Cocoa
import Foundation
import Prgm89Core
import WebKit

private enum WindowLayout {
  static let defaultWidth: CGFloat = 520
  static let defaultHeight: CGFloat = 820
  static let minWidth: CGFloat = 400
  static let minHeight: CGFloat = 620
}

private enum MessageHandlerName {
  static let savePng = "savePng"
  static let saveToLibrary = "saveToLibrary"
  static let openPanelHint = "openPanelHint"
}

private final class AppDelegate:
  NSObject,
  NSApplicationDelegate,
  WKUIDelegate,
  WKNavigationDelegate,
  WKDownloadDelegate,
  WKScriptMessageHandler
{
  private var window: NSWindow?
  private var webView: WKWebView?
  private var isPageLoaded = false
  private var pendingURLs: [URL] = []
  private var pendingOpenExtensions: [String]?

  private var bridge: PlayerBridge {
    PlayerBridge(webView: webView)
  }

  func applicationDidFinishLaunching(_ notification: Notification) {
    ensureSupportFolders()
    buildMenus()
    buildWindow()
    NSApp.activate()
  }

  func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool {
    true
  }

  func applicationShouldHandleReopen(
    _ sender: NSApplication, hasVisibleWindows flag: Bool
  ) -> Bool {
    if let win = window {
      if win.isMiniaturized {
        win.deminiaturize(nil)
      }
      win.makeKeyAndOrderFront(nil)
      if let view = webView {
        win.makeFirstResponder(view)
      }
    }
    return true
  }

  func application(_ application: NSApplication, open urls: [URL]) {
    for url in urls {
      if isPageLoaded { bridge.deliverFileToPlayer(url) } else { pendingURLs.append(url) }
    }
  }

  func webView(
    _ webView: WKWebView,
    decidePolicyFor navigationAction: WKNavigationAction,
    decisionHandler: @escaping @MainActor (WKNavigationActionPolicy) -> Void
  ) {
    guard
      let url = navigationAction.request.url,
      url.scheme?.lowercased() == AppConfig.scheme,
      url.host?.lowercased() == AppConfig.host
    else {
      decisionHandler(.cancel)
      return
    }
    if navigationAction.shouldPerformDownload {
      decisionHandler(.download)
      return
    }
    decisionHandler(.allow)
  }

  func webView(
    _ webView: WKWebView,
    navigationAction: WKNavigationAction,
    didBecome download: WKDownload
  ) {
    download.delegate = self
  }

  func webView(
    _ webView: WKWebView,
    navigationResponse: WKNavigationResponse,
    didBecome download: WKDownload
  ) {
    download.delegate = self
  }

  func download(
    _ download: WKDownload,
    decideDestinationUsing response: URLResponse,
    suggestedFilename: String,
    completionHandler: @escaping @MainActor (URL?) -> Void
  ) {
    let filename = suggestedFilename.isEmpty ? "prgm89-lcd.png" : suggestedFilename
    let panel = makeSavePanel(suggestedFilename: filename)
    completionHandler(panel.runModal() == .OK ? panel.url : nil)
  }

  func userContentController(
    _ userContentController: WKUserContentController,
    didReceive message: WKScriptMessage
  ) {
    guard
      message.frameInfo.isMainFrame,
      message.frameInfo.securityOrigin.protocol.lowercased() == AppConfig.scheme,
      message.frameInfo.securityOrigin.host.lowercased() == AppConfig.host
    else {
      return
    }
    if message.name == MessageHandlerName.openPanelHint {
      if let body = message.body as? [String: Any],
        let rawExts = body["extensions"] as? [String]
      {
        let allowed = Set(["89g", "89p", "skn"])
        let filtered = rawExts.map { $0.lowercased() }.filter { allowed.contains($0) }
        pendingOpenExtensions = filtered.isEmpty ? nil : filtered
      }
      return
    }
    if message.name == MessageHandlerName.savePng {
      bridge.handleSavePngMessage(message.body)
      return
    }
    if message.name == MessageHandlerName.saveToLibrary {
      bridge.handleSaveToLibraryMessage(message.body)
    }
  }

  func webView(_ webView: WKWebView, didFinish navigation: WKNavigation?) {
    isPageLoaded = true
    window?.makeFirstResponder(webView)
    for url in pendingURLs { bridge.deliverFileToPlayer(url) }
    pendingURLs.removeAll()
  }

  func webView(
    _ webView: WKWebView,
    runOpenPanelWith parameters: WKOpenPanelParameters,
    initiatedByFrame frame: WKFrameInfo,
    completionHandler: @escaping @MainActor ([URL]?) -> Void
  ) {
    let extensions = pendingOpenExtensions ?? ["89g", "89p", "skn"]
    pendingOpenExtensions = nil
    let panel = makeOpenPanel(
      allowsMultiple: parameters.allowsMultipleSelection,
      extensions: extensions
    )
    completionHandler(panel.runModal() == .OK ? panel.urls : nil)
  }

  @objc private func openDocumentAction(_ sender: Any?) {
    let panel = makeOpenPanel(allowsMultiple: false, extensions: ["89g", "89p", "skn"])
    if panel.runModal() == .OK, let url = panel.url { bridge.deliverFileToPlayer(url) }
  }

  @objc private func openSupportFolderAction(_ sender: Any?) {
    ensureSupportFolders()
    NSWorkspace.shared.open(appSupportRoot())
  }

  @objc private func reloadAction(_ sender: Any?) {
    bridge.reloadCatalog()
  }

  private func buildWindow() {
    let webRoot =
      Bundle.main.resourceURL?.appendingPathComponent("web", isDirectory: true)
      ?? URL(fileURLWithPath: FileManager.default.currentDirectoryPath, isDirectory: true)

    let config = WKWebViewConfiguration()
    config.websiteDataStore = .default()
    config.setURLSchemeHandler(
      Prgm89SchemeHandler(webRoot: webRoot),
      forURLScheme: AppConfig.scheme
    )
    config.userContentController.add(self, name: MessageHandlerName.savePng)
    config.userContentController.add(self, name: MessageHandlerName.saveToLibrary)
    config.userContentController.add(self, name: MessageHandlerName.openPanelHint)

    let frame = NSRect(
      x: 0, y: 0, width: WindowLayout.defaultWidth, height: WindowLayout.defaultHeight)
    let view = WKWebView(frame: frame, configuration: config)
    view.uiDelegate = self
    view.navigationDelegate = self
    view.setValue(false, forKey: "drawsBackground")

    let win = NSWindow(
      contentRect: frame,
      styleMask: [.titled, .closable, .miniaturizable, .resizable],
      backing: .buffered,
      defer: false
    )
    win.title = AppConfig.appName
    win.minSize = NSSize(width: WindowLayout.minWidth, height: WindowLayout.minHeight)
    win.appearance = NSAppearance(named: .darkAqua)
    win.titlebarAppearsTransparent = true
    win.backgroundColor = NSColor(srgbRed: 0.106, green: 0.114, blue: 0.133, alpha: 1.0)
    win.contentView = view
    win.center()
    win.setFrameAutosaveName(AppConfig.windowAutosave)
    win.makeKeyAndOrderFront(nil)
    win.makeFirstResponder(view)

    self.window = win
    self.webView = view
    if let startURL = URL(string: AppConfig.startURLString) {
      view.load(URLRequest(url: startURL))
    }
  }

  private func buildMenus() {
    installMainMenu(
      targets: MenuTargets(
        delegate: self,
        openDocument: #selector(openDocumentAction(_:)),
        openSupportFolder: #selector(openSupportFolderAction(_:)),
        reloadCatalog: #selector(reloadAction(_:))
      )
    )
  }
}

let app = NSApplication.shared
private let delegate = AppDelegate()
app.setActivationPolicy(.regular)
app.delegate = delegate
app.run()
