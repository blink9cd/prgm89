/**
 * Recursive-descent expression parser for TI-89 BASIC.
 *
 * Implements TI-89 operator precedence (logical, relational, string
 * concatenation `&`, additive, multiplicative + implicit multiplication,
 * unary, right-associative power `^`/`.^`, postfix `!`/`%`, function calls,
 * 1-based indexing `v[i]`/`m[r,c]`, `#` indirection, lists, and matrices)
 * with a strict `MAX_PARSE_DEPTH` recursion guard.
 */

import {
  advance,
  enterDepth,
  expectPunct,
  fail,
  leaveDepth,
  matchPunct,
  peek,
} from "./state.js";

/**
 * @typedef {import("./state.js").ParserState} ParserState
 */

/**
 * Expression AST node union.
 *
 * @typedef {(
 *   | { type: "number", value: number }
 *   | { type: "string", value: string }
 *   | { type: "boolean", value: boolean }
 *   | { type: "ident", name: string }
 *   | { type: "indirect", expr: ExprNode }
 *   | { type: "unary", op: "-" | "+" | "not", operand: ExprNode }
 *   | { type: "postfix", op: "!" | "%" | "°" | "ʳ" | "ᵀ", operand: ExprNode }
 *   | { type: "binary", op: string, left: ExprNode, right: ExprNode }
 *   | { type: "call", callee: string, args: ExprNode[] }
 *   | { type: "index", target: ExprNode, indices: ExprNode[] }
 *   | { type: "list", elements: ExprNode[] }
 *   | { type: "matrix", rows: ExprNode[][] }
 *   | { type: "store", value: ExprNode, target: ExprNode }
 * )} ExprNode
 */

const IMPLIES_OPS = new Set(["⇒"]);
const CMP_OPS = new Set(["=", "≠", "<", "≤", ">", "≥"]);
const ADD_OPS = new Set(["+", "-", ".+", ".-"]);
const MUL_OPS = new Set(["*", "/", ".*", "./"]);
const POW_OPS = new Set(["^", ".^"]);
const POSTFIX_OPS = new Set(["!", "%", "°", "ʳ", "ᵀ"]);
const CONCAT_OPS = new Set(["&"]);

const IMPLICIT_MUL_STOP = new Set([
  "and",
  "or",
  "xor",
  "not",
  "then",
  "else",
  "elseif",
  "endif",
  "endfor",
  "endwhile",
  "endloop",
  "endprgm",
  "endfunc",
  "enddlog",
  "endtbar",
]);

/**
 * Return whether an expression node is a valid store (`→`) assignment target.
 *
 * @param {ExprNode} expr - Candidate target expression.
 * @returns {boolean} True for identifiers, indexed targets, or `#` indirection.
 */
export function isAssignable(expr) {
  return (
    expr.type === "ident" || expr.type === "index" || expr.type === "indirect"
  );
}

/** @param {ParserState} state @param {string} kw @returns {boolean} */
function matchKeywordOp(state, kw) {
  const tok = peek(state);
  if (tok.type === "ident" && tok.value.toLowerCase() === kw) {
    advance(state);
    return true;
  }
  return false;
}

/** @param {ParserState} state @param {Set<string>} ops @returns {string | null} */
function matchOpSet(state, ops) {
  const tok = peek(state);
  if (tok.type === "op" && ops.has(tok.value)) {
    return advance(state).value;
  }
  return null;
}

/** @param {ParserState} state @returns {boolean} */
function canImplicitMul(state) {
  const prev = state.tokens[state.pos - 1];
  const leftOk =
    prev.type === "number" || (prev.type === "punct" && prev.value === ")");
  if (!leftOk) {
    return false;
  }
  const next = peek(state);
  if (next.spaced) {
    return false;
  }
  if (
    (next.type === "punct" && next.value === "(") ||
    (next.type === "op" && next.value === "#")
  ) {
    return true;
  }
  return (
    next.type === "ident" && !IMPLICIT_MUL_STOP.has(next.value.toLowerCase())
  );
}

