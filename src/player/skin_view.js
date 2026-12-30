/**
 * Runtime `.skn` canvas compositor, tactile 3D button animator, and pointer
 * hit-tester for `<prgm89-player>`.
 *
 * Renders an active TiEmu `.skn` JPEG image, composites the 160x100 LCD
 * canvas directly into the skin's `lcdRect` (nearest-neighbor when
 * upscaling, smoothed when downscaling), and draws tactile 3D depressed
 * key feedback with zero inline styles.
 */

import { LCD_HEIGHT, LCD_WIDTH } from "../display/framebuffer.js";
import { findSkinKeyAt } from "../files/skin.js";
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

export { decodeSkinImage, fetchSkinBytes, loadAndDecodeSkin };

/**
 * Normalize a skin filename into its dropdown catalog display label.
 *
 * @param {string} fileName - Raw skin filename or label.
 * @param {string} [fallbackName] - Fallback label when stripping `.skn` yields empty.
 * @returns {string}
 */
export function formatSkinLabel(fileName, fallbackName = "Custom Skin") {
  return fileName.replace(/\.skn$/i, "") || fallbackName || "Custom Skin";
}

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
 * Skin canvas compositor handle returned by {@link createSkinRenderer}.
 *
 * @typedef {object} SkinRenderer
 * @property {() => ParsedSkin | null} getSkin
 * @property {(skin: ParsedSkin | null, image: CanvasImageSource | null, objectUrl?: string | null) => void} setSkin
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
 * Draw a tactile 3D depressed button by sinking the key's photographed pixels
 * down-right inside a recessed cavity with top-left inner shadow.
 *
 * @param {CanvasRenderingContext2D} ctx
 * @param {CanvasImageSource} img
 * @param {SkinKeyRect} key
 */
function drawDepressedKey(ctx, img, key) {
  const { left, top, right, bottom } = key;
  const w = right - left;
  const h = bottom - top;
  const shift = Math.min(3, Math.max(1, Math.round(Math.min(w, h) * 0.05)));
  ctx.fillStyle = "rgba(10, 14, 20, 0.72)";
  ctx.fillRect(left, top, w, h);
  ctx.imageSmoothingEnabled = true;
  ctx.drawImage(
    img,
    left,
    top,
    w,
    h,
    left + shift,
    top + shift,
    Math.max(1, w - shift),
    Math.max(1, h - shift),
  );
  ctx.fillStyle = "rgba(0, 0, 0, 0.36)";
  ctx.fillRect(left, top, w, shift);
  ctx.fillRect(left, top + shift, shift, Math.max(0, h - shift));
  ctx.fillStyle = "rgba(0, 0, 0, 0.14)";
  ctx.fillRect(left, top, w, h);
}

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
    const { left, top, right, bottom } = activeSkin.lcdRect;
    const destWidth = right - left;
    const destHeight = bottom - top;
    // Preserve 3x micro-grid seams when downscaling 480x300 into smaller skin lcdRects.
    ctx.imageSmoothingEnabled =
      lcdCanvas.width > destWidth || lcdCanvas.height > destHeight;
    ctx.drawImage(lcdCanvas, left, top, destWidth, destHeight);
  }

  function redrawSkin() {
    const skin = /** @type {ParsedSkin} */ (activeSkin);
    const img = /** @type {CanvasImageSource} */ (activeImage);
    ctx.imageSmoothingEnabled = true;
    ctx.drawImage(img, 0, 0, skin.width, skin.height);
    renderLcd();
    if (highlightedKey) {
      drawDepressedKey(ctx, img, highlightedKey);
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
      skinCanvas.width = activeSkin.width;
      skinCanvas.height = activeSkin.height;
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
    if (!activeSkin) {
      return null;
    }
    const rect = skinCanvas.getBoundingClientRect();
    if (
      !Number.isFinite(clientX) ||
      !Number.isFinite(clientY) ||
      rect.width <= 0 ||
      rect.height <= 0 ||
      clientX < rect.left ||
      clientX >= rect.right ||
      clientY < rect.top ||
      clientY >= rect.bottom
    ) {
      return null;
    }

    const sx = ((clientX - rect.left) / rect.width) * activeSkin.width;
    const sy = ((clientY - rect.top) / rect.height) * activeSkin.height;
    const { left, top, right, bottom } = activeSkin.lcdRect;

    if (sx >= left && sx < right && sy >= top && sy < bottom) {
      const x = Math.min(
        LCD_WIDTH - 1,
        Math.max(0, Math.floor(((sx - left) / (right - left)) * LCD_WIDTH)),
      );
      const y = Math.min(
        LCD_HEIGHT - 1,
        Math.max(0, Math.floor(((sy - top) / (bottom - top)) * LCD_HEIGHT)),
      );
      return { kind: "lcd", point: { x, y } };
    }

    const key = findSkinKeyAt(activeSkin, sx, sy);
    if (key && key.keycode !== null) {
      return { kind: "key", keycode: key.keycode, rect: key };
    }
    return null;
  }

  function dispose() {
    releaseActive();
    activeSkin = null;
  }

  return {
    getSkin: () => activeSkin,
    setSkin,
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
    }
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
    refs.skinSelect.value = "";
    syncSkinValue();
  }

  return {
    getSkins: () => skins,
    setSkins,
    getRenderer: () => renderer,
    ensureRenderer,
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
