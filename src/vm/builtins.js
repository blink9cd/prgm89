/**
 * TI-89 BASIC built-in function library.
 *
 * Implements the deterministic, zero-DOM built-in functions required by the
 * TI-89 BASIC expression evaluator, including special-form variable queries
 * (`getType`, `setFold`), CSP-safe `expr()` parsing with a recursion guard,
 * and injectable RNG for `rand()`.
 */

import { createErrorResult } from "../backend.js";
import { parseExpression } from "../parser/index.js";
import {
  EXTRA_ARITIES,
  MAX_LIST_LEN,
  MAX_MAT_DIM,
  callExtraBuiltin,
  fnWhen,
} from "./builtins_extra.js";
import { MATH_ARITIES, callMathBuiltin } from "./builtins_math.js";
import { SEQ_ARITIES, callSeqBuiltin, fnSeq } from "./builtins_seq.js";
import { FORBIDDEN_KEYS, invalidVarError } from "./folder_ops.js";
import { checkListBudget } from "./matrix_ops.js";

/**
 * @typedef {import("../backend.js").ErrorResult} ErrorResult
 * @typedef {import("../parser/expr.js").ExprNode} ExprNode
 * @typedef {import("./eval.js").EvalContext} EvalContext
 * @typedef {import("./eval.js").EvalResult} EvalResult
 * @typedef {import("./memory.js").VmValue} VmValue
 */

/** Maximum nested `expr(...)` evaluation depth. */
export const MAX_EXPR_DEPTH = 16;

/** @type {Record<VmValue["kind"], string>} */
const KIND_TO_TYPE = {
  num: "NUM",
  str: "STR",
  bool: "EXPR",
  list: "LIST",
  mat: "MAT",
  pic: "PIC",
  prgm: "PRGM",
  func: "FUNC",
  asm: "ASM",
};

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
 * Validate argument count within `[min, max]`.
 *
 * @param {string} name - Function name for diagnostics.
 * @param {number} count - Actual argument count.
 * @param {number} min - Minimum allowed arguments.
 * @param {number} [max] - Maximum allowed arguments (defaults to `min`).
 * @returns {ErrorResult | null}
 */
function checkArity(name, count, min, max = min) {
  if (count < min || count > max) {
    return createErrorResult(
      "ARITY_ERROR",
      `${name}() expects ${min === max ? String(min) : `${min}..${max}`} argument(s), got ${count}`,
    );
  }
  return null;
}

/**
 * Evaluate all AST argument nodes in order.
 *
 * @param {ExprNode[]} args - Argument AST nodes.
 * @param {EvalContext} ctx - Active evaluation context.
 * @param {(node: ExprNode, ctx: EvalContext) => EvalResult} evalFn - Expression evaluator.
 * @returns {{ ok: true, values: VmValue[] } | ErrorResult}
 */
function evalArgs(args, ctx, evalFn) {
  /** @type {VmValue[]} */
  const values = [];
  for (const arg of args) {
    const res = evalFn(arg, ctx);
    if (!res.ok) return res;
    values.push(res.value);
  }
  return { ok: true, values };
}

/** @param {VmValue} v @param {string} fn @returns {{ ok: true, n: number } | ErrorResult} */
function expectNum(v, fn) {
  if (v.kind !== "num") {
    return createErrorResult("TYPE_ERROR", `${fn}() expects a number`);
  }
  return { ok: true, n: v.value };
}

/** @param {VmValue} v @param {string} fn @returns {{ ok: true, n: number } | ErrorResult} */
function expectInt(v, fn) {
  if (v.kind !== "num" || !Number.isInteger(v.value)) {
    return createErrorResult("DOMAIN_ERROR", `${fn}() expects an integer`);
  }
  return { ok: true, n: v.value };
}

/** @param {VmValue} v @param {string} fn @returns {{ ok: true, s: string } | ErrorResult} */
function expectStr(v, fn) {
  if (v.kind !== "str") {
    return createErrorResult("TYPE_ERROR", `${fn}() expects a string`);
  }
  return { ok: true, s: v.value };
}

/** @param {VmValue} target @param {number} start @param {number | undefined} end @param {string} fn @returns {EvalResult} */
function sliceSeq(target, start, end, fn) {
  if (target.kind === "str") {
    return okStr(target.value.slice(start, end));
  }
  if (target.kind === "list") {
    return ok({ kind: "list", items: target.items.slice(start, end) });
  }
  return createErrorResult("TYPE_ERROR", `${fn}() expects a string or list`);
}

