/**
 * TiEmu v2.00 `.skn` calculator skin binary parser and key hit-tester.
 *
 * Parses the TiEmu v2.00 skin header (metadata, LCD palette colors, calculator
 * model string, LCD bounding rectangle, key hit rectangles, and embedded JPEG
 * image dimensions) with strict bounds checking and zero runtime dependencies.
 */

import { createErrorResult } from "../backend.js";
import { TI89_KEYS } from "../player/keymap.js";

/** @typedef {import("../backend.js").ErrorResult} ErrorResult */

/** Maximum accepted `.skn` file size in bytes (4 MiB). */
export const MAX_SKIN_BYTES = 4 * 1024 * 1024;

/** Maximum number of key rectangles accepted in a skin header. */
export const MAX_SKIN_KEYS = 256;

/** Maximum accepted skin JPEG width or height in pixels. */
export const MAX_SKIN_DIMENSION = 4096;

/** Maximum accepted skin JPEG pixel area (`width * height`). */
export const MAX_SKIN_PIXELS = MAX_SKIN_DIMENSION * MAX_SKIN_DIMENSION;

const HEADER_PREFIX_BYTES = 24;
const MAGIC_BYTES = 16;
const CALC_TYPE_BYTES = 8;
const EXPECTED_MAGIC = "TiEmu v2.00";
const ENDIAN_LE_TIEMU = 0xfeedbabe;
const ENDIAN_BE_TIEMU = 0xbebaedfe;
const ENDIAN_LE_LEGACY = 0x00000001;
const ENDIAN_BE_LEGACY = 0x01000000;

/**
 * Axis-aligned pixel rectangle in natural skin image coordinates.
 *
 * @typedef {object} SkinRect
 * @property {number} left - Inclusive left X coordinate.
 * @property {number} top - Inclusive top Y coordinate.
 * @property {number} right - Exclusive right X coordinate.
 * @property {number} bottom - Exclusive bottom Y coordinate.
 */

/**
 * Parsed key hit rectangle mapped to a TI-89 `getKey()` keycode.
 *
 * @typedef {SkinRect & {
 *   index: number,
 *   keycode: number | null,
 * }} SkinKeyRect
 */

/**
 * Successful result returned by {@link parseSkin}.
 *
 * @typedef {object} ParsedSkin
 * @property {true} ok - Discriminant indicating success.
 * @property {string} name - Human-readable skin title.
 * @property {string} author - Skin author credit string.
 * @property {string} calcType - Calculator model identifier (e.g. `"TI-89TM"`).
 * @property {number} colorType - TiEmu LCD color scheme selector.
 * @property {number} lcdWhite - 24-bit `0xRRGGBB` LCD off-pixel color.
 * @property {number} lcdBlack - 24-bit `0xRRGGBB` LCD on-pixel color.
 * @property {number} width - Natural JPEG image width in pixels.
 * @property {number} height - Natural JPEG image height in pixels.
 * @property {SkinRect} lcdRect - LCD placement rectangle within the skin image.
 * @property {SkinKeyRect[]} keys - Parsed key hit rectangles in TiEmu order.
 * @property {Uint8Array} jpegBytes - Embedded JPEG image payload view.
 */

/**
 * Mapping from TiEmu TI-89 / TI-89 Titanium skin key indices (`0..49`) to
 * authentic TI-89 `getKey()` integer keycodes.
 *
 * Indices without a direct `getKey()` code (Shift) are omitted
 * so {@link findSkinKeyAt} treats them as unmapped.
 *
 * @type {Readonly<Record<number, number>>}
 */
