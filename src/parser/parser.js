/**
 * Top-level TI-89 BASIC program, function, and expression parser entry points.
 *
 * Coordinates tokenization, optional `name(p1, p2)` header parsing,
 * `Prgm...EndPrgm` / `Func...EndFunc` or bare body blocks, and standalone
 * expression parsing for `expr(str)`.
 */

import { isAssignable, parseExpr } from "./expr.js";
import { tokenize } from "./lexer.js";
import {
  MAX_PARSE_DEPTH,
  advance,
  createParserState,
  expectIdent,
  expectKeyword,
  expectPunct,
  fail,
  isKeyword,
  matchPunct,
  peek,
  skipSeparators,
} from "./state.js";
import { parseBlock } from "./stmt.js";

export { MAX_PARSE_DEPTH };

/**
 * @typedef {import("../backend.js").ErrorResult} ErrorResult
 * @typedef {import("./expr.js").ExprNode} ExprNode
 * @typedef {import("./state.js").ParserState} ParserState
 * @typedef {import("./stmt.js").StmtNode} StmtNode
 */

/**
 * Top-level TI-89 BASIC program or function AST node.
 *
 * @typedef {object} ProgramNode
 * @property {"prgm" | "func"} kind
 * @property {string | null} name
 * @property {string[]} params
 * @property {StmtNode[]} body
 */

/** @typedef {{ ok: true, ast: ProgramNode }} ParseProgramResult */
/** @typedef {{ ok: true, expr: ExprNode }} ParseExpressionResult */

const EOF_STOP = new Set();
const PRGM_STOP = new Set(["endprgm"]);
const FUNC_STOP = new Set(["endfunc"]);

/**
 * Look ahead to check whether the current position starts a `name(...)` header
 * immediately followed by `Prgm` or `Func`.
 *
 * @param {ParserState} state - Active parser state.
 * @returns {boolean} True if a program/function header is present.
 */
function hasProgramHeader(state) {
  const tokens = state.tokens;
  let i = state.pos;
  if (
    tokens[i].type !== "ident" ||
    tokens[i + 1].type !== "punct" ||
    tokens[i + 1].value !== "("
  ) {
    return false;
  }
  i += 2;
  while (
    tokens[i].type !== "eof" &&
    tokens[i].type !== "newline" &&
    !(tokens[i].type === "punct" && tokens[i].value === ")")
  ) {
    i += 1;
  }
  if (tokens[i].type !== "punct" || tokens[i].value !== ")") {
    return false;
  }
  i += 1;
  while (tokens[i].type === "newline" || tokens[i].type === "colon") {
    i += 1;
  }
  return isKeyword(tokens[i], "prgm") || isKeyword(tokens[i], "func");
}

/** @param {ParserState} state @returns {{ name: string, params: string[] } | null} */
function parseHeader(state) {
  const name = advance(state).value;
  advance(state); // "("
  /** @type {string[]} */
  const params = [];
  if (!matchPunct(state, ")")) {
    do {
      const param = expectIdent(state);
      if (!param) {
        return null;
      }
      params.push(param);
    } while (matchPunct(state, ","));
    if (!expectPunct(state, ")")) {
      return null;
    }
  }
  return { name, params };
}

/**
 * Check whether the current position starts a valid `name(p1, p2)` header
 * followed by a separator and a single-expression `.89f` body.
 *
 * @param {ParserState} state - Active parser state.
 * @returns {ProgramNode | null} Parsed single-expression function AST or `null`.
 */
