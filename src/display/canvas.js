/**
 * 160x100 monochrome TI-89 LCD canvas adapter and pointer hit-testing.
 *
 * Blits a headless {@link FramebufferLike} into an HTML `<canvas>` using
 * reusable `ImageData` buffers (zero per-frame heap allocation), optional
 * 3x Retina LCD micro-grid (`480x300`), and `-3..+3` hardware contrast shift.
 */

import { LCD_HEIGHT, LCD_WIDTH } from "./framebuffer.js";

/** @typedef {import("../backend.js").FramebufferLike} FramebufferLike */

/**
 * Four-channel RGBA color tuple (`0..255`).
 *
 * @typedef {readonly [number, number, number, number]} RgbaTuple
 */

/**
 * Monochrome LCD light/dark color pair.
 *
 * @typedef {object} LcdPalette
 * @property {RgbaTuple} light - RGBA color for `0` (off) pixels.
 * @property {RgbaTuple} dark - RGBA color for non-zero (on) pixels.
 */

/**
 * Supported LCD color palette identifier.
 *
 * @typedef {"classic" | "highContrast"} PaletteName
 */

/**
 * Optional configuration for {@link createCanvasAdapter}.
 *
 * @typedef {object} CanvasAdapterOptions
 * @property {PaletteName} [palette] - Initial palette name (defaults to `"classic"`).
 * @property {number} [contrast] - Initial integer contrast level (`-3..+3`, defaults to `0`).
 * @property {boolean} [grid] - Whether to render the 3x LCD micro-grid (defaults to `false`).
 */

/**
 * LCD pixel coordinate returned by {@link CanvasAdapter.clientToLcd}.
 *
 * @typedef {object} LcdPoint
 * @property {number} x - Horizontal pixel column (`0..159`).
 * @property {number} y - Vertical pixel row (`0..99`).
 */

/**
 * Canvas rendering and pointer hit-testing adapter for a 160x100 TI-89 LCD.
 *
 * @typedef {object} CanvasAdapter
 * @property {(framebuffer: FramebufferLike) => void} render - Blit a 160x100 monochrome framebuffer to the canvas.
 * @property {(name: PaletteName) => void} setPalette - Switch the active LCD palette and re-render if a frame exists.
 * @property {() => PaletteName} getPalette - Return the active LCD palette name.
 * @property {(level: number) => void} setContrast - Set integer contrast (`-3..+3`) and immediately re-render.
 * @property {() => number} getContrast - Return the active integer contrast level (`-3..+3`).
 * @property {(enabled: boolean) => void} setGrid - Enable or disable the 3x (`480x300`) LCD micro-grid and re-render.
 * @property {() => boolean} getGrid - Return whether the 3x LCD micro-grid is enabled.
 * @property {(clientX: number, clientY: number) => LcdPoint | null} clientToLcd - Map viewport pointer coordinates into `0..159 x 0..99`, or `null` when outside.
 */

const PIXEL_COUNT = LCD_WIDTH * LCD_HEIGHT;

/** Minimum supported hardware LCD contrast level (`♦-`). */
export const MIN_CONTRAST = -3;

/** Maximum supported hardware LCD contrast level (`♦+`). */
export const MAX_CONTRAST = 3;

/** Backing resolution multiplier when the Retina LCD micro-grid is enabled. */
export const GRID_SCALE = 3;

const GRID_WIDTH = LCD_WIDTH * GRID_SCALE;
const GRID_HEIGHT = LCD_HEIGHT * GRID_SCALE;
const CONTRAST_DARK_STEP = 12;
const CONTRAST_LIGHT_STEP = 6;
const GRID_SEAM_DELTA = -10;

/**
 * Built-in TI-89 LCD color palettes.
 *
 * @type {Readonly<Record<PaletteName, LcdPalette>>}
 */
export const LCD_PALETTES = Object.freeze({
  classic: Object.freeze({
    light: Object.freeze(/** @type {RgbaTuple} */ ([155, 175, 140, 255])),
    dark: Object.freeze(/** @type {RgbaTuple} */ ([24, 34, 24, 255])),
  }),
  highContrast: Object.freeze({
    light: Object.freeze(/** @type {RgbaTuple} */ ([245, 248, 244, 255])),
    dark: Object.freeze(/** @type {RgbaTuple} */ ([15, 20, 15, 255])),
  }),
});

/**
 * Normalize a requested palette name, falling back to `"classic"` for unknown values.
 *
 * @param {string | undefined} name - Requested palette identifier.
 * @returns {PaletteName}
 */
function resolvePaletteName(name) {
  return name === "highContrast" ? "highContrast" : "classic";
}

/**
 * Normalize an arbitrary contrast value to an integer in `[-3, 3]`.
 *
 * @param {unknown} level - Requested contrast level.
 * @returns {number} Integer contrast level (`-3..+3`), defaulting to `0`.
 */
