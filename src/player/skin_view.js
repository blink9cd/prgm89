/**
 * Runtime `.skn` canvas compositor, tactile 3D button animator, and pointer
 * hit-tester for `<prgm89-player>`.
 *
 * Renders an active TiEmu `.skn` JPEG image, composites the 160x100 LCD
 * canvas directly into the skin's `lcdRect` (nearest-neighbor when
 * upscaling, smoothed when downscaling), and draws tactile 3D depressed
 * key feedback with zero inline styles.
 */

import {
  clearStatusBanner,
  renderGameOptions,
  setStatusBanner,
} from "./dom.js";
import {
  decodeSkinImage,
  fetchSkinBytes,
  loadAndDecodeSkin,
  releaseDecodedSkin,
} from "./skin_decode.js";
import {
  computeSkinViewport,
  drawDepressedKey,
  formatSkinLabel,
  hitTestSkinViewport,
} from "./skin_viewport.js";

export {
  computeSkinViewport,
  decodeSkinImage,
  fetchSkinBytes,
  formatSkinLabel,
  loadAndDecodeSkin,
};

/**
 * @typedef {import("../display/canvas.js").LcdPoint} LcdPoint
 * @typedef {import("../files/skin.js").ParsedSkin} ParsedSkin
 * @typedef {import("../files/skin.js").SkinKeyRect} SkinKeyRect
 * @typedef {import("./dom.js").PlayerDomRefs} PlayerDomRefs
 * @typedef {import("./skin_decode.js").DecodedSkinImageResult} DecodedSkinImageResult
 */

/**
 * Catalog entry describing an available `.skn` skin for `<prgm89-player>`.
 *
 * @typedef {object} SkinCatalogItem
 * @property {string} name - Display name shown in the skin selector.
 * @property {string} [url] - Optional remote URL to a `.skn` file.
 * @property {Uint8Array} [bytes] - Optional preloaded `.skn` binary bytes.
 */

/**
 * Result of hit-testing a viewport click against the active skin canvas.
 *
 * @typedef {(
 *   | { kind: "lcd", point: LcdPoint }
 *   | { kind: "key", keycode: number, rect: SkinKeyRect }
 * )} SkinHitResult
 */

/**
 * @typedef {import("./skin_viewport.js").SkinFramingMode} SkinFramingMode
 * @typedef {import("./skin_viewport.js").SkinViewport} SkinViewport
 */

/**
 * Skin canvas compositor handle returned by {@link createSkinRenderer}.
 *
 * @typedef {object} SkinRenderer
 * @property {() => ParsedSkin | null} getSkin
 * @property {(skin: ParsedSkin | null, image: CanvasImageSource | null, objectUrl?: string | null) => void} setSkin
 * @property {() => SkinFramingMode} getFraming
 * @property {(mode: SkinFramingMode) => void} setFraming
 * @property {() => void} renderLcd
 * @property {(rect: SkinKeyRect | null) => void} pressKeyRect
 * @property {(keycode: number | null) => void} highlightKey
 * @property {(clientX: number, clientY: number) => SkinHitResult | null} hitTest
 * @property {() => void} dispose
 */

/** Minimum depressed visual duration (ms) for quick pointer taps on a skin key. */
const SKIN_MIN_PRESS_MS = 90;
/** Depressed visual flash duration (ms) for physical keyboard presses in skin mode. */
const SKIN_KEY_FLASH_MS = 140;

/**
 * Create a canvas compositor that draws an active `.skn` photo and blits
 * `lcdCanvas` into its `lcdRect`.
 *
 * @param {HTMLCanvasElement} skinCanvas - Full-skin display `<canvas>`.
 * @param {HTMLCanvasElement} lcdCanvas - Source 160x100 monochrome LCD `<canvas>`.
 * @param {{ revokeObjectURL?: typeof URL.revokeObjectURL }} [urlApi] - Optional URL revocation API.
 * @returns {SkinRenderer}
 */
