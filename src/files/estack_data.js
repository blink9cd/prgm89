/**
 * TI-68k AMS EStack decoders for `.89l` (List), `.89m` (Matrix), and `.89e`
 * (Expr/Number) variable payloads.
 *
 * Walks EStack bytecode backwards from the trailing tag byte, decoding exact
 * integers, 9-byte BCD floats, constants, strings, booleans, nested lists,
 * rectangular numeric matrices, and symbolic expressions without throwing on
 * malformed inputs.
 */

import { createErrorResult } from "../backend.js";
import { detokenizeEStackExpr } from "./detokenize.js";
import { MAX_DEPTH, TAG } from "./tokens.js";

const BODY_START = 2;
const FLOAT_BYTE_COUNT = 9;
const FLOAT_EXP_BIAS = 0x4000;
const TAG_PI = 0x24;
const TAG_E = 0x25;
const TAG_NEGINF = 0x27;
const TAG_POSINF = 0x28;
const TAG_FALSE = 0x2b;
const TAG_TRUE = 0x2c;
const TAG_NEGATE = 0x7a;

/**
 * @typedef {import("../backend.js").ErrorResult} ErrorResult
 */

/**
 * Typed value decoded from a TI-68k EStack list or scalar payload.
 *
 * @typedef {(
 *   | { kind: "num", value: number }
 *   | { kind: "str", value: string }
 *   | { kind: "bool", value: boolean }
 *   | { kind: "list", items: EStackValue[] }
 * )} EStackValue
 */

/**
 * @typedef {{ ok: true, items: EStackValue[] }} ListDecodeResult
 * @typedef {{ ok: true, rows: number, cols: number, data: number[] }} MatrixDecodeResult
 * @typedef {{ ok: true, kind: "num", value: number } | { ok: true, kind: "expr", source: string }} ExprDecodeResult
 * @typedef {{ data: Uint8Array, idx: number }} ReadCursor
 */

/**
 * Validate common 2-byte big-endian size-prefixed EStack payload framing.
 *
 * @param {unknown} data - Candidate payload bytes.
 * @param {number} minBytes - Minimum total byte length.
 * @param {string} truncCode - Error code for short buffers.
 * @returns {ErrorResult | null}
 */
function validateEnvelope(data, minBytes, truncCode) {
  if (!(data instanceof Uint8Array)) {
    return createErrorResult("INVALID_INPUT", "Expected a Uint8Array input");
  }
  if (data.length < minBytes) {
    return createErrorResult(
      truncCode,
      `EStack payload size ${data.length} is smaller than minimum ${minBytes} bytes`,
    );
  }
  const bodySize = (data[0] << 8) | data[1];
  if (bodySize + 2 !== data.length) {
    return createErrorResult(
      "SIZE_MISMATCH",
      `Declared EStack body size ${bodySize} does not match payload length ${data.length}`,
    );
  }
  return null;
}

/** @param {ReadCursor} cur @param {boolean} negative @returns {number | null} */
function readInt(cur, negative) {
  if (cur.idx < BODY_START) {
    return null;
  }
  const len = cur.data[cur.idx];
  cur.idx -= 1;
  if (cur.idx - len + 1 < BODY_START) {
    return null;
  }
  let mag = 0n;
  for (let i = 0; i < len; i += 1) {
    mag = (mag << 8n) | BigInt(cur.data[cur.idx]);
    cur.idx -= 1;
  }
  return Number(negative ? -mag : mag);
}

/** @param {ReadCursor} cur @returns {number | null} */
function readFloat(cur) {
  const start = cur.idx - FLOAT_BYTE_COUNT + 1;
  if (start < BODY_START) {
    return null;
  }
  const rawExp = (cur.data[start] << 8) | cur.data[start + 1];
  const negative = (rawExp & 0x8000) !== 0;
  const biasedExp = rawExp & 0x7fff;
  let digits = "";
  for (let i = 0; i < 7; i += 1) {
    const byte = cur.data[start + 2 + i];
    const hi = (byte >>> 4) & 0x0f;
    const lo = byte & 0x0f;
    digits += `${hi <= 9 ? hi : 0}${lo <= 9 ? lo : 0}`;
  }
  cur.idx = start - 1;
  const trimmed = digits.replace(/0+$/, "");
  if (biasedExp === 0 || trimmed.length === 0) {
    return 0;
  }
  const exp = biasedExp - FLOAT_EXP_BIAS;
  const frac = trimmed.length > 1 ? `.${trimmed.slice(1)}` : "";
  return Number(`${negative ? "-" : ""}${trimmed[0]}${frac}e${exp}`);
}

/** @param {ReadCursor} cur @returns {string | null} */
function readStr(cur) {
  if (cur.idx < BODY_START || cur.data[cur.idx] !== 0x00) {
    return null;
  }
  cur.idx -= 1;
  const end = cur.idx + 1;
  while (cur.idx >= BODY_START && cur.data[cur.idx] !== 0x00) {
    cur.idx -= 1;
  }
  if (cur.idx < BODY_START) {
    return null;
  }
  const start = cur.idx + 1;
  cur.idx -= 1;
  let value = "";
  for (let i = start; i < end; i += 1) {
    value += String.fromCharCode(cur.data[i]);
  }
  return value;
}