/** @param {VmValue[]} vals @returns {EvalResult} */
function fnDim(vals) {
  const v = vals[0];
  if (v.kind === "list") return okNum(v.items.length);
  if (v.kind === "str") return okNum(v.value.length);
  if (v.kind === "mat") {
    return ok({
      kind: "list",
      items: [
        { kind: "num", value: v.rows },
        { kind: "num", value: v.cols },
      ],
    });
  }
  return createErrorResult(
    "TYPE_ERROR",
    "dim() expects a list, string, or matrix",
  );
}

/** @param {VmValue[]} vals @param {boolean} isRight @returns {EvalResult} */
function fnLeftRight(vals, isRight) {
  const name = isRight ? "right" : "left";
  const n = expectInt(vals[1], name);
  if (!n.ok) return n;
  if (n.n < 0) {
    return createErrorResult("DOMAIN_ERROR", `${name}() count must be >= 0`);
  }
  if (!isRight) return sliceSeq(vals[0], 0, n.n, name);
  if (vals[0].kind === "str") {
    return okStr(n.n === 0 ? "" : vals[0].value.slice(-n.n));
  }
  if (vals[0].kind === "list") {
    return ok({
      kind: "list",
      items: n.n === 0 ? [] : vals[0].items.slice(-n.n),
    });
  }
  return createErrorResult("TYPE_ERROR", "right() expects a string or list");
}

/** @param {VmValue[]} vals @returns {EvalResult} */
function fnMid(vals) {
  const start = expectInt(vals[1], "mid");
  if (!start.ok) return start;
  if (start.n < 1) {
    return createErrorResult("DOMAIN_ERROR", "mid() start must be >= 1");
  }
  const from = start.n - 1;
  if (vals.length === 2) return sliceSeq(vals[0], from, undefined, "mid");
  const count = expectInt(vals[2], "mid");
  if (!count.ok) return count;
  if (count.n < 0) {
    return createErrorResult("DOMAIN_ERROR", "mid() count must be >= 0");
  }
  return sliceSeq(vals[0], from, from + count.n, "mid");
}

/** @param {VmValue[]} vals @returns {EvalResult} */
function fnAugment(vals) {
  const [a, b] = vals;
  if (a.kind === "list" && b.kind === "list") {
    if (a.items.length + b.items.length > MAX_LIST_LEN) {
      return createErrorResult(
        "DOMAIN_ERROR",
        `augment() list length must be <= ${MAX_LIST_LEN}`,
      );
    }
    return checkListBudget({ kind: "list", items: [...a.items, ...b.items] });
  }
  if (a.kind === "mat" && b.kind === "mat") {
    if (a.rows !== b.rows) {
      return createErrorResult(
        "DIMENSION_MISMATCH",
        "augment() matrices must have equal row counts",
      );
    }
    const cols = a.cols + b.cols;
    if (cols > MAX_MAT_DIM) {
      return createErrorResult(
        "DOMAIN_ERROR",
        `augment() column count must be <= ${MAX_MAT_DIM}`,
      );
    }
    /** @type {number[]} */
    const data = [];
    for (let r = 0; r < a.rows; r += 1) {
      for (let c = 0; c < a.cols; c += 1) data.push(a.data[r * a.cols + c]);
      for (let c = 0; c < b.cols; c += 1) data.push(b.data[r * b.cols + c]);
    }
    return ok({ kind: "mat", rows: a.rows, cols, data });
  }
  return createErrorResult(
    "TYPE_ERROR",
    "augment() expects two lists or two matrices",
  );
}

/**
 * Evaluate `getType(arg)` without failing on undefined identifiers.
 *
 * @param {ExprNode[]} args - Raw AST argument list.
 * @param {EvalContext} ctx - Active evaluation context.
 * @param {(node: ExprNode, ctx: EvalContext) => EvalResult} evalFn - Expression evaluator.
 * @returns {EvalResult}
 */
function fnGetType(args, ctx, evalFn) {
  const arityErr = checkArity("getType", args.length, 1);
  if (arityErr) return arityErr;
  const arg = args[0];
  const locals = ctx.locals ?? undefined;
  if (arg.type === "ident") {
    return okStr(ctx.mem.getType(arg.name, locals));
  }
  if (arg.type === "indirect") {
    const nameRes = evalFn(arg.expr, ctx);
    if (!nameRes.ok) return nameRes;
    const str = expectStr(nameRes.value, "getType");
    if (!str.ok) return str;
    return okStr(ctx.mem.getType(str.s, locals));
  }
  const res = evalFn(arg, ctx);
  if (!res.ok) return res;
  return okStr(KIND_TO_TYPE[res.value.kind]);
}