function tryParseSingleExprFunc(state) {
  const tokens = state.tokens;
  let i = state.pos;
  if (
    tokens[i].type !== "ident" ||
    tokens[i + 1].type !== "punct" ||
    tokens[i + 1].value !== "("
  ) {
    return null;
  }
  i += 2;
  if (!(tokens[i].type === "punct" && tokens[i].value === ")")) {
    while (true) {
      if (tokens[i].type !== "ident") {
        return null;
      }
      i += 1;
      if (tokens[i].type === "punct" && tokens[i].value === ",") {
        i += 1;
        continue;
      }
      break;
    }
  }
  if (tokens[i].type !== "punct" || tokens[i].value !== ")") {
    return null;
  }
  i += 1;
  if (tokens[i].type !== "newline" && tokens[i].type !== "colon") {
    return null;
  }
  while (tokens[i].type === "newline" || tokens[i].type === "colon") {
    i += 1;
  }
  if (tokens[i].type === "eof") {
    return null;
  }

  const savedPos = state.pos;
  const savedDepth = state.depth;
  const header = /** @type {{ name: string, params: string[] }} */ (
    parseHeader(state)
  );
  skipSeparators(state);
  const exprLine = peek(state).line;
  const expr = parseExpr(state);
  skipSeparators(state);
  if (expr && state.error === null && peek(state).type === "eof") {
    return {
      kind: "func",
      name: header.name,
      params: header.params,
      body: [{ type: "return", value: expr, line: exprLine }],
    };
  }
  state.pos = savedPos;
  state.depth = savedDepth;
  state.error = null;
  return null;
}

/**
 * Parse a complete TI-89 BASIC program or function source into an AST.
 *
 * @param {string} source - TI-89 BASIC source string.
 * @returns {ParseProgramResult | ErrorResult}
 */
export function parseProgram(source) {
  const tokRes = tokenize(source);
  if (!tokRes.ok) {
    return tokRes;
  }
  const state = createParserState(tokRes.tokens);
  skipSeparators(state);

  /** @type {string | null} */
  let name = null;
  /** @type {string[]} */
  let params = [];
  if (hasProgramHeader(state)) {
    const header = parseHeader(state);
    if (!header) {
      return /** @type {ErrorResult} */ (state.error);
    }
    name = header.name;
    params = header.params;
    skipSeparators(state);
  } else {
    const singleFunc = tryParseSingleExprFunc(state);
    if (singleFunc) {
      return { ok: true, ast: singleFunc };
    }
  }

  /** @type {"prgm" | "func"} */
  let kind = "prgm";
  /** @type {string | null} */
  let endKw = null;
  if (isKeyword(peek(state), "prgm")) {
    advance(state);
    endKw = "endprgm";
  } else if (isKeyword(peek(state), "func")) {
    advance(state);
    kind = "func";
    endKw = "endfunc";
  }

  const stop =
    endKw === "endprgm"
      ? PRGM_STOP
      : endKw === "endfunc"
        ? FUNC_STOP
        : EOF_STOP;
  const body = parseBlock(state, stop);
  if (!body) {
    return /** @type {ErrorResult} */ (state.error);
  }
  if (endKw) {
    if (!expectKeyword(state, endKw)) {
      return /** @type {ErrorResult} */ (state.error);
    }
    skipSeparators(state);
    if (peek(state).type !== "eof") {
      const extra = peek(state);
      fail(
        state,
        "SYNTAX_ERROR",
        `Unexpected token '${extra.value}' after '${endKw}' at line ${extra.line}`,
      );
      return /** @type {ErrorResult} */ (state.error);
    }
  }

  return { ok: true, ast: { kind, name, params, body } };
}

/**
 * Parse a standalone TI-89 BASIC expression string (e.g. for `expr(str)`).
 *
 * @param {string} source - Expression source string.
 * @returns {ParseExpressionResult | ErrorResult}
 */
export function parseExpression(source) {
  const tokRes = tokenize(source);
  if (!tokRes.ok) {
    return tokRes;
  }
  const state = createParserState(tokRes.tokens);
  let expr = parseExpr(state);
  if (!expr) {
    return /** @type {ErrorResult} */ (state.error);
  }
  if (peek(state).type === "op" && peek(state).value === "→") {
    const arrowLine = advance(state).line;
    const target = parseExpr(state);
    if (!target) {
      return /** @type {ErrorResult} */ (state.error);
    }
    if (!isAssignable(target)) {
      fail(
        state,
        "SYNTAX_ERROR",
        `Invalid assignment target at line ${arrowLine}`,
      );
      return /** @type {ErrorResult} */ (state.error);
    }
    expr = { type: "store", value: expr, target };
  }
  if (peek(state).type !== "eof") {
    const extra = peek(state);
    fail(
      state,
      "SYNTAX_ERROR",
      `Unexpected trailing token '${extra.value}' at line ${extra.line}, column ${extra.col}`,
    );
    return /** @type {ErrorResult} */ (state.error);
  }
  return { ok: true, expr };
}
