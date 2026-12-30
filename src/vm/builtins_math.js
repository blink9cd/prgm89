/**
 * Extended math, trigonometry, logarithm, rounding, and random built-ins for TI-89 BASIC.
 *
 * Implements `abs`, `int`, `sqrt`/`√`, `sin`, `cos`, `tan` (honoring `DEGREE`/
 * `RADIAN` angle mode), `ln`, `log`, `fPart`, `iPart`, `floor`, `ceiling`,
 * `sign`, `exact`, `approx`, `rand`, `round`, `mod`, and `randMat(rows, cols)`,
 * with element-wise support across lists and matrices for unary math functions.
 */

import { createErrorResult } from "../backend.js";

/**
 * @typedef {import("../backend.js").ErrorResult} ErrorResult
 * @typedef {import("./eval.js").EvalContext} EvalContext
 * @typedef {import("./eval.js").EvalResult} EvalResult
 * @typedef {import("./memory.js").VmValue} VmValue
 */

/** Maximum dimension (rows or cols) accepted by `randMat(r, c)`. */
export const MAX_RANDMAT_DIM = 64;

const DEG_TO_RAD = Math.PI / 180;

/**
 * Arity bounds `[min, max]` for all math built-in functions.
 *
 * @type {Readonly<Record<string, [number, number]>>}
 */
export const MATH_ARITIES = Object.freeze({
  abs: [1, 1],
  int: [1, 1],
  rand: [0, 1],
  round: [1, 2],
  mod: [2, 2],
  sqrt: [1, 1],
  "√": [1, 1],
  sin: [1, 1],
  cos: [1, 1],
  tan: [1, 1],
  ln: [1, 1],
  log: [1, 1],
  fpart: [1, 1],
  ipart: [1, 1],
  floor: [1, 1],
  ceiling: [1, 1],
  sign: [1, 1],
  exact: [1, 1],
  approx: [1, 1],
  randmat: [2, 2],
});

/** @type {Readonly<Record<string, (n: number) => number>>} */
const SIMPLE_UNARY = Object.freeze({
  abs: Math.abs,
  int: Math.floor,
  ipart: Math.trunc,
  floor: Math.floor,
  ceiling: Math.ceil,
  sign: Math.sign,
});