export const TI89_SKIN_KEYMAP = Object.freeze({
  0: TI89_KEYS.F1,
  1: TI89_KEYS.F2,
  2: TI89_KEYS.F3,
  3: TI89_KEYS.F4,
  4: TI89_KEYS.F5,
  5: TI89_KEYS.SECOND,
  7: TI89_KEYS.ESC,
  8: TI89_KEYS.LEFT,
  9: TI89_KEYS.RIGHT,
  10: TI89_KEYS.UP,
  11: TI89_KEYS.DOWN,
  12: TI89_KEYS.DIAMOND,
  13: TI89_KEYS.ALPHA,
  14: TI89_KEYS.APPS,
  15: 277, // HOME
  16: 266, // MODE
  17: 278, // CATALOG
  18: TI89_KEYS.BACKSPACE,
  19: TI89_KEYS.CLEAR,
  20: 120, // x
  21: 121, // y
  22: 122, // z
  23: 116, // t
  24: 94, // ^
  25: 61, // =
  26: 40, // (
  27: 41, // )
  28: 44, // ,
  29: TI89_KEYS.DIVIDE,
  30: 124, // |
  31: TI89_KEYS.DIGIT_7,
  32: TI89_KEYS.DIGIT_8,
  33: TI89_KEYS.DIGIT_9,
  34: TI89_KEYS.MULTIPLY,
  35: 149, // EE
  36: TI89_KEYS.DIGIT_4,
  37: TI89_KEYS.DIGIT_5,
  38: TI89_KEYS.DIGIT_6,
  39: TI89_KEYS.MINUS,
  40: 258, // STO>
  41: TI89_KEYS.DIGIT_1,
  42: TI89_KEYS.DIGIT_2,
  43: TI89_KEYS.DIGIT_3,
  44: TI89_KEYS.PLUS,
  45: 267, // ON
  46: TI89_KEYS.DIGIT_0,
  47: TI89_KEYS.DOT,
  48: TI89_KEYS.NEGATE,
  49: TI89_KEYS.ENTER,
});

/**
 * Decode a Latin-1 byte slice into a string, trimming trailing NUL bytes.
 *
 * @param {Uint8Array} bytes - Source byte buffer.
 * @param {number} start - Inclusive start offset.
 * @param {number} length - Byte length to decode.
 * @returns {string}
 */
function decodeLatin1Trimmed(bytes, start, length) {
  let end = start + length;
  while (end > start && bytes[end - 1] === 0) {
    end -= 1;
  }
  let out = "";
  for (let i = start; i < end; i += 1) {
    out += String.fromCharCode(bytes[i]);
  }
  return out;
}

/**
 * Determine byte order from the TiEmu endianness flag at offset 16.
 *
 * @param {number} flag - Unsigned 32-bit little-endian value at bytes 16..19.
 * @returns {boolean | null} `true` for little-endian, `false` for big-endian, or `null` if invalid.
 */
function resolveLittleEndian(flag) {
  if (flag === ENDIAN_LE_TIEMU || flag === ENDIAN_LE_LEGACY) {
    return true;
  }
  if (flag === ENDIAN_BE_TIEMU || flag === ENDIAN_BE_LEGACY) {
    return false;
  }
  return null;
}

/**
 * Check whether a JPEG marker byte is a Start-Of-Frame marker carrying size.
 *
 * @param {number} marker - JPEG marker byte following `0xFF`.
 * @returns {boolean}
 */
function isSofMarker(marker) {
  return marker >= 0xc0 && marker <= 0xc3;
}

/**
 * Parse natural `(width, height)` from a JPEG byte stream's SOF marker.
 *
 * @param {Uint8Array} jpeg - Raw JPEG payload starting at SOI (`0xFF 0xD8`).
 * @returns {{ width: number, height: number } | null}
 */
