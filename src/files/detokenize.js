/**
 * TI-68k AMS EStack RPN bytecode detokenizer for TI-89 `.89p` and `.89f`
 * payloads.
 *
 * Walks EStack bytecode backwards from the trailing `0xDC` (`FUNC_TAG`),
 * decoding parameter lists, arbitrary-precision integers, 9-byte BCD floats,
 * strings, symbols, lists, indexing, user calls, operators, built-in functions,
 * and `Prgm`/`Func` statement blocks.
 */

import { createErrorResult } from "../backend.js";
import {
  BLOCK_SUBTAG,
  EXT_TABLES,
  MAX_DEPTH,
  PRIMARY_TOKENS,
  PRGM_TAG,
  SYS_VAR_NAMES,
  TAG,
} from "./tokens.js";

export { PRGM_TAG };

const MIN_PROGRAM_BYTES = 6;
const BODY_START = 2;
const FLOAT_BYTE_COUNT = 9;
const FLOAT_EXP_BIAS = 0x4000;
const FLOAT_FIXED_MIN_EXP = -3;
const FLOAT_FIXED_MAX_EXP = 11;
const ATOM_PREC = 100;
const CHAR_CODE_A = "a".charCodeAt(0);
const CHAR_CODE_R = "r".charCodeAt(0);

/**
 * @typedef {import("../backend.js").ErrorResult} ErrorResult
 * @typedef {import("./tokens.js").TokenSpec} TokenSpec
 */

/**
 * @typedef {object} DetokenizeResult
 * @property {true} ok - Discriminant indicating success.
 * @property {"prgm" | "func"} kind - Program or function classification.
 * @property {string} source - Reconstructed TI-89 BASIC source text.
 * @property {number[]} unknownTags - Deduplicated unrecognized tag codes.
 * @property {boolean} truncated - True if any primitive hit `BODY_START` prematurely.
 */

/**
 * @typedef {object} WalkState
 * @property {Uint8Array} data - Raw payload bytes.
 * @property {number} idx - Reverse-walk cursor pointing to next unread byte.
 * @property {number[]} unknownTags - Deduplicated unknown tag codes.
 * @property {ErrorResult | null} error - Fatal structural error, if any.
 * @property {boolean} truncated - True if a primitive hit `BODY_START` prematurely.
 */

/**
 * @typedef {object} ExprNode
 * @property {string} text - Rendered TI-89 BASIC text.
 * @property {number} prec - Operator precedence (`ATOM_PREC` for atoms).
 */

/** @param {number} byte @returns {string} */
function formatHexByte(byte) {
  return `0x${byte.toString(16).toUpperCase().padStart(2, "0")}`;
}

/** @param {WalkState} state @param {number} code */
function recordUnknown(state, code) {
  if (!state.unknownTags.includes(code)) state.unknownTags.push(code);
}

/** @param {unknown} data @returns {ErrorResult | null} */
function validatePayload(data) {
  if (!(data instanceof Uint8Array)) {
    return createErrorResult("INVALID_INPUT", "Expected a Uint8Array input");
  }
  if (data.length < MIN_PROGRAM_BYTES) {
    return createErrorResult(
      "TRUNCATED_PROGRAM",
      `Program payload size ${data.length} is smaller than minimum ${MIN_PROGRAM_BYTES} bytes`,
    );
  }
  const bodySize = (data[0] << 8) | data[1];
  if (bodySize + 2 !== data.length) {
    return createErrorResult(
      "PROGRAM_SIZE_MISMATCH",
      `Declared program body size ${bodySize} does not match payload length ${data.length}`,
    );
  }
  if (data[data.length - 1] !== PRGM_TAG) {
    return createErrorResult(
      "INVALID_PROGRAM_TAG",
      `Expected trailing program tag ${formatHexByte(PRGM_TAG)}`,
    );
  }
  return null;
}

/** @param {WalkState} state @returns {string} */
function readNullDelimited(state) {
  const end = state.idx + 1;
  while (state.idx >= BODY_START && state.data[state.idx] !== 0x00) {
    state.idx -= 1;
  }
  const start = state.idx + 1;
  if (state.idx >= BODY_START) state.idx -= 1;
  else state.truncated = true;
  let text = "";
  for (let i = start; i < end; i += 1) {
    text += String.fromCharCode(state.data[i]);
  }
  return text;
}

/** @param {WalkState} state @param {boolean} negative @returns {ExprNode} */
function decodeInt(state, negative) {
  if (state.idx < BODY_START) {
    state.truncated = true;
    return { text: "0", prec: ATOM_PREC };
  }
  const len = state.data[state.idx];
  state.idx -= 1;
  let value = 0n;
  for (let i = 0; i < len; i += 1) {
    if (state.idx < BODY_START) {
      state.truncated = true;
      break;
    }
    value = (value << 8n) | BigInt(state.data[state.idx]);
    state.idx -= 1;
  }
  return {
    text: `${negative ? "-" : ""}${value.toString()}`,
    prec: ATOM_PREC,
  };
}