/**
 * Generic left-associative binary precedence level parser.
 *
 * @param {ParserState} state - Active parser state.
 * @param {(s: ParserState) => ExprNode | null} parseSub - Next higher precedence parser.
 * @param {(s: ParserState) => string | null} matchOp - Operator matcher returning canonical op or `null`.
 * @returns {ExprNode | null}
 */
function parseLeftAssoc(state, parseSub, matchOp) {
  let left = parseSub(state);
  if (!left) {
    return null;
  }
  while (true) {
    const op = matchOp(state);
    if (!op) {
      return left;
    }
    const right = parseSub(state);
    if (!right) {
      return null;
    }
    left = { type: "binary", op, left, right };
  }
}

/**
 * Parse a full expression at lowest precedence (`⇒`).
 *
 * @param {ParserState} state - Active parser state.
 * @returns {ExprNode | null} Parsed expression node or `null` on error.
 */
export function parseExpr(state) {
  if (!enterDepth(state)) {
    return null;
  }
  const result = parseImplies(state);
  leaveDepth(state);
  return result;
}

/** @param {ParserState} state @returns {ExprNode | null} */
function parseImplies(state) {
  return parseLeftAssoc(state, parseOr, (s) => matchOpSet(s, IMPLIES_OPS));
}

/** @param {ParserState} state @returns {ExprNode | null} */
function parseOr(state) {
  return parseLeftAssoc(state, parseAnd, (s) =>
    matchKeywordOp(s, "or") ? "or" : matchKeywordOp(s, "xor") ? "xor" : null,
  );
}

/** @param {ParserState} state @returns {ExprNode | null} */
function parseAnd(state) {
  return parseLeftAssoc(state, parseNot, (s) =>
    matchKeywordOp(s, "and") ? "and" : null,
  );
}

/** @param {ParserState} state @returns {ExprNode | null} */
function parseNot(state) {
  if (matchKeywordOp(state, "not")) {
    if (!enterDepth(state)) {
      return null;
    }
    const operand = parseNot(state);
    leaveDepth(state);
    return operand ? { type: "unary", op: "not", operand } : null;
  }
  return parseComparison(state);
}

/** @param {ParserState} state @returns {ExprNode | null} */
function parseComparison(state) {
  return parseLeftAssoc(state, parseConcat, (s) => matchOpSet(s, CMP_OPS));
}

/** @param {ParserState} state @returns {ExprNode | null} */
function parseConcat(state) {
  return parseLeftAssoc(state, parseAdd, (s) => matchOpSet(s, CONCAT_OPS));
}

/** @param {ParserState} state @returns {ExprNode | null} */
function parseAdd(state) {
  return parseLeftAssoc(state, parseMul, (s) => matchOpSet(s, ADD_OPS));
}

/** @param {ParserState} state @returns {ExprNode | null} */
function parseMul(state) {
  return parseLeftAssoc(state, parseUnary, (s) => {
    const explicit = matchOpSet(s, MUL_OPS);
    if (explicit) {
      return explicit;
    }
    return canImplicitMul(s) ? "*" : null;
  });
}

/** @param {ParserState} state @returns {ExprNode | null} */
function parseUnary(state) {
  const tok = peek(state);
  if (tok.type === "op" && (tok.value === "-" || tok.value === "+")) {
    advance(state);
    if (!enterDepth(state)) {
      return null;
    }
    const operand = parseUnary(state);
    leaveDepth(state);
    return operand ? { type: "unary", op: tok.value, operand } : null;
  }
  return parsePower(state);
}

/** @param {ParserState} state @returns {ExprNode | null} */
function parsePower(state) {
  const left = parsePostfix(state);
  if (!left) {
    return null;
  }
  const op = matchOpSet(state, POW_OPS);
  if (!op) {
    return left;
  }
  if (!enterDepth(state)) {
    return null;
  }
  const right = parseUnary(state);
  leaveDepth(state);
  return right ? { type: "binary", op, left, right } : null;
}

