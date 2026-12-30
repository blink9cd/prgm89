/**
 * TI-89 `.89i` PIC sprite payload decoder.
 *
 * Validates the variable body size, `0xDF` PIC tag, sprite dimensions, and
 * packed bitmap length, then unpacks the MSB-first monochrome bitmap into a
 * row-major `Uint8Array` of `0` (light) and `1` (dark) pixel values.
 */

import { createErrorResult } from "../backend.js";

/** Maximum supported TI-89/TI-92+ PIC sprite width in pixels. */
export const MAX_PIC_WIDTH = 240;

/** Maximum supported TI-89/TI-92+ PIC sprite height in pixels. */
export const MAX_PIC_HEIGHT = 128;

/** Trailing TI-68k variable tag byte for PIC sprites. */
export const PIC_TAG = 0xdf;

const MIN_PIC_BYTES = 7;
const BITMAP_OFFSET = 6;
const TAG_SIZE = 1;

/**
 * @typedef {import("../backend.js").ErrorResult} ErrorResult
 */

/**
 * Successful decode result for a `.89i` PIC sprite payload.
 *
 * @typedef {object} PicDecodeResult
 * @property {true} ok - Discriminant indicating success.
 * @property {number} width - Sprite width in pixels.
 * @property {number} height - Sprite height in pixels.
 * @property {Uint8Array} pixels - Row-major pixel buffer (`0` light, `1` dark).
 */

/**
 * Read an unsigned 16-bit big-endian integer from a byte array.
 *
 * @param {Uint8Array} bytes - Source buffer.
 * @param {number} offset - Start byte offset.
 * @returns {number} Decoded uint16 value.
 */
function readUint16BE(bytes, offset) {
  return (bytes[offset] << 8) | bytes[offset + 1];
}

/**
 * Unpack an MSB-first monochrome bitmap into a row-major `Uint8Array`.
 *
 * @param {Uint8Array} data - Full PIC variable payload buffer.
 * @param {number} width - Sprite width in pixels.
 * @param {number} height - Sprite height in pixels.
 * @param {number} rowBytes - Packed byte stride per row.
 * @returns {Uint8Array} Row-major pixel array of length `width * height`.
 */
function unpackBitmap(data, width, height, rowBytes) {
  const pixels = new Uint8Array(width * height);
  for (let y = 0; y < height; y += 1) {
    const rowStart = BITMAP_OFFSET + y * rowBytes;
    const pixelRowStart = y * width;
    for (let x = 0; x < width; x += 1) {
      const byte = data[rowStart + (x >> 3)];
      pixels[pixelRowStart + x] = (byte >> (7 - (x & 7))) & 1;
    }
  }
  return pixels;
}

/**
 * Decode a TI-89 `.89i` PIC variable payload.
 *
 * Never throws on malformed inputs; returns a structured `ErrorResult` instead.
 *
 * @param {Uint8Array} data - Variable payload bytes after the link lead-in.
 * @returns {PicDecodeResult | ErrorResult} Decoded sprite or structured error.
 */
export function decodePic(data) {
  if (!(data instanceof Uint8Array)) {
    return createErrorResult("INVALID_INPUT", "Expected a Uint8Array input");
  }

  if (data.length < MIN_PIC_BYTES) {
    return createErrorResult(
      "TRUNCATED_PIC",
      `PIC payload size ${data.length} is smaller than minimum ${MIN_PIC_BYTES} bytes`,
    );
  }

  const bodySize = readUint16BE(data, 0);
  if (bodySize + 2 !== data.length) {
    return createErrorResult(
      "PIC_SIZE_MISMATCH",
      `Declared PIC body size ${bodySize} does not match payload length ${data.length}`,
    );
  }

  if (data[data.length - 1] !== PIC_TAG) {
    return createErrorResult(
      "INVALID_PIC_TAG",
      `Expected trailing PIC tag 0x${PIC_TAG.toString(16)}`,
    );
  }

  const height = readUint16BE(data, 2);
  const width = readUint16BE(data, 4);
  if (
    height < 1 ||
    height > MAX_PIC_HEIGHT ||
    width < 1 ||
    width > MAX_PIC_WIDTH
  ) {
    return createErrorResult(
      "INVALID_PIC_DIMENSIONS",
      `PIC dimensions ${width}x${height} out of allowed bounds [1..${MAX_PIC_WIDTH}]x[1..${MAX_PIC_HEIGHT}]`,
    );
  }

  const rowBytes = Math.ceil(width / 8);
  const expectedLength = BITMAP_OFFSET + rowBytes * height + TAG_SIZE;
  if (expectedLength !== data.length) {
    return createErrorResult(
      "PIC_BITMAP_SIZE_MISMATCH",
      `Expected ${expectedLength} bytes for ${width}x${height} PIC, got ${data.length}`,
    );
  }

  return {
    ok: true,
    width,
    height,
    pixels: unpackBitmap(data, width, height, rowBytes),
  };
}