/** @param {boolean} negative @param {number} exponent @param {string} digits @returns {string} */
function formatBcdFloat(negative, exponent, digits) {
  const sign = negative ? "-" : "";
  if (exponent >= FLOAT_FIXED_MIN_EXP && exponent <= FLOAT_FIXED_MAX_EXP) {
    if (exponent >= 0) {
      if (exponent + 1 >= digits.length) {
        return `${sign}${digits}${"0".repeat(exponent + 1 - digits.length)}.`;
      }
      return `${sign}${digits.slice(0, exponent + 1)}.${digits.slice(exponent + 1)}`;
    }
    return `${sign}0.${"0".repeat(-exponent - 1)}${digits}`;
  }
  const frac = digits.length > 1 ? `.${digits.slice(1)}` : "";
  return `${sign}${digits[0]}${frac}E${exponent}`;
}

/** @param {WalkState} state @returns {ExprNode} */
function decodeFloat(state) {
  const start = state.idx - FLOAT_BYTE_COUNT + 1;
  if (start < BODY_START) {
    state.truncated = true;
    state.idx = BODY_START - 1;
    return { text: "0.", prec: ATOM_PREC };
  }
  const rawExp = (state.data[start] << 8) | state.data[start + 1];
  const negative = (rawExp & 0x8000) !== 0;
  const biasedExp = rawExp & 0x7fff;

  let rawDigits = "";
  for (let i = 0; i < 7; i += 1) {
    const byte = state.data[start + 2 + i];
    const hi = (byte >>> 4) & 0x0f;
    const lo = byte & 0x0f;
    rawDigits += `${hi <= 9 ? hi : 0}${lo <= 9 ? lo : 0}`;
  }
  state.idx = start - 1;

  const trimmed = rawDigits.replace(/0+$/, "");
  if (biasedExp === 0 || trimmed.length === 0) {
    return { text: "0.", prec: ATOM_PREC };
  }
  return {
    text: formatBcdFloat(negative, biasedExp - FLOAT_EXP_BIAS, trimmed),
    prec: ATOM_PREC,
  };
}

/** @param {WalkState} state @param {boolean} isComment @returns {ExprNode} */
function decodeStringOrComment(state, isComment) {
  if (state.idx >= BODY_START && state.data[state.idx] === 0x00) state.idx -= 1;
  const content = readNullDelimited(state);
  return isComment
    ? { text: `©${content}`, prec: ATOM_PREC }
    : { text: `"${content.replace(/"/g, '""')}"`, prec: ATOM_PREC };
}

/** @param {WalkState} state @returns {ExprNode} */
function decodeSysVar(state) {
  if (state.idx < BODY_START) {
    state.truncated = true;
    recordUnknown(state, TAG.SYS_VAR);
    return { text: `__TAG_${formatHexByte(TAG.SYS_VAR)}__`, prec: ATOM_PREC };
  }
  const sub = state.data[state.idx];
  state.idx -= 1;
  const name = SYS_VAR_NAMES[sub];
  if (name) return { text: name, prec: ATOM_PREC };
  recordUnknown(state, (TAG.SYS_VAR << 8) | sub);
  return {
    text: `__SYS_${formatHexByte(TAG.SYS_VAR)}_${formatHexByte(sub)}__`,
    prec: ATOM_PREC,
  };
}

/** @param {WalkState} state @param {number} depth @returns {ExprNode[]} */
function readVarArgs(state, depth) {
  /** @type {ExprNode[]} */
  const args = [];
  let sawEnd = false;
  while (state.idx >= BODY_START && state.error === null) {
    if (state.data[state.idx] === TAG.END) {
      state.idx -= 1;
      sawEnd = true;
      break;
    }
    args.push(readNode(state, depth + 1));
  }
  if (!sawEnd && state.error === null) state.truncated = true;
  return args;
}

/** @param {WalkState} state @param {number} count @param {number} depth @returns {ExprNode[]} */
function readFixedArgs(state, count, depth) {
  /** @type {ExprNode[]} */
  const args = [];
  for (let i = 0; i < count && state.error === null; i += 1) {
    args.push(readNode(state, depth + 1));
  }
  return args;
}