/** @param {ParserState} state @returns {ExprNode | null} */
function parsePostfix(state) {
  let node = parseIndirect(state);
  if (!node) {
    return null;
  }
  while (true) {
    if (matchPunct(state, "[")) {
      /** @type {ExprNode[]} */
      const indices = [];
      do {
        const idxExpr = parseExpr(state);
        if (!idxExpr) {
          return null;
        }
        indices.push(idxExpr);
      } while (matchPunct(state, ","));
      if (!expectPunct(state, "]")) {
        return null;
      }
      node = { type: "index", target: node, indices };
      continue;
    }
    const tok = peek(state);
    if (tok.type === "op" && POSTFIX_OPS.has(tok.value)) {
      advance(state);
      node = {
        type: "postfix",
        op: /** @type {"!" | "%" | "°" | "ʳ" | "ᵀ"} */ (tok.value),
        operand: node,
      };
      continue;
    }
    return node;
  }
}

/** @param {ParserState} state @returns {ExprNode | null} */
function parseIndirect(state) {
  if (peek(state).type === "op" && peek(state).value === "#") {
    advance(state);
    if (!enterDepth(state)) {
      return null;
    }
    const inner = parseIndirect(state);
    leaveDepth(state);
    return inner ? { type: "indirect", expr: inner } : null;
  }
  return parsePrimary(state);
}

/**
 * Parse a comma-separated list of expressions inside `(...)` or `{...}`.
 *
 * @param {ParserState} state - Active parser state.
 * @param {string} closeCh - Closing delimiter (`")"` or `"}"`).
 * @returns {ExprNode[] | null} Parsed argument list or `null` on error.
 */
function parseExprList(state, closeCh) {
  /** @type {ExprNode[]} */
  const items = [];
  if (matchPunct(state, closeCh)) {
    return items;
  }
  do {
    const item = parseExpr(state);
    if (!item) {
      return null;
    }
    items.push(item);
  } while (matchPunct(state, ","));
  return expectPunct(state, closeCh) ? items : null;
}

/**
 * Parse one or more semicolon-separated matrix rows up to `]`.
 *
 * @param {ParserState} state - Active parser state.
 * @param {ExprNode[][]} rows - Accumulator for parsed rows.
 * @returns {boolean} True on success.
 */
function parseMatrixRows(state, rows) {
  do {
    /** @type {ExprNode[]} */
    const row = [];
    do {
      const cell = parseExpr(state);
      if (!cell) {
        return false;
      }
      row.push(cell);
    } while (matchPunct(state, ","));
    rows.push(row);
  } while (matchPunct(state, ";"));
  return expectPunct(state, "]");
}

/** @param {ParserState} state @returns {ExprNode | null} */
function parseMatrix(state) {
  /** @type {ExprNode[][]} */
  const rows = [];
  if (peek(state).type === "punct" && peek(state).value === "[") {
    while (matchPunct(state, "[")) {
      if (!parseMatrixRows(state, rows)) {
        return null;
      }
    }
    return expectPunct(state, "]") ? { type: "matrix", rows } : null;
  }
  return parseMatrixRows(state, rows) ? { type: "matrix", rows } : null;
}

/** @param {ParserState} state @returns {ExprNode | null} */
function parsePrimary(state) {
  const tok = peek(state);

  if (tok.type === "number") {
    advance(state);
    const normalized = tok.value.replace("ᴇ", "e").replace("−", "-");
    return { type: "number", value: Number(normalized) };
  }

  if (tok.type === "string") {
    advance(state);
    return { type: "string", value: tok.value };
  }

  if (tok.type === "ident") {
    advance(state);
    const lower = tok.value.toLowerCase();
    if (lower === "true") {
      return { type: "boolean", value: true };
    }
    if (lower === "false") {
      return { type: "boolean", value: false };
    }
    if (matchPunct(state, "(")) {
      const args = parseExprList(state, ")");
      return args ? { type: "call", callee: tok.value, args } : null;
    }
    return { type: "ident", name: tok.value };
  }

  if (matchPunct(state, "(")) {
    const inner = parseExpr(state);
    return inner && expectPunct(state, ")") ? inner : null;
  }

  if (matchPunct(state, "{")) {
    const elements = parseExprList(state, "}");
    return elements ? { type: "list", elements } : null;
  }

  if (matchPunct(state, "[")) {
    return parseMatrix(state);
  }

  return fail(
    state,
    "SYNTAX_ERROR",
    `Unexpected token '${tok.value || tok.type}' at line ${tok.line}, column ${tok.col}`,
  );
}
