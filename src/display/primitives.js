/**
 * Low-level monochrome bitmap drawing primitives for the 160x100 TI-89 LCD.
 *
 * Provides clipped rectangle fills, bordered modal boxes with drop shadows,
 * and bitmap glyph string rendering without any DOM dependencies.
 */

import { FONT_SMALL, getGlyph } from "./fonts.js";

/** @typedef {import("./fonts.js").BitmapFont} BitmapFont */

/** TI-89 LCD width in pixels. */
export const LCD_W = 160;

/** TI-89 LCD height in pixels. */
export const LCD_H = 100;

/** Maximum pixel circle radius to bound midpoint-circle iteration count. */
export const MAX_CIRCLE_RADIUS = 512;

/**
 * Apply a single pixel write mode (`1` = on, `0` = off, `-1` = xor) to `buf`.
 *
 * @param {Uint8Array} buf - Target monochrome pixel buffer.
 * @param {number} width - Buffer width in pixels.
 * @param {number} height - Buffer height in pixels.
 * @param {number} row - Pixel row.
 * @param {number} col - Pixel column.
 * @param {number} mode - `1` on, `0` off, or `-1` invert.
 */
export function applyPixelMode(buf, width, height, row, col, mode) {
  if (row < 0 || row >= height || col < 0 || col >= width) {
    return;
  }
  const idx = row * width + col;
  if (mode === 0) {
    buf[idx] = 0;
  } else if (mode === -1) {
    buf[idx] ^= 1;
  } else {
    buf[idx] = 1;
  }
}

/**
 * Draw a horizontal line across the full width of `buf` at `row`.
 *
 * @param {Uint8Array} buf - Target monochrome pixel buffer.
 * @param {number} width - Buffer width in pixels.
 * @param {number} height - Buffer height in pixels.
 * @param {number} row - Pixel row.
 * @param {number} [mode] - `1` (on, default), `0` (off), or `-1` (invert).
 */
export function drawPixelHorz(buf, width, height, row, mode = 1) {
  if (!Number.isFinite(row)) {
    return;
  }
  const r = Math.trunc(row);
  if (r < 0 || r >= height) {
    return;
  }
  for (let col = 0; col < width; col += 1) {
    applyPixelMode(buf, width, height, r, col, mode);
  }
}

/**
 * Draw a vertical line across the full height of `buf` at `col`.
 *
 * @param {Uint8Array} buf - Target monochrome pixel buffer.
 * @param {number} width - Buffer width in pixels.
 * @param {number} height - Buffer height in pixels.
 * @param {number} col - Pixel column.
 * @param {number} [mode] - `1` (on, default), `0` (off), or `-1` (invert).
 */
export function drawPixelVert(buf, width, height, col, mode = 1) {
  if (!Number.isFinite(col)) {
    return;
  }
  const c = Math.trunc(col);
  if (c < 0 || c >= width) {
    return;
  }
  for (let row = 0; row < height; row += 1) {
    applyPixelMode(buf, width, height, row, c, mode);
  }
}

/**
 * Draw a monochrome pixel circle using the midpoint circle algorithm.
 *
 * Guards non-finite inputs and clamps radius to {@link MAX_CIRCLE_RADIUS}.
 * Avoids double-plotting cardinal and diagonal pixels so XOR (`mode = -1`)
 * toggles each circle pixel exactly once.
 *
 * @param {Uint8Array} buf - Target monochrome pixel buffer.
 * @param {number} width - Buffer width in pixels.
 * @param {number} height - Buffer height in pixels.
 * @param {number} row - Center row.
 * @param {number} col - Center column.
 * @param {number} radius - Circle radius in pixels.
 * @param {number} [mode] - `1` (on, default), `0` (off), or `-1` (invert).
 */