export function normalizeContrast(level) {
  if (typeof level !== "number" || !Number.isFinite(level)) {
    return 0;
  }
  const clamped = Math.min(
    MAX_CONTRAST,
    Math.max(MIN_CONTRAST, Math.round(level)),
  );
  return clamped === 0 ? 0 : clamped;
}

/**
 * Clamp a single 8-bit RGB channel value to `0..255`.
 *
 * @param {number} value - Unclamped channel value.
 * @returns {number}
 */
function clampChannel(value) {
  return Math.min(255, Math.max(0, Math.round(value)));
}

/**
 * Shift RGB channels of an RGBA tuple by `delta`, preserving alpha.
 *
 * @param {RgbaTuple} color - Base RGBA color.
 * @param {number} delta - Signed luminance offset.
 * @returns {RgbaTuple}
 */
function shiftRgba(color, delta) {
  return [
    clampChannel(color[0] + delta),
    clampChannel(color[1] + delta),
    clampChannel(color[2] + delta),
    color[3],
  ];
}

/**
 * Resolve effective light, dark, and micro-grid seam colors for a palette and contrast level.
 *
 * @param {PaletteName} paletteName - Active LCD palette.
 * @param {number} contrast - Normalized integer contrast (`-3..+3`).
 * @returns {{ light: RgbaTuple, dark: RgbaTuple, seam: RgbaTuple }}
 */
function resolveEffectiveColors(paletteName, contrast) {
  const base = LCD_PALETTES[paletteName];
  if (contrast === 0) {
    return {
      light: base.light,
      dark: base.dark,
      seam: shiftRgba(base.light, GRID_SEAM_DELTA),
    };
  }
  const light = shiftRgba(base.light, -contrast * CONTRAST_LIGHT_STEP);
  const dark = shiftRgba(base.dark, -contrast * CONTRAST_DARK_STEP);
  return {
    light,
    dark,
    seam: shiftRgba(light, GRID_SEAM_DELTA),
  };
}

/**
 * Write an RGBA tuple into `rgba` at byte offset `offset`.
 *
 * @param {Uint8ClampedArray} rgba - Target pixel buffer.
 * @param {number} offset - Starting byte offset.
 * @param {RgbaTuple} color - RGBA color tuple.
 */
function writeRgba(rgba, offset, color) {
  rgba[offset] = color[0];
  rgba[offset + 1] = color[1];
  rgba[offset + 2] = color[2];
  rgba[offset + 3] = color[3];
}

/**
 * Create a 160x100 TI-89 LCD canvas adapter bound to `canvas`.
 *
 * Configures the backing canvas size (`160x100`, or `480x300` when `grid` is
 * enabled), disables image smoothing, and reuses allocated `ImageData` buffers
 * across all subsequent frames.
 *
 * @param {HTMLCanvasElement} canvas - Target `<canvas>` element.
 * @param {CanvasAdapterOptions} [options] - Optional adapter configuration.
 * @returns {CanvasAdapter}
 */
