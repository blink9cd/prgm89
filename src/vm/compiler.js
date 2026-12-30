/**
 * Flat-bytecode compiler for parsed TI-89 BASIC program ASTs.
 *
 * Flattens structured `If`/`For`/`While`/`Loop` blocks into an indexed array
 * of VM operations with patched jump targets and a case-insensitive `Lbl` map
 * so the step-based VM executes without JavaScript call-stack recursion.
 */

import { createErrorResult } from "../backend.js";
import { parseProgram } from "../parser/index.js";
import { FORBIDDEN_KEYS, invalidVarError } from "./folder_ops.js";

/**
 * @typedef {import("../backend.js").ErrorResult} ErrorResult
 * @typedef {import("../parser/expr.js").ExprNode} ExprNode
 * @typedef {import("../parser/parser.js").ProgramNode} ProgramNode
 * @typedef {import("../parser/stmt.js").CommandStmt} CommandStmt
 * @typedef {import("../parser/stmt.js").StmtNode} StmtNode
 */

/**
 * Single flattened VM instruction.
 *
 * @typedef {(
 *   | { op: "store", value: ExprNode, target: ExprNode, line: number }
 *   | { op: "expr", expr: ExprNode, line: number }
 *   | { op: "jump", target: number, line: number }
 *   | { op: "jump_if_false", condition: ExprNode, target: number, line: number }
 *   | { op: "for_init", forId: number, variable: string, start: ExprNode, stop: ExprNode, step: ExprNode | null, exitTarget: number, line: number }
 *   | { op: "for_next", forId: number, variable: string, bodyStart: number, line: number }
 *   | { op: "goto", target: ExprNode, line: number }
 *   | { op: "local", names: string[], line: number }
 *   | { op: "return", value: ExprNode | null, line: number }
 *   | { op: "stop", line: number }
 *   | { op: "pause", value: ExprNode | null, line: number }
 *   | { op: "try_push", elsePc: number, line: number }
 *   | { op: "try_pop", line: number }
 *   | { op: "clr_err", line: number }
 *   | { op: "pass_err", line: number }
 *   | { op: "dialog", items: CommandStmt[], line: number }
 *   | { op: "toolbar", items: CommandStmt[], line: number }
 *   | { op: "command", name: string, args: ExprNode[], line: number }
 * )} VmOp
 */

/**
 * Compiled flat-op representation of a TI-89 BASIC program or function.
 *
 * @typedef {object} CompiledProgram
 * @property {string} name - Program name.
 * @property {"prgm" | "func"} kind - Program or function kind.
 * @property {string[]} params - Parameter names (lowercased).
 * @property {VmOp[]} ops - Flat instruction array.
 * @property {Map<string, number>} labels - Lowercase label name to op index.
 * @property {Map<string, number>} labelTryDepth - Lowercase label name to lexical `Try` depth.
 */

/** @typedef {{ ok: true, program: CompiledProgram } | ErrorResult} CompileResult */
/** @typedef {{ continueTarget: number, entryTryDepth: number, breakPatches: number[], continuePatches: number[] }} LoopContext */

/**
 * Patch the `target` field of a jump-like instruction at `index`.
 *
 * @param {VmOp[]} ops - Instruction array.
 * @param {number} index - Instruction index to patch.
 * @param {number} target - Resolved destination op index.
 */
function patchTarget(ops, index, target) {
  const inst = /** @type {Extract<VmOp, { op: "jump" | "jump_if_false" }>} */ (
    ops[index]
  );
  inst.target = target;
}

/**
 * Compile a parsed {@link ProgramNode} AST into a flat {@link CompiledProgram}.
 *
 * @param {ProgramNode} ast - Parsed program or function AST.
 * @param {string} fallbackName - Entry name used when AST has no header name.
 * @returns {CompileResult}
 */
