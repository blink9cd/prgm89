/**
 * Statement-level command, store, and `For`-loop execution helpers for TI-89 BASIC.
 *
 * Implements assignment targets (`→`), `For`-loop stepping, graphics and IO
 * commands (`ClrDraw`, `PxlLine`, `PxlText`, `StoPic`, `RclPic`, `Disp`,
 * `Output`, etc.), and memory commands (`Archive`, `UnArchiv`, `CopyVar`,
 * `DelVar`).
 */

import { createErrorResult } from "../backend.js";
import { GRAPH_HEIGHT, LCD_WIDTH } from "../display/framebuffer.js";
import { MAX_LIST_LEN } from "./builtins_extra.js";
import { DRAW_COMMAND_NAMES, executeDrawCommand } from "./draw_commands.js";
import { evalExpression, toDisplayString } from "./eval.js";
import { STORAGE_COMMAND_NAMES, executeStorageCommand } from "./folder_ops.js";
import { checkListBudget, guardFinite } from "./matrix_ops.js";
import { SETUP_COMMAND_NAMES, executeSetupCommand } from "./setup_commands.js";

/**
 * @typedef {import("../backend.js").ErrorResult} ErrorResult
 * @typedef {import("../display/framebuffer.js").BlitMode} BlitMode
 * @typedef {import("../parser/expr.js").ExprNode} ExprNode
 * @typedef {import("./compiler.js").VmOp} VmOp
 * @typedef {import("./eval.js").EvalContext} EvalContext
 * @typedef {import("./memory.js").VmValue} VmValue
 */

/** @typedef {{ ok: true } | ErrorResult} CmdResult */
/** @typedef {{ ok: true, name: string } | ErrorResult} NameResult */

/**
 * Resolve a variable or label name from an identifier, `#(expr)`, or string node.
 *
 * @param {ExprNode} node - Target AST node.
 * @param {EvalContext} ctx - Active evaluation context.
 * @returns {NameResult}
 */
export function resolveTargetName(node, ctx) {
  if (node.type === "ident") return { ok: true, name: node.name };
  const expr = node.type === "indirect" ? node.expr : node;
  const res = evalExpression(expr, ctx);
  if (!res.ok) return res;
  if (res.value.kind !== "str") {
    return createErrorResult("TYPE_ERROR", "Target name must be a string");
  }
  return { ok: true, name: res.value.value };
}

/**
 * Evaluate `args` as numbers, checking exact or bounded arity.
 *
 * @param {string} name - Command name for diagnostics.
 * @param {ExprNode[]} args - Argument AST nodes.
 * @param {EvalContext} ctx - Active evaluation context.
 * @param {number} min - Minimum argument count.
 * @param {number} [max] - Maximum argument count (defaults to `min`).
 * @returns {{ ok: true, nums: number[] } | ErrorResult}
 */
function evalNumArgs(name, args, ctx, min, max = min) {
  if (args.length < min || args.length > max) {
    return createErrorResult(
      "ARITY_ERROR",
      `${name} expects ${min === max ? String(min) : `${min}..${max}`} argument(s)`,
    );
  }
  /** @type {number[]} */
  const nums = [];
  for (const arg of args) {
    const res = evalExpression(arg, ctx);
    if (!res.ok) return res;
    if (res.value.kind !== "num") {
      return createErrorResult("TYPE_ERROR", `${name} expects numeric args`);
    }
    nums.push(res.value.value);
  }
  return { ok: true, nums };
}

/** @param {EvalContext} ctx @returns {Map<string, VmValue | undefined> | undefined} */
function getLocals(ctx) {
  return ctx.locals ?? undefined;
}

/**
 * Execute an assignment (`value → target`) for variables, `#` indirection, or indexed elements.
 *
 * @param {ExprNode} target - Assignment target AST node.
 * @param {VmValue} value - Evaluated right-hand value.
 * @param {EvalContext} ctx - Active evaluation context.
 * @returns {CmdResult}
 */
