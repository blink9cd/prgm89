/**
 * Proportional TI-89 `F_4x6` small-font measurement, wrapping, and rendering.
 *
 * Matches TI-89 AMS dialog rendering (2 px spaces and trimmed glyph widths +
 * 1 px gap) so space-padded TI-BASIC dialog text fits inside modal boxes.
 */

import { FONT_SMALL, getGlyph } from "./fonts.js";
import { LCD_H, LCD_W } from "./primitives.js";

/**
 * Compute proportional horizontal metrics for a single `FONT_SMALL` code point.
 *
 * @param {number} charCode - Unicode code point.
 * @returns {{ rows: Uint8Array, firstCol: number, lastCol: number, advance: number }}
 */
function getSmallProportionalMetrics(charCode) {
  const rows = getGlyph(FONT_SMALL, charCode);
  let orMask = 0;
  for (let gy = 0; gy < FONT_SMALL.height; gy += 1) {
    orMask |= rows[gy];
  }
  if (orMask === 0) {
    return { rows, firstCol: 0, lastCol: -1, advance: 2 };
  }
  let firstCol = FONT_SMALL.width - 1;
  let lastCol = 0;
  for (let gx = 0; gx < FONT_SMALL.width; gx += 1) {
    if (((orMask >> (FONT_SMALL.width - 1 - gx)) & 1) === 1) {
      if (gx < firstCol) firstCol = gx;
      if (gx > lastCol) lastCol = gx;
    }
  }
  return { rows, firstCol, lastCol, advance: lastCol - firstCol + 2 };
}

/**
 * Return the longest suffix of `text` that fits within `maxWidth` px in proportional `FONT_SMALL`.
 *
 * @param {string} text - Input string.
 * @param {number} maxWidth - Maximum width in pixels.
 * @returns {string}
 */
export function sliceSuffixToWidth(text, maxWidth) {
  let width = 0;
  let start = text.length;
  while (start > 0) {
    const adv = getSmallProportionalMetrics(text.charCodeAt(start - 1)).advance;
    if (width + adv > maxWidth) break;
    width += adv;
    start -= 1;
  }
  return text.slice(start);
}

/**
 * Return the longest prefix of `text` that fits within `maxWidth` px in proportional `FONT_SMALL`.
 *
 * @param {string} text - Input string.
 * @param {number} maxWidth - Maximum width in pixels.
 * @returns {string}
 */
export function slicePrefixToWidth(text, maxWidth) {
  let width = 0;
  let end = 0;
  while (end < text.length) {
    const adv = getSmallProportionalMetrics(text.charCodeAt(end)).advance;
    if (width + adv > maxWidth) break;
    width += adv;
    end += 1;
  }
  return text.slice(0, end);
}

/**
 * Measure the pixel width of `text` rendered proportionally in `FONT_SMALL`.
 *
 * @param {string} text - Input string.
 * @returns {number} Width in pixels.
 */
export function measureSmallProportional(text) {
  let width = 0;
  for (let i = 0; i < text.length; i += 1) {
    width += getSmallProportionalMetrics(text.charCodeAt(i)).advance;
  }
  return width;
}

/**
 * Draw `FONT_SMALL` text proportionally, stopping before exceeding `maxWidth`.
 *
 * @param {Uint8Array} pixels - 160x100 framebuffer pixels.
 * @param {string} text - Text to render.
 * @param {number} row - Top pixel row.
 * @param {number} col - Left pixel column.
 * @param {number} maxWidth - Maximum pixel width available.
 * @param {boolean} [invert] - Light ink on dark background when true.
 */
export function drawSmallProportional(
  pixels,
  text,
  row,
  col,
  maxWidth,
  invert = false,
) {
  const ink = invert ? 0 : 1;
  const baseRow = Math.trunc(row);
  let curCol = Math.trunc(col);
  const endCol = curCol + maxWidth;
  for (let i = 0; i < text.length; i += 1) {
    const m = getSmallProportionalMetrics(text.charCodeAt(i));
    if (curCol + m.advance > endCol) {
      break;
    }
    for (let gy = 0; gy < FONT_SMALL.height; gy += 1) {
      const py = baseRow + gy;
      if (py < 0 || py >= LCD_H) {
        continue;
      }
      const mask = m.rows[gy];
      const rowOffset = py * LCD_W;
      for (let gx = m.firstCol; gx <= m.lastCol; gx += 1) {
        const px = curCol + (gx - m.firstCol);
        if (px < 0 || px >= LCD_W) {
          continue;
        }
        if (((mask >> (FONT_SMALL.width - 1 - gx)) & 1) === 1) {
          pixels[rowOffset + px] = ink;
        }
      }
    }
    curCol += m.advance;
  }
}

/**
 * Draw `FONT_SMALL` text proportionally and centered in `[boxX, boxX + boxW)`.
 *
 * @param {Uint8Array} pixels - 160x100 framebuffer pixels.
 * @param {string} text - Text to render.
 * @param {number} row - Top pixel row.
 * @param {number} boxX - Box left column.
 * @param {number} boxW - Box width in pixels.
 * @param {number} maxWidth - Maximum pixel width available.
 * @param {boolean} [invert] - Light ink on dark background when true.
 */
export function drawSmallProportionalCentered(
  pixels,
  text,
  row,
  boxX,
  boxW,
  maxWidth,
  invert = false,
) {
  const limit = Math.min(maxWidth, boxW);
  const width = Math.min(measureSmallProportional(text), limit);
  const col = boxX + Math.floor((boxW - width) / 2);
  drawSmallProportional(pixels, text, row, col, limit, invert);
}

/**
 * Wrap `text` into lines that each fit within `maxWidth` px in proportional `FONT_SMALL`.
 *
 * Strings that already fit are returned untouched as a single line so
 * author-inserted alignment spaces are preserved verbatim.
 *
 * @param {string} text - Text line to wrap.
 * @param {number} maxWidth - Maximum pixel width per line.
 * @returns {string[]}
 */
export function wrapSmallProportional(text, maxWidth) {
  if (measureSmallProportional(text) <= maxWidth) {
    return [text];
  }
  /** @type {string[]} */
  const lines = [];
  let remaining = text;
  while (remaining.length > 0) {
    let width = 0;
    let fitIdx = 0;
    let lastSpace = -1;
    while (fitIdx < remaining.length) {
      const adv = getSmallProportionalMetrics(
        remaining.charCodeAt(fitIdx),
      ).advance;
      if (width + adv > maxWidth) {
        break;
      }
      if (remaining[fitIdx] === " ") {
        lastSpace = fitIdx;
      }
      width += adv;
      fitIdx += 1;
    }
    if (fitIdx === remaining.length) {
      lines.push(remaining);
      break;
    }
    const canBreakAtSpace =
      lastSpace > 0 && remaining.slice(0, lastSpace).trimEnd().length > 0;
    const splitAt = canBreakAtSpace ? lastSpace : Math.max(1, fitIdx);
    const chunk = remaining.slice(0, splitAt).trimEnd();
    if (chunk.length > 0) {
      lines.push(chunk);
    }
    remaining = remaining.slice(splitAt).trimStart();
  }
  return lines.length > 0 ? lines : [""];
}