export function createSkinRenderer(skinCanvas, lcdCanvas, urlApi) {
  const rawCtx = skinCanvas.getContext("2d");
  if (!rawCtx) {
    throw new Error("Unable to acquire 2D canvas context for skin renderer.");
  }
  const ctx = rawCtx;

  /** @type {ParsedSkin | null} */
  let activeSkin = null;
  /** @type {CanvasImageSource | null} */
  let activeImage = null;
  /** @type {string | null} */
  let activeObjectUrl = null;
  /** @type {SkinKeyRect | null} */
  let highlightedKey = null;
  /** @type {SkinFramingMode} */
  let framing = "cropped";

  function getViewport() {
    return computeSkinViewport(/** @type {ParsedSkin} */ (activeSkin), framing);
  }

  function releaseActive() {
    releaseDecodedSkin(activeImage, activeObjectUrl, urlApi);
    activeImage = null;
    activeObjectUrl = null;
    highlightedKey = null;
  }

  function renderLcd() {
    if (!activeSkin || !activeImage) {
      return;
    }
    const vp = getViewport();
    const { left, top, right, bottom } = activeSkin.lcdRect;
    const destWidth = right - left;
    const destHeight = bottom - top;
    // Preserve 3x micro-grid seams when downscaling 480x300 into smaller skin lcdRects.
    ctx.imageSmoothingEnabled =
      lcdCanvas.width > destWidth || lcdCanvas.height > destHeight;
    ctx.drawImage(lcdCanvas, left - vp.sx, top - vp.sy, destWidth, destHeight);
  }

  function redrawSkin() {
    const skin = /** @type {ParsedSkin} */ (activeSkin);
    const img = /** @type {CanvasImageSource} */ (activeImage);
    const vp = getViewport();
    skinCanvas.width = vp.sw;
    skinCanvas.height = vp.sh;
    ctx.imageSmoothingEnabled = true;
    if (
      vp.sx === 0 &&
      vp.sy === 0 &&
      vp.sw === skin.width &&
      vp.sh === skin.height
    ) {
      ctx.drawImage(img, 0, 0, vp.sw, vp.sh);
    } else {
      ctx.drawImage(img, vp.sx, vp.sy, vp.sw, vp.sh, 0, 0, vp.sw, vp.sh);
    }
    renderLcd();
    if (highlightedKey) {
      drawDepressedKey(ctx, img, highlightedKey, vp);
    }
  }

  /** @param {SkinFramingMode} mode */
  function setFraming(mode) {
    const next = mode === "full" ? "full" : "cropped";
    if (next === framing) {
      return;
    }
    framing = next;
    if (activeSkin && activeImage) {
      redrawSkin();
    }
  }

  /**
   * @param {ParsedSkin | null} skin
   * @param {CanvasImageSource | null} image
   * @param {string | null} [objectUrl=null]
   */
  function setSkin(skin, image, objectUrl = null) {
    releaseActive();
    activeSkin = skin;
    activeImage = image;
    activeObjectUrl = objectUrl;
    if (activeSkin && activeImage) {
      redrawSkin();
    }
  }

  /** @param {SkinKeyRect | null} rect */
  function pressKeyRect(rect) {
    if (!activeSkin || !activeImage) {
      return;
    }
    const next =
      rect && rect.right > rect.left && rect.bottom > rect.top ? rect : null;
    if (next === highlightedKey) {
      return;
    }
    highlightedKey = next;
    redrawSkin();
  }

  /** @param {number | null} keycode */
  function highlightKey(keycode) {
    if (!activeSkin || !activeImage) {
      return;
    }
    const next =
      keycode === null
        ? null
        : (activeSkin.keys.find(
            (k) =>
              k.keycode === keycode && k.right > k.left && k.bottom > k.top,
          ) ?? null);
    pressKeyRect(next);
  }

  /**
   * @param {number} clientX
   * @param {number} clientY
   * @returns {SkinHitResult | null}
   */
  function hitTest(clientX, clientY) {
    if (!activeSkin) return null;
    return hitTestSkinViewport(
      activeSkin,
      getViewport(),
      skinCanvas.getBoundingClientRect(),
      clientX,
      clientY,
    );
  }

  function dispose() {
    releaseActive();
    activeSkin = null;
  }

  return {
    getSkin: () => activeSkin,
    setSkin,
    getFraming: () => framing,
    setFraming,
    renderLcd,
    pressKeyRect,
    highlightKey,
    hitTest,
    dispose,
  };
}

