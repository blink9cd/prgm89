/**
 * Lexical scanner for TI-89 BASIC source text.
 *
 * Converts raw TI-89 BASIC source strings (from detokenized `.89p`/`.89f` files
 * or hand-written programs) into a flat stream of positional tokens with
 * 1-based line and column metadata.
 */

import { createErrorResult } from "../backend.js";

/**
 * @typedef {import("../backend.js").ErrorResult} ErrorResult
 */

/**
 * Token discriminant emitted by {@link tokenize}.
 *
 * @typedef {"number" | "string" | "ident" | "op" | "punct" | "colon" | "newline" | "eof"} TokenType
 */

/**
 * Single lexical token with 1-based source coordinates.
 *
 * @typedef {object} Token
 * @property {TokenType} type - Lexical category.
 * @property {string} value - Canonical token text.
 * @property {number} line - 1-based line number.
 * @property {number} col - 1-based column number.
 * @property {boolean} spaced - True when preceded by whitespace on the same line.
 */

/**
 * Successful tokenization envelope.
 *
 * @typedef {object} TokenizeResult
 * @property {true} ok - Discriminant indicating success.
 * @property {Token[]} tokens - Token stream terminated by an `"eof"` token.
 */

/** @type {Readonly<Record<string, string>>} */
const TWO_CHAR_OPS = Object.freeze({
  ".+": ".+",
  ".-": ".-",
  ".*": ".*",
  "./": "./",
  ".^": ".^",
  "<=": "≤",
  ">=": "≥",
  "<>": "≠",
  "/=": "≠",
  "!=": "≠",
  "->": "→",
});

/** @type {Readonly<Record<string, string>>} */
const ONE_CHAR_OPS = Object.freeze({
  "→": "→",
  "≠": "≠",
  "≤": "≤",
  "≥": "≥",
  "+": "+",
  "-": "-",
  "−": "-",
  "*": "*",
  "/": "/",
  "^": "^",
  "=": "=",
  "<": "<",
  ">": ">",
  "&": "&",
  "#": "#",
  "!": "!",
  "%": "%",
  "⇒": "⇒",
  "°": "°",
  ʳ: "ʳ",
  ᵀ: "ᵀ",
});

const PUNCT_CHARS = new Set(["(", ")", "[", "]", "{", "}", ",", ";"]);

/** @param {string} ch @returns {boolean} */
function isDigit(ch) {
  return ch >= "0" && ch <= "9";
}

/** @param {string} ch @returns {boolean} */
function isIdentStart(ch) {
  return (
    (ch >= "a" && ch <= "z") ||
    (ch >= "A" && ch <= "Z") ||
    (ch >= "\u0391" && ch <= "\u03a9") ||
    (ch >= "\u03b1" && ch <= "\u03c9") ||
    ch === "_" ||
    ch === "∞" ||
    ch === "√"
  );
}

/** @param {string} ch @returns {boolean} */
function isIdentPart(ch) {
  return isIdentStart(ch) || isDigit(ch) || ch === "▶";
}

/**
 * Scan a double-quoted string literal supporting `""` escaped quotes.
 *
 * @param {string} source - Full source string.
 * @param {number} start - Index of the opening `"`.
 * @param {number} line - 1-based line number.
 * @param {number} col - 1-based column number.
 * @returns {{ ok: true, value: string, nextIdx: number, nextCol: number } | ErrorResult}
 */
function readString(source, start, line, col) {
  let idx = start + 1;
  let curCol = col + 1;
  let value = "";
  while (idx < source.length) {
    const ch = source[idx];
    if (ch === "\n" || ch === "\r") {
      return createErrorResult(
        "UNTERMINATED_STRING",
        `Unterminated string literal at line ${line}, column ${col}`,
      );
    }
    if (ch === '"') {
      if (source[idx + 1] === '"') {
        value += '"';
        idx += 2;
        curCol += 2;
        continue;
      }
      return { ok: true, value, nextIdx: idx + 1, nextCol: curCol + 1 };
    }
    value += ch;
    idx += 1;
    curCol += 1;
  }
  return createErrorResult(
    "UNTERMINATED_STRING",
    `Unterminated string literal at line ${line}, column ${col}`,
  );
}

/**
 * Scan a numeric literal including decimals and optional scientific exponent.
 *
 * @param {string} source - Full source string.
 * @param {number} start - Index of the first numeric character.
 * @returns {{ value: string, nextIdx: number }}
 */
function readNumber(source, start) {
  let idx = start;
  while (idx < source.length && isDigit(source[idx])) {
    idx += 1;
  }
  if (source[idx] === ".") {
    idx += 1;
    while (idx < source.length && isDigit(source[idx])) {
      idx += 1;
    }
  }
  const expChar = source[idx];
  if (expChar === "e" || expChar === "E" || expChar === "ᴇ") {
    let expIdx = idx + 1;
    const sign = source[expIdx];
    if (sign === "+" || sign === "-" || sign === "−") {
      expIdx += 1;
    }
    if (expIdx < source.length && isDigit(source[expIdx])) {
      idx = expIdx;
      while (idx < source.length && isDigit(source[idx])) {
        idx += 1;
      }
    }
  }
  return { value: source.slice(start, idx), nextIdx: idx };
}