/**
 * Evaluate `setFold(name)` accepting an identifier, `#` indirection, or string.
 *
 * @param {ExprNode[]} args - Raw AST argument list.
 * @param {EvalContext} ctx - Active evaluation context.
 * @param {(node: ExprNode, ctx: EvalContext) => EvalResult} evalFn - Expression evaluator.
 * @returns {EvalResult}
 */
function fnSetFold(args, ctx, evalFn) {
  const arityErr = checkArity("setFold", args.length, 1);
  if (arityErr) return arityErr;
  const arg = args[0];
  let name;
  if (arg.type === "ident") {
    name = arg.name;
  } else {
    const res = evalFn(arg.type === "indirect" ? arg.expr : arg, ctx);
    if (!res.ok) return res;
    const str = expectStr(res.value, "setFold");
    if (!str.ok) return str;
    name = str.s;
  }
  const norm = name.trim().toLowerCase();
  if (norm.length === 0 || norm.includes("\\") || FORBIDDEN_KEYS.has(norm)) {
    return invalidVarError(name);
  }
  return okStr(ctx.mem.setFold(norm));
}

/**
 * Evaluate `expr(str)` via `parseExpression` with a recursion depth guard.
 *
 * @param {VmValue[]} vals - Evaluated argument values.
 * @param {EvalContext} ctx - Active evaluation context.
 * @param {(node: ExprNode, ctx: EvalContext) => EvalResult} evalFn - Expression evaluator.
 * @returns {EvalResult}
 */
function fnExpr(vals, ctx, evalFn) {
  const str = expectStr(vals[0], "expr");
  if (!str.ok) return str;
  const depth = ctx.exprDepth ?? 0;
  if (depth >= MAX_EXPR_DEPTH) {
    return createErrorResult(
      "MAX_DEPTH",
      `Maximum expr() recursion depth (${MAX_EXPR_DEPTH}) exceeded`,
    );
  }
  const parsed = parseExpression(str.s);
  if (!parsed.ok) return parsed;
  ctx.exprDepth = depth + 1;
  try {
    return evalFn(parsed.expr, ctx);
  } finally {
    ctx.exprDepth = depth;
  }
}

/** @param {VmValue[]} vals @param {Map<string, string> | undefined} store @param {string} fn @returns {EvalResult} */
function fnSetSetting(vals, store, fn) {
  const key = expectStr(vals[0], fn);
  if (!key.ok) return key;
  const val = expectStr(vals[1], fn);
  if (!val.ok) return val;
  const prev = store?.get(key.s) ?? "";
  store?.set(key.s, val.s);
  return okStr(prev);
}

/**
 * Invoke a TI-89 BASIC built-in function by name (case-insensitive).
 *
 * @param {string} callee - Raw function identifier.
 * @param {ExprNode[]} args - Unevaluated argument AST nodes.
 * @param {EvalContext} ctx - Active evaluation context.
 * @param {(node: ExprNode, ctx: EvalContext) => EvalResult} evalFn - Expression evaluator.
 * @param {(value: VmValue) => string} toDisplayStringFn - Value string formatter.
 * @param {(value: VmValue) => boolean} isTruthyFn - Truthiness predicate.
 * @returns {EvalResult}
 */