export function compileProgram(ast, fallbackName) {
  /** @type {VmOp[]} */
  const ops = [];
  /** @type {Map<string, number>} */
  const labels = new Map();
  /** @type {Map<string, number>} */
  const labelTryDepth = new Map();
  /** @type {LoopContext[]} */
  const loops = [];
  let nextForId = 0;
  let tryDepth = 0;

  /** @param {number} count @param {number} line */
  function emitTryPops(count, line) {
    for (let i = 0; i < count; i += 1) {
      ops.push({ op: "try_pop", line });
    }
  }

  /**
   * Compile an array of statements in order.
   *
   * @param {StmtNode[]} stmts - Statements to compile.
   * @returns {ErrorResult | null}
   */
  function compileBlock(stmts) {
    for (const stmt of stmts) {
      const err = compileStmt(stmt);
      if (err) return err;
    }
    return null;
  }

  /**
   * Compile an `If`/`ElseIf`/`Else`/`EndIf` statement.
   *
   * @param {Extract<StmtNode, { type: "if" }>} stmt - If AST node.
   * @returns {ErrorResult | null}
   */
  function compileIf(stmt) {
    /** @type {number[]} */
    const endPatches = [];
    const hasMore =
      stmt.elseIfBranches.length > 0 || stmt.elseBranch.length > 0;

    const thenJumpIdx = ops.length;
    ops.push({
      op: "jump_if_false",
      condition: stmt.condition,
      target: -1,
      line: stmt.line,
    });
    const thenErr = compileBlock(stmt.thenBranch);
    if (thenErr) return thenErr;
    if (hasMore) {
      endPatches.push(ops.length);
      ops.push({ op: "jump", target: -1, line: stmt.line });
    }
    patchTarget(ops, thenJumpIdx, ops.length);

    for (let i = 0; i < stmt.elseIfBranches.length; i += 1) {
      const branch = stmt.elseIfBranches[i];
      const moreAfter =
        i + 1 < stmt.elseIfBranches.length || stmt.elseBranch.length > 0;
      const eiJumpIdx = ops.length;
      ops.push({
        op: "jump_if_false",
        condition: branch.condition,
        target: -1,
        line: branch.line,
      });
      const eiErr = compileBlock(branch.body);
      if (eiErr) return eiErr;
      if (moreAfter) {
        endPatches.push(ops.length);
        ops.push({ op: "jump", target: -1, line: branch.line });
      }
      patchTarget(ops, eiJumpIdx, ops.length);
    }

    const elseErr = compileBlock(stmt.elseBranch);
    if (elseErr) return elseErr;
    for (const idx of endPatches) {
      patchTarget(ops, idx, ops.length);
    }
    return null;
  }

  /**
   * Compile a `For` loop statement.
   *
   * @param {Extract<StmtNode, { type: "for" }>} stmt - For AST node.
   * @returns {ErrorResult | null}
   */
  function compileFor(stmt) {
    const forId = nextForId;
    nextForId += 1;
    const initOp = {
      op: /** @type {const} */ ("for_init"),
      forId,
      variable: stmt.variable,
      start: stmt.start,
      stop: stmt.stop,
      step: stmt.step,
      exitTarget: -1,
      line: stmt.line,
    };
    ops.push(initOp);
    const bodyStart = ops.length;
    /** @type {LoopContext} */
    const loopCtx = {
      continueTarget: -1,
      entryTryDepth: tryDepth,
      breakPatches: [],
      continuePatches: [],
    };
    loops.push(loopCtx);
    const bodyErr = compileBlock(stmt.body);
    loops.pop();
    // compileStmt only fails on Exit/Cycle outside loops, unreachable inside a loop body.
    /* node:coverage disable */
    if (bodyErr) return bodyErr;
    /* node:coverage enable */

    const nextIdx = ops.length;
    for (const idx of loopCtx.continuePatches) {
      patchTarget(ops, idx, nextIdx);
    }
    ops.push({
      op: "for_next",
      forId,
      variable: stmt.variable,
      bodyStart,
      line: stmt.line,
    });
    const endIdx = ops.length;
    initOp.exitTarget = endIdx;
    for (const idx of loopCtx.breakPatches) {
      patchTarget(ops, idx, endIdx);
    }
    return null;
  }

  /**
   * Compile a `While` or `Loop` statement.
   *
   * @param {Extract<StmtNode, { type: "while" | "loop" }>} stmt - Loop AST node.
   * @returns {ErrorResult | null}
   */
  function compileWhileOrLoop(stmt) {
    const startIdx = ops.length;
    let condJumpIdx = -1;
    if (stmt.type === "while") {
      condJumpIdx = ops.length;
      ops.push({
        op: "jump_if_false",
        condition: stmt.condition,
        target: -1,
        line: stmt.line,
      });
    }
    /** @type {LoopContext} */
    const loopCtx = {
      continueTarget: startIdx,
      entryTryDepth: tryDepth,
      breakPatches: [],
      continuePatches: [],
    };
    loops.push(loopCtx);
    const bodyErr = compileBlock(stmt.body);
    loops.pop();
    // compileStmt only fails on Exit/Cycle outside loops, unreachable inside a loop body.
    /* node:coverage disable */
    if (bodyErr) return bodyErr;
    /* node:coverage enable */

    ops.push({ op: "jump", target: startIdx, line: stmt.line });
    const endIdx = ops.length;
    if (condJumpIdx !== -1) {
      patchTarget(ops, condJumpIdx, endIdx);
    }
    for (const idx of loopCtx.breakPatches) {
      patchTarget(ops, idx, endIdx);
    }
    return null;
  }

  /**
   * Compile a `Try...Else...EndTry` block statement.
   *
   * @param {Extract<StmtNode, { type: "try" }>} stmt - Try AST node.
   * @returns {ErrorResult | null}
   */
  function compileTry(stmt) {
    const pushOp = {
      op: /** @type {const} */ ("try_push"),
      elsePc: -1,
      line: stmt.line,
    };
    ops.push(pushOp);
    tryDepth += 1;
    const tryErr = compileBlock(stmt.tryBody);
    tryDepth -= 1;
    if (tryErr) return tryErr;
    ops.push({ op: "try_pop", line: stmt.line });
    const jumpOverElseIdx = ops.length;
    ops.push({ op: "jump", target: -1, line: stmt.line });
    pushOp.elsePc = ops.length;
    const elseErr = compileBlock(stmt.elseBody);
    if (elseErr) return elseErr;
    patchTarget(ops, jumpOverElseIdx, ops.length);
    return null;
  }

  /**
   * Compile a single statement node.
   *
   * @param {StmtNode} stmt - Statement AST node.
   * @returns {ErrorResult | null}
   */
  function compileStmt(stmt) {
    if (stmt.type === "lbl") {
      const key = stmt.name.toLowerCase();
      labels.set(key, ops.length);
      labelTryDepth.set(key, tryDepth);
      return null;
    }
    if (stmt.type === "if") return compileIf(stmt);
    if (stmt.type === "for") return compileFor(stmt);
    if (stmt.type === "while" || stmt.type === "loop") {
      return compileWhileOrLoop(stmt);
    }
    if (stmt.type === "try") return compileTry(stmt);
    if (stmt.type === "exit") {
      const loopCtx = loops[loops.length - 1];
      if (!loopCtx) {
        return createErrorResult(
          "SYNTAX_ERROR",
          `Exit outside loop at line ${stmt.line}`,
        );
      }
      emitTryPops(tryDepth - loopCtx.entryTryDepth, stmt.line);
      loopCtx.breakPatches.push(ops.length);
      ops.push({ op: "jump", target: -1, line: stmt.line });
      return null;
    }
    if (stmt.type === "cycle") {
      const loopCtx = loops[loops.length - 1];
      if (!loopCtx) {
        return createErrorResult(
          "SYNTAX_ERROR",
          `Cycle outside loop at line ${stmt.line}`,
        );
      }
      emitTryPops(tryDepth - loopCtx.entryTryDepth, stmt.line);
      if (loopCtx.continueTarget === -1) {
        loopCtx.continuePatches.push(ops.length);
      }
      ops.push({ op: "jump", target: loopCtx.continueTarget, line: stmt.line });
      return null;
    }
    if (stmt.type === "store") {
      ops.push({
        op: "store",
        value: stmt.value,
        target: stmt.target,
        line: stmt.line,
      });
    } else if (stmt.type === "expr") {
      ops.push({ op: "expr", expr: stmt.expr, line: stmt.line });
    } else if (stmt.type === "goto") {
      ops.push({ op: "goto", target: stmt.target, line: stmt.line });
    } else if (stmt.type === "local") {
      ops.push({ op: "local", names: stmt.names, line: stmt.line });
    } else if (stmt.type === "return") {
      ops.push({ op: "return", value: stmt.value, line: stmt.line });
    } else if (stmt.type === "stop") {
      ops.push({ op: "stop", line: stmt.line });
    } else if (stmt.type === "pause") {
      ops.push({ op: "pause", value: stmt.value, line: stmt.line });
    } else if (stmt.type === "clrerr") {
      ops.push({ op: "clr_err", line: stmt.line });
    } else if (stmt.type === "passerr") {
      ops.push({ op: "pass_err", line: stmt.line });
    } else if (stmt.type === "dialog") {
      ops.push({ op: "dialog", items: stmt.items, line: stmt.line });
    } else if (stmt.type === "toolbar") {
      ops.push({ op: "toolbar", items: stmt.items, line: stmt.line });
    } else {
      ops.push({
        op: "command",
        name: stmt.name,
        args: stmt.args,
        line: stmt.line,
      });
    }
    return null;
  }

  const err = compileBlock(ast.body);
  if (err) return err;

  const params = ast.params.map((p) => p.toLowerCase());
  for (const p of params) {
    if (p.includes("\\") || FORBIDDEN_KEYS.has(p)) return invalidVarError(p);
  }

  return {
    ok: true,
    program: {
      name: ast.name ?? fallbackName,
      kind: ast.kind,
      params,
      ops,
      labels,
      labelTryDepth,
    },
  };
}

/**
 * Create a source-validated compiled program cache keyed by `folder\name`.
 *
 * Invalidates automatically when a cached entry's `source` string changes.
 */
export function createProgramCache() {
  /** @type {Map<string, { source: string, program: CompiledProgram }>} */
  const cache = new Map();
  return {
    /** @param {string} folder @param {string} name @param {string} source @returns {CompileResult} */
    get(folder, name, source) {
      const key = `${folder.toLowerCase()}\\${name.toLowerCase()}`;
      const cached = cache.get(key);
      if (cached && cached.source === source) {
        return { ok: true, program: cached.program };
      }
      const parsed = parseProgram(source);
      if (!parsed.ok) return parsed;
      const compiled = compileProgram(parsed.ast, name);
      if (!compiled.ok) return compiled;
      cache.set(key, { source, program: compiled.program });
      return compiled;
    },
    clear() {
      cache.clear();
    },
  };
}