export function executeStore(target, value, ctx) {
  const locals = getLocals(ctx);
  if (target.type === "ident" || target.type === "indirect") {
    const nameRes = resolveTargetName(target, ctx);
    if (!nameRes.ok) return nameRes;
    return ctx.mem.setVar(nameRes.name, value, locals);
  }
  const idxTarget = /** @type {Extract<ExprNode, { type: "index" }>} */ (
    target
  );
  const baseNameRes = resolveTargetName(idxTarget.target, ctx);
  if (!baseNameRes.ok) return baseNameRes;
  const existing = ctx.mem.getVar(baseNameRes.name, locals);
  if (
    !existing &&
    (baseNameRes.name.includes("\\") ||
      !locals?.has(baseNameRes.name.toLowerCase()))
  ) {
    return createErrorResult(
      "UNDEFINED_VAR",
      `Undefined variable: ${baseNameRes.name}`,
    );
  }
  /** @type {number[]} */
  const idxs = [];
  for (const idxExpr of idxTarget.indices) {
    const r = evalExpression(idxExpr, ctx);
    if (!r.ok) return r;
    if (r.value.kind !== "num" || !Number.isInteger(r.value.value)) {
      return createErrorResult("TYPE_ERROR", "Index must be an integer");
    }
    idxs.push(r.value.value);
  }
  if (!existing) {
    if (idxs.length !== 1 || idxs[0] !== 1) {
      return createErrorResult(
        "INDEX_OUT_OF_BOUNDS",
        "List index out of bounds",
      );
    }
    const checked = checkListBudget({ kind: "list", items: [value] });
    if (!checked.ok) return checked;
    return ctx.mem.setVar(baseNameRes.name, checked.value, locals);
  }
  if (existing.kind === "list") {
    if (
      idxs.length !== 1 ||
      idxs[0] < 1 ||
      idxs[0] > existing.items.length + 1
    ) {
      return createErrorResult(
        "INDEX_OUT_OF_BOUNDS",
        "List index out of bounds",
      );
    }
    if (idxs[0] > MAX_LIST_LEN) {
      return createErrorResult(
        "DOMAIN_ERROR",
        `List length exceeds maximum (${MAX_LIST_LEN})`,
      );
    }
    const items = [...existing.items];
    items[idxs[0] - 1] = value;
    const checked = checkListBudget({ kind: "list", items });
    if (!checked.ok) return checked;
    return ctx.mem.setVar(baseNameRes.name, checked.value, locals);
  }
  if (existing.kind === "mat") {
    if (idxs.length === 1) {
      const r = idxs[0];
      if (r < 1 || r > existing.rows) {
        return createErrorResult(
          "INDEX_OUT_OF_BOUNDS",
          "Matrix row out of bounds",
        );
      }
      if (value.kind !== "list") {
        return createErrorResult("TYPE_ERROR", "Matrix row must be a list");
      }
      if (value.items.length !== existing.cols) {
        return createErrorResult(
          "DIMENSION_MISMATCH",
          "Matrix row length mismatch",
        );
      }
      const data = [...existing.data];
      const offset = (r - 1) * existing.cols;
      for (let c = 0; c < existing.cols; c += 1) {
        const cell = value.items[c];
        if (cell.kind !== "num") {
          return createErrorResult(
            "TYPE_ERROR",
            "Matrix elements must be numbers",
          );
        }
        data[offset + c] = cell.value;
      }
      return ctx.mem.setVar(
        baseNameRes.name,
        { kind: "mat", rows: existing.rows, cols: existing.cols, data },
        locals,
      );
    }
    if (
      idxs.length !== 2 ||
      idxs[0] < 1 ||
      idxs[0] > existing.rows ||
      idxs[1] < 1 ||
      idxs[1] > existing.cols
    ) {
      return createErrorResult(
        "INDEX_OUT_OF_BOUNDS",
        "Matrix index out of bounds",
      );
    }
    if (value.kind !== "num") {
      return createErrorResult("TYPE_ERROR", "Matrix element must be a number");
    }
    const data = [...existing.data];
    data[(idxs[0] - 1) * existing.cols + (idxs[1] - 1)] = value.value;
    return ctx.mem.setVar(
      baseNameRes.name,
      { kind: "mat", rows: existing.rows, cols: existing.cols, data },
      locals,
    );
  }
  return createErrorResult("TYPE_ERROR", "Target is not indexable");
}

/** @type {Record<string, BlitMode>} */
const PIC_MODES = {
  rclpic: "or",
  rplcpic: "replace",
  xorpic: "xor",
  andpic: "and",
};