export function callBuiltin(
  callee,
  args,
  ctx,
  evalFn,
  toDisplayStringFn,
  isTruthyFn,
) {
  const name = callee.toLowerCase();

  // Special-form built-ins that inspect AST nodes directly.
  if (name === "gettype") return fnGetType(args, ctx, evalFn);
  if (name === "setfold") return fnSetFold(args, ctx, evalFn);
  if (name === "seq") return fnSeq(args, ctx, evalFn);
  if (name === "when") return fnWhen(args, ctx, evalFn, isTruthyFn);

  /** @type {Record<string, [number, number]>} */
  const arities = {
    dim: [1, 1],
    left: [2, 2],
    right: [2, 2],
    mid: [2, 3],
    char: [1, 1],
    ord: [1, 1],
    string: [1, 1],
    expr: [1, 1],
    newlist: [1, 1],
    newmat: [2, 2],
    augment: [2, 2],
    pxltest: [2, 2],
    getkey: [0, 0],
    getfold: [0, 0],
    setgraph: [2, 2],
  };

  const bounds = Object.hasOwn(arities, name)
    ? arities[name]
    : Object.hasOwn(MATH_ARITIES, name)
      ? MATH_ARITIES[name]
      : Object.hasOwn(SEQ_ARITIES, name)
        ? SEQ_ARITIES[name]
        : Object.hasOwn(EXTRA_ARITIES, name)
          ? EXTRA_ARITIES[name]
          : undefined;
  if (!bounds) {
    if (ctx.callUserFunc) {
      const evaled = evalArgs(args, ctx, evalFn);
      return evaled.ok ? ctx.callUserFunc(callee, evaled.values) : evaled;
    }
    return createErrorResult("UNKNOWN_FUNCTION", `Unknown function: ${callee}`);
  }
  const arityErr = checkArity(callee, args.length, bounds[0], bounds[1]);
  if (arityErr) return arityErr;

  const evaled = evalArgs(args, ctx, evalFn);
  if (!evaled.ok) return evaled;
  const vals = evaled.values;

  if (Object.hasOwn(MATH_ARITIES, name)) {
    return callMathBuiltin(name, vals, ctx);
  }
  if (Object.hasOwn(SEQ_ARITIES, name)) {
    return callSeqBuiltin(name, vals);
  }
  if (Object.hasOwn(EXTRA_ARITIES, name)) {
    return callExtraBuiltin(name, vals, ctx);
  }
  if (name === "dim") return fnDim(vals);
  if (name === "left") return fnLeftRight(vals, false);
  if (name === "right") return fnLeftRight(vals, true);
  if (name === "mid") return fnMid(vals);
  if (name === "char") {
    const code = expectInt(vals[0], "char");
    if (!code.ok) return code;
    if (code.n < 0 || code.n > 255) {
      return createErrorResult("DOMAIN_ERROR", "char() code must be 0..255");
    }
    return okStr(String.fromCharCode(code.n));
  }
  if (name === "ord") {
    const s = expectStr(vals[0], "ord");
    if (!s.ok) return s;
    if (s.s.length === 0) {
      return createErrorResult("DOMAIN_ERROR", "ord() string cannot be empty");
    }
    return okNum(s.s.charCodeAt(0));
  }
  if (name === "string") return okStr(toDisplayStringFn(vals[0]));
  if (name === "expr") return fnExpr(vals, ctx, evalFn);
  if (name === "newlist") {
    const n = expectInt(vals[0], "newList");
    if (!n.ok) return n;
    if (n.n < 0 || n.n > MAX_LIST_LEN) {
      return createErrorResult(
        "DOMAIN_ERROR",
        `newList() length must be 0..${MAX_LIST_LEN}`,
      );
    }
    return ok({
      kind: "list",
      items: Array.from({ length: n.n }, () => ({ kind: "num", value: 0 })),
    });
  }
  if (name === "newmat") {
    const r = expectInt(vals[0], "newMat");
    if (!r.ok) return r;
    const c = expectInt(vals[1], "newMat");
    if (!c.ok) return c;
    if (r.n < 1 || c.n < 1 || r.n > MAX_MAT_DIM || c.n > MAX_MAT_DIM) {
      return createErrorResult(
        "DOMAIN_ERROR",
        `newMat() dimensions must be 1..${MAX_MAT_DIM}`,
      );
    }
    return ok({
      kind: "mat",
      rows: r.n,
      cols: c.n,
      data: new Array(r.n * c.n).fill(0),
    });
  }
  if (name === "augment") return fnAugment(vals);
  if (name === "pxltest") {
    const r = expectNum(vals[0], "pxlTest");
    if (!r.ok) return r;
    const c = expectNum(vals[1], "pxlTest");
    if (!c.ok) return c;
    return ok({ kind: "bool", value: ctx.fb.pxlTest(r.n, c.n) });
  }
  if (name === "getkey") {
    if (ctx.keyQueue.length > 0) {
      return okNum(/** @type {number} */ (ctx.keyQueue.shift()));
    }
    if (typeof ctx.emptyKeyReads === "number") {
      ctx.emptyKeyReads += 1;
    }
    return okNum(0);
  }
  if (name === "getfold") return okStr(ctx.mem.getFold());
  return fnSetSetting(vals, ctx.graphSettings, "setGraph");
}

/** Coerce rectangular nested numeric lists (`{{...},{...}}`) into a matrix. @param {VmValue[]} items @returns {VmValue} */
export function coerceListOrMat(items) {
  /** @type {VmValue} */
  const listVal = { kind: "list", items };
  const r0 = items[0];
  if (r0?.kind !== "list" || r0.items.length === 0) return listVal;
  const cols = r0.items.length;
  /** @type {number[]} */
  const data = [];
  for (const row of items) {
    if (row.kind !== "list" || row.items.length !== cols) return listVal;
    for (const c of row.items) {
      if (c.kind !== "num") return listVal;
      data.push(c.value);
    }
  }
  return { kind: "mat", rows: items.length, cols, data };
}
