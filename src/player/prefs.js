/**
 * Resilient `localStorage` persistence for `<prgm89-player>` UI preferences.
 */

import { normalizeContrast } from "../display/canvas.js";

/** Storage key for persisted player preferences. */
export const PREFS_STORAGE_KEY = "prgm89:v1:prefs";

/**
 * Execution speed mode (`"authentic"`, `"fast"`, or `"turbo"`).
 *
 * @typedef {"authentic" | "fast" | "turbo"} SpeedMode
 */

/**
 * External `.skn` framing mode (`"cropped"` or `"full"`).
 *
 * @typedef {"cropped" | "full"} SkinFramingMode
 */

/**
 * Persisted player UI preferences.
 *
 * @typedef {object} PlayerPrefs
 * @property {SpeedMode} speed - Execution speed mode.
 * @property {"classic" | "highContrast"} palette - LCD color palette.
 * @property {string} skinName - Selected catalog skin name, or `""` for built-in.
 * @property {SkinFramingMode} skinFraming - Cropped or full-body `.skn` framing.
 * @property {boolean} grid - Whether the 3x Retina LCD micro-grid is enabled.
 * @property {number} contrast - Integer LCD contrast level (`-3..+3`).
 */

/**
 * Normalize an arbitrary framing value to `"cropped"` or `"full"`.
 *
 * @param {unknown} value - Raw framing preference.
 * @returns {SkinFramingMode}
 */
export function normalizeSkinFraming(value) {
  return value === "full" ? "full" : "cropped";
}

/** Display labels for each {@link SpeedMode}. */
export const SPEED_LABELS = Object.freeze({
  authentic: "Authentic",
  fast: "Fast",
  turbo: "Turbo",
});

/**
 * Normalize an arbitrary speed string (defaulting unknown values to `"authentic"`) to a valid {@link SpeedMode}.
 *
 * @param {unknown} value - Raw speed preference or attribute value.
 * @returns {SpeedMode}
 */
export function normalizeSpeedMode(value) {
  if (value === "fast" || value === "turbo") {
    return value;
  }
  return "authentic";
}

/**
 * Minimal storage interface compatible with `window.localStorage`.
 *
 * @typedef {object} PrefsStorage
 * @property {(key: string) => string | null} getItem
 * @property {(key: string, value: string) => void} setItem
 */

/**
 * Safely resolve `localStorage` from a browser `Window`-like view.
 *
 * @param {{ localStorage?: PrefsStorage } | null | undefined} view - Host view.
 * @returns {PrefsStorage | null}
 */
export function resolveStorage(view) {
  if (!view) {
    return null;
  }
  try {
    return view.localStorage ?? null;
  } catch {
    return null;
  }
}

/**
 * Load and normalize persisted player preferences from `storage`.
 *
 * Falls back to defaults when storage is unavailable, empty, or corrupt.
 *
 * @param {PrefsStorage | null | undefined} storage - Browser storage object.
 * @returns {PlayerPrefs}
 */
export function loadPlayerPrefs(storage) {
  /** @type {PlayerPrefs} */
  const defaults = {
    speed: "authentic",
    palette: "classic",
    skinName: "",
    skinFraming: "cropped",
    grid: false,
    contrast: 0,
  };
  if (!storage) {
    return defaults;
  }
  /** @type {string | null} */
  let raw;
  try {
    raw = storage.getItem(PREFS_STORAGE_KEY);
  } catch {
    return defaults;
  }
  if (!raw) {
    return defaults;
  }
  try {
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") {
      return defaults;
    }
    return {
      speed: normalizeSpeedMode(parsed.speed),
      palette: parsed.palette === "highContrast" ? "highContrast" : "classic",
      skinName: typeof parsed.skinName === "string" ? parsed.skinName : "",
      skinFraming: normalizeSkinFraming(parsed.skinFraming),
      grid: parsed.grid === true,
      contrast: normalizeContrast(parsed.contrast),
    };
  } catch {
    return defaults;
  }
}

/**
 * Persist player preferences to `storage` under {@link PREFS_STORAGE_KEY}.
 *
 * @param {PrefsStorage | null | undefined} storage - Browser storage object.
 * @param {PlayerPrefs} prefs - Preferences snapshot to store.
 * @returns {boolean} `true` if saved, `false` if storage was unavailable or threw.
 */
export function savePlayerPrefs(storage, prefs) {
  if (!storage) {
    return false;
  }
  try {
    storage.setItem(
      PREFS_STORAGE_KEY,
      JSON.stringify({
        speed: prefs.speed,
        palette: prefs.palette,
        skinName: prefs.skinName,
        skinFraming: normalizeSkinFraming(prefs.skinFraming),
        grid: Boolean(prefs.grid),
        contrast: normalizeContrast(prefs.contrast),
      }),
    );
    return true;
  } catch {
    return false;
  }
}

/**
 * Restore a saved catalog skin by name when no skin is currently loaded.
 *
 * @param {import("./skin_view.js").SkinController} skinCtrl - Skin controller.
 * @param {HTMLSelectElement} skinSelect - Skin `<select>` element.
 * @param {string} savedSkinName - Persisted skin name.
 * @param {(bytes: Uint8Array) => Promise<boolean>} loadBytes - Load inline skin bytes.
 * @param {(url: string) => Promise<boolean>} loadFromUrl - Fetch and load remote skin.
 * @param {() => void} syncSkinValue - Syncs `skinSelect.value` with event rollback state.
 */
export function restoreSavedCatalogSkin(
  skinCtrl,
  skinSelect,
  savedSkinName,
  loadBytes,
  loadFromUrl,
  syncSkinValue,
) {
  if (!savedSkinName || skinCtrl.getRenderer()?.getSkin()) {
    return;
  }
  const skins = skinCtrl.getSkins();
  const idx = skins.findIndex((s) => s.name === savedSkinName);
  if (idx < 0) {
    return;
  }
  const item = skins[idx];
  const pending = item.bytes
    ? loadBytes(item.bytes)
    : item.url
      ? loadFromUrl(item.url)
      : null;
  if (pending) {
    void pending.then((ok) => {
      if (ok && skinCtrl.getSkins()[idx] === item) {
        skinSelect.value = String(idx);
        syncSkinValue();
      }
    });
  }
}