/** @param {string} name @param {ExprNode[]} args @param {EvalContext} ctx @returns {CmdResult} */
function execPicBlit(name, args, ctx) {
  if (args.length !== 1 && args.length !== 3) {
    return createErrorResult("ARITY_ERROR", `${name} expects 1 or 3 arguments`);
  }
  const picName = resolveTargetName(args[0], ctx);
  if (!picName.ok) return picName;
  const picVal = ctx.mem.getVar(picName.name, getLocals(ctx));
  if (!picVal || picVal.kind !== "pic") {
    return createErrorResult(
      "TYPE_ERROR",
      `Expected PIC variable: ${picName.name}`,
    );
  }
  let row = 0;
  let col = 0;
  if (args.length === 3) {
    const coords = evalNumArgs(name, args.slice(1), ctx, 2);
    if (!coords.ok) return coords;
    [row, col] = coords.nums;
  }
  ctx.fb.setScreenMode("graph");
  ctx.fb.blitPic(picVal, row, col, PIC_MODES[name]);
  return { ok: true };
}

/** @param {ExprNode[]} args @param {EvalContext} ctx @returns {CmdResult} */
function execStoPic(args, ctx) {
  if (args.length !== 1 && args.length !== 3 && args.length !== 5) {
    return createErrorResult("ARITY_ERROR", "StoPic expects 1, 3, or 5 args");
  }
  const picName = resolveTargetName(args[0], ctx);
  if (!picName.ok) return picName;
  const coords =
    args.length > 1
      ? evalNumArgs("StoPic", args.slice(1), ctx, args.length - 1)
      : { ok: /** @type {const} */ (true), nums: /** @type {number[]} */ ([]) };
  if (!coords.ok) return coords;
  if (coords.nums.some((n) => !Number.isFinite(n))) {
    return createErrorResult("DOMAIN_ERROR", "StoPic arguments must be finite");
  }
  const [row, col, height, width] = coords.nums;
  if (args.length === 5) {
    const h = Math.trunc(height);
    const w = Math.trunc(width);
    if (h < 0 || h > GRAPH_HEIGHT || w < 0 || w > LCD_WIDTH) {
      return createErrorResult(
        "DOMAIN_ERROR",
        `StoPic dimensions out of range (0..${GRAPH_HEIGHT} x 0..${LCD_WIDTH})`,
      );
    }
  }
  const captured = ctx.fb.capturePic(row, col, height, width);
  return ctx.mem.setVar(
    picName.name,
    { kind: "pic", ...captured },
    getLocals(ctx),
  );
}

/**
 * Execute a non-blocking TI-89 BASIC command statement.
 *
 * @param {string} name - Lowercase command name.
 * @param {ExprNode[]} args - Argument AST nodes.
 * @param {EvalContext} ctx - Active evaluation context.
 * @returns {CmdResult}
 */
export function executeCommand(name, args, ctx) {
  if (name === "clrdraw" || name === "clrgraph") {
    ctx.fb.clrDraw();
    ctx.fb.setScreenMode("graph");
    return { ok: true };
  }
  if (name === "clrio") {
    ctx.fb.clrIO();
    ctx.fb.setScreenMode("io");
    return { ok: true };
  }
  if (name === "disphome") {
    ctx.fb.setScreenMode("io");
    return { ok: true };
  }
  if (name === "disp") {
    ctx.fb.setScreenMode("io");
    if (args.length === 0) {
      ctx.fb.disp("");
      return { ok: true };
    }
    for (const arg of args) {
      const r = evalExpression(arg, ctx);
      if (!r.ok) return r;
      ctx.fb.disp(toDisplayString(r.value));
    }
    return { ok: true };
  }
  if (name === "output") {
    if (args.length !== 3) {
      return createErrorResult("ARITY_ERROR", "Output expects 3 arguments");
    }
    const coords = evalNumArgs("Output", args.slice(0, 2), ctx, 2);
    if (!coords.ok) return coords;
    const textRes = evalExpression(args[2], ctx);
    if (!textRes.ok) return textRes;
    ctx.fb.setScreenMode("io");
    ctx.fb.output(
      coords.nums[0],
      coords.nums[1],
      toDisplayString(textRes.value),
    );
    return { ok: true };
  }
  if (name === "pxlon" || name === "pxloff" || name === "pxlchg") {
    const coords = evalNumArgs(name, args, ctx, 2);
    if (!coords.ok) return coords;
    ctx.fb.setScreenMode("graph");
    if (name === "pxlon") ctx.fb.pxlOn(coords.nums[0], coords.nums[1]);
    else if (name === "pxloff") ctx.fb.pxlOff(coords.nums[0], coords.nums[1]);
    else ctx.fb.pxlChg(coords.nums[0], coords.nums[1]);
    return { ok: true };
  }
  if (name === "pxlline") {
    const nums = evalNumArgs("PxlLine", args, ctx, 4, 5);
    if (!nums.ok) return nums;
    ctx.fb.setScreenMode("graph");
    const [r1, c1, r2, c2, mode] = nums.nums;
    ctx.fb.pxlLine(r1, c1, r2, c2, mode);
    return { ok: true };
  }
  if (name === "pxltext") {
    if (args.length !== 3) {
      return createErrorResult("ARITY_ERROR", "PxlText expects 3 arguments");
    }
    const textRes = evalExpression(args[0], ctx);
    if (!textRes.ok) return textRes;
    const coords = evalNumArgs("PxlText", args.slice(1), ctx, 2);
    if (!coords.ok) return coords;
    ctx.fb.setScreenMode("graph");
    ctx.fb.pxlText(
      toDisplayString(textRes.value),
      coords.nums[0],
      coords.nums[1],
    );
    return { ok: true };
  }
  if (DRAW_COMMAND_NAMES.has(name)) {
    return executeDrawCommand(name, args, ctx, {
      resolveTargetName,
      evalNumArgs,
      getLocals,
    });
  }
  if (Object.hasOwn(PIC_MODES, name)) return execPicBlit(name, args, ctx);
  if (name === "stopic") return execStoPic(args, ctx);
  if (STORAGE_COMMAND_NAMES.has(name)) {
    return executeStorageCommand(name, args, ctx, {
      resolveTargetName,
      getLocals,
    });
  }
  if (SETUP_COMMAND_NAMES.has(name)) {
    return executeSetupCommand(name, args, ctx, {
      resolveTargetName,
      getLocals,
    });
  }
  return createErrorResult(
    "UNIMPLEMENTED_COMMAND",
    `Unimplemented command: ${name}`,
  );
}

