# Prgm89

Zero-build browser TI-89 (68k) TI-BASIC interpreter, `<prgm89-player>` Shadow DOM Web
Component, CLI archive auditor, and optional native macOS Dock app.

- **Zero runtime dependencies:** pure ES modules (`.js` in `src/`, `.mjs` in `tests/`
  and `tools/`), with no bundler or transpiler required.
- **Strict CSP compatible:** no inline scripts, no inline styles, and no `eval`.
- **TI-89 link container support:** the archive parser and CLI auditor unpack `.89g`,
  `.89p`, `.89e`, `.89i`, `.89s`, `.89f`, `.89l`, `.89m`, and `.89z` standalone files
  and `.89g` group entries, detokenize 68k EStack bytecode, and execute TI-BASIC programs
  on a 160x100 monochrome LCD canvas. The interactive web pickers and macOS app accept
  `.89g`, `.89p`, and `.skn` files.
- **TiEmu v2.00 `.skn` skins:** loads real calculator skins at runtime with interactive
  key hitboxes and LCD alignment, falling back cleanly to the built-in CSS chassis.

## Quickstart

Install dev dependencies and run the JavaScript test suite (100% line, branch, and
function coverage), linter, and JSDoc typecheck from the repository root:

```sh
npm ci
npm test
npm run check
npm run typecheck
```

Serve the repository root over loopback (required for ES modules and strict CSP):

```sh
python3 -m http.server 8000 --bind 127.0.0.1
```

Open `http://127.0.0.1:8000/samples/index.html` in a browser. The preview shows the
idle splash screen with `samples/demo_snake89.89p` and `samples/demo_hello.89p` ready in
the **Game** dropdown (pass `?game=snake89` to deep-link directly), and supports the
**Source** inspector popover, the numeric keypad drawer, **Settings (`⚙︎`) -> Save PNG**,
and drag-and-drop loading of any local `.89g`, `.89p`, or `.skn` file.

## Zero-Build `<prgm89-player>` Web Embed

Prgm89 can be embedded on any static site without a build step, supporting both a
preloaded hosted games manifest and visitor drop-to-demo mode. See
`samples/embed_example.html`, `samples/embed_example.js`, and
`samples/embed_catalog.json` for a complete strict-CSP working example (serve over
loopback and open `http://127.0.0.1:8000/samples/embed_example.html`).

### Preloaded Hosted Manifest (`data-catalog`)

Place the custom element in your HTML with `data-catalog` pointing to a JSON array of
game entries, and load a small external module script (no inline `<script>` required):

```html
<prgm89-player id="player" data-catalog="./embed_catalog.json"></prgm89-player>
<script type="module" src="./embed_example.js"></script>
```

```js
// embed_example.js
import { definePlayer } from "../src/index.js";

definePlayer();
```

Each entry in `samples/embed_catalog.json` provides a display name, relative archive
URL, and optional controls hint:

```json
[
  {
    "name": "Snake89 (demo_snake89.89p)",
    "url": "./demo_snake89.89p",
    "controls": "ENTER to start · Arrow keys to steer · ESC to end"
  }
]
```

Supported element attributes: `data-catalog` (URL to a JSON array of game entries),
`palette` (`"classic"` or `"highContrast"`), and `speed` (`"authentic"`, `"fast"`,
or `"turbo"`).

### Visitor Drop-to-Demo Mode and Runtime Skins

Even with no hosted catalog, `<prgm89-player>` works as a self-contained drop-to-demo
player. Visitors can click **Load…** in the toolbar or **Settings (`⚙︎`) -> Load .skn…**, or
drag and drop any local `.89g`, `.89p`, or TiEmu v2.00 `.skn` file directly onto the
calculator chassis. Files stay local in the browser with zero server uploads (saved to
IndexedDB only if you click **Settings (`⚙︎`) -> Keep in Library**).

For programmatic integration, `player.games`, `player.skins`, `player.registerBackend()`,
and `player.onExportPng` are exposed on the custom element instance.

## Native macOS Dock App

An optional macOS 14+ `WKWebView` Dock wrapper (`Prgm89.app`) serves the bundled web
assets through a custom `prgm89://app/` URL scheme with persistent `localStorage`,
recursive `--skins-dir` and `--games-dir` import, Finder double-click and drag-and-drop,
and a native **Settings (`⚙︎`) -> Save PNG** dialog.

Build and install `~/Applications/Prgm89.app` from source (requires macOS 14+, Apple
Command Line Tools, and Python 3.11+):

```sh
python3 mac_app/mac_app.py
```

See `mac_app/mac_app.md` for all CLI options, Dock pinning, runtime skin/game loading,
and uninstall commands.

A Homebrew cask template is provided at `packaging/homebrew/prgm89.rb`; its tagged
archive URL and `sha256` are filled in on release.

## CLI Archive Auditor

Inspect any TI-68k link container from Node.js (`^22.22.2 || ^24.15.0 || >=26.0.0`):

```sh
node tools/audit_archive.mjs --help
node tools/audit_archive.mjs --input samples/demo_snake89.89p
node tools/audit_archive.mjs --input samples/demo_hello.89p --json --out-dir ./audit_out
```

`--out-dir` writes detokenized `.txt` sources (with case-insensitive collision
disambiguation) and `inventory.json`. See `samples/README.md` for expected plain CLI
output.

## License

Prgm89 is licensed under the GNU Affero General Public License v3.0 or later
(`AGPL-3.0-or-later`).
