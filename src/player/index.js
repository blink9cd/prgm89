/**
 * Public entry point for the `<prgm89-player>` Web Component, keymap, and helpers.
 */

import { createPlayerClass } from "./prgm89-player.js";

export { PNG_EXPORT_SCALE, exportLcdPng } from "./export_png.js";
export {
  FKEY_CODES,
  TI89_KEYS,
  applyLatchedModifier,
  keycodeToLatchModifier,
  mapKeyboardEvent,
} from "./keymap.js";
export {
  LIBRARY_DB_NAME,
  deleteLibraryItem,
  getLibraryItem,
  isLibraryDbAvailable,
  listLibraryItems,
  makeLibraryItemId,
  saveLibraryItem,
} from "./library_db.js";
export {
  AUTHENTIC_OPS_PER_SEC,
  FAST_OPS_PER_SEC,
  MAX_FILE_BYTES,
  MAX_FRAME_DT_MS,
  TURBO_BUDGET,
  TURBO_MAX_MS,
  fetchArchiveBytes,
  fetchCatalogItems,
  findCatalogGameByQuery,
  formatArchiveSource,
  formatRuntimeError,
  selectEntryAndBackend,
  unpackAndResolveArchive,
} from "./loader.js";
export {
  PREFS_STORAGE_KEY,
  SPEED_LABELS,
  loadPlayerPrefs,
  normalizeSkinFraming,
  normalizeSpeedMode,
  resolveStorage,
  savePlayerPrefs,
} from "./prefs.js";
export { createPlayerClass } from "./prgm89-player.js";

/**
 * Resolve the base `HTMLElement` constructor for a host environment.
 *
 * Returns a lightweight base class in non-DOM runtimes (such as Node unit
 * tests) so the module can be imported safely without a browser global.
 *
 * @param {{ HTMLElement?: typeof HTMLElement }} [host] - Host window-like object.
 * @returns {typeof HTMLElement}
 */
export function resolveBaseElement(host = globalThis) {
  if (typeof host.HTMLElement === "function") {
    return host.HTMLElement;
  }
  return /** @type {typeof HTMLElement} */ (/** @type {unknown} */ (class {}));
}

/**
 * Default `<prgm89-player>` custom element class bound to the global host.
 */
export const Prgm89PlayerElement = createPlayerClass(resolveBaseElement());

/**
 * Register `<prgm89-player>` on `host.customElements` (idempotent).
 *
 * @param {string} [tagName="prgm89-player"] - Custom element tag name.
 * @param {{ customElements: CustomElementRegistry, HTMLElement?: typeof HTMLElement }} [host] - Host window-like object.
 * @returns {typeof Prgm89PlayerElement}
 */
export function definePlayer(tagName = "prgm89-player", host = globalThis) {
  const registry = host.customElements;
  const existing = registry.get(tagName);
  if (existing) {
    return /** @type {typeof Prgm89PlayerElement} */ (existing);
  }
  const Base = resolveBaseElement(host);
  const ElementClass =
    Object.getPrototypeOf(Prgm89PlayerElement) === Base
      ? Prgm89PlayerElement
      : createPlayerClass(Base);
  registry.define(tagName, ElementClass);
  return ElementClass;
}
