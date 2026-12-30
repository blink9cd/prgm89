import Cocoa
import Prgm89Core

@MainActor
struct MenuTargets {
  weak var delegate: AnyObject?
  let openDocument: Selector
  let openSupportFolder: Selector
  let reloadCatalog: Selector
}

@MainActor
func installMainMenu(targets: MenuTargets) {
  let mainMenu = NSMenu()
  mainMenu.addItem(makeAppMenuItem())
  mainMenu.addItem(makeFileMenuItem(targets: targets))
  mainMenu.addItem(makeEditMenuItem())
  let windowMenuItem = makeWindowMenuItem()
  mainMenu.addItem(windowMenuItem)
  NSApp.mainMenu = mainMenu
  NSApp.windowsMenu = windowMenuItem.submenu
}

@MainActor
private func makeAppMenuItem() -> NSMenuItem {
  let item = NSMenuItem()
  let menu = NSMenu()
  menu.addItem(
    withTitle: "About \(AppConfig.appName)",
    action: #selector(NSApplication.orderFrontStandardAboutPanel(_:)),
    keyEquivalent: ""
  )
  menu.addItem(.separator())
  menu.addItem(
    withTitle: "Hide \(AppConfig.appName)",
    action: #selector(NSApplication.hide(_:)),
    keyEquivalent: "h"
  )
  let hideOthers = NSMenuItem(
    title: "Hide Others",
    action: #selector(NSApplication.hideOtherApplications(_:)),
    keyEquivalent: "h"
  )
  hideOthers.keyEquivalentModifierMask = [.command, .option]
  menu.addItem(hideOthers)
  menu.addItem(
    withTitle: "Show All",
    action: #selector(NSApplication.unhideAllApplications(_:)),
    keyEquivalent: ""
  )
  menu.addItem(.separator())
  menu.addItem(
    withTitle: "Quit \(AppConfig.appName)",
    action: #selector(NSApplication.terminate(_:)),
    keyEquivalent: "q"
  )
  item.submenu = menu
  return item
}

@MainActor
private func makeFileMenuItem(targets: MenuTargets) -> NSMenuItem {
  let item = NSMenuItem()
  let menu = NSMenu(title: "File")

  let openItem = NSMenuItem(
    title: "Open .89g / .89p / .skn…",
    action: targets.openDocument,
    keyEquivalent: "o"
  )
  openItem.target = targets.delegate
  menu.addItem(openItem)

  let folderItem = NSMenuItem(
    title: "Open Skins & Games Folder",
    action: targets.openSupportFolder,
    keyEquivalent: "F"
  )
  folderItem.target = targets.delegate
  menu.addItem(folderItem)
  menu.addItem(.separator())

  let reloadItem = NSMenuItem(
    title: "Reload Skins & Games",
    action: targets.reloadCatalog,
    keyEquivalent: "r"
  )
  reloadItem.target = targets.delegate
  menu.addItem(reloadItem)
  menu.addItem(
    withTitle: "Close Window",
    action: #selector(NSWindow.performClose(_:)),
    keyEquivalent: "w"
  )
  item.submenu = menu
  return item
}

@MainActor
private func makeEditMenuItem() -> NSMenuItem {
  let item = NSMenuItem()
  let menu = NSMenu(title: "Edit")
  menu.addItem(withTitle: "Undo", action: Selector(("undo:")), keyEquivalent: "z")
  menu.addItem(withTitle: "Redo", action: Selector(("redo:")), keyEquivalent: "Z")
  menu.addItem(.separator())
  menu.addItem(withTitle: "Cut", action: #selector(NSText.cut(_:)), keyEquivalent: "x")
  menu.addItem(withTitle: "Copy", action: #selector(NSText.copy(_:)), keyEquivalent: "c")
  menu.addItem(withTitle: "Paste", action: #selector(NSText.paste(_:)), keyEquivalent: "v")
  menu.addItem(
    withTitle: "Select All", action: #selector(NSText.selectAll(_:)), keyEquivalent: "a")
  item.submenu = menu
  return item
}

@MainActor
private func makeWindowMenuItem() -> NSMenuItem {
  let item = NSMenuItem()
  let menu = NSMenu(title: "Window")
  menu.addItem(
    withTitle: "Minimize",
    action: #selector(NSWindow.performMiniaturize(_:)),
    keyEquivalent: "m"
  )
  menu.addItem(
    withTitle: "Zoom",
    action: #selector(NSWindow.performZoom(_:)),
    keyEquivalent: ""
  )
  item.submenu = menu
  return item
}