/** @param {WalkState} state @param {TokenSpec} spec @param {number} depth @returns {ExprNode} */
function applyTokenSpec(state, spec, depth) {
  if (spec.skipJumpOffset) {
    if (state.idx < BODY_START + 1) state.truncated = true;
    state.idx = Math.max(BODY_START - 1, state.idx - 2);
  }
  if (spec.kind === "const") return { text: spec.text, prec: ATOM_PREC };
  if (spec.kind === "prefix" || spec.kind === "postfix") {
    const prec = /** @type {number} */ (spec.prec);
    const operand = readNode(state, depth + 1);
    const body = operand.prec < prec ? `(${operand.text})` : operand.text;
    const text =
      spec.kind === "prefix" ? `${spec.text}${body}` : `${body}${spec.text}`;
    return { text, prec };
  }
  if (spec.kind === "infix") {
    const prec = /** @type {number} */ (spec.prec);
    const first = readNode(state, depth + 1);
    const second = readNode(state, depth + 1);
    const left = spec.swapOperands ? second : first;
    const right = spec.swapOperands ? first : second;
    const wrapLeft = spec.rightAssoc ? left.prec <= prec : left.prec < prec;
    const wrapRight = spec.rightAssoc ? right.prec < prec : right.prec <= prec;
    const leftText = wrapLeft ? `(${left.text})` : left.text;
    const rightText = wrapRight ? `(${right.text})` : right.text;
    return { text: `${leftText}${spec.text}${rightText}`, prec };
  }

  const args =
    spec.arity === "varargs"
      ? readVarArgs(state, depth)
      : readFixedArgs(state, /** @type {number} */ (spec.arity), depth);
  const joined = args.map((node) => node.text).join(",");

  if (spec.kind === "func") {
    return { text: `${spec.text}(${joined})`, prec: ATOM_PREC };
  }
  const suffix = spec.suffix ?? "";
  const body = joined.length > 0 ? `${spec.text} ${joined}` : spec.text;
  return { text: `${body}${suffix}`, prec: 0 };
}

/** @param {WalkState} state @param {number} prefixTag @param {number} depth @returns {ExprNode} */
function decodeExtendedTag(state, prefixTag, depth) {
  if (state.idx < BODY_START) {
    state.truncated = true;
    recordUnknown(state, prefixTag);
    return { text: `__TAG_${formatHexByte(prefixTag)}__`, prec: ATOM_PREC };
  }
  const subTag = state.data[state.idx];
  state.idx -= 1;
  const spec = EXT_TABLES[prefixTag][subTag];
  if (spec) return applyTokenSpec(state, spec, depth);
  recordUnknown(state, (prefixTag << 8) | subTag);
  return {
    text: `__EXT_${formatHexByte(prefixTag)}_${formatHexByte(subTag)}__`,
    prec: ATOM_PREC,
  };
}

/** @param {WalkState} state @param {number} depth @returns {ExprNode} */
function readNode(state, depth) {
  if (depth > MAX_DEPTH) {
    state.error = createErrorResult(
      "MAX_DEPTH_EXCEEDED",
      `EStack expression nesting exceeded maximum depth of ${MAX_DEPTH}`,
    );
    return { text: "", prec: ATOM_PREC };
  }
  if (state.idx < BODY_START) {
    state.truncated = true;
    return { text: "", prec: ATOM_PREC };
  }

  const tag = state.data[state.idx];
  state.idx -= 1;

  if (tag === TAG.VAR_NAME) {
    return { text: readNullDelimited(state), prec: ATOM_PREC };
  }
  if (tag >= TAG.VAR_R_START && tag <= TAG.VAR_Z_END) {
    return {
      text: String.fromCharCode(CHAR_CODE_R + (tag - TAG.VAR_R_START)),
      prec: ATOM_PREC,
    };
  }
  if (tag >= TAG.VAR_A_START && tag <= TAG.VAR_Q_END) {
    return {
      text: String.fromCharCode(CHAR_CODE_A + (tag - TAG.VAR_A_START)),
      prec: ATOM_PREC,
    };
  }
  if (tag === TAG.SYS_VAR) return decodeSysVar(state);
  if (tag === TAG.LOCAL_REF) return readNode(state, depth + 1);
  if (tag === TAG.POSINT || tag === TAG.NEGINT) {
    return decodeInt(state, tag === TAG.NEGINT);
  }
  if (tag === TAG.FLOAT) return decodeFloat(state);
  if (tag === TAG.STR || tag === TAG.COMMENT) {
    return decodeStringOrComment(state, tag === TAG.COMMENT);
  }
  if (tag === TAG.LIST) {
    const items = readVarArgs(state, depth).map((n) => n.text);
    return { text: `{${items.join(",")}}`, prec: ATOM_PREC };
  }
  if (tag === TAG.USERFUNC) {
    const callee = readNode(state, depth + 1);
    const args = readVarArgs(state, depth).map((n) => n.text);
    return { text: `${callee.text}(${args.join(",")})`, prec: ATOM_PREC };
  }
  if (tag === TAG.INDEX) {
    const target = readNode(state, depth + 1);
    const indices = readVarArgs(state, depth).map((n) => n.text);
    return { text: `${target.text}[${indices.join(",")}]`, prec: ATOM_PREC };
  }
  if (tag in EXT_TABLES) return decodeExtendedTag(state, tag, depth);
  const spec = PRIMARY_TOKENS[tag];
  if (spec) return applyTokenSpec(state, spec, depth);

  recordUnknown(state, tag);
  return { text: `__TAG_${formatHexByte(tag)}__`, prec: ATOM_PREC };
}

