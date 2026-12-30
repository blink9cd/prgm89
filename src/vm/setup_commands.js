/**
 * TI-89 BASIC graph-setup, variable-fill, lock/unlock, RNG-seed, and list-sort commands.
 *
 * Implements `FnOff`, `FnOn`, `PlotsOff`, `PlotsOn`, `ZoomStd`, `Fill`,
 * `Lock`, `Unlock`, `RandSeed`, `SortA`, and `SortD`.
 */

import { createErrorResult } from "../backend.js";
import { evalExpression } from "./eval.js";
import { parseVarRef } from "./folder_ops.js";

/**
 * @typedef {import("../parser/expr.js").ExprNode} ExprNode
 * @typedef {import("./commands.js").CmdResult} CmdResult
 * @typedef {import("./commands.js").NameResult} NameResult
 * @typedef {import("./eval.js").EvalContext} EvalContext
 * @typedef {import("./memory.js").VmValue} VmValue
 */

/**
 * Helper hooks supplied by `commands.js` to avoid circular imports.
 *
 * @typedef {object} SetupCommandHelpers
 * @property {(node: ExprNode, ctx: EvalContext) => NameResult} resolveTargetName
 * @property {(ctx: EvalContext) => Map<string, VmValue | undefined> | undefined} getLocals
 */

/** Command names dispatched to {@link executeSetupCommand}. */
export const SETUP_COMMAND_NAMES = new Set([
  "fnoff",
  "fnon",
  "plotsoff",
  "plotson",
  "zoomstd",
  "fill",
  "lock",
  "unlock",
  "randseed",
  "sorta",
  "sortd",
]);

/**
 * Default `ZoomStd` window bounds.
 *
 * @type {readonly (readonly [string, number])[]}
 */
const ZOOM_STD_BOUNDS = Object.freeze([
  ["xmin", -10],
  ["xmax", 10],
  ["ymin", -10],
  ["ymax", 10],
]);

/** @param {ExprNode[]} args @param {EvalContext} ctx @param {SetupCommandHelpers} helpers @returns {CmdResult} */
function execFill(args, ctx, helpers) {
  if (args.length !== 2) {
    return createErrorResult("ARITY_ERROR", "Fill expects 2 arguments");
  }
  const valRes = evalExpression(args[0], ctx);
  if (!valRes.ok) return valRes;
  const target = helpers.resolveTargetName(args[1], ctx);
  if (!target.ok) return target;
  const locals = helpers.getLocals(ctx);
  const existing = ctx.mem.getVar(target.name, locals);
  if (!existing) {
    return createErrorResult(
      "UNDEFINED_VAR",
      `Undefined variable: ${target.name}`,
    );
  }
  if (existing.kind === "list") {
    const items = existing.items.map(() => valRes.value);
    return ctx.mem.setVar(target.name, { kind: "list", items }, locals);
  }
  if (existing.kind === "mat") {
    if (valRes.value.kind !== "num") {
      return createErrorResult(
        "TYPE_ERROR",
        "Fill into a matrix expects a numeric value",
      );
    }
    const data = new Array(existing.rows * existing.cols).fill(
      valRes.value.value,
    );
    return ctx.mem.setVar(
      target.name,
      { kind: "mat", rows: existing.rows, cols: existing.cols, data },
      locals,
    );
  }
  return createErrorResult("TYPE_ERROR", "Fill expects a list or matrix");
}