/**
 * Scan an identifier, optionally folder-qualified (`folder\name`).
 *
 * @param {string} source - Full source string.
 * @param {number} start - Index of the first identifier character.
 * @param {number} line - 1-based line number.
 * @param {number} col - 1-based column number.
 * @returns {{ ok: true, value: string, nextIdx: number } | ErrorResult}
 */
function readIdent(source, start, line, col) {
  let idx = start + 1;
  while (idx < source.length && isIdentPart(source[idx])) {
    idx += 1;
  }
  if (source[idx] === "\\") {
    const afterSlash = idx + 1;
    if (afterSlash >= source.length || !isIdentStart(source[afterSlash])) {
      return createErrorResult(
        "INVALID_IDENTIFIER",
        `Expected identifier after '\\' at line ${line}, column ${col}`,
      );
    }
    idx = afterSlash + 1;
    while (idx < source.length && isIdentPart(source[idx])) {
      idx += 1;
    }
  }
  return { ok: true, value: source.slice(start, idx), nextIdx: idx };
}

/**
 * Tokenize a TI-89 BASIC source string into a positional token array.
 *
 * @param {string} source - Raw TI-89 BASIC source text.
 * @returns {TokenizeResult | ErrorResult} Token stream or structured error.
 */
export function tokenize(source) {
  if (typeof source !== "string") {
    return createErrorResult("INVALID_INPUT", "Expected a string source input");
  }

  /** @type {Token[]} */
  const tokens = [];
  let idx = 0;
  let line = 1;
  let col = 1;
  let spaced = false;

  while (idx < source.length) {
    const ch = source[idx];

    if (ch === " " || ch === "\t") {
      spaced = true;
      idx += 1;
      col += 1;
      continue;
    }

    if (ch === "\r" || ch === "\n") {
      tokens.push({ type: "newline", value: "\n", line, col, spaced });
      idx += ch === "\r" && source[idx + 1] === "\n" ? 2 : 1;
      line += 1;
      col = 1;
      spaced = false;
      continue;
    }

    if (ch === "©") {
      while (
        idx < source.length &&
        source[idx] !== "\n" &&
        source[idx] !== "\r"
      ) {
        idx += 1;
      }
      continue;
    }

    if (ch === ":") {
      tokens.push({ type: "colon", value: ":", line, col, spaced });
      idx += 1;
      col += 1;
      spaced = false;
      continue;
    }

    if (ch === '"') {
      const strRes = readString(source, idx, line, col);
      if (!strRes.ok) {
        return strRes;
      }
      tokens.push({ type: "string", value: strRes.value, line, col, spaced });
      idx = strRes.nextIdx;
      col = strRes.nextCol;
      spaced = false;
      continue;
    }

    if (
      isDigit(ch) ||
      (ch === "." && idx + 1 < source.length && isDigit(source[idx + 1]))
    ) {
      const num = readNumber(source, idx);
      tokens.push({ type: "number", value: num.value, line, col, spaced });
      col += num.nextIdx - idx;
      idx = num.nextIdx;
      spaced = false;
      continue;
    }

    if (isIdentStart(ch)) {
      const idRes = readIdent(source, idx, line, col);
      if (!idRes.ok) {
        return idRes;
      }
      tokens.push({ type: "ident", value: idRes.value, line, col, spaced });
      col += idRes.nextIdx - idx;
      idx = idRes.nextIdx;
      spaced = false;
      continue;
    }

    const two = source.slice(idx, idx + 2);
    if (Object.hasOwn(TWO_CHAR_OPS, two)) {
      tokens.push({ type: "op", value: TWO_CHAR_OPS[two], line, col, spaced });
      idx += 2;
      col += 2;
      spaced = false;
      continue;
    }

    if (Object.hasOwn(ONE_CHAR_OPS, ch)) {
      tokens.push({ type: "op", value: ONE_CHAR_OPS[ch], line, col, spaced });
      idx += 1;
      col += 1;
      spaced = false;
      continue;
    }

    if (PUNCT_CHARS.has(ch)) {
      tokens.push({ type: "punct", value: ch, line, col, spaced });
      idx += 1;
      col += 1;
      spaced = false;
      continue;
    }

    return createErrorResult(
      "UNEXPECTED_CHAR",
      `Unexpected character '${ch}' at line ${line}, column ${col}`,
    );
  }

  tokens.push({ type: "eof", value: "", line, col, spaced: false });
  return { ok: true, tokens };
}