function parseJpegDimensions(jpeg) {
  if (jpeg.length < 4 || jpeg[0] !== 0xff || jpeg[1] !== 0xd8) {
    return null;
  }

  let i = 2;
  while (i < jpeg.length) {
    if (jpeg[i] !== 0xff) {
      i += 1;
      continue;
    }
    while (i < jpeg.length && jpeg[i] === 0xff) {
      i += 1;
    }
    if (i >= jpeg.length) {
      return null;
    }
    const marker = jpeg[i];
    i += 1;

    if (marker === 0xd9 || marker === 0xda) {
      return null;
    }
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd8)) {
      continue;
    }
    if (i + 1 >= jpeg.length) {
      return null;
    }

    const segLen = (jpeg[i] << 8) | jpeg[i + 1];
    if (segLen < 2 || i + segLen > jpeg.length) {
      return null;
    }

    if (isSofMarker(marker)) {
      if (segLen < 7) {
        return null;
      }
      const height = (jpeg[i + 3] << 8) | jpeg[i + 4];
      const width = (jpeg[i + 5] << 8) | jpeg[i + 6];
      return width > 0 && height > 0 ? { width, height } : null;
    }

    i += segLen;
  }

  return null;
}

/**
 * Bounds-checked binary reader for TiEmu v2.00 header fields.
 *
 * @param {Uint8Array} bytes - Full skin buffer.
 * @param {boolean} littleEndian - Endianness for uint32 reads.
 */
function createReader(bytes, littleEndian) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let offset = HEADER_PREFIX_BYTES;

  return {
    getOffset() {
      return offset;
    },
    readU32() {
      if (offset + 4 > bytes.length) {
        return null;
      }
      const val = view.getUint32(offset, littleEndian);
      offset += 4;
      return val;
    },
    readLengthString() {
      const len = this.readU32();
      if (len === null || offset + len > bytes.length) {
        return null;
      }
      const str = decodeLatin1Trimmed(bytes, offset, len);
      offset += len;
      return str;
    },
    /** @param {number} len */
    readFixedString(len) {
      if (offset + len > bytes.length) {
        return null;
      }
      const str = decodeLatin1Trimmed(bytes, offset, len);
      offset += len;
      return str;
    },
    readRect() {
      if (offset + 16 > bytes.length) {
        return null;
      }
      const rect = {
        left: view.getUint32(offset, littleEndian),
        top: view.getUint32(offset + 4, littleEndian),
        right: view.getUint32(offset + 8, littleEndian),
        bottom: view.getUint32(offset + 12, littleEndian),
      };
      offset += 16;
      return rect;
    },
  };
}

/**
 * Parse a TiEmu v2.00 `.skn` binary buffer into structured skin metadata,
 * key hit rectangles, and validated JPEG payload bytes.
 *
 * Never throws on malformed or truncated inputs; returns an {@link ErrorResult}
 * on any structural error.
 *
 * @param {Uint8Array} bytes - Raw `.skn` file bytes.
 * @returns {ParsedSkin | ErrorResult}
 */
