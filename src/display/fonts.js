/**
 * TI-89 monochrome bitmap fonts (`4x6`, `6x8`, `8x10`) and glyph decoder.
 *
 * Exposes the three standard TI-89 system font descriptors (`FONT_SMALL`,
 * `FONT_MEDIUM`, `FONT_LARGE`) and `getGlyph(font, charCode)`, which returns a
 * cached `Uint8Array` of row bitmasks (MSB at bit `font.width - 1`).
 */

import {
  LARGE_ASCII_HEX,
  LARGE_SYMBOLS,
  MEDIUM_ASCII_HEX,
  MEDIUM_SYMBOLS,
  SMALL_ASCII_HEX,
  SMALL_SYMBOLS,
} from "./font_data.js";

const ASCII_START = 0x20;
const ASCII_END = 0x7e;
const FALLBACK_CHAR_CODE = 0x3f; // '?'

/**
 * Monochrome bitmap font descriptor.
 *
 * @typedef {object} BitmapFont
 * @property {"small" | "medium" | "large"} id - Stable font identifier.
 * @property {number} width - Cell width in pixels.
 * @property {number} height - Cell height in pixels.
 * @property {number} hexDigitsPerRow - Hex digits encoded per bitmap row.
 * @property {string} asciiHex - Concatenated hex bitmaps for ASCII `0x20..0x7E`.
 * @property {Readonly<Record<number, string>>} symbols - Extra Unicode symbol bitmaps.
 * @property {Map<number, Uint8Array>} cache - Decoded glyph cache keyed by code point.
 */

/** @type {BitmapFont} */
export const FONT_SMALL = Object.freeze({
  id: "small",
  width: 4,
  height: 6,
  hexDigitsPerRow: 1,
  asciiHex: SMALL_ASCII_HEX,
  symbols: SMALL_SYMBOLS,
  cache: new Map(),
});

/** @type {BitmapFont} */
export const FONT_MEDIUM = Object.freeze({
  id: "medium",
  width: 6,
  height: 8,
  hexDigitsPerRow: 2,
  asciiHex: MEDIUM_ASCII_HEX,
  symbols: MEDIUM_SYMBOLS,
  cache: new Map(),
});

/** @type {BitmapFont} */
export const FONT_LARGE = Object.freeze({
  id: "large",
  width: 8,
  height: 10,
  hexDigitsPerRow: 2,
  asciiHex: LARGE_ASCII_HEX,
  symbols: LARGE_SYMBOLS,
  cache: new Map(),
});

/**
 * Resolve the hex bitmap string for a Unicode code point in the given font.
 *
 * @param {BitmapFont} font - Font descriptor.
 * @param {number} charCode - Unicode code point.
 * @returns {string} Hex string of length `font.height * font.hexDigitsPerRow`.
 */
function lookupGlyphHex(font, charCode) {
  const glyphHexLen = font.height * font.hexDigitsPerRow;
  if (charCode >= ASCII_START && charCode <= ASCII_END) {
    const start = (charCode - ASCII_START) * glyphHexLen;
    return font.asciiHex.slice(start, start + glyphHexLen);
  }
  const symbolHex = font.symbols[charCode];
  if (symbolHex !== undefined) {
    return symbolHex;
  }
  const fallbackStart = (FALLBACK_CHAR_CODE - ASCII_START) * glyphHexLen;
  return font.asciiHex.slice(fallbackStart, fallbackStart + glyphHexLen);
}

/**
 * Decode a monochrome glyph bitmap for `charCode` in `font`.
 *
 * Each element of the returned `Uint8Array` (length `font.height`) is a row
 * bitmask where bit `font.width - 1 - x` represents pixel column `x`.
 *
 * @param {BitmapFont} font - Target bitmap font (`FONT_SMALL`, `FONT_MEDIUM`, or `FONT_LARGE`).
 * @param {number} charCode - Unicode code point to look up.
 * @returns {Uint8Array} Row-bitmask array of length `font.height`.
 */
export function getGlyph(font, charCode) {
  const cached = font.cache.get(charCode);
  if (cached !== undefined) {
    return cached;
  }
  const hex = lookupGlyphHex(font, charCode);
  const rows = new Uint8Array(font.height);
  const step = font.hexDigitsPerRow;
  for (let y = 0; y < font.height; y += 1) {
    rows[y] = Number.parseInt(hex.slice(y * step, (y + 1) * step), 16);
  }
  font.cache.set(charCode, rows);
  return rows;
}
