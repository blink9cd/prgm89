/**
 * Extended TI-89 BASIC built-in functions and safety allocation limits.
 *
 * Implements `getMode`, `setMode` (1-arg list, 2-arg pair, and varargs even
 * pairs), `ptTest`, lazy special-form `when`, `remain`, `format`, `randSeed`,
 * `startTmr`, `checkTmr`, `list▶mat`, and `mat▶list`, plus shared allocation
 * caps (`MAX_LIST_LEN`, `MAX_MAT_DIM`, `MAX_STRING_LEN`).
 */

import { createErrorResult } from "../backend.js";
import { graphToPixel, readGraphWindow } from "./draw_commands.js";

/**
 * @typedef {import("../backend.js").ErrorResult} ErrorResult
 * @typedef {import("../parser/expr.js").ExprNode} ExprNode
 * @typedef {import("./eval.js").EvalContext} EvalContext
 * @typedef {import("./eval.js").EvalResult} EvalResult
 * @typedef {import("./memory.js").VmValue} VmValue
 */

/** Maximum allowed list length for `newList`, `augment`, and `mat▶list`. */
export const MAX_LIST_LEN = 4096;

/** Maximum allowed matrix dimension (rows or cols) for `newMat`, `augment`, `colAugment`, `list▶mat`. */
export const MAX_MAT_DIM = 128;

/** Maximum allowed string length produced by `&` concatenation. */
export const MAX_STRING_LEN = 65536;

/**
 * Create a deterministic Mulberry32 PRNG returning numbers in `[0, 1)`.
 *
 * @param {number} seed - Numeric seed passed to `RandSeed`.
 * @returns {() => number}
 */