/**
 * High-level skin catalog, loading, key animation, and stage visibility controller.
 *
 * @typedef {object} SkinController
 * @property {() => SkinCatalogItem[]} getSkins
 * @property {(list: SkinCatalogItem[]) => void} setSkins
 * @property {() => SkinRenderer | null} getRenderer
 * @property {(view: Window) => void} ensureRenderer
 * @property {(mode: SkinFramingMode) => void} setFraming
 * @property {() => void} renderLcd
 * @property {(rect: SkinKeyRect) => void} pressKeyRect
 * @property {() => void} releaseKey
 * @property {(keycode: number) => void} flashKeycode
 * @property {() => number} beginSkinLoad
 * @property {(seq: number) => boolean} isSkinLoadCurrent
 * @property {(bytes: Uint8Array, view: Window, onApplied: () => void) => Promise<boolean>} loadBytes
 * @property {(url: string, fetchFn: typeof fetch, view: Window, onApplied: () => void) => Promise<boolean>} loadFromUrl
 * @property {(bytes: Uint8Array, fileName: string, view: Window, onApplied: () => void, expectedSeq?: number) => Promise<boolean>} loadLocalBytes
 * @property {() => void} clear
 * @property {() => void} dispose
 */

/**
 * Create the `<prgm89-player>` skin controller coordinating catalog state,
 * `.skn` loading, depressed key animations, and built-in/skin chassis switching.
 *
 * @param {PlayerDomRefs} refs - Shadow DOM element references.
 * @param {() => void} syncSkinValue - Syncs `skinSelect.value` with event rollback state.
 * @returns {SkinController}
 */