/** @param {ReadCursor} cur @param {number} depth @returns {EStackValue | null} */
function readValue(cur, depth) {
  if (depth > MAX_DEPTH || cur.idx < BODY_START) {
    return null;
  }
  const tag = cur.data[cur.idx];
  cur.idx -= 1;

  if (tag === TAG.POSINT || tag === TAG.NEGINT) {
    const value = readInt(cur, tag === TAG.NEGINT);
    return value === null ? null : { kind: "num", value };
  }
  if (tag === TAG.FLOAT) {
    const value = readFloat(cur);
    return value === null ? null : { kind: "num", value };
  }
  if (tag === TAG.STR) {
    const value = readStr(cur);
    return value === null ? null : { kind: "str", value };
  }
  if (tag === TAG_TRUE || tag === TAG_FALSE) {
    return { kind: "bool", value: tag === TAG_TRUE };
  }
  if (tag === TAG_PI) return { kind: "num", value: Math.PI };
  if (tag === TAG_E) return { kind: "num", value: Math.E };
  if (tag === TAG_POSINF) return { kind: "num", value: Infinity };
  if (tag === TAG_NEGINF) return { kind: "num", value: -Infinity };
  if (tag === TAG_NEGATE) {
    const inner = readValue(cur, depth + 1);
    return inner && inner.kind === "num"
      ? { kind: "num", value: -inner.value }
      : null;
  }
  if (tag === TAG.LIST) {
    /** @type {EStackValue[]} */
    const items = [];
    while (cur.idx >= BODY_START) {
      if (cur.data[cur.idx] === TAG.END) {
        cur.idx -= 1;
        return { kind: "list", items };
      }
      const item = readValue(cur, depth + 1);
      if (item === null) {
        return null;
      }
      items.push(item);
    }
    return null;
  }
  return null;
}

/**
 * Decode a TI-89 `.89l` EStack list variable payload.
 *
 * @param {Uint8Array} data - Variable payload bytes after the link lead-in.
 * @returns {ListDecodeResult | ErrorResult}
 */
export function decodeEStackList(data) {
  const err = validateEnvelope(data, 4, "TRUNCATED_LIST");
  if (err !== null) {
    return err;
  }
  if (data[data.length - 1] !== TAG.LIST) {
    return createErrorResult(
      "INVALID_LIST_TAG",
      `Expected trailing list tag 0x${TAG.LIST.toString(16)}`,
    );
  }
  /** @type {ReadCursor} */
  const cur = { data, idx: data.length - 1 };
  const val = readValue(cur, 1);
  if (val === null || cur.idx !== BODY_START - 1) {
    return createErrorResult(
      "MALFORMED_LIST",
      "Malformed or unsupported TI-68k list payload",
    );
  }
  return {
    ok: true,
    items: /** @type {{ kind: "list", items: EStackValue[] }} */ (val).items,
  };
}

/**
 * Decode a TI-89 `.89m` EStack matrix variable payload into a rectangular
 * row-major numeric matrix.
 *
 * @param {Uint8Array} data - Variable payload bytes after the link lead-in.
 * @returns {MatrixDecodeResult | ErrorResult}
 */
export function decodeEStackMatrix(data) {
  const listRes = decodeEStackList(data);
  if (!listRes.ok) {
    return listRes;
  }
  const rows = listRes.items.length;
  if (rows === 0) {
    return createErrorResult("EMPTY_MATRIX", "Matrix payload has zero rows");
  }
  /** @type {number[]} */
  const flat = [];
  let cols = -1;
  for (const row of listRes.items) {
    if (row.kind !== "list" || row.items.length === 0) {
      return createErrorResult(
        "MALFORMED_MATRIX",
        "Matrix rows must be non-empty lists",
      );
    }
    if (cols === -1) {
      cols = row.items.length;
    } else if (row.items.length !== cols) {
      return createErrorResult(
        "RAGGED_MATRIX",
        "Matrix rows have inconsistent column counts",
      );
    }
    for (const cell of row.items) {
      if (cell.kind !== "num") {
        return createErrorResult(
          "NON_NUMERIC_MATRIX",
          "Matrix entries must be numeric values",
        );
      }
      flat.push(cell.value);
    }
  }
  return { ok: true, rows, cols, data: flat };
}

/**
 * Decode a TI-89 `.89e` EStack expression/number variable payload.
 *
 * Returns `kind: "num"` for scalar numeric values, `kind: "expr"` for symbolic
 * EStack expressions, or an `ErrorResult` on unsupported/malformed payloads.
 *
 * @param {Uint8Array} data - Variable payload bytes after the link lead-in.
 * @returns {ExprDecodeResult | ErrorResult}
 */
export function decodeEStackExpr(data) {
  const err = validateEnvelope(data, 3, "TRUNCATED_EXPR");
  if (err !== null) {
    return err;
  }
  /** @type {ReadCursor} */
  const cur = { data, idx: data.length - 1 };
  const val = readValue(cur, 1);
  if (val !== null && val.kind === "num" && cur.idx === BODY_START - 1) {
    return { ok: true, kind: "num", value: val.value };
  }
  const detok = detokenizeEStackExpr(data);
  if (!detok.ok) {
    return detok;
  }
  return { ok: true, kind: "expr", source: detok.source };
}
