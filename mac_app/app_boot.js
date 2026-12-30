/**
 * Desktop bootstrap for `<prgm89-player>` inside the macOS WKWebView app.
 *
 * Registers `<prgm89-player>`, loads the dynamic `user-catalog.json` served by
 * the native `prgm89://app/` scheme handler, merges the bundled demo program,
 * wires native PNG export and window-wide drag-and-drop, and exposes a host
 * bridge for Finder double-click, Dock drop, and File menu open commands.
 */

import { MAX_SKIN_BYTES, definePlayer } from "../src/index.js";
import {
  MAX_FILE_BYTES,
  PREFS_STORAGE_KEY,
  resolveStorage,
} from "../src/player/index.js";

/**
 * @typedef {{ name: string, url: string, controls?: string }} CatalogEntry
 * @typedef {{
 *   games?: CatalogEntry[],
 *   skins?: CatalogEntry[],
 *   defaultSkinUrl?: string | null,
 *   defaultGameUrl?: string | null,
 * }} UserCatalogPayload
 * @typedef {{ postMessage: (payload: unknown) => void }} WebKitMessageHandler
 * @typedef {Window & {
 *   __prgm89OpenFromHost?: (kind: string, base64Data: string) => Promise<boolean>,
 *   __prgm89ReloadCatalog?: () => Promise<void>,
 *   __prgm89HostError?: (message: string) => void,
 *   __prgm89LibrarySaveResult?: (ok: boolean, name: string, errorMessage?: string) => void,
 *   webkit?: {
 *     messageHandlers?: {
 *       savePng?: WebKitMessageHandler,
 *       saveToLibrary?: WebKitMessageHandler,
 *       openPanelHint?: WebKitMessageHandler,
 *     },
 *   },
 * }} Prgm89HostWindow
 */

definePlayer();

const SNAKE_URL = new URL("../samples/demo_snake89.89p", import.meta.url).href;
const DEMO_URL = new URL("../samples/demo_hello.89p", import.meta.url).href;
const CATALOG_URL = new URL("../user-catalog.json", import.meta.url).href;

/** @type {CatalogEntry[]} */
const BUNDLED_DEMOS = [
  {
    name: "Snake89 (demo_snake89.89p)",
    url: SNAKE_URL,
    controls: "Arrow keys to steer · ENTER to restart · ESC to end",
  },
  {
    name: "Hello Demo (demo_hello.89p)",
    url: DEMO_URL,
    controls: "Press ENTER to continue · click Keypad for digits",
  },
];

/**
 * Decode a base64 payload handed over from the native macOS host.
 *
 * @param {string} base64Data - Standard base64-encoded binary content.
 * @returns {Uint8Array}
 */