export function drawPixelCircle(
  buf,
  width,
  height,
  row,
  col,
  radius,
  mode = 1,
) {
  if (
    !Number.isFinite(row) ||
    !Number.isFinite(col) ||
    !Number.isFinite(radius)
  ) {
    return;
  }
  const cy = Math.trunc(row);
  const cx = Math.trunc(col);
  const rawR = Math.trunc(radius);
  if (rawR < 0) {
    return;
  }
  if (rawR === 0) {
    applyPixelMode(buf, width, height, cy, cx, mode);
    return;
  }
  const r = Math.min(rawR, MAX_CIRCLE_RADIUS);
  let x = r;
  let y = 0;
  let d = 1 - r;
  while (x >= y) {
    if (y === 0) {
      applyPixelMode(buf, width, height, cy, cx + x, mode);
      applyPixelMode(buf, width, height, cy, cx - x, mode);
      applyPixelMode(buf, width, height, cy + x, cx, mode);
      applyPixelMode(buf, width, height, cy - x, cx, mode);
    } else if (x === y) {
      applyPixelMode(buf, width, height, cy + y, cx + x, mode);
      applyPixelMode(buf, width, height, cy + y, cx - x, mode);
      applyPixelMode(buf, width, height, cy - y, cx + x, mode);
      applyPixelMode(buf, width, height, cy - y, cx - x, mode);
    } else {
      applyPixelMode(buf, width, height, cy + y, cx + x, mode);
      applyPixelMode(buf, width, height, cy + y, cx - x, mode);
      applyPixelMode(buf, width, height, cy - y, cx + x, mode);
      applyPixelMode(buf, width, height, cy - y, cx - x, mode);
      applyPixelMode(buf, width, height, cy + x, cx + y, mode);
      applyPixelMode(buf, width, height, cy + x, cx - y, mode);
      applyPixelMode(buf, width, height, cy - x, cx + y, mode);
      applyPixelMode(buf, width, height, cy - x, cx - y, mode);
    }
    y += 1;
    if (d < 0) {
      d += 2 * y + 1;
    } else {
      x -= 1;
      d += 2 * (y - x) + 1;
    }
  }
}

/**
 * Fill a clipped rectangle in a monochrome pixel buffer.
 *
 * @param {Uint8Array} buf - Target pixel buffer.
 * @param {number} width - Buffer width in pixels.
 * @param {number} height - Buffer height in pixels.
 * @param {number} x - Left column.
 * @param {number} y - Top row.
 * @param {number} w - Rectangle width.
 * @param {number} h - Rectangle height.
 * @param {0 | 1} value - Fill pixel value (`0` light, `1` dark).
 */
export function drawRect(buf, width, height, x, y, w, h, value) {
  const x0 = Math.max(0, Math.trunc(x));
  const y0 = Math.max(0, Math.trunc(y));
  const x1 = Math.min(width, Math.trunc(x + w));
  const y1 = Math.min(height, Math.trunc(y + h));
  for (let py = y0; py < y1; py += 1) {
    const rowOffset = py * width;
    for (let px = x0; px < x1; px += 1) {
      buf[rowOffset + px] = value;
    }
  }
}

/**
 * Draw a 1 px bordered modal box with a TI-89 drop shadow.
 *
 * @param {Uint8Array} buf - Target pixel buffer.
 * @param {number} width - Buffer width in pixels.
 * @param {number} height - Buffer height in pixels.
 * @param {number} x - Left column.
 * @param {number} y - Top row.
 * @param {number} w - Box width.
 * @param {number} h - Box height.
 */
export function drawModalBox(buf, width, height, x, y, w, h) {
  drawRect(buf, width, height, x + 1, y + 1, w, h, 1);
  drawRect(buf, width, height, x, y, w, h, 0);
  drawRect(buf, width, height, x, y, w, 1, 1);
  drawRect(buf, width, height, x, y + h - 1, w, 1, 1);
  drawRect(buf, width, height, x, y, 1, h, 1);
  drawRect(buf, width, height, x + w - 1, y, 1, h, 1);
}

/**
 * Render a string onto a monochrome pixel buffer with safe bounds clipping.
 *
 * @param {Uint8Array} buf - Target pixel buffer.
 * @param {number} width - Buffer width in pixels.
 * @param {number} height - Buffer height in pixels.
 * @param {string} text - Text to render.
 * @param {number} row - Top pixel row.
 * @param {number} col - Left pixel column.
 * @param {BitmapFont} font - Bitmap font descriptor.
 * @param {boolean} [invert] - When true, draws light ink on dark background.
 * @param {boolean} [opaque] - When true, also fills background pixels of each glyph cell.
 */
