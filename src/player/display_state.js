/**
 * Display and UI preference state controller for `<prgm89-player>`.
 *
 * Manages speed mode, LCD palette, 3x micro-grid, `-3..+3` contrast, and
 * saved skin selection while keeping Shadow DOM buttons, the canvas adapter,
 * `.skn` skin compositing, and `localStorage` in sync.
 */

import { normalizeContrast } from "../display/canvas.js";
import {
  loadPlayerPrefs,
  normalizeSkinFraming,
  normalizeSpeedMode,
  resolveStorage,
  restoreSavedCatalogSkin,
  savePlayerPrefs,
} from "./prefs.js";

/**
 * @typedef {import("../display/canvas.js").CanvasAdapter} CanvasAdapter
 * @typedef {import("../display/canvas.js").CanvasAdapterOptions} CanvasAdapterOptions
 * @typedef {import("../display/canvas.js").PaletteName} PaletteName
 * @typedef {import("./dom.js").PlayerDomRefs} PlayerDomRefs
 * @typedef {import("./prefs.js").SkinFramingMode} SkinFramingMode
 * @typedef {import("./prefs.js").SpeedMode} SpeedMode
 * @typedef {import("./skin_view.js").SkinController} SkinController
 */

/**
 * Display state controller handle returned by {@link createDisplayState}.
 *
 * @typedef {object} PlayerDisplayState
 * @property {(hasSpeedAttr: boolean, hasPaletteAttr: boolean) => void} loadFromStorage
 * @property {() => CanvasAdapterOptions} getAdapterOptions
 * @property {() => SpeedMode} getSpeed
 * @property {(mode: string) => void} setSpeed
 * @property {() => PaletteName} getPalette
 * @property {(name: string) => void} setPalette
 * @property {() => SkinFramingMode} getSkinFraming
 * @property {(mode: string) => void} setSkinFraming
 * @property {() => void} toggleSkinFraming
 * @property {() => boolean} getGrid
 * @property {(enabled: boolean) => void} setGrid
 * @property {() => number} getContrast
 * @property {(level: number) => void} setContrast
 * @property {(delta: number) => number} adjustContrast
 * @property {(name: string) => void} setSavedSkinName
 * @property {(loadBytes: (b: Uint8Array) => Promise<boolean>, loadFromUrl: (u: string) => Promise<boolean>, syncSkinValue: () => void) => void} restoreSavedSkin
 */

/**
 * Create the display/preference state controller for `<prgm89-player>`.
 *
 * @param {PlayerDomRefs} refs - Shadow DOM element references.
 * @param {SkinController} skinCtrl - Skin controller for re-compositing LCD changes.
 * @param {() => Window | null} getView - Resolves the current host `Window`.
 * @param {() => CanvasAdapter | null} getAdapter - Resolves the active LCD canvas adapter.
 * @returns {PlayerDisplayState}
 */
export function createDisplayState(refs, skinCtrl, getView, getAdapter) {
  /** @type {SpeedMode} */
  let speed = "authentic";
  /** @type {PaletteName} */
  let palette = "classic";
  /** @type {SkinFramingMode} */
  let skinFraming = "cropped";
  let grid = false;
  let contrast = 0;
  let gridExplicit = false;
  let contrastExplicit = false;
  let framingExplicit = false;
  let savedSkinName = "";

  function persist() {
    savePlayerPrefs(resolveStorage(getView()), {
      speed,
      palette,
      skinName: savedSkinName,
      skinFraming,
      grid,
      contrast,
    });
  }

  /** @param {string} mode */
  function setSpeed(mode) {
    speed = normalizeSpeedMode(mode);
    refs.speedSelect.value = speed;
    if (getAdapter()) {
      persist();
    }
  }

  /** @param {string} name */
  function setPalette(name) {
    palette = name === "highContrast" ? "highContrast" : "classic";
    refs.paletteSelect.value = palette;
    const adapter = getAdapter();
    if (adapter) {
      adapter.setPalette(palette);
      skinCtrl.renderLcd();
      persist();
    }
  }

  function syncFramingControls() {
    refs.skinFramingSelect.value = skinFraming;
    refs.cropBtn.textContent = skinFraming === "full" ? "Full Body" : "Cropped";
    skinCtrl.setFraming(skinFraming);
  }

  /** @param {string} mode */
  function setSkinFraming(mode) {
    skinFraming = normalizeSkinFraming(mode);
    framingExplicit = true;
    syncFramingControls();
    if (getAdapter()) {
      persist();
    }
  }

  function syncDisplayControls() {
    refs.gridBtn.setAttribute("aria-pressed", String(grid));
    refs.contrastVal.textContent =
      contrast > 0 ? `+${contrast}` : String(contrast);
    refs.contrastDecBtn.disabled = contrast <= -3;
    refs.contrastIncBtn.disabled = contrast >= 3;
  }

  /** @param {boolean} enabled */
  function setGrid(enabled) {
    grid = Boolean(enabled);
    gridExplicit = true;
    syncDisplayControls();
    const adapter = getAdapter();
    if (adapter) {
      adapter.setGrid(grid);
      skinCtrl.renderLcd();
      persist();
    }
  }

  /** @param {number} level */
  function setContrast(level) {
    contrast = normalizeContrast(level);
    contrastExplicit = true;
    syncDisplayControls();
    const adapter = getAdapter();
    if (adapter) {
      adapter.setContrast(contrast);
      skinCtrl.renderLcd();
      persist();
    }
  }

  /**
   * Adjust LCD contrast by a signed delta (`+1` for `♦+`, `-1` for `♦-`).
   *
   * @param {number} delta - Signed contrast step.
   * @returns {number} Resulting clamped contrast level (`-3..+3`).
   */
  function adjustContrast(delta) {
    const step =
      typeof delta === "number" && Number.isFinite(delta) ? delta : 0;
    setContrast(contrast + step);
    return contrast;
  }

  /**
   * Hydrate persisted preferences from `localStorage` on element connect.
   *
   * @param {boolean} hasSpeedAttr - Whether a `speed` HTML attribute overrides storage.
   * @param {boolean} hasPaletteAttr - Whether a `palette` HTML attribute overrides storage.
   */
  function loadFromStorage(hasSpeedAttr, hasPaletteAttr) {
    const prefs = loadPlayerPrefs(resolveStorage(getView()));
    if (!hasSpeedAttr) setSpeed(prefs.speed);
    if (!hasPaletteAttr) setPalette(prefs.palette);
    savedSkinName = prefs.skinName;
    if (!framingExplicit) skinFraming = prefs.skinFraming;
    if (!gridExplicit) grid = prefs.grid;
    if (!contrastExplicit) contrast = prefs.contrast;
    syncFramingControls();
    syncDisplayControls();
  }

  return {
    loadFromStorage,
    getAdapterOptions: () => ({ palette, grid, contrast }),
    getSpeed: () => speed,
    setSpeed,
    getPalette: () => palette,
    setPalette,
    getSkinFraming: () => skinFraming,
    setSkinFraming,
    toggleSkinFraming: () =>
      setSkinFraming(skinFraming === "cropped" ? "full" : "cropped"),
    getGrid: () => grid,
    setGrid,
    getContrast: () => contrast,
    setContrast,
    adjustContrast,
    setSavedSkinName: (name) => {
      savedSkinName = name;
      persist();
    },
    restoreSavedSkin: (loadBytes, loadFromUrl, syncSkinValue) => {
      restoreSavedCatalogSkin(
        skinCtrl,
        refs.skinSelect,
        savedSkinName,
        loadBytes,
        loadFromUrl,
        syncSkinValue,
      );
    },
  };
}