function decodeBase64Bytes(base64Data) {
  const binary = atob(base64Data);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

/**
 * Encode raw bytes to standard base64 without exceeding call-stack limits.
 *
 * @param {Uint8Array} bytes - Binary payload.
 * @returns {string}
 */
function encodeBytesToBase64(bytes) {
  const CHUNK_SIZE = 0x8000;
  let binary = "";
  for (let i = 0; i < bytes.length; i += CHUNK_SIZE) {
    const slice = bytes.subarray(i, i + CHUNK_SIZE);
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary);
}

/**
 * Return true if `localStorage` already holds an explicit player skin preference.
 *
 * @returns {boolean}
 */
function hasSavedSkinPreference() {
  const storage = resolveStorage(window);
  if (!storage) {
    return false;
  }
  try {
    const raw = storage.getItem(PREFS_STORAGE_KEY);
    if (!raw) {
      return false;
    }
    const parsed = /** @type {unknown} */ (JSON.parse(raw));
    return Boolean(
      parsed &&
      typeof parsed === "object" &&
      "skinName" in parsed &&
      typeof (/** @type {{ skinName?: unknown }} */ (parsed).skinName) ===
        "string",
    );
  } catch {
    return false;
  }
}

/**
 * Fetch the dynamic catalog from the native `prgm89://app/user-catalog.json` endpoint.
 *
 * @returns {Promise<UserCatalogPayload>}
 */
async function fetchUserCatalog() {
  try {
    const response = await fetch(CATALOG_URL);
    if (!response.ok) {
      return {};
    }
    const parsed = /** @type {unknown} */ (await response.json());
    if (parsed && typeof parsed === "object") {
      return /** @type {UserCatalogPayload} */ (parsed);
    }
  } catch {
    // Fall back to the bundled demo if the catalog endpoint is unavailable.
  }
  return {};
}

const player =
  /** @type {InstanceType<typeof import("../src/index.js").Prgm89PlayerElement> | null} */ (
    document.getElementById("player")
  );
const hostWindow = /** @type {Prgm89HostWindow} */ (window);

let hostOpenedSkin = false;
let hostOpenedArchive = false;
/** @type {Promise<void>} */
let opQueue = Promise.resolve();

/**
 * Serialize async catalog and host-open operations to prevent cold-launch races.
 *
 * @template T
 * @param {() => Promise<T>} task - Async operation to run exclusively.
 * @returns {Promise<T>}
 */
function enqueueOp(task) {
  const next = opQueue.then(task, task);
  opQueue = next.then(
    () => undefined,
    () => undefined,
  );
  return next;
}

/**
 * Display a native host error message inside the player's status banner.
 *
 * @param {string} message - Human-readable error text.
 */
function showHostError(message) {
  const banner = player?.shadowRoot?.querySelector(".prgm89-status");
  if (!(banner instanceof HTMLElement)) {
    return;
  }
  banner.className = "prgm89-status prgm89-status-error";
  banner.textContent = message;
  banner.hidden = false;
}

/**
 * Handle explicit native macOS Library save completion or failure.
 *
 * @param {boolean} ok - Whether the asset was persisted to Library.
 * @param {string} name - Saved filename (or attempted filename on failure).
 * @param {string} [errorMessage] - Optional human-readable error message on failure.
 */
function handleLibrarySaveResult(ok, name, errorMessage) {
  const banner = player?.shadowRoot?.querySelector(".prgm89-status");
  if (banner instanceof HTMLElement) {
    banner.className = ok
      ? "prgm89-status prgm89-status-info"
      : "prgm89-status prgm89-status-error";
    const failReason = errorMessage || "Could not save file to Library.";
    banner.textContent = ok
      ? `Saved ${name} to Library.`
      : `${failReason} Reload or drop the file again to retry.`;
    banner.hidden = false;
  }
}

/**
 * Populate the player's game and skin dropdowns and optionally load defaults.
 *
 * @param {boolean} loadDefaults - Whether to auto-load the default skin and game.
 * @returns {Promise<void>}
 */
function syncCatalog(loadDefaults) {
  return enqueueOp(async () => {
    if (!player) {
      return;
    }
    const catalog = await fetchUserCatalog();
    const userGames = Array.isArray(catalog.games) ? catalog.games : [];
    const userSkins = Array.isArray(catalog.skins) ? catalog.skins : [];

    player.games = [...userGames, ...BUNDLED_DEMOS];
    player.skins = userSkins;

    if (!loadDefaults) {
      return;
    }
    if (
      !hostOpenedSkin &&
      !hasSavedSkinPreference() &&
      typeof catalog.defaultSkinUrl === "string" &&
      catalog.defaultSkinUrl
    ) {
      await player.loadSkinFromUrl(catalog.defaultSkinUrl);
    }
    if (!hostOpenedArchive) {
      const initialGameUrl =
        typeof catalog.defaultGameUrl === "string" && catalog.defaultGameUrl
          ? catalog.defaultGameUrl
          : SNAKE_URL;
      const loaded = await player.loadFromUrl(initialGameUrl);
      if (loaded) {
        const idx = player.games.findIndex((g) => g.url === initialGameUrl);
        if (idx >= 0) {
          const gameSelect = player.shadowRoot?.querySelector(
            ".prgm89-game-select",
          );
          if (gameSelect instanceof HTMLSelectElement) {
            gameSelect.value = String(idx);
          }
          player.setControlsHint(player.games[idx].controls ?? "");
        }
      }
    }
  });
}

/**
 * Open a file delivered by the native macOS host.
 *
 * @param {string} kind - `"skin"` or `"archive"`.
 * @param {string} base64Data - Base64-encoded file bytes.
 * @returns {Promise<boolean>}
 */
function openFromHost(kind, base64Data) {
  if (kind === "skin") {
    hostOpenedSkin = true;
  } else {
    hostOpenedArchive = true;
  }
  return enqueueOp(async () => {
    if (!player) {
      return false;
    }
    /** @type {Uint8Array} */
    let bytes;
    try {
      bytes = decodeBase64Bytes(base64Data);
    } catch {
      showHostError("Could not decode file delivered by macOS.");
      return false;
    }
    if (kind === "skin") {
      if (bytes.length > MAX_SKIN_BYTES) {
        showHostError("File exceeds the 4 MB maximum skin size.");
        return false;
      }
      return await player.loadSkinBytes(bytes);
    }
    if (bytes.length > MAX_FILE_BYTES) {
      showHostError("File exceeds the 512 KB maximum archive size.");
      return false;
    }
    const ok = await player.loadArchiveBytes(bytes);
    if (ok) {
      player.setControlsHint("");
    }
    return ok;
  });
}

/**
 * Wire native PNG export and per-button file picker hints onto `<prgm89-player>`.
 */
function wireNativeHostHooks() {
  if (!player) {
    return;
  }
  player.onExportPng = async (blob, filename) => {
    const handler = hostWindow.webkit?.messageHandlers?.savePng;
    if (!handler || typeof handler.postMessage !== "function") {
      return false;
    }
    const bytes = new Uint8Array(await blob.arrayBuffer());
    handler.postMessage({ filename, base64: encodeBytesToBase64(bytes) });
    return true;
  };

  player.onSaveToLibrary = async (item) => {
    const handler = hostWindow.webkit?.messageHandlers?.saveToLibrary;
    if (!handler || typeof handler.postMessage !== "function") {
      return false;
    }
    handler.postMessage({
      kind: item.kind,
      name: item.name,
      base64: encodeBytesToBase64(item.bytes),
    });
    return true;
  };

  player.shadowRoot?.addEventListener(
    "click",
    (event) => {
      const hintHandler = hostWindow.webkit?.messageHandlers?.openPanelHint;
      if (!hintHandler || !(event.target instanceof Element)) {
        return;
      }
      if (event.target.closest(".prgm89-load-skin-btn")) {
        hintHandler.postMessage({ extensions: ["skn"] });
      } else if (event.target.closest(".prgm89-load-btn")) {
        hintHandler.postMessage({ extensions: ["89g", "89p"] });
      }
    },
    true,
  );
}

/**
 * Capture file drops anywhere in the window margin outside `.prgm89-chassis`.
 */
function wireWindowDropFallback() {
  document.addEventListener("dragover", (event) => {
    event.preventDefault();
    if (event.dataTransfer) {
      event.dataTransfer.dropEffect = "copy";
    }
  });
  document.addEventListener("drop", (event) => {
    if (event.defaultPrevented) {
      return;
    }
    event.preventDefault();
    const file = event.dataTransfer?.files?.[0];
    if (file && player) {
      void player.loadFile(file);
    }
  });
}

wireNativeHostHooks();
wireWindowDropFallback();

hostWindow.__prgm89OpenFromHost = openFromHost;
hostWindow.__prgm89HostError = showHostError;
hostWindow.__prgm89LibrarySaveResult = handleLibrarySaveResult;
hostWindow.__prgm89ReloadCatalog = async () => {
  await syncCatalog(false);
};

void syncCatalog(true);
