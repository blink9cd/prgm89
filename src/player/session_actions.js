/**
 * Quick-snapshot and Drop-to-Library session controller for `<prgm89-player>`.
 *
 * Keeps `<prgm89-player>` concise by encapsulating Quick Save / Quick Load
 * (`exportSnapshot` / `importSnapshot`), local library persistence
 * (`library_db.js` or native macOS hook), and boot-time library restoration.
 */

import { MAX_SKIN_BYTES, parseSkin } from "../files/skin.js";
import { MAX_SNAPSHOT_BYTES } from "../vm/index.js";
import { setStatusBanner } from "./dom.js";
import { listLibraryItems, saveLibraryItem } from "./library_db.js";
import {
  MAX_FILE_BYTES,
  fetchArchiveBytes,
  fetchCatalogItems,
  resolveFetch,
} from "./loader.js";
import { resolveStorage } from "./prefs.js";
import { formatSkinLabel } from "./skin_view.js";

/** `localStorage` key for persisting the latest Quick Save snapshot. */
const QUICK_SAVE_KEY = "prgm89:v1:quicksave";

/**
 * @typedef {import("../backend.js").RuntimeBackend} RuntimeBackend
 * @typedef {import("./dom.js").PlayerDomRefs} PlayerDomRefs
 * @typedef {import("./library_db.js").LibraryKind} LibraryKind
 * @typedef {import("./library_db.js").LibrarySaveInput} LibrarySaveInput
 * @typedef {import("./loader.js").GameCatalogItem} GameCatalogItem
 * @typedef {import("./skin_view.js").SkinCatalogItem} SkinCatalogItem
 *
 * @typedef {(item: LibrarySaveInput) => Promise<boolean> | boolean} SaveToLibraryHook
 *
 * @typedef {object} SessionHostAccess
 * @property {() => Window} getView
 * @property {() => RuntimeBackend | null} getActiveBackend
 * @property {() => SaveToLibraryHook | null} getNativeSaveHook
 * @property {() => GameCatalogItem[]} getGames
 * @property {(list: GameCatalogItem[]) => void} setGames
 * @property {() => SkinCatalogItem[]} getSkins
 * @property {(list: SkinCatalogItem[]) => void} setSkins
 * @property {() => string | undefined} getActiveSkinName
 * @property {() => number} beginArchiveLoad
 * @property {(seq: number) => boolean} isArchiveLoadCurrent
 * @property {() => number} beginSkinLoad
 * @property {(seq: number) => boolean} isSkinLoadCurrent
 * @property {(bytes: Uint8Array, entryName?: string) => boolean} loadArchiveBytes
 * @property {(bytes: Uint8Array, fileName: string, expectedSeq?: number) => Promise<boolean>} loadSkinLocalBytes
 * @property {() => void} syncGameValue
 * @property {() => void} syncSkinValue
 * @property {(text: string) => void} setControlsHint
 * @property {() => void} onSnapshotRestored
 */

/**
 * Create the Quick Save / Quick Load and Drop-to-Library session controller.
 *
 * @param {PlayerDomRefs} refs - Shadow DOM element references.
 * @param {SessionHostAccess} host - Host callbacks.
 */
