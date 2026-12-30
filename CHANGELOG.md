# Changelog

Notable changes to Prgm89, newest first.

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
