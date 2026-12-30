/**
 * Extended TI-89 BASIC pixel, animation, and Graph-window drawing commands.
 *
 * Implements `PxlHorz`, `PxlVert`, `PxlCrcl`, `CyclePic`, and Graph-coordinate
 * commands (`Line`, `Circle`, `PtOn`, `PtOff`, `PtChg`, `PtText`) mapped via
 * `xmin`/`xmax`/`ymin`/`ymax` onto the 160x77 Graph screen.
 */

import { createErrorResult } from "../backend.js";
import { GRAPH_HEIGHT, LCD_WIDTH } from "../display/framebuffer.js";
import { evalExpression, toDisplayString } from "./eval.js";

/**
 * @typedef {import("../backend.js").ErrorResult} ErrorResult
 * @typedef {import("../parser/expr.js").ExprNode} ExprNode
 * @typedef {import("./commands.js").CmdResult} CmdResult
 * @typedef {import("./commands.js").NameResult} NameResult
 * @typedef {import("./eval.js").EvalContext} EvalContext
 * @typedef {import("./memory.js").VmValue} VmValue
 */

/**
 * Helper hooks supplied by `commands.js` to avoid circular imports.
 *
 * @typedef {object} DrawCommandHelpers
 * @property {(node: ExprNode, ctx: EvalContext) => NameResult} resolveTargetName
 * @property {(name: string, args: ExprNode[], ctx: EvalContext, min: number, max?: number) => ({ ok: true, nums: number[] } | ErrorResult)} evalNumArgs
 * @property {(ctx: EvalContext) => Map<string, VmValue | undefined> | undefined} getLocals
 */

/** @typedef {{ xmin: number, xmax: number, ymin: number, ymax: number }} GraphWindow */

const DEFAULT_MIN = -10;
const DEFAULT_MAX = 10;
const MAX_CYCLE_FRAMES = 64;
const MAX_CYCLE_REPEATS = 8;

/** Command names dispatched to {@link executeDrawCommand}. */
export const DRAW_COMMAND_NAMES = new Set([
  "pxlhorz",
  "pxlvert",
  "pxlcrcl",
  "cyclepic",
  "line",
  "circle",
  "pton",
  "ptoff",
  "ptchg",
  "pttext",
]);

/**
 * Read a numeric Graph-window bound from memory, falling back to `fallback`.
 *
 * @param {EvalContext} ctx - Active evaluation context.
 * @param {Map<string, VmValue | undefined> | undefined} locals - Active local scope.
 * @param {string} name - Window variable name (`xmin`, `xmax`, `ymin`, `ymax`).
 * @param {number} fallback - Default bound value.
 * @returns {number}
 */
function readWindowBound(ctx, locals, name, fallback) {
  const val = ctx.mem.getVar(name, locals);
  return val && val.kind === "num" && Number.isFinite(val.value)
    ? val.value
    : fallback;
}

/**
 * Read the active Graph window (`xmin`, `xmax`, `ymin`, `ymax`) or `null` if degenerate.
 *
 * @param {EvalContext} ctx - Active evaluation context.
 * @param {Map<string, VmValue | undefined> | undefined} locals - Active local scope.
 * @returns {GraphWindow | null}
 */
export function readGraphWindow(ctx, locals) {
  const xmin = readWindowBound(ctx, locals, "xmin", DEFAULT_MIN);
  const xmax = readWindowBound(ctx, locals, "xmax", DEFAULT_MAX);
  const ymin = readWindowBound(ctx, locals, "ymin", DEFAULT_MIN);
  const ymax = readWindowBound(ctx, locals, "ymax", DEFAULT_MAX);
  if (xmax === xmin || ymax === ymin) {
    return null;
  }
  return { xmin, xmax, ymin, ymax };
}

/**
 * Convert Graph coordinates `(x, y)` to Graph-screen `(row, col)`.
 *
 * @param {number} x - Graph X coordinate.
 * @param {number} y - Graph Y coordinate.
 * @param {GraphWindow} win - Non-degenerate Graph window bounds.
 * @returns {{ row: number, col: number }}
 */
export function graphToPixel(x, y, win) {
  const col = Math.round(
    ((x - win.xmin) / (win.xmax - win.xmin)) * (LCD_WIDTH - 1),
  );
  const row = Math.round(
    ((win.ymax - y) / (win.ymax - win.ymin)) * (GRAPH_HEIGHT - 1),
  );
  return { row, col };
}

/**
 * Execute `CyclePic picPrefix, n[, delay[, cycles[, dir]]]`.
 *
 * @param {ExprNode[]} args - Command argument AST nodes.
 * @param {EvalContext} ctx - Active evaluation context.
 * @param {DrawCommandHelpers} helpers - Shared command helpers.
 * @returns {CmdResult}
 */