/**
 * Execute a `for_init` or `for_next` instruction against `frame`.
 *
 * @param {Extract<VmOp, { op: "for_init" | "for_next" }>} inst - Loop op.
 * @param {{ pc: number, locals: Map<string, VmValue | undefined>, forStates: Map<number, { stop: number, step: number }> }} frame - Active call frame.
 * @param {EvalContext} ctx - Active evaluation context.
 * @returns {ErrorResult | null}
 */
export function executeForOp(inst, frame, ctx) {
  if (inst.op === "for_init") {
    const startRes = evalExpression(inst.start, ctx);
    if (!startRes.ok) return startRes;
    const stopRes = evalExpression(inst.stop, ctx);
    if (!stopRes.ok) return stopRes;
    const stepRes = inst.step
      ? evalExpression(inst.step, ctx)
      : {
          ok: /** @type {const} */ (true),
          value: /** @type {VmValue} */ ({ kind: "num", value: 1 }),
        };
    if (!stepRes.ok) return stepRes;
    if (
      startRes.value.kind !== "num" ||
      stopRes.value.kind !== "num" ||
      stepRes.value.kind !== "num"
    ) {
      return createErrorResult("TYPE_ERROR", "For bounds must be numbers");
    }
    const start = startRes.value.value;
    const stop = stopRes.value.value;
    const step = stepRes.value.value;
    if (step === 0) {
      return createErrorResult("DOMAIN_ERROR", "For step cannot be 0");
    }
    const setRes = ctx.mem.setVar(
      inst.variable,
      { kind: "num", value: start },
      frame.locals,
    );
    if (!setRes.ok) return setRes;
    const enters = step >= 0 ? start <= stop : start >= stop;
    if (!enters) {
      frame.pc = inst.exitTarget;
    } else {
      frame.forStates.set(inst.forId, { stop, step });
    }
    return null;
  }
  const state = frame.forStates.get(inst.forId);
  if (!state) {
    return createErrorResult(
      "RUNTIME_ERROR",
      "For loop entered without initialization",
    );
  }
  const curVal = ctx.mem.getVar(inst.variable, frame.locals);
  if (!curVal || curVal.kind !== "num") {
    return createErrorResult("TYPE_ERROR", "For counter must be a number");
  }
  const checked = guardFinite(
    curVal.value + state.step,
    Number.isFinite(curVal.value) && Number.isFinite(state.step),
  );
  if (!checked.ok) return checked;
  const next = checked.n;
  const setRes = ctx.mem.setVar(
    inst.variable,
    { kind: "num", value: next },
    frame.locals,
  );
  if (!setRes.ok) return setRes;
  const cont = state.step >= 0 ? next <= state.stop : next >= state.stop;
  if (cont) {
    frame.pc = inst.bodyStart;
  } else {
    frame.forStates.delete(inst.forId);
  }
  return null;
}