export function drawTextOnBuffer(
  buf,
  width,
  height,
  text,
  row,
  col,
  font,
  invert = false,
  opaque = false,
) {
  const baseRow = Math.trunc(row);
  let curCol = Math.trunc(col);
  const ink = invert ? 0 : 1;
  const bg = invert ? 1 : 0;
  for (let i = 0; i < text.length; i += 1) {
    const rows = getGlyph(font, text.charCodeAt(i));
    for (let gy = 0; gy < font.height; gy += 1) {
      const py = baseRow + gy;
      if (py < 0 || py >= height) {
        continue;
      }
      const mask = rows[gy];
      const rowOffset = py * width;
      for (let gx = 0; gx < font.width; gx += 1) {
        const px = curCol + gx;
        if (px < 0 || px >= width) {
          continue;
        }
        if (((mask >> (font.width - 1 - gx)) & 1) === 1) {
          buf[rowOffset + px] = ink;
        } else if (opaque) {
          buf[rowOffset + px] = bg;
        }
      }
    }
    curCol += font.width;
  }
}

/**
 * Draw `FONT_SMALL` text at `(row, col)` on a 160x100 framebuffer.
 *
 * @param {Uint8Array} pixels - 160x100 framebuffer pixels.
 * @param {string} text - Text to render.
 * @param {number} row - Top pixel row.
 * @param {number} col - Left pixel column.
 * @param {boolean} [invert] - Light ink on dark background when true.
 */
export function drawSmall(pixels, text, row, col, invert = false) {
  drawTextOnBuffer(pixels, LCD_W, LCD_H, text, row, col, FONT_SMALL, invert);
}

/**
 * Draw `FONT_SMALL` text centered horizontally inside `[boxX, boxX + boxW)`.
 *
 * @param {Uint8Array} pixels - 160x100 framebuffer pixels.
 * @param {string} text - Text to render.
 * @param {number} row - Top pixel row.
 * @param {number} boxX - Box left column.
 * @param {number} boxW - Box width in pixels.
 * @param {boolean} [invert] - Light ink on dark background when true.
 */
export function drawSmallCentered(
  pixels,
  text,
  row,
  boxX,
  boxW,
  invert = false,
) {
  const col = boxX + Math.floor((boxW - text.length * FONT_SMALL.width) / 2);
  drawSmall(pixels, text, row, col, invert);
}

/**
 * Validate a monochrome pixel array (`0` or `1` entries) of exact `expectedLen`.
 *
 * @param {unknown} raw - Candidate pixel array or `Uint8Array`.
 * @param {number} expectedLen - Required buffer length.
 * @returns {Uint8Array | null} Copy of validated pixels, or `null` when invalid.
 */
export function validateMonoBuffer(raw, expectedLen) {
  if (
    !(Array.isArray(raw) || raw instanceof Uint8Array) ||
    raw.length !== expectedLen
  ) {
    return null;
  }
  const out = new Uint8Array(expectedLen);
  for (let i = 0; i < expectedLen; i += 1) {
    const v = raw[i];
    if (v !== 0 && v !== 1) return null;
    out[i] = v;
  }
  return out;
}

/**
 * Validate a serialized framebuffer snapshot payload without mutating any buffer.
 *
 * @param {unknown} data - Untrusted framebuffer snapshot.
 * @param {number} expectedLen - Required pixel buffer length (`160 * 77`).
 * @param {number} maxCursorRow - Maximum valid IO scroll cursor row.
 * @returns {{ ok: true, graphPixels: Uint8Array, ioPixels: Uint8Array, screenMode: "graph" | "io", ioCursorRow: number } | { ok: false, message: string }}
 */
export function parseBufferSnapshot(data, expectedLen, maxCursorRow) {
  if (!data || typeof data !== "object" || Array.isArray(data)) {
    return { ok: false, message: "Framebuffer snapshot must be an object" };
  }
  const rec = /** @type {Record<string, unknown>} */ (data);
  const graphPixels = validateMonoBuffer(rec.graphPixels, expectedLen);
  const ioPixels = validateMonoBuffer(rec.ioPixels, expectedLen);
  if (!graphPixels || !ioPixels) {
    return { ok: false, message: "Invalid framebuffer pixel buffer" };
  }
  if (rec.screenMode !== "graph" && rec.screenMode !== "io") {
    return { ok: false, message: "Invalid framebuffer screenMode" };
  }
  if (
    typeof rec.ioCursorRow !== "number" ||
    !Number.isInteger(rec.ioCursorRow) ||
    rec.ioCursorRow < 0 ||
    rec.ioCursorRow > maxCursorRow
  ) {
    return { ok: false, message: "Invalid framebuffer ioCursorRow" };
  }
  return {
    ok: true,
    graphPixels,
    ioPixels,
    screenMode: rec.screenMode,
    ioCursorRow: rec.ioCursorRow,
  };
}
