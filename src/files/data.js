/**
 * TI-89 ASM program classifier and `.89s` string variable decoder.
 *
 * Identifies Motorola 68k assembly programs by link type ID or trailing `0xF3`
 * tag, and decodes TI-89 single-byte Latin-1 string variable payloads.
 */

import { createErrorResult } from "../backend.js";
import { LINK_TYPE } from "./container.js";

/** Trailing TI-68k variable tag byte for 68k assembly programs. */
export const ASM_TAG = 0xf3;

/** Trailing TI-68k variable tag byte for string variables. */
export const STR_TAG = 0x2d;

const MIN_STRING_BYTES = 5;
const STRING_CONTENT_OFFSET = 3;

/**
 * @typedef {import("../backend.js").ErrorResult} ErrorResult
 */

/**
 * Successful decode result for a `.89s` string variable payload.
 *
 * @typedef {object} StringDecodeResult
 * @property {true} ok - Discriminant indicating success.
 * @property {string} value - Decoded Latin-1 / TI-89 single-byte string.
 */

/**
 * Determine whether a link entry represents a 68k assembly program.
 *
 * @param {number} typeId - TI-68k link container variable type byte.
 * @param {Uint8Array} data - Variable payload bytes after the link lead-in.
 * @returns {boolean} `true` if the entry is an ASM program, otherwise `false`.
 */
export function isAsmProgram(typeId, data) {
  if (typeId === LINK_TYPE.ASM) {
    return true;
  }
  return (
    data instanceof Uint8Array &&
    data.length > 0 &&
    data[data.length - 1] === ASM_TAG
  );
}

/**
 * Decode a TI-89 `.89s` string variable payload.
 *
 * Never throws on malformed inputs; returns a structured `ErrorResult` instead.
 *
 * @param {Uint8Array} data - Variable payload bytes after the link lead-in.
 * @returns {StringDecodeResult | ErrorResult} Decoded string or structured error.
 */
export function decodeStringVar(data) {
  if (!(data instanceof Uint8Array)) {
    return createErrorResult("INVALID_INPUT", "Expected a Uint8Array input");
  }

  if (data.length < MIN_STRING_BYTES) {
    return createErrorResult(
      "TRUNCATED_STRING",
      `String payload size ${data.length} is smaller than minimum ${MIN_STRING_BYTES} bytes`,
    );
  }

  const bodySize = (data[0] << 8) | data[1];
  if (bodySize + 2 !== data.length) {
    return createErrorResult(
      "STRING_SIZE_MISMATCH",
      `Declared string body size ${bodySize} does not match payload length ${data.length}`,
    );
  }

  if (data[data.length - 1] !== STR_TAG) {
    return createErrorResult(
      "INVALID_STRING_TAG",
      `Expected trailing string tag 0x${STR_TAG.toString(16)}`,
    );
  }

  if (data[2] !== 0x00 || data[data.length - 2] !== 0x00) {
    return createErrorResult(
      "INVALID_STRING_DELIMITER",
      "String payload must be enclosed by leading and trailing 0x00 delimiters",
    );
  }

  let value = "";
  const contentEnd = data.length - 2;
  for (let i = STRING_CONTENT_OFFSET; i < contentEnd; i += 1) {
    value += String.fromCharCode(data[i]);
  }

  return {
    ok: true,
    value,
  };
}