function execCyclePic(args, ctx, helpers) {
  if (args.length < 2 || args.length > 5) {
    return createErrorResult("ARITY_ERROR", "CyclePic expects 2..5 arguments");
  }
  const prefixRes = helpers.resolveTargetName(args[0], ctx);
  if (!prefixRes.ok) return prefixRes;
  const numsRes = helpers.evalNumArgs("CyclePic", args.slice(1), ctx, 1, 4);
  if (!numsRes.ok) return numsRes;
  const rawN = numsRes.nums[0];
  const n = Math.trunc(rawN);
  if (!Number.isFinite(rawN) || n < 1) {
    return createErrorResult("DOMAIN_ERROR", "CyclePic count must be >= 1");
  }
  const count = Math.min(n, MAX_CYCLE_FRAMES);
  const rawCycles = numsRes.nums[2] ?? 1;
  const cycles = Math.min(
    Math.max(1, Math.trunc(rawCycles)),
    MAX_CYCLE_REPEATS,
  );
  const dir = numsRes.nums[3] ?? 1;
  const locals = helpers.getLocals(ctx);

  /** @type {Extract<VmValue, { kind: "pic" }>[]} */
  const picFrames = [];
  for (let c = 0; c < cycles; c += 1) {
    const start = dir < 0 ? count : 1;
    const end = dir < 0 ? 1 : count;
    const step = dir < 0 ? -1 : 1;
    for (let i = start; dir < 0 ? i >= end : i <= end; i += step) {
      const frame = ctx.mem.getVar(`${prefixRes.name}${i}`, locals);
      if (frame && frame.kind === "pic") picFrames.push(frame);
    }
  }
  ctx.fb.setScreenMode("graph");
  if (picFrames.length > 0) {
    ctx.fb.blitPic(picFrames[0], 0, 0, "replace");
    if (picFrames.length > 1 && ctx.startCyclePic) {
      ctx.startCyclePic(picFrames.slice(1));
    }
  }
  return { ok: true };
}

/**
 * Execute an extended pixel or Graph-window drawing command.
 *
 * @param {string} name - Lowercase command name in {@link DRAW_COMMAND_NAMES}.
 * @param {ExprNode[]} args - Argument AST nodes.
 * @param {EvalContext} ctx - Active evaluation context.
 * @param {DrawCommandHelpers} helpers - Shared command helpers.
 * @returns {CmdResult}
 */
export function executeDrawCommand(name, args, ctx, helpers) {
  if (name === "pxlhorz") {
    const nums = helpers.evalNumArgs("PxlHorz", args, ctx, 1, 2);
    if (!nums.ok) return nums;
    ctx.fb.setScreenMode("graph");
    ctx.fb.pxlHorz(nums.nums[0], nums.nums[1]);
    return { ok: true };
  }
  if (name === "pxlvert") {
    const nums = helpers.evalNumArgs("PxlVert", args, ctx, 1, 2);
    if (!nums.ok) return nums;
    ctx.fb.setScreenMode("graph");
    ctx.fb.pxlVert(nums.nums[0], nums.nums[1]);
    return { ok: true };
  }
  if (name === "pxlcrcl") {
    const nums = helpers.evalNumArgs("PxlCrcl", args, ctx, 3, 4);
    if (!nums.ok) return nums;
    ctx.fb.setScreenMode("graph");
    const [row, col, r, mode] = nums.nums;
    ctx.fb.pxlCrcl(row, col, r, mode);
    return { ok: true };
  }
  if (name === "cyclepic") {
    return execCyclePic(args, ctx, helpers);
  }

  const locals = helpers.getLocals(ctx);
  if (name === "line") {
    const nums = helpers.evalNumArgs("Line", args, ctx, 4, 5);
    if (!nums.ok) return nums;
    ctx.fb.setScreenMode("graph");
    const win = readGraphWindow(ctx, locals);
    if (win) {
      const p1 = graphToPixel(nums.nums[0], nums.nums[1], win);
      const p2 = graphToPixel(nums.nums[2], nums.nums[3], win);
      ctx.fb.pxlLine(p1.row, p1.col, p2.row, p2.col, nums.nums[4]);
    }
    return { ok: true };
  }
  if (name === "circle") {
    const nums = helpers.evalNumArgs("Circle", args, ctx, 3, 4);
    if (!nums.ok) return nums;
    ctx.fb.setScreenMode("graph");
    const win = readGraphWindow(ctx, locals);
    if (win) {
      const center = graphToPixel(nums.nums[0], nums.nums[1], win);
      const pxRadius = Math.round(
        (nums.nums[2] / Math.abs(win.xmax - win.xmin)) * (LCD_WIDTH - 1),
      );
      ctx.fb.pxlCrcl(center.row, center.col, pxRadius, nums.nums[3]);
    }
    return { ok: true };
  }
  if (name === "pttext") {
    if (args.length !== 3) {
      return createErrorResult("ARITY_ERROR", "PtText expects 3 arguments");
    }
    const textRes = evalExpression(args[0], ctx);
    if (!textRes.ok) return textRes;
    const coords = helpers.evalNumArgs("PtText", args.slice(1), ctx, 2);
    if (!coords.ok) return coords;
    ctx.fb.setScreenMode("graph");
    const win = readGraphWindow(ctx, locals);
    if (win) {
      const pos = graphToPixel(coords.nums[0], coords.nums[1], win);
      ctx.fb.pxlText(toDisplayString(textRes.value), pos.row, pos.col);
    }
    return { ok: true };
  }

  const coords = helpers.evalNumArgs(name, args, ctx, 2);
  if (!coords.ok) return coords;
  ctx.fb.setScreenMode("graph");
  const win = readGraphWindow(ctx, locals);
  if (win) {
    const pos = graphToPixel(coords.nums[0], coords.nums[1], win);
    if (name === "pton") ctx.fb.pxlOn(pos.row, pos.col);
    else if (name === "ptoff") ctx.fb.pxlOff(pos.row, pos.col);
    else ctx.fb.pxlChg(pos.row, pos.col);
  }
  return { ok: true };
}
