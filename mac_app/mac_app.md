# Prgm89 macOS Dock App (`mac_app.py`)

Builds, ad-hoc codesigns, and installs `Prgm89.app`, a native macOS `WKWebView`
Dock wrapper around `<prgm89-player>`. No local HTTP server is needed: the app serves the
bundled web assets and runtime user files through a custom `prgm89://app/` URL scheme
handler, persists `localStorage` across launches, and supports native file dialogs,
Finder double-click, and drag-and-drop.

## Prerequisites

- macOS 14.0 or later
- Apple Command Line Tools (`swiftc`, `codesign`, `sips`, `iconutil`)
- Python 3.11 or later (standard library only; zero runtime dependencies)

## Usage

```text
python3 mac_app/mac_app.py [--install-dir PATH] [--skins-dir PATH] [--games-dir PATH]
                           [--support-dir PATH] [--build-only] [--uninstall]
```

| Option               | Default                                | Meaning                                                                              |
| -------------------- | -------------------------------------- | ------------------------------------------------------------------------------------ |
| `--install-dir PATH` | `~/Applications`                       | Destination folder for `Prgm89.app`.                                                 |
| `--skins-dir PATH`   | `None`                                 | Optional folder of `.skn` files to copy recursively into Application Support.        |
| `--games-dir PATH`   | `None`                                 | Optional folder of `.89g`/`.89p` files to copy recursively into Application Support. |
| `--support-dir PATH` | `~/Library/Application Support/Prgm89` | Application Support directory for runtime user skins and games.                      |
| `--build-only`       | `False`                                | Build and sign into `--install-dir` without copying user skins/games.                |
| `--uninstall`        | `False`                                | Remove `Prgm89.app` from `--install-dir`.                                            |

## Build and install

From the repository root, build and install `Prgm89.app` into
`~/Applications`:

```bash
python3 mac_app/mac_app.py
```

To copy local TiEmu `.skn` skins and `.89g`/`.89p` programs recursively into
Application Support at install time (kept strictly outside git; nested filename
collisions are disambiguated automatically):

```bash
python3 mac_app/mac_app.py \
  --skins-dir /path/to/skins \
  --games-dir /path/to/games
```

To build into a staging directory without touching Application Support:

```bash
python3 mac_app/mac_app.py \
  --install-dir ./out \
  --build-only
```

## Pinning to the Dock

1. Open `~/Applications` in Finder and launch `Prgm89.app` (or drag it directly onto
   the Dock).
2. Right-click the running icon in the Dock and choose **Options > Keep in Dock**.

## Adding skins and games at runtime

- **Application Support folder:** Choose **File > Open Skins & Games Folder** (`⇧⌘F`) to
  open the user Application Support folder for Prgm89. Drop `.skn` files into the `skins`
  subfolder and `.89g`/`.89p` files into the `games` subfolder, then choose **File > Reload Skins & Games** (`⌘R`)
  to refresh the dropdowns without restarting. Default skin selection follows this
  precedence: the first skin whose name contains `classictitanium` (excluding `compact`),
  then the first skin whose name contains `ultra sharp`, then the first available skin;
  `Classic (PRGM-89)` always remains selectable in the skin dropdown.
- **Native file picker:** Click **Load…** in the toolbar or
  **Settings (`⚙︎`) -> Load .skn…** inside the player, or press `⌘O`.
- **Drag-and-drop / Finder:** Drag any `.89g`, `.89p`, or `.skn` file onto the calculator
  window or onto the Dock icon.
- **Save PNG screenshot:** Click **Settings (`⚙︎`) -> Save PNG** inside the player to open
  a native macOS Save panel and export a 3x integer-scaled PNG of the LCD canvas (480x300,
  or 1440x900 with LCD Grid enabled).

## Uninstalling

```bash
python3 mac_app/mac_app.py --uninstall
```