export function createSkinController(refs, syncSkinValue) {
  /** @type {SkinCatalogItem[]} */
  let skins = [];
  /** @type {SkinRenderer | null} */
  let renderer = null;
  /** @type {SkinFramingMode} */
  let framing = "cropped";
  /** @type {Pick<Window, "setTimeout" | "clearTimeout">} */
  let timerHost = globalThis;
  /** @type {number | null} */
  let pressTimer = null;
  let pressedAt = 0;
  let isHeld = false;
  let requestSeq = 0;

  function cancelPressTimer() {
    if (pressTimer !== null) {
      timerHost.clearTimeout(pressTimer);
      pressTimer = null;
    }
  }

  /** @param {SkinCatalogItem[]} list */
  function setSkins(list) {
    skins = Array.isArray(list) ? [...list] : [];
    renderGameOptions(refs.skinSelect, skins);
    syncSkinValue();
  }

  /** @param {Window & { URL?: typeof URL }} view */
  function ensureRenderer(view) {
    timerHost = view;
    if (!renderer) {
      renderer = createSkinRenderer(refs.skinCanvas, refs.canvas, view.URL);
      renderer.setFraming(framing);
    }
  }

  /** @param {SkinFramingMode} mode */
  function setFraming(mode) {
    framing = mode === "full" ? "full" : "cropped";
    renderer?.setFraming(framing);
  }

  /** @param {SkinKeyRect} rect */
  function pressKeyRect(rect) {
    cancelPressTimer();
    isHeld = true;
    pressedAt = Date.now();
    renderer?.pressKeyRect(rect);
  }

  function releaseKey() {
    if (!isHeld) {
      return;
    }
    isHeld = false;
    const remaining = SKIN_MIN_PRESS_MS - (Date.now() - pressedAt);
    if (remaining > 0) {
      pressTimer = timerHost.setTimeout(() => {
        pressTimer = null;
        renderer?.pressKeyRect(null);
      }, remaining);
      return;
    }
    renderer?.pressKeyRect(null);
  }

  /** @param {number} keycode */
  function flashKeycode(keycode) {
    cancelPressTimer();
    isHeld = false;
    renderer?.highlightKey(keycode);
    pressTimer = timerHost.setTimeout(() => {
      pressTimer = null;
      renderer?.pressKeyRect(null);
    }, SKIN_KEY_FLASH_MS);
  }

  /**
   * @param {Uint8Array} bytes
   * @param {Window} view
   * @param {() => void} onApplied
   * @param {number} [expectedSeq]
   */
  async function loadBytes(bytes, view, onApplied, expectedSeq) {
    const seq = expectedSeq ?? (requestSeq += 1);
    const loaded = await loadAndDecodeSkin(bytes, view);
    if (seq !== requestSeq) {
      if (loaded.ok) {
        const urlApi = /** @type {Window & { URL?: typeof URL }} */ (view).URL;
        releaseDecodedSkin(loaded.image, loaded.objectUrl, urlApi);
      }
      return false;
    }
    if (!loaded.ok) {
      setStatusBanner(refs.statusBanner, loaded.message, "error");
      return false;
    }
    renderer?.setSkin(loaded.skin, loaded.image, loaded.objectUrl);
    refs.builtinChassis.hidden = true;
    refs.skinStage.hidden = false;
    refs.cropBtn.hidden = false;
    clearStatusBanner(refs.statusBanner);
    onApplied();
    return true;
  }

  /**
   * @param {string} url
   * @param {typeof fetch} fetchFn
   * @param {Window} view
   * @param {() => void} onApplied
   */
  async function loadFromUrl(url, fetchFn, view, onApplied) {
    const seq = (requestSeq += 1);
    const result = await fetchSkinBytes(fetchFn, url);
    if (seq !== requestSeq) {
      return false;
    }
    if (!result.ok) {
      setStatusBanner(refs.statusBanner, result.message, "error");
      return false;
    }
    const ok = await loadBytes(result.bytes, view, onApplied, seq);
    if (ok) {
      const idx = skins.findIndex((s) => s.url === url);
      if (idx >= 0) {
        refs.skinSelect.value = String(idx);
      }
      syncSkinValue();
    }
    return ok;
  }

  /**
   * Load a local `.skn` binary buffer, decode it, and upsert it into the skin selector.
   *
   * @param {Uint8Array} bytes
   * @param {string} fileName
   * @param {Window} view
   * @param {() => void} onApplied
   * @param {number} [expectedSeq]
   */
  async function loadLocalBytes(bytes, fileName, view, onApplied, expectedSeq) {
    const ok = await loadBytes(bytes, view, onApplied, expectedSeq);
    if (ok) {
      const label = formatSkinLabel(fileName, renderer?.getSkin()?.name);
      const next = [...skins];
      const idx = next.findIndex((s) => s.name === label);
      if (idx >= 0) {
        next[idx] = { name: label, bytes };
      } else {
        next.push({ name: label, bytes });
      }
      setSkins(next);
      refs.skinSelect.value = String(idx >= 0 ? idx : next.length - 1);
      syncSkinValue();
    }
    return ok;
  }

  function clear() {
    requestSeq += 1;
    cancelPressTimer();
    isHeld = false;
    renderer?.setSkin(null, null, null);
    refs.builtinChassis.hidden = false;
    refs.skinStage.hidden = true;
    refs.cropBtn.hidden = true;
    refs.skinSelect.value = "";
    syncSkinValue();
  }

  return {
    getSkins: () => skins,
    setSkins,
    getRenderer: () => renderer,
    ensureRenderer,
    setFraming,
    renderLcd: () => renderer?.renderLcd(),
    pressKeyRect,
    releaseKey,
    flashKeycode,
    beginSkinLoad: () => ++requestSeq,
    isSkinLoadCurrent: (seq) => seq === requestSeq,
    loadBytes,
    loadFromUrl,
    loadLocalBytes,
    clear,
    dispose: () => {
      requestSeq += 1;
      cancelPressTimer();
      isHeld = false;
      renderer?.dispose();
    },
  };
}