export function createCanvasAdapter(canvas, options = {}) {
  const rawCtx = canvas.getContext("2d");
  if (!rawCtx) {
    throw new Error("Unable to acquire 2D canvas rendering context.");
  }
  const ctx = rawCtx;

  /** @type {PaletteName} */
  let activePalette = resolvePaletteName(options.palette);
  let activeContrast = normalizeContrast(options.contrast);
  let gridEnabled = options.grid === true;

  /** @type {ImageData | null} */
  let standardImageData = null;
  /** @type {ImageData | null} */
  let gridImageData = null;
  /** @type {FramebufferLike | null} */
  let lastFramebuffer = null;

  function syncCanvasSize() {
    canvas.width = gridEnabled ? GRID_WIDTH : LCD_WIDTH;
    canvas.height = gridEnabled ? GRID_HEIGHT : LCD_HEIGHT;
    ctx.imageSmoothingEnabled = false;
  }

  /** @returns {ImageData} */
  function getActiveImageData() {
    if (gridEnabled) {
      gridImageData ??= ctx.createImageData(GRID_WIDTH, GRID_HEIGHT);
      return gridImageData;
    }
    standardImageData ??= ctx.createImageData(LCD_WIDTH, LCD_HEIGHT);
    return standardImageData;
  }

  syncCanvasSize();
  getActiveImageData();

  /**
   * Blit monochrome pixels (or an empty LCD when `pixels` is `null`) into the
   * active reusable `ImageData` buffer and commit via `putImageData`.
   *
   * @param {Uint8Array | null} pixels - Source monochrome pixel buffer, or `null` for blank.
   */
  function blitPixels(pixels) {
    const { light, dark, seam } = resolveEffectiveColors(
      activePalette,
      activeContrast,
    );
    const imageData = getActiveImageData();
    const rgba = imageData.data;
    const pixelLength = pixels ? pixels.length : 0;

    if (!gridEnabled) {
      for (let i = 0; i < PIXEL_COUNT; i += 1) {
        const color =
          pixels !== null && i < pixelLength && pixels[i] !== 0 ? dark : light;
        writeRgba(rgba, i * 4, color);
      }
      ctx.putImageData(imageData, 0, 0);
      return;
    }

    for (let y = 0; y < LCD_HEIGHT; y += 1) {
      const rowBase = y * LCD_WIDTH;
      const dstY = y * GRID_SCALE;
      const row0 = dstY * GRID_WIDTH;
      const row1 = (dstY + 1) * GRID_WIDTH;
      const row2 = (dstY + 2) * GRID_WIDTH;
      for (let x = 0; x < LCD_WIDTH; x += 1) {
        const idx = rowBase + x;
        const color =
          pixels !== null && idx < pixelLength && pixels[idx] !== 0
            ? dark
            : light;
        const dstX = x * GRID_SCALE;
        writeRgba(rgba, (row0 + dstX) * 4, color);
        writeRgba(rgba, (row0 + dstX + 1) * 4, color);
        writeRgba(rgba, (row1 + dstX) * 4, color);
        writeRgba(rgba, (row1 + dstX + 1) * 4, color);
        writeRgba(rgba, (row0 + dstX + 2) * 4, seam);
        writeRgba(rgba, (row1 + dstX + 2) * 4, seam);
        writeRgba(rgba, (row2 + dstX) * 4, seam);
        writeRgba(rgba, (row2 + dstX + 1) * 4, seam);
        writeRgba(rgba, (row2 + dstX + 2) * 4, seam);
      }
    }
    ctx.putImageData(imageData, 0, 0);
  }

  function rerenderCurrent() {
    blitPixels(lastFramebuffer ? lastFramebuffer.pixels : null);
  }

  /**
   * Blit a monochrome framebuffer into the reusable `ImageData` and draw it.
   *
   * @param {FramebufferLike} framebuffer - Source 160x100 monochrome framebuffer.
   */
  function render(framebuffer) {
    lastFramebuffer = framebuffer;
    blitPixels(framebuffer.pixels);
  }

  /**
   * Switch the active LCD palette and immediately re-render the last frame,
   * or fill an empty LCD with the new palette's light background color.
   *
   * @param {PaletteName} name - Palette name (`"classic"` or `"highContrast"`).
   */
  function setPalette(name) {
    activePalette = resolvePaletteName(name);
    rerenderCurrent();
  }

  /**
   * Return the active LCD palette identifier.
   *
   * @returns {PaletteName}
   */
  function getPalette() {
    return activePalette;
  }

  /**
   * Set the active hardware LCD contrast level (`-3..+3`) and re-render.
   *
   * @param {number} level - Desired contrast level (clamped to `[-3, 3]`).
   */
  function setContrast(level) {
    activeContrast = normalizeContrast(level);
    rerenderCurrent();
  }

  /**
   * Return the active integer LCD contrast level (`-3..+3`).
   *
   * @returns {number}
   */
  function getContrast() {
    return activeContrast;
  }

  /**
   * Toggle the 3x (`480x300`) Retina LCD micro-grid backing buffer and re-render.
   *
   * @param {boolean} enabled - Whether to render the 3x pixel micro-grid.
   */
  function setGrid(enabled) {
    const next = Boolean(enabled);
    if (next === gridEnabled) {
      return;
    }
    gridEnabled = next;
    syncCanvasSize();
    rerenderCurrent();
  }

  /**
   * Return whether the 3x Retina LCD micro-grid is enabled.
   *
   * @returns {boolean}
   */
  function getGrid() {
    return gridEnabled;
  }

  /**
   * Map viewport client coordinates into `0..159 x 0..99` LCD coordinates.
   *
   * @param {number} clientX - Viewport X coordinate.
   * @param {number} clientY - Viewport Y coordinate.
   * @returns {LcdPoint | null} Clamped LCD pixel coordinates, or `null` if outside.
   */
  function clientToLcd(clientX, clientY) {
    const rect = canvas.getBoundingClientRect();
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

    const x = Math.min(
      LCD_WIDTH - 1,
      Math.max(0, Math.floor(((clientX - rect.left) / rect.width) * LCD_WIDTH)),
    );
    const y = Math.min(
      LCD_HEIGHT - 1,
      Math.max(
        0,
        Math.floor(((clientY - rect.top) / rect.height) * LCD_HEIGHT),
      ),
    );
    return { x, y };
  }

  return {
    render,
    setPalette,
    getPalette,
    setContrast,
    getContrast,
    setGrid,
    getGrid,
    clientToLcd,
  };
}
