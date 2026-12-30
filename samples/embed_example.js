/**
 * Minimal zero-build bootstrap for the `<prgm89-player>` web embed example.
 *
 * Registers the `<prgm89-player>` custom element; the element itself loads
 * `./embed_catalog.json` via its `data-catalog` attribute and supports local
 * drag-and-drop archives and `.skn` skins without extra glue code.
 */

import { definePlayer } from "../src/index.js";

definePlayer();
