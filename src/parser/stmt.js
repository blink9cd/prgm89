/**
 * Recursive-descent statement and block parser for TI-89 BASIC.
 *
 * Parses control-flow blocks (`If`, `For`, `While`, `Loop`, `Try`), UI blocks
 * (`Dialog...EndDlog`, `Toolbar...EndTbar`, `Custom...EndCustm`), labels/jumps,
 * `Local`, `Exit`, `Cycle`, `ClrErr`, `PassErr`, `Return`, `Stop`, `Pause`,
 * general commands, store assignments (`→`), and expression statements,
 * attaching 1-based line numbers to every AST statement node.
 */

import { isAssignable, parseExpr } from "./expr.js";
import {
  advance,
  enterDepth,
  expectIdent,
  expectKeyword,
  expectPunct,
  fail,
  isKeyword,
  isStmtEnd,
  leaveDepth,
  matchPunct,
  peek,
  skipSeparators,
} from "./state.js";

/**
 * @typedef {import("./expr.js").ExprNode} ExprNode
 * @typedef {import("./state.js").ParserState} ParserState
 */

/**
 * Command statement node (e.g. `PxlText`, `Disp`, `PopUp`, `Archive`).
 *
 * @typedef {object} CommandStmt
 * @property {"command"} type
 * @property {string} name - Lowercase command name.
 * @property {ExprNode[]} args - Evaluated argument expressions.
 * @property {number} line - 1-based source line number.
 */

/**
 * Single `ElseIf` branch inside an `If` block.
 *
 * @typedef {object} ElseIfBranch
 * @property {ExprNode} condition
 * @property {StmtNode[]} body
 * @property {number} line
 */

/**
 * Statement AST node union. Every statement carries a 1-based `line`.
 *
 * @typedef {(
 *   | { type: "store", value: ExprNode, target: ExprNode, line: number }
 *   | { type: "expr", expr: ExprNode, line: number }
 *   | { type: "if", condition: ExprNode, thenBranch: StmtNode[], elseIfBranches: ElseIfBranch[], elseBranch: StmtNode[], line: number }
 *   | { type: "for", variable: string, start: ExprNode, stop: ExprNode, step: ExprNode | null, body: StmtNode[], line: number }
 *   | { type: "while", condition: ExprNode, body: StmtNode[], line: number }
 *   | { type: "loop", body: StmtNode[], line: number }
 *   | { type: "exit", line: number }
 *   | { type: "cycle", line: number }
 *   | { type: "lbl", name: string, line: number }
 *   | { type: "goto", target: ExprNode, line: number }
 *   | { type: "local", names: string[], line: number }
 *   | { type: "return", value: ExprNode | null, line: number }
 *   | { type: "stop", line: number }
 *   | { type: "pause", value: ExprNode | null, line: number }
 *   | { type: "try", tryBody: StmtNode[], elseBody: StmtNode[], line: number }
 *   | { type: "clrerr", line: number }
 *   | { type: "passerr", line: number }
 *   | { type: "dialog", items: CommandStmt[], line: number }
 *   | { type: "toolbar", items: CommandStmt[], line: number }
 *   | CommandStmt
 * )} StmtNode
 */

const IF_STOP = new Set(["elseif", "else", "endif"]);
const ENDIF_STOP = new Set(["endif"]);
const FOR_STOP = new Set(["endfor"]);
const WHILE_STOP = new Set(["endwhile"]);
const LOOP_STOP = new Set(["endloop"]);
const TRY_STOP = new Set(["else", "endtry"]);
const ENDTRY_STOP = new Set(["endtry"]);

const BLOCK_CLOSERS = new Set([
  "else",
  "elseif",
  "endif",
  "endfor",
  "endwhile",
  "endloop",
  "endtry",
  "endprgm",
  "endfunc",
  "enddlog",
  "endtbar",
  "endcustm",
]);

const DIALOG_ITEMS = new Set(["title", "text", "request", "dropdown"]);
const TOOLBAR_ITEMS = new Set(["title", "item"]);

const COMMAND_NAMES = new Set([
  "popup",
  "pxlline",
  "pxltext",
  "pxlon",
  "pxloff",
  "pxlchg",
  "pxlcrcl",
  "pxlhorz",
  "pxlvert",
  "rclpic",
  "rplcpic",
  "xorpic",
  "andpic",
  "stopic",
  "cyclepic",
  "clrdraw",
  "clrgraph",
  "clrio",
  "disp",
  "disphome",
  "output",
  "archive",
  "unarchiv",
  "copyvar",
  "delvar",
  "movevar",
  "rename",
  "sorta",
  "sortd",
  "fill",
  "input",
  "inputstr",
  "prompt",
  "newfold",
  "delfold",
  "lock",
  "unlock",
  "line",
  "circle",
  "pton",
  "ptoff",
  "ptchg",
  "pttext",
  "zoomstd",
  "fnoff",
  "fnon",
  "plotsoff",
  "plotson",
  "randseed",
]);