export function createSeededRng(seed) {
  let state = Math.trunc(seed) >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Arity bounds `[min, max]` for extra evaluated built-in functions.
 *
 * @type {Readonly<Record<string, [number, number]>>}
 */
export const EXTRA_ARITIES = Object.freeze({
  getmode: [1, 1],
  setmode: [1, 64],
  pttest: [2, 2],
  remain: [2, 2],
  format: [1, 2],
  randseed: [1, 1],
  starttmr: [0, 0],
  checktmr: [1, 1],
  "list▶mat": [1, 2],
  "mat▶list": [1, 1],
});

/** @param {VmValue} value @returns {EvalResult} */
function ok(value) {
  return { ok: true, value };
}

/** @param {number} value @returns {EvalResult} */
function okNum(value) {
  return ok({ kind: "num", value });
}

/** @param {string} value @returns {EvalResult} */
function okStr(value) {
  return ok({ kind: "str", value });
}

/**
 * Evaluate lazy special-form `when(cond, trueExpr, falseExpr)`.
 *
 * @param {ExprNode[]} args - Raw AST argument list.
 * @param {EvalContext} ctx - Active evaluation context.
 * @param {(node: ExprNode, ctx: EvalContext) => EvalResult} evalFn - Expression evaluator.
 * @param {(val: VmValue) => boolean} isTruthyFn - Truthiness predicate.
 * @returns {EvalResult}
 */
export function fnWhen(args, ctx, evalFn, isTruthyFn) {
  if (args.length !== 3) {
    return createErrorResult(
      "ARITY_ERROR",
      `when() expects 3 argument(s), got ${args.length}`,
    );
  }
  const condRes = evalFn(args[0], ctx);
  if (!condRes.ok) return condRes;
  return evalFn(isTruthyFn(condRes.value) ? args[1] : args[2], ctx);
}

/** @param {VmValue[]} vals @param {EvalContext} ctx @returns {EvalResult} */
function fnGetMode(vals, ctx) {
  if (vals[0].kind !== "str") {
    return createErrorResult("TYPE_ERROR", "getMode() expects a string");
  }
  const key = vals[0].value.toLowerCase();
  const stored = ctx.modeSettings?.get(key);
  if (stored !== undefined) return okStr(stored);
  return okStr(key === "angle" ? "RADIAN" : "");
}

/** @param {VmValue[]} pairs @param {Map<string, string> | undefined} store @returns {{ ok: true, prevs: string[] } | ErrorResult} */
function applyModePairs(pairs, store) {
  if (pairs.length % 2 !== 0) {
    return createErrorResult(
      "ARITY_ERROR",
      "setMode() expects an even number of key/value strings",
    );
  }
  /** @type {string[]} */
  const prevs = [];
  for (let i = 0; i < pairs.length; i += 2) {
    const k = pairs[i];
    const v = pairs[i + 1];
    if (k.kind !== "str" || v.kind !== "str") {
      return createErrorResult(
        "TYPE_ERROR",
        "setMode() expects string key/value pairs",
      );
    }
    const normKey = k.value.toLowerCase();
    prevs.push(store?.get(normKey) ?? "");
    store?.set(normKey, v.value);
  }
  return { ok: true, prevs };
}

/** @param {VmValue[]} vals @param {EvalContext} ctx @returns {EvalResult} */
function fnSetMode(vals, ctx) {
  if (vals.length === 1) {
    if (vals[0].kind !== "list") {
      return createErrorResult(
        "TYPE_ERROR",
        "setMode(list) expects a list of key/value strings",
      );
    }
    const res = applyModePairs(vals[0].items, ctx.modeSettings);
    if (!res.ok) return res;
    return ok({
      kind: "list",
      items: res.prevs.map((value) => ({ kind: "str", value })),
    });
  }
  const res = applyModePairs(vals, ctx.modeSettings);
  if (!res.ok) return res;
  if (vals.length === 2) return okStr(res.prevs[0]);
  return ok({
    kind: "list",
    items: res.prevs.map((value) => ({ kind: "str", value })),
  });
}

/** @param {VmValue[]} vals @param {EvalContext} ctx @returns {EvalResult} */
function fnPtTest(vals, ctx) {
  if (vals[0].kind !== "num" || vals[1].kind !== "num") {
    return createErrorResult("TYPE_ERROR", "ptTest() expects numeric args");
  }
  const win = readGraphWindow(ctx, ctx.locals ?? undefined);
  if (!win) return ok({ kind: "bool", value: false });
  const pos = graphToPixel(vals[0].value, vals[1].value, win);
  return ok({ kind: "bool", value: ctx.fb.pxlTest(pos.row, pos.col) });
}

/** @param {VmValue[]} vals @returns {EvalResult} */
function fnFormat(vals) {
  if (vals[0].kind !== "num") {
    return createErrorResult("TYPE_ERROR", "format() expects a number");
  }
  const n = vals[0].value;
  if (vals.length === 1) return okStr(String(n));
  if (vals[1].kind !== "str") {
    return createErrorResult("TYPE_ERROR", "format() specifier must be string");
  }
  const spec = vals[1].value.trim().toUpperCase();
  if (spec === "" || spec === "G") return okStr(String(n));
  const match = /^([FS])(\d+)$/.exec(spec);
  if (!match) {
    return createErrorResult(
      "DOMAIN_ERROR",
      `Unsupported format() specifier: ${vals[1].value}`,
    );
  }
  const digits = Number(match[2]);
  if (digits > 12) {
    return createErrorResult(
      "DOMAIN_ERROR",
      "format() precision must be 0..12",
    );
  }
  return okStr(match[1] === "F" ? n.toFixed(digits) : n.toExponential(digits));
}

/** @param {VmValue[]} vals @returns {EvalResult} */
function fnListToMat(vals) {
  const list = vals[0];
  if (list.kind !== "list") {
    return createErrorResult("TYPE_ERROR", "list▶mat() expects a list");
  }
  if (list.items.length === 0) {
    return createErrorResult("DOMAIN_ERROR", "list▶mat() list cannot be empty");
  }
  /** @type {number[]} */
  const nums = [];
  for (const item of list.items) {
    if (item.kind !== "num") {
      return createErrorResult(
        "TYPE_ERROR",
        "list▶mat() expects numeric list elements",
      );
    }
    nums.push(item.value);
  }
  let cols = nums.length;
  if (vals.length === 2) {
    if (
      vals[1].kind !== "num" ||
      !Number.isInteger(vals[1].value) ||
      vals[1].value < 1
    ) {
      return createErrorResult(
        "DOMAIN_ERROR",
        "list▶mat() column count must be a positive integer",
      );
    }
    cols = vals[1].value;
  }
  const rows = Math.ceil(nums.length / cols);
  if (rows > MAX_MAT_DIM || cols > MAX_MAT_DIM) {
    return createErrorResult(
      "DOMAIN_ERROR",
      `list▶mat() dimensions must be <= ${MAX_MAT_DIM}`,
    );
  }
  const total = rows * cols;
  /** @type {number[]} */
  const data = new Array(total).fill(0);
  for (let i = 0; i < nums.length; i += 1) data[i] = nums[i];
  return ok({ kind: "mat", rows, cols, data });
}

/** @param {VmValue[]} vals @returns {EvalResult} */
function fnMatToList(vals) {
  const m = vals[0];
  if (m.kind !== "mat") {
    return createErrorResult("TYPE_ERROR", "mat▶list() expects a matrix");
  }
  if (m.data.length > MAX_LIST_LEN) {
    return createErrorResult(
      "DOMAIN_ERROR",
      `mat▶list() length must be <= ${MAX_LIST_LEN}`,
    );
  }
  return ok({
    kind: "list",
    items: m.data.map((value) => ({ kind: "num", value })),
  });
}

/**
 * Evaluate an extra built-in function whose arity has already been validated.
 *
 * @param {string} name - Lowercase function name in {@link EXTRA_ARITIES}.
 * @param {VmValue[]} vals - Evaluated argument values.
 * @param {EvalContext} ctx - Active evaluation context.
 * @returns {EvalResult}
 */
export function callExtraBuiltin(name, vals, ctx) {
  if (name === "getmode") return fnGetMode(vals, ctx);
  if (name === "setmode") return fnSetMode(vals, ctx);
  if (name === "pttest") return fnPtTest(vals, ctx);
  if (name === "remain") {
    if (vals[0].kind !== "num" || vals[1].kind !== "num") {
      return createErrorResult("TYPE_ERROR", "remain() expects numeric args");
    }
    if (vals[1].value === 0) {
      return createErrorResult("DIVIDE_BY_ZERO", "Division by zero");
    }
    const a = vals[0].value;
    const b = vals[1].value;
    if (!Number.isFinite(a) || !Number.isFinite(b)) {
      return createErrorResult("DOMAIN_ERROR", "remain() expects finite args");
    }
    return okNum(a % b);
  }
  if (name === "format") return fnFormat(vals);
  if (name === "randseed") {
    if (vals[0].kind !== "num") {
      return createErrorResult("TYPE_ERROR", "randSeed() expects a number");
    }
    ctx.seedRng?.(vals[0].value);
    return okNum(vals[0].value);
  }
  if (name === "starttmr") {
    const nowMs = (ctx.clock ?? Date.now)();
    return okNum(Math.floor(nowMs / 1000));
  }
  if (name === "checktmr") {
    if (vals[0].kind !== "num") {
      return createErrorResult("TYPE_ERROR", "checkTmr() expects a number");
    }
    const nowMs = (ctx.clock ?? Date.now)();
    return okNum(Math.floor(nowMs / 1000) - vals[0].value);
  }
  if (name === "list▶mat") return fnListToMat(vals);
  return fnMatToList(vals);
}
