# Changelog

Notable changes to Prgm89, newest first.

## 0.2.0 - 2027-01-02

### Added

- Proportional TI-89 `F_4x6` small-font dialog rendering, automatic wrapping of overlong
  `Text` lines, scroll indicators, and vertical keyboard scrolling for multi-row text and
  mixed dialogs (persisted across quick-save snapshots).
- Inline **Restart** recovery button on the runtime error banner, plus `Enter`, `Esc`, and
  `2nd+Quit` keyboard recovery without reloading the page or app.
- Built-in TI-89 chassis redesign with floating Settings and Source popovers, skin crop
  mode, and idle splash animation.

### Changed

- Moved the **Load…** button beside the **Game** selector in the first toolbar row with
  consistent control height and neutral styling.
- Locally loaded `.89g` and `.89p` files now appear in and are selected in the **Game**
  dropdown immediately across web and macOS hosts, disambiguating collisions with
  URL-backed catalog entries using a `(local)` suffix.
- Scoped `role="status"` and `aria-live="polite"` to a persistent `.prgm89-status-text`
  span so inline action buttons are not announced as status prose.

### Fixed

- Space-padded TI-BASIC dialog text (such as double-down confirmation prompts) no longer
  truncates trailing words on the right edge of the dialog box.
- Pressing `(-)` inside a `Dialog` `Request` field now inserts `-`.
- Restoring a healthy quick-save snapshot from a halted runtime error clears the error
  state cleanly so keyboard input resumes.

## 0.1.0 - 2026-12-29

### Added

- Zero-build ES module TI-89 (68k) TI-BASIC interpreter and 160x100 monochrome LCD canvas
  renderer with full link container unpacking (`.89g`, `.89p`, `.89e`, `.89i`, `.89s`,
  `.89f`, `.89l`, `.89m`, and `.89z`) and 68k EStack detokenization.
- Strict-CSP `<prgm89-player>` Shadow DOM Web Component with runtime TiEmu v2.00 `.skn`
  skin loading, drag-and-drop archive/skin import, quick-save snapshots, virtual keypad
  drawer, PNG screenshot export, and `data-catalog` hosted game manifests.
- Interactive hand-verification samples (`samples/demo_snake89.89p`,
  `samples/demo_hello.89p`, `samples/index.html`, and `samples/embed_example.html`).
- Node.js archive inspection CLI (`tools/audit_archive.mjs`) with JSON inventory output
  and detokenized source export.
- Optional native macOS 14+ Dock app (`Prgm89.app`) built via `mac_app/mac_app.py`, with a
  custom `prgm89://app/` URL scheme, persistent `localStorage`, and a Homebrew cask
  template (`packaging/homebrew/prgm89.rb`).