const STRICT_EXPR_FOLLOW_OPS = new Set([
  ..."→*/^=≠<≤>≥&!%⇒",
  ".+",
  ".-",
  ".*",
  "./",
  ".^",
]);

/**
 * Return whether the token after a command-named identifier indicates an
 * expression/store/call rather than a TI-89 BASIC command invocation.
 *
 * @param {import("./lexer.js").Token} next - Lookahead token after the identifier.
 * @returns {boolean}
 */
function isCommandExprFollow(next) {
  if (next.type === "op" && STRICT_EXPR_FOLLOW_OPS.has(next.value)) {
    return true;
  }
  if (next.spaced) {
    return false;
  }
  if (next.type === "op" && (next.value === "+" || next.value === "-")) {
    return true;
  }
  return next.type === "punct" && (next.value === "[" || next.value === "(");
}

/** @param {ParserState} state @param {string} name @param {number} line @returns {CommandStmt | null} */
function parseCommand(state, name, line) {
  advance(state);
  /** @type {ExprNode[]} */
  const args = [];
  if (!isStmtEnd(peek(state))) {
    do {
      const arg = parseExpr(state);
      if (!arg) {
        return null;
      }
      args.push(arg);
    } while (matchPunct(state, ","));
  }
  return { type: "command", name, args, line };
}

/**
 * Parse a `Dialog...EndDlog` or `Toolbar...EndTbar` UI block.
 *
 * @param {ParserState} state - Active parser state.
 * @param {"dialog" | "toolbar"} type - AST node type.
 * @param {string} endKw - Closing keyword (`"enddlog"` or `"endtbar"`).
 * @param {Set<string>} allowed - Permitted item command names.
 * @returns {StmtNode | null}
 */
function parseUiBlock(state, type, endKw, allowed) {
  const line = advance(state).line;
  /** @type {CommandStmt[]} */
  const items = [];
  while (true) {
    skipSeparators(state);
    const tok = peek(state);
    if (isKeyword(tok, endKw)) {
      advance(state);
      return { type, items, line };
    }
    if (tok.type !== "ident" || !allowed.has(tok.value.toLowerCase())) {
      return fail(
        state,
        "SYNTAX_ERROR",
        `Unexpected token '${tok.value || tok.type}' inside ${type} at line ${tok.line}`,
      );
    }
    const item = parseCommand(state, tok.value.toLowerCase(), tok.line);
    if (!item) {
      return null;
    }
    items.push(item);
  }
}

/** @param {ParserState} state @returns {StmtNode | null} */
function parseIf(state) {
  const line = advance(state).line;
  const condition = parseExpr(state);
  if (!condition) {
    return null;
  }
  if (!isKeyword(peek(state), "then")) {
    skipSeparators(state);
    const bodyStmt = parseStatement(state);
    return bodyStmt
      ? {
          type: "if",
          condition,
          thenBranch: [bodyStmt],
          elseIfBranches: [],
          elseBranch: [],
          line,
        }
      : null;
  }
  advance(state);
  const thenBranch = parseBlock(state, IF_STOP);
  if (!thenBranch) {
    return null;
  }
  /** @type {ElseIfBranch[]} */
  const elseIfBranches = [];
  while (isKeyword(peek(state), "elseif")) {
    const eiLine = advance(state).line;
    const eiCond = parseExpr(state);
    if (!eiCond || !expectKeyword(state, "then")) {
      return null;
    }
    const eiBody = parseBlock(state, IF_STOP);
    if (!eiBody) {
      return null;
    }
    elseIfBranches.push({ condition: eiCond, body: eiBody, line: eiLine });
  }
  /** @type {StmtNode[]} */
  let elseBranch = [];
  if (isKeyword(peek(state), "else")) {
    advance(state);
    const parsedElse = parseBlock(state, ENDIF_STOP);
    if (!parsedElse) {
      return null;
    }
    elseBranch = parsedElse;
  }
  return expectKeyword(state, "endif")
    ? { type: "if", condition, thenBranch, elseIfBranches, elseBranch, line }
    : null;
}

/** @param {ParserState} state @returns {StmtNode | null} */
function parseFor(state) {
  const line = advance(state).line;
  const variable = expectIdent(state);
  if (!variable || !expectPunct(state, ",")) {
    return null;
  }
  const start = parseExpr(state);
  if (!start || !expectPunct(state, ",")) {
    return null;
  }
  const stop = parseExpr(state);
  if (!stop) {
    return null;
  }
  const step = matchPunct(state, ",") ? parseExpr(state) : null;
  if (state.error) {
    return null;
  }
  const body = parseBlock(state, FOR_STOP);
  return body && expectKeyword(state, "endfor")
    ? { type: "for", variable, start, stop, step, body, line }
    : null;
}

/** @param {ParserState} state @returns {StmtNode | null} */
function parseWhile(state) {
  const line = advance(state).line;
  const condition = parseExpr(state);
  if (!condition) {
    return null;
  }
  const body = parseBlock(state, WHILE_STOP);
  return body && expectKeyword(state, "endwhile")
    ? { type: "while", condition, body, line }
    : null;
}