/** @param {WalkState} state @returns {string[]} */
function readBlockStatements(state) {
  /** @type {string[]} */
  const lines = [];
  while (state.idx >= BODY_START && state.error === null) {
    const nextByte = state.data[state.idx];
    if (nextByte === TAG.BEGIN_SENTINEL) {
      state.idx -= 1;
      break;
    }
    if (nextByte === TAG.NEWLINE || nextByte === TAG.COLON) {
      // Each TI-68k statement separator is 2 bytes: <indent/flags> <0xE8|0xE7>.
      if (state.idx < BODY_START + 1) state.truncated = true;
      state.idx = Math.max(BODY_START - 1, state.idx - 2);
      continue;
    }
    const stmt = readNode(state, 1);
    if (stmt.text.length > 0) lines.push(`:${stmt.text}`);
  }
  return lines;
}

/** @param {WalkState} state @returns {string[]} */
function readParamList(state) {
  if (
    state.idx >= BODY_START + 2 &&
    state.data[state.idx] === 0x00 &&
    state.data[state.idx - 1] === 0x01 &&
    state.data[state.idx - 2] === 0x00
  ) {
    state.idx -= 3;
  }
  return readVarArgs(state, 1).map((n) => n.text);
}

/**
 * Detokenize a TI-89 `.89p` or `.89f` variable payload into TI-89 BASIC source.
 *
 * Never throws on malformed inputs; returns a structured `ErrorResult` instead.
 *
 * @param {Uint8Array} data - Variable payload bytes after the link lead-in.
 * @param {string} [name] - Program or function name for the header line.
 * @returns {DetokenizeResult | ErrorResult} Detokenized source or structured error.
 */
export function detokenizeProgram(data, name) {
  const validationError = validatePayload(data);
  if (validationError !== null) return validationError;

  /** @type {WalkState} */
  const state = {
    data,
    idx: data.length - 2,
    unknownTags: [],
    error: null,
    truncated: false,
  };

  const progName =
    typeof name === "string" && name.length > 0 ? name : "unnamed";
  const params = readParamList(state);
  if (state.error !== null) return state.error;

  /** @type {"prgm" | "func"} */
  let kind = "func";
  /** @type {string[]} */
  let bodyLines;

  if (
    state.idx >= BODY_START + 1 &&
    state.data[state.idx] === TAG.EXT_INSTR &&
    (state.data[state.idx - 1] === BLOCK_SUBTAG.PRGM ||
      state.data[state.idx - 1] === BLOCK_SUBTAG.FUNC)
  ) {
    kind = state.data[state.idx - 1] === BLOCK_SUBTAG.PRGM ? "prgm" : "func";
    bodyLines = readBlockStatements(state);
  } else {
    const expr = readNode(state, 1);
    bodyLines = [`:${expr.text}`];
  }

  if (state.error !== null) return state.error;

  return {
    ok: true,
    kind,
    source: [`:${progName}(${params.join(",")})`, ...bodyLines].join("\n"),
    unknownTags: state.unknownTags,
    truncated: state.truncated,
  };
}

/**
 * Detokenize a standalone TI-68k EStack expression payload (e.g. `.89e`).
 *
 * @param {Uint8Array} data - Variable payload bytes starting with 2-byte size.
 * @returns {{ ok: true, source: string } | ErrorResult} Detokenized source or error.
 */
export function detokenizeEStackExpr(data) {
  if (
    !(data instanceof Uint8Array) ||
    data.length <= BODY_START ||
    ((data[0] << 8) | data[1]) + BODY_START !== data.length
  ) {
    return createErrorResult(
      "UNSUPPORTED_EXPR",
      "Unsupported or malformed EStack expression payload",
    );
  }
  /** @type {WalkState} */
  const state = {
    data,
    idx: data.length - 1,
    unknownTags: [],
    error: null,
    truncated: false,
  };
  const node = readNode(state, 1);
  if (state.error !== null) return state.error;
  if (
    state.truncated ||
    state.unknownTags.length > 0 ||
    node.text.length === 0 ||
    state.idx !== BODY_START - 1
  ) {
    return createErrorResult(
      "UNSUPPORTED_EXPR",
      "Unsupported or malformed EStack expression payload",
    );
  }
  return { ok: true, source: node.text };
}