/** @param {number} value @returns {EvalResult} */
function okNum(value) {
  return { ok: true, value: { kind: "num", value } };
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

/**
 * Apply a fallible numeric unary transform element-wise over a number, list, or matrix.
 *
 * @param {VmValue} val - Input value.
 * @param {(n: number) => { ok: true, n: number } | ErrorResult} fn - Scalar transform.
 * @param {string} name - Built-in name for error messages.
 * @returns {EvalResult}
 */
function applyUnaryElementwise(val, fn, name) {
  if (val.kind === "num") {
    const r = fn(val.value);
    return r.ok ? okNum(r.n) : r;
  }
  if (val.kind === "list") {
    /** @type {VmValue[]} */
    const items = [];
    for (const item of val.items) {
      const r = applyUnaryElementwise(item, fn, name);
      if (!r.ok) return r;
      items.push(r.value);
    }
    return { ok: true, value: { kind: "list", items } };
  }
  if (val.kind === "mat") {
    /** @type {number[]} */
    const data = [];
    for (const n of val.data) {
      const r = fn(n);
      if (!r.ok) return r;
      data.push(r.n);
    }
    return {
      ok: true,
      value: { kind: "mat", rows: val.rows, cols: val.cols, data },
    };
  }
  return createErrorResult(
    "TYPE_ERROR",
    `${name}() expects a number, list, or matrix`,
  );
}

/** @param {VmValue[]} vals @param {EvalContext} ctx @returns {EvalResult} */
function fnRand(vals, ctx) {
  const rng = ctx.rng ?? Math.random;
  if (vals.length === 0) return okNum(rng());
  const bound = expectInt(vals[0], "rand");
  if (!bound.ok) return bound;
  if (bound.n === 0) {
    return createErrorResult("DOMAIN_ERROR", "rand() bound cannot be 0");
  }
  if (bound.n > 0) return okNum(Math.floor(rng() * bound.n) + 1);
  return okNum(-Math.floor(rng() * -bound.n) - 1);
}

/** @param {VmValue[]} vals @returns {EvalResult} */
function fnRound(vals) {
  let factor = 1;
  if (vals.length === 2) {
    const digits = expectInt(vals[1], "round");
    if (!digits.ok) return digits;
    factor = 10 ** digits.n;
    if (!Number.isFinite(factor) || factor === 0) {
      return createErrorResult(
        "DOMAIN_ERROR",
        "round() digits argument out of range",
      );
    }
  }
  return applyUnaryElementwise(
    vals[0],
    (n) => {
      if (vals.length === 1) return { ok: true, n: Math.round(n) };
      const scaled = n * factor;
      if (!Number.isFinite(scaled)) {
        return createErrorResult(
          "DOMAIN_ERROR",
          "round() result is non-finite",
        );
      }
      const rounded = Math.round(scaled) / factor;
      if (!Number.isFinite(rounded)) {
        return createErrorResult(
          "DOMAIN_ERROR",
          "round() result is non-finite",
        );
      }
      return { ok: true, n: rounded };
    },
    "round",
  );
}

/** @param {VmValue[]} vals @returns {EvalResult} */
function fnMod(vals) {
  const a = expectNum(vals[0], "mod");
  if (!a.ok) return a;
  const b = expectNum(vals[1], "mod");
  if (!b.ok) return b;
  if (b.n === 0) return createErrorResult("DIVIDE_BY_ZERO", "Division by zero");
  if (!Number.isFinite(a.n) || !Number.isFinite(b.n)) {
    return createErrorResult("DOMAIN_ERROR", "mod() expects finite arguments");
  }
  const quotient = a.n / b.n;
  const result = a.n - b.n * Math.floor(quotient);
  if (!Number.isFinite(quotient) || !Number.isFinite(result)) {
    return createErrorResult("DOMAIN_ERROR", "mod() result is non-finite");
  }
  return okNum(result);
}

/** @param {VmValue[]} vals @param {EvalContext} ctx @returns {EvalResult} */
function fnRandMat(vals, ctx) {
  const rows = expectInt(vals[0], "randMat");
  if (!rows.ok) return rows;
  const cols = expectInt(vals[1], "randMat");
  if (!cols.ok) return cols;
  if (
    rows.n < 1 ||
    cols.n < 1 ||
    rows.n > MAX_RANDMAT_DIM ||
    cols.n > MAX_RANDMAT_DIM
  ) {
    return createErrorResult(
      "DOMAIN_ERROR",
      `randMat() dimensions must be 1..${MAX_RANDMAT_DIM}`,
    );
  }
  const rng = ctx.rng ?? Math.random;
  const total = rows.n * cols.n;
  /** @type {number[]} */
  const data = [];
  for (let i = 0; i < total; i += 1) {
    data.push(Math.floor(rng() * 19) - 9);
  }
  return {
    ok: true,
    value: { kind: "mat", rows: rows.n, cols: cols.n, data },
  };
}

/**
 * Evaluate a math built-in function whose arity has already been validated.
 *
 * @param {string} name - Lowercase function name in {@link MATH_ARITIES}.
 * @param {VmValue[]} vals - Evaluated argument values.
 * @param {EvalContext} ctx - Active evaluation context.
 * @returns {EvalResult}
 */
export function callMathBuiltin(name, vals, ctx) {
  if (name === "rand") return fnRand(vals, ctx);
  if (name === "round") return fnRound(vals);
  if (name === "mod") return fnMod(vals);
  if (name === "randmat") return fnRandMat(vals, ctx);

  if (name === "sqrt" || name === "√") {
    return applyUnaryElementwise(
      vals[0],
      (n) =>
        n < 0
          ? createErrorResult(
              "DOMAIN_ERROR",
              "sqrt() expects a non-negative number",
            )
          : { ok: true, n: Math.sqrt(n) },
      "sqrt",
    );
  }

  if (name === "ln" || name === "log") {
    return applyUnaryElementwise(
      vals[0],
      (n) =>
        n <= 0
          ? createErrorResult(
              "DOMAIN_ERROR",
              `${name}() expects a positive number`,
            )
          : { ok: true, n: name === "ln" ? Math.log(n) : Math.log10(n) },
      name,
    );
  }

  if (name === "fpart") {
    return applyUnaryElementwise(
      vals[0],
      (n) => {
        const r = n - Math.trunc(n);
        return Number.isNaN(r)
          ? createErrorResult("DOMAIN_ERROR", "fPart() expects a finite number")
          : { ok: true, n: r };
      },
      name,
    );
  }

  if (name === "sin" || name === "cos" || name === "tan") {
    const isDeg = ctx.modeSettings?.get("angle")?.toUpperCase() === "DEGREE";
    const trig =
      name === "sin" ? Math.sin : name === "cos" ? Math.cos : Math.tan;
    return applyUnaryElementwise(
      vals[0],
      (n) => {
        const r = trig(isDeg ? n * DEG_TO_RAD : n);
        return Number.isNaN(r)
          ? createErrorResult(
              "DOMAIN_ERROR",
              `${name}() expects a finite number`,
            )
          : { ok: true, n: r };
      },
      name,
    );
  }

  if (name === "exact" || name === "approx") {
    const v = vals[0];
    if (v.kind === "num" || v.kind === "list" || v.kind === "mat") {
      return { ok: true, value: v };
    }
    return createErrorResult(
      "TYPE_ERROR",
      `${name}() expects a number, list, or matrix`,
    );
  }

  const fn = SIMPLE_UNARY[name];
  return applyUnaryElementwise(vals[0], (n) => ({ ok: true, n: fn(n) }), name);
}