/** @param {ParserState} state @returns {StmtNode | null} */
function parseLoop(state) {
  const line = advance(state).line;
  const body = parseBlock(state, LOOP_STOP);
  return body && expectKeyword(state, "endloop")
    ? { type: "loop", body, line }
    : null;
}

/** @param {ParserState} state @returns {StmtNode | null} */
function parseTry(state) {
  const line = advance(state).line;
  const tryBody = parseBlock(state, TRY_STOP);
  if (!tryBody || !expectKeyword(state, "else")) {
    return null;
  }
  const elseBody = parseBlock(state, ENDTRY_STOP);
  return elseBody && expectKeyword(state, "endtry")
    ? { type: "try", tryBody, elseBody, line }
    : null;
}

/** @param {ParserState} state @returns {StmtNode | null} */
function parseLocal(state) {
  const line = advance(state).line;
  /** @type {string[]} */
  const names = [];
  do {
    const name = expectIdent(state);
    if (!name) {
      return null;
    }
    names.push(name);
  } while (matchPunct(state, ","));
  return { type: "local", names, line };
}

/** @param {ParserState} state @returns {StmtNode | null} */
function parseStatement(state) {
  if (!enterDepth(state)) {
    return null;
  }
  const stmt = parseStatementBody(state);
  leaveDepth(state);
  return stmt;
}

/** @param {ParserState} state @returns {StmtNode | null} */
function parseStatementBody(state) {
  const tok = peek(state);
  const line = tok.line;

  if (tok.type === "ident") {
    const kw = tok.value.toLowerCase();
    if (kw === "if") return parseIf(state);
    if (kw === "for") return parseFor(state);
    if (kw === "while") return parseWhile(state);
    if (kw === "loop") return parseLoop(state);
    if (kw === "try") return parseTry(state);
    if (kw === "local") return parseLocal(state);
    if (
      kw === "exit" ||
      kw === "cycle" ||
      kw === "stop" ||
      kw === "clrerr" ||
      kw === "passerr"
    ) {
      advance(state);
      return { type: kw, line };
    }
    if (kw === "lbl") {
      advance(state);
      const name = expectIdent(state);
      return name ? { type: "lbl", name, line } : null;
    }
    if (kw === "goto") {
      advance(state);
      const target = parseExpr(state);
      return target ? { type: "goto", target, line } : null;
    }
    if (kw === "return" || kw === "pause") {
      advance(state);
      const value = isStmtEnd(peek(state)) ? null : parseExpr(state);
      return state.error ? null : { type: kw, value, line };
    }
    if (kw === "dialog") {
      return parseUiBlock(state, "dialog", "enddlog", DIALOG_ITEMS);
    }
    if (kw === "toolbar") {
      return parseUiBlock(state, "toolbar", "endtbar", TOOLBAR_ITEMS);
    }
    if (kw === "custom") {
      return parseUiBlock(state, "toolbar", "endcustm", TOOLBAR_ITEMS);
    }
    if (
      COMMAND_NAMES.has(kw) &&
      !isCommandExprFollow(state.tokens[state.pos + 1])
    ) {
      return parseCommand(state, kw, line);
    }
    if (BLOCK_CLOSERS.has(kw)) {
      return fail(
        state,
        "SYNTAX_ERROR",
        `Unexpected '${tok.value}' at line ${line}, column ${tok.col}`,
      );
    }
  }

  const expr = parseExpr(state);
  if (!expr) {
    return null;
  }
  if (peek(state).type === "op" && peek(state).value === "→") {
    advance(state);
    const target = parseExpr(state);
    if (!target) {
      return null;
    }
    if (!isAssignable(target)) {
      return fail(
        state,
        "SYNTAX_ERROR",
        `Invalid assignment target at line ${line}`,
      );
    }
    return { type: "store", value: expr, target, line };
  }
  return { type: "expr", expr, line };
}

/**
 * Parse zero or more statements until EOF or a keyword in `stopKeywords`.
 *
 * @param {ParserState} state - Active parser state.
 * @param {Set<string>} stopKeywords - Lowercase block-terminating keywords.
 * @returns {StmtNode[] | null}
 */
export function parseBlock(state, stopKeywords) {
  /** @type {StmtNode[]} */
  const stmts = [];
  while (true) {
    skipSeparators(state);
    const tok = peek(state);
    if (
      tok.type === "eof" ||
      (tok.type === "ident" && stopKeywords.has(tok.value.toLowerCase()))
    ) {
      return stmts;
    }
    const stmt = parseStatement(state);
    if (!stmt) {
      return null;
    }
    stmts.push(stmt);
    const after = peek(state);
    if (
      !isStmtEnd(after) &&
      !(after.type === "ident" && stopKeywords.has(after.value.toLowerCase()))
    ) {
      return fail(
        state,
        "SYNTAX_ERROR",
        `Unexpected token '${after.value}' at line ${after.line}, column ${after.col}`,
      );
    }
  }
}
