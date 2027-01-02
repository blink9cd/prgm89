/**
 * Viewport framing, label formatting, and 3D depressed-key drawing helpers for `.skn` skins.
 */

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

import { LCD_HEIGHT, LCD_WIDTH } from "../display/framebuffer.js";
import { findSkinKeyAt } from "../files/skin.js";

/**
 * @typedef {import("../display/canvas.js").LcdPoint} LcdPoint
 * @typedef {import("../files/skin.js").ParsedSkin} ParsedSkin
 * @typedef {import("../files/skin.js").SkinKeyRect} SkinKeyRect
 * @typedef {"cropped" | "full"} SkinFramingMode
 * @typedef {({ kind: "lcd", point: LcdPoint } | { kind: "key", keycode: number, rect: SkinKeyRect })} SkinHitResult
 */

/**
 * Visible viewport slice in natural `.skn` image pixels.
 *
 * @typedef {object} SkinViewport
 * @property {number} sx - Source left offset in natural skin pixels.
 * @property {number} sy - Source top offset in natural skin pixels.
 * @property {number} sw - Source width in natural skin pixels.
 * @property {number} sh - Source height in natural skin pixels.
 */

/**
 * Compute the natural-pixel viewport slice for an active `.skn` skin.
 *
 * In `"cropped"` mode, frames from the top of the skin down through the upper
 * control deck (TiEmu keys `0..19`: F1-F5, modifiers, D-pad, HOME..CLEAR) so
 * the LCD stays large and readable.
 *
 * @param {ParsedSkin} skin - Parsed TiEmu skin metadata.
 * @param {SkinFramingMode} framing - Active framing mode.
 * @returns {SkinViewport}
 */
export function computeSkinViewport(skin, framing) {
  if (framing === "full") {
    return { sx: 0, sy: 0, sw: skin.width, sh: skin.height };
  }
  let cropBottom = skin.lcdRect.bottom;
  for (const key of skin.keys) {
    if (key.index <= 19 && key.bottom > key.top && key.bottom > cropBottom) {
      cropBottom = key.bottom;
    }
  }
  const pad = Math.round(skin.height * 0.025);
  const sh = Math.max(1, Math.min(skin.height, cropBottom + pad));
  return { sx: 0, sy: 0, sw: skin.width, sh };
}

/**
 * Draw a tactile 3D depressed button by sinking the key's photographed pixels
 * down-right inside a recessed cavity with top-left inner shadow.
 *
 * @param {CanvasRenderingContext2D} ctx
 * @param {CanvasImageSource} img
 * @param {SkinKeyRect} key
 * @param {SkinViewport} vp
 */
export function drawDepressedKey(ctx, img, key, vp) {
  const { left, top, right, bottom } = key;
  const w = right - left;
  const h = bottom - top;
  const dx = left - vp.sx;
  const dy = top - vp.sy;
  const shift = Math.min(3, Math.max(1, Math.round(Math.min(w, h) * 0.05)));
  ctx.fillStyle = "rgba(10, 14, 20, 0.72)";
  ctx.fillRect(dx, dy, w, h);
  ctx.imageSmoothingEnabled = true;
  ctx.drawImage(
    img,
    left,
    top,
    w,
    h,
    dx + shift,
    dy + shift,
    Math.max(1, w - shift),
    Math.max(1, h - shift),
  );
  ctx.fillStyle = "rgba(0, 0, 0, 0.36)";
  ctx.fillRect(dx, dy, w, shift);
  ctx.fillRect(dx, dy + shift, shift, Math.max(0, h - shift));
  ctx.fillStyle = "rgba(0, 0, 0, 0.14)";
  ctx.fillRect(dx, dy, w, h);
}

/**
 * Hit-test client viewport coordinates against a framed `.skn` canvas rect.
 *
 * @param {ParsedSkin} skin
 * @param {SkinViewport} vp
 * @param {DOMRect} rect
 * @param {number} clientX
 * @param {number} clientY
 * @returns {SkinHitResult | null}
 */
export function hitTestSkinViewport(skin, vp, rect, clientX, clientY) {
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
  const sx = vp.sx + ((clientX - rect.left) / rect.width) * vp.sw;
  const sy = vp.sy + ((clientY - rect.top) / rect.height) * vp.sh;
  const { left, top, right, bottom } = skin.lcdRect;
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
  const key = findSkinKeyAt(skin, sx, sy);
  return key && key.keycode !== null
    ? { kind: "key", keycode: key.keycode, rect: key }
    : null;
}