/** @param {string} name @param {ExprNode[]} args @param {EvalContext} ctx @param {SetupCommandHelpers} helpers @returns {CmdResult} */
function execSort(name, args, ctx, helpers) {
  if (args.length < 1) {
    return createErrorResult("ARITY_ERROR", `${name} expects >= 1 argument`);
  }
  const locals = helpers.getLocals(ctx);
  /** @type {{ name: string, items: VmValue[] }[]} */
  const lists = [];
  for (const arg of args) {
    const target = helpers.resolveTargetName(arg, ctx);
    if (!target.ok) return target;
    const val = ctx.mem.getVar(target.name, locals);
    if (!val || val.kind !== "list") {
      return createErrorResult("TYPE_ERROR", `${name} expects list variables`);
    }
    lists.push({ name: target.name, items: val.items });
  }
  const primary = lists[0].items;
  const allNums = primary.every((v) => v.kind === "num");
  const allStrs = !allNums && primary.every((v) => v.kind === "str");
  if (!allNums && !allStrs) {
    return createErrorResult(
      "TYPE_ERROR",
      `${name} expects a list of all numbers or all strings`,
    );
  }
  const dir = name === "sortd" ? -1 : 1;
  const order = primary.map((_, i) => i);
  order.sort((ia, ib) => {
    const a = primary[ia];
    const b = primary[ib];
    if (allNums) {
      const na = /** @type {{ kind: "num", value: number }} */ (a).value;
      const nb = /** @type {{ kind: "num", value: number }} */ (b).value;
      return (na < nb ? -1 : na > nb ? 1 : 0) * dir;
    }
    const sa = /** @type {{ kind: "str", value: string }} */ (a).value;
    const sb = /** @type {{ kind: "str", value: string }} */ (b).value;
    return (sa < sb ? -1 : sa > sb ? 1 : 0) * dir;
  });
  for (const entry of lists) {
    if (entry.items.length !== primary.length) {
      return createErrorResult(
        "DIMENSION_MISMATCH",
        `${name} list lengths mismatch`,
      );
    }
    const ref = /** @type {import("./memory.js").VarRef} */ (
      parseVarRef(entry.name, ctx.mem.getFold())
    );
    if (ref.qualified || !locals?.has(ref.varName)) {
      const archived = ctx.mem
        .listVars(ref.folder)
        .some((v) => v.name === ref.varName && v.archived);
      if (archived) {
        return createErrorResult(
          "ARCHIVED_VAR",
          `Cannot modify archived variable: ${ref.folder}\\${ref.varName}`,
        );
      }
    }
  }
  for (const entry of lists) {
    const sorted = order.map((idx) => entry.items[idx]);
    ctx.mem.setVar(entry.name, { kind: "list", items: sorted }, locals);
  }
  return { ok: true };
}

/**
 * Execute a graph-setup, fill, lock/unlock, sort, or `RandSeed` command statement.
 *
 * @param {string} name - Lowercase command name in {@link SETUP_COMMAND_NAMES}.
 * @param {ExprNode[]} args - Argument AST nodes.
 * @param {EvalContext} ctx - Active evaluation context.
 * @param {SetupCommandHelpers} helpers - Shared command helpers.
 * @returns {CmdResult}
 */
export function executeSetupCommand(name, args, ctx, helpers) {
  if (
    name === "fnoff" ||
    name === "fnon" ||
    name === "plotsoff" ||
    name === "plotson"
  ) {
    for (const arg of args) {
      const r = evalExpression(arg, ctx);
      if (!r.ok) return r;
    }
    return { ok: true };
  }
  if (name === "zoomstd") {
    const locals = helpers.getLocals(ctx);
    for (const [key, val] of ZOOM_STD_BOUNDS) {
      const res = ctx.mem.setVar(key, { kind: "num", value: val }, locals);
      if (!res.ok) return res;
    }
    return { ok: true };
  }
  if (name === "fill") return execFill(args, ctx, helpers);
  if (name === "sorta" || name === "sortd") {
    return execSort(name, args, ctx, helpers);
  }
  if (name === "lock" || name === "unlock") {
    if (args.length < 1) {
      return createErrorResult("ARITY_ERROR", `${name} expects >= 1 argument`);
    }
    for (const arg of args) {
      const target = helpers.resolveTargetName(arg, ctx);
      if (!target.ok) return target;
      const res =
        name === "lock"
          ? ctx.mem.archiveVar(target.name)
          : ctx.mem.unarchiveVar(target.name);
      if (!res.ok) return res;
    }
    return { ok: true };
  }
  if (args.length !== 1) {
    return createErrorResult("ARITY_ERROR", "RandSeed expects 1 argument");
  }
  const seedRes = evalExpression(args[0], ctx);
  if (!seedRes.ok) return seedRes;
  if (seedRes.value.kind !== "num") {
    return createErrorResult("TYPE_ERROR", "RandSeed expects a numeric seed");
  }
  ctx.seedRng?.(seedRes.value.value);
  return { ok: true };
}
