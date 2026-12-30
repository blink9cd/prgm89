/**
 * Shared parser cursor state, recursion depth guard, and token matching
 * primitives used by the expression and statement parsers.
 */

import { createErrorResult } from "../backend.js";

/** Maximum permitted recursive descent nesting depth. */
export const MAX_PARSE_DEPTH = 64;

/**
 * @typedef {import("../backend.js").ErrorResult} ErrorResult
 * @typedef {import("./lexer.js").Token} Token
 */

/**
 * Mutable parser cursor shared across expression and statement parsers.
 *
 * @typedef {object} ParserState
 * @property {Token[]} tokens - Token stream ending with `"eof"`.
 * @property {number} pos - Index of the current unconsumed token.
 * @property {number} depth - Current recursion nesting depth.
 * @property {ErrorResult | null} error - First fatal parse error, if any.
 */

/**
 * Create a fresh {@link ParserState} positioned at token index 0.
 *
 * @param {Token[]} tokens - Token stream produced by `tokenize`.
 * @returns {ParserState} Initialized parser state.
 */
export function createParserState(tokens) {
  return { tokens, pos: 0, depth: 0, error: null };
}

/** @param {ParserState} state @returns {Token} */
export function peek(state) {
  return state.tokens[state.pos];
}

/** @param {ParserState} state @returns {Token} */
export function advance(state) {
  const tok = state.tokens[state.pos];
  if (tok.type !== "eof") {
    state.pos += 1;
  }
  return tok;
}

/**
 * Record a structured parse error if one has not already been recorded.
 *
 * @param {ParserState} state - Active parser state.
 * @param {string} code - Machine-readable error code.
 * @param {string} message - Human-readable diagnostic message.
 * @returns {null} Always returns `null` for ergonomic early returns.
 */
export function fail(state, code, message) {
  if (state.error === null) {
    state.error = createErrorResult(code, message);
  }
  return null;
}

/**
 * Increment recursion depth and fail if `MAX_PARSE_DEPTH` is exceeded.
 *
 * @param {ParserState} state - Active parser state.
 * @returns {boolean} True when within depth limit.
 */
export function enterDepth(state) {
  state.depth += 1;
  if (state.depth > MAX_PARSE_DEPTH) {
    const tok = peek(state);
    fail(
      state,
      "MAX_DEPTH_EXCEEDED",
      `Maximum parse depth (${MAX_PARSE_DEPTH}) exceeded at line ${tok.line}`,
    );
    return false;
  }
  return true;
}

/** @param {ParserState} state */
export function leaveDepth(state) {
  state.depth -= 1;
}

/** @param {Token} tok @param {string} kw @returns {boolean} */
export function isKeyword(tok, kw) {
  return tok.type === "ident" && tok.value.toLowerCase() === kw;
}

/** @param {Token} tok @returns {boolean} */
export function isStmtEnd(tok) {
  return tok.type === "newline" || tok.type === "colon" || tok.type === "eof";
}

/** @param {ParserState} state */
export function skipSeparators(state) {
  while (peek(state).type === "newline" || peek(state).type === "colon") {
    advance(state);
  }
}

/**
 * Consume a specific punctuation token if present.
 *
 * @param {ParserState} state - Active parser state.
 * @param {string} ch - Punctuation literal to match.
 * @returns {boolean} True when matched and consumed.
 */
export function matchPunct(state, ch) {
  const tok = peek(state);
  if (tok.type === "punct" && tok.value === ch) {
    advance(state);
    return true;
  }
  return false;
}

/**
 * Consume a required punctuation token or record a syntax error.
 *
 * @param {ParserState} state - Active parser state.
 * @param {string} ch - Expected punctuation literal.
 * @returns {boolean} True when consumed.
 */
export function expectPunct(state, ch) {
  if (matchPunct(state, ch)) {
    return true;
  }
  const tok = peek(state);
  fail(
    state,
    "SYNTAX_ERROR",
    `Expected '${ch}' at line ${tok.line}, column ${tok.col}`,
  );
  return false;
}

/**
 * Consume a required keyword (case-insensitive) or record a syntax error.
 *
 * @param {ParserState} state - Active parser state.
 * @param {string} kw - Expected lowercase keyword.
 * @returns {boolean} True when consumed.
 */
export function expectKeyword(state, kw) {
  const tok = peek(state);
  if (isKeyword(tok, kw)) {
    advance(state);
    return true;
  }
  fail(
    state,
    "SYNTAX_ERROR",
    `Expected '${kw}' at line ${tok.line}, column ${tok.col}`,
  );
  return false;
}

/**
 * Consume a required identifier token or record a syntax error.
 *
 * @param {ParserState} state - Active parser state.
 * @returns {string | null} Identifier text or `null` on error.
 */
export function expectIdent(state) {
  const tok = peek(state);
  if (tok.type === "ident") {
    advance(state);
    return tok.value;
  }
  fail(
    state,
    "SYNTAX_ERROR",
    `Expected identifier at line ${tok.line}, column ${tok.col}`,
  );
  return null;
}