export function parseSkin(bytes) {
  if (!(bytes instanceof Uint8Array)) {
    return createErrorResult(
      "SKIN_INVALID",
      "Skin input must be a Uint8Array.",
    );
  }
  if (bytes.length > MAX_SKIN_BYTES) {
    return createErrorResult(
      "SKIN_TOO_LARGE",
      "Skin file exceeds the 4 MB maximum size.",
    );
  }
  if (bytes.length < HEADER_PREFIX_BYTES) {
    return createErrorResult("SKIN_TRUNCATED", "Skin header is truncated.");
  }

  const magic = decodeLatin1Trimmed(bytes, 0, MAGIC_BYTES);
  if (magic !== EXPECTED_MAGIC) {
    return createErrorResult(
      "SKIN_UNSUPPORTED",
      "Unsupported skin format; expected TiEmu v2.00.",
    );
  }

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const littleEndian = resolveLittleEndian(view.getUint32(16, true));
  if (littleEndian === null) {
    return createErrorResult(
      "SKIN_INVALID",
      "Unsupported skin endianness flag.",
    );
  }

  const jpegOffset = view.getUint32(20, littleEndian);
  const reader = createReader(bytes, littleEndian);

  const name = reader.readLengthString();
  const author = reader.readLengthString();
  const colorType = reader.readU32();
  const lcdWhite = reader.readU32();
  const lcdBlack = reader.readU32();
  const calcType = reader.readFixedString(CALC_TYPE_BYTES);
  const lcdRect = reader.readRect();
  const numKeys = reader.readU32();

  if (
    name === null ||
    author === null ||
    colorType === null ||
    lcdWhite === null ||
    lcdBlack === null ||
    calcType === null ||
    lcdRect === null ||
    numKeys === null
  ) {
    return createErrorResult("SKIN_TRUNCATED", "Skin metadata is truncated.");
  }

  if (numKeys > MAX_SKIN_KEYS) {
    return createErrorResult(
      "SKIN_INVALID",
      `Skin key count (${numKeys}) exceeds maximum (${MAX_SKIN_KEYS}).`,
    );
  }

  /** @type {SkinKeyRect[]} */
  const keys = [];
  for (let i = 0; i < numKeys; i += 1) {
    const rect = reader.readRect();
    if (rect === null) {
      return createErrorResult(
        "SKIN_TRUNCATED",
        "Skin key table is truncated.",
      );
    }
    keys.push({
      index: i,
      left: rect.left,
      top: rect.top,
      right: rect.right,
      bottom: rect.bottom,
      keycode: TI89_SKIN_KEYMAP[i] ?? null,
    });
  }

  if (jpegOffset < reader.getOffset() || jpegOffset >= bytes.length) {
    return createErrorResult(
      "SKIN_INVALID",
      "Invalid skin JPEG payload offset.",
    );
  }

  const jpegBytes = bytes.subarray(jpegOffset);
  const dims = parseJpegDimensions(jpegBytes);
  if (!dims) {
    return createErrorResult(
      "SKIN_INVALID_JPEG",
      "Skin does not contain a valid JPEG image payload.",
    );
  }
  if (
    dims.width * dims.height > MAX_SKIN_PIXELS ||
    dims.width > MAX_SKIN_DIMENSION ||
    dims.height > MAX_SKIN_DIMENSION
  ) {
    return createErrorResult(
      "SKIN_INVALID_JPEG",
      `Skin JPEG dimensions (${dims.width}x${dims.height}) exceed maximum (${MAX_SKIN_DIMENSION}x${MAX_SKIN_DIMENSION}).`,
    );
  }

  if (
    lcdRect.right <= lcdRect.left ||
    lcdRect.bottom <= lcdRect.top ||
    lcdRect.right > dims.width ||
    lcdRect.bottom > dims.height
  ) {
    return createErrorResult(
      "SKIN_INVALID",
      "Skin LCD rectangle is empty or outside image bounds.",
    );
  }

  return {
    ok: true,
    name,
    author,
    calcType,
    colorType,
    lcdWhite: lcdWhite & 0xffffff,
    lcdBlack: lcdBlack & 0xffffff,
    width: dims.width,
    height: dims.height,
    lcdRect,
    keys,
    jpegBytes,
  };
}

/**
 * Find the mapped TI-89 key rectangle containing natural skin point `(x, y)`.
 *
 * @param {ParsedSkin} skin - Parsed skin metadata.
 * @param {number} x - Horizontal pixel coordinate in natural skin space.
 * @param {number} y - Vertical pixel coordinate in natural skin space.
 * @returns {SkinKeyRect | null} Matching mapped key rect, or `null` if none.
 */
export function findSkinKeyAt(skin, x, y) {
  if (!Number.isFinite(x) || !Number.isFinite(y)) {
    return null;
  }
  for (const key of skin.keys) {
    if (
      key.keycode !== null &&
      key.right > key.left &&
      key.bottom > key.top &&
      x >= key.left &&
      x < key.right &&
      y >= key.top &&
      y < key.bottom
    ) {
      return key;
    }
  }
  return null;
}