export function createSessionController(refs, host) {
  /** @type {Record<string, unknown> | null} */
  let quickSnapshot = null;
  /** @type {LibrarySaveInput | null} */
  let pendingLibrary = null;
  let catalogLoadSeq = 0;

  /**
   * Mark a locally dropped/picked file as eligible for **Keep in Library**.
   *
   * @param {LibraryKind} kind - `"game"` or `"skin"`.
   * @param {string} name - Original filename.
   * @param {Uint8Array} bytes - Raw file bytes.
   */
  function setPendingLibraryItem(kind, name, bytes) {
    pendingLibrary = { kind, name, bytes: new Uint8Array(bytes) };
    refs.keepLibraryBtn.disabled = false;
  }

  /** Clear any pending local file and disable **Keep in Library**. */
  function clearPendingLibraryItem() {
    pendingLibrary = null;
    refs.keepLibraryBtn.disabled = true;
  }

  /**
   * Capture a quick VM snapshot in memory (and `localStorage` when available).
   *
   * @returns {boolean}
   */
  function quickSave() {
    const backend = host.getActiveBackend();
    if (!backend?.exportSnapshot) {
      return false;
    }
    const snap = backend.exportSnapshot();
    const serialized = JSON.stringify(snap);
    if (serialized.length > MAX_SNAPSHOT_BYTES) {
      setStatusBanner(
        refs.statusBanner,
        "Quick state exceeds maximum allowed size.",
        "error",
      );
      return false;
    }
    quickSnapshot = snap;
    const storage = resolveStorage(host.getView());
    if (storage) {
      try {
        storage.setItem(QUICK_SAVE_KEY, serialized);
      } catch {
        // Ignore storage quota / privacy errors; in-memory snapshot still works.
      }
    }
    setStatusBanner(refs.statusBanner, "Quick state saved.", "info");
    return true;
  }

  /**
   * Restore the last quick VM snapshot from memory or `localStorage`.
   *
   * @returns {boolean}
   */
  function quickLoad() {
    const backend = host.getActiveBackend();
    if (!backend?.importSnapshot) {
      return false;
    }
    /** @type {unknown} */
    let snap = quickSnapshot;
    if (!snap) {
      const storage = resolveStorage(host.getView());
      if (storage) {
        try {
          const raw = storage.getItem(QUICK_SAVE_KEY);
          if (raw && raw !== "null") {
            snap = raw;
          }
        } catch {
          snap = null;
        }
      }
    }
    if (!snap) {
      setStatusBanner(refs.statusBanner, "No quick save available.", "warn");
      return false;
    }
    const res = backend.importSnapshot(snap);
    if (!res.ok) {
      setStatusBanner(refs.statusBanner, res.error.message, "error");
      return false;
    }
    setStatusBanner(refs.statusBanner, "Quick state loaded.", "info");
    host.onSnapshotRestored();
    return true;
  }

  /**
   * Add or update an item in the game or skin `<select>` and select it.
   *
   * @param {LibrarySaveInput} item - Saved item.
   */
  function upsertCatalogItem(item) {
    if (item.kind === "game") {
      const next = [...host.getGames()];
      const hasUrlMatch = next.some(
        (g) => g.name === item.name && Boolean(g.url),
      );
      const label = hasUrlMatch ? `${item.name} (local)` : item.name;
      const idx = next.findIndex((g) => g.name === label && !g.url);
      const entry = { name: label, bytes: item.bytes };
      if (idx >= 0) {
        next[idx] = entry;
      } else {
        next.push(entry);
      }
      host.setGames(next);
      refs.gameSelect.value = String(idx >= 0 ? idx : next.length - 1);
      host.syncGameValue();
      return;
    }
    const displayName = formatSkinLabel(item.name, host.getActiveSkinName());
    const next = [...host.getSkins()];
    const idx = next.findIndex((s) => s.name === displayName);
    const entry = { name: displayName, bytes: item.bytes };
    if (idx >= 0) {
      next[idx] = entry;
    } else {
      next.push(entry);
    }
    host.setSkins(next);
    refs.skinSelect.value = String(idx >= 0 ? idx : next.length - 1);
    host.syncSkinValue();
  }

  /**
   * Persist the pending dropped/picked file to the native or browser Library.
   *
   * @returns {Promise<boolean>}
   */
  async function keepInLibrary() {
    if (!pendingLibrary) {
      return false;
    }
    const item = pendingLibrary;
    const nativeHook = host.getNativeSaveHook();
    if (nativeHook) {
      const ok = await nativeHook(item);
      if (ok) {
        clearPendingLibraryItem();
        setStatusBanner(
          refs.statusBanner,
          `Saving ${item.name} to Library...`,
          "info",
        );
      }
      return ok;
    }
    const ok = await saveLibraryItem(item, host.getView());
    if (!ok) {
      setStatusBanner(
        refs.statusBanner,
        "Library storage is unavailable in this browser.",
        "warn",
      );
      return false;
    }
    upsertCatalogItem(item);
    clearPendingLibraryItem();
    setStatusBanner(
      refs.statusBanner,
      `Saved ${item.name} to Library.`,
      "info",
    );
    return true;
  }

  /**
   * Auto-restore saved browser Library items into the Game and Skin catalogs.
   *
   * @returns {Promise<number>} Count of restored items.
   */
  async function restoreLibrary() {
    const items = await listLibraryItems(undefined, host.getView());
    if (items.length === 0) {
      return 0;
    }
    const games = [...host.getGames()];
    const skins = [...host.getSkins()];
    let gamesChanged = false;
    let skinsChanged = false;
    for (const item of items) {
      if (item.kind === "game") {
        const hasUrlMatch = games.some(
          (g) => g.name === item.name && Boolean(g.url),
        );
        const label = hasUrlMatch ? `${item.name} (local)` : item.name;
        if (!games.some((g) => g.name === label && !g.url)) {
          games.push({ name: label, bytes: item.bytes });
          gamesChanged = true;
        }
      } else {
        /** @type {string | undefined} */
        let fallbackName;
        if (!item.name.replace(/\.skn$/i, "")) {
          const parsed = parseSkin(item.bytes);
          if (parsed.ok) fallbackName = parsed.name;
        }
        const displayName = formatSkinLabel(item.name, fallbackName);
        if (!skins.some((s) => s.name === displayName)) {
          skins.push({ name: displayName, bytes: item.bytes });
          skinsChanged = true;
        }
      }
    }
    if (gamesChanged) host.setGames(games);
    if (skinsChanged) host.setSkins(skins);
    return items.length;
  }

  /**
   * Fetch and load an archive from `url`.
   *
   * @param {string} url - Archive URL.
   * @param {string} [entryName] - Optional entry name.
   * @returns {Promise<boolean>}
   */
  async function loadFromUrl(url, entryName) {
    const seq = host.beginArchiveLoad();
    const result = await fetchArchiveBytes(resolveFetch(host.getView()), url);
    if (!host.isArchiveLoadCurrent(seq)) {
      return false;
    }
    if (!result.ok) {
      setStatusBanner(refs.statusBanner, result.message, "error");
      return false;
    }
    const ok = host.loadArchiveBytes(result.bytes, entryName);
    if (ok) {
      const idx = host.getGames().findIndex((g) => g.url === url);
      if (idx >= 0) {
        refs.gameSelect.value = String(idx);
      }
      host.syncGameValue();
    }
    return ok;
  }

  /**
   * Load a local archive or `.skn` file and arm **Keep in Library**.
   *
   * @param {File} file - Local file from picker or drag-and-drop.
   * @returns {Promise<boolean>}
   */
  async function loadFile(file) {
    if (file.name?.toLowerCase().endsWith(".skn")) {
      return await loadSkinFile(file);
    }
    if (file.size > MAX_FILE_BYTES) {
      setStatusBanner(
        refs.statusBanner,
        "File exceeds the 512 KB maximum archive size.",
        "error",
      );
      return false;
    }
    const seq = host.beginArchiveLoad();
    /** @type {Uint8Array} */
    let bytes;
    try {
      bytes = new Uint8Array(await file.arrayBuffer());
    } catch {
      if (!host.isArchiveLoadCurrent(seq)) {
        return false;
      }
      setStatusBanner(refs.statusBanner, "Unable to read file.", "error");
      return false;
    }
    if (!host.isArchiveLoadCurrent(seq)) {
      return false;
    }
    const ok = host.loadArchiveBytes(bytes);
    if (ok) {
      host.setControlsHint("");
      if (file.name) {
        upsertCatalogItem({ kind: "game", name: file.name, bytes });
        setPendingLibraryItem("game", file.name, bytes);
      }
    }
    return ok;
  }

  /**
   * Load a local `.skn` file and arm **Keep in Library**.
   *
   * @param {File} file - Local `.skn` file.
   * @returns {Promise<boolean>}
   */
  async function loadSkinFile(file) {
    if (file.size > MAX_SKIN_BYTES) {
      setStatusBanner(
        refs.statusBanner,
        "Skin file exceeds the 4 MB maximum size.",
        "error",
      );
      return false;
    }
    const seq = host.beginSkinLoad();
    /** @type {Uint8Array} */
    let bytes;
    try {
      bytes = new Uint8Array(await file.arrayBuffer());
    } catch {
      if (!host.isSkinLoadCurrent(seq)) {
        return false;
      }
      setStatusBanner(refs.statusBanner, "Unable to read skin file.", "error");
      return false;
    }
    if (!host.isSkinLoadCurrent(seq)) {
      return false;
    }
    const ok = await host.loadSkinLocalBytes(bytes, file.name, seq);
    if (ok && file.name) {
      setPendingLibraryItem("skin", file.name, bytes);
    }
    return ok;
  }

  /**
   * Fetch and apply a JSON game catalog from `url`.
   *
   * @param {string} url - Catalog JSON URL.
   * @returns {Promise<boolean>}
   */
  async function loadCatalog(url) {
    const seq = ++catalogLoadSeq;
    const result = await fetchCatalogItems(resolveFetch(host.getView()), url);
    if (seq !== catalogLoadSeq) {
      return false;
    }
    if (!result.ok) {
      setStatusBanner(refs.statusBanner, result.message, "error");
      await restoreLibrary();
      return false;
    }
    host.setGames(result.games);
    await restoreLibrary();
    return true;
  }

  /** Invalidate any in-flight {@link loadCatalog} request. */
  function cancelCatalogLoad() {
    catalogLoadSeq += 1;
  }

  return {
    loadFromUrl,
    loadFile,
    loadSkinFile,
    loadCatalog,
    cancelCatalogLoad,
    quickSave,
    quickLoad,
    keepInLibrary,
    restoreLibrary,
    clearPendingLibrary: clearPendingLibraryItem,
  };
}
