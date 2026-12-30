/**
 * Arithmetic, non-finite domain guards, and true matrix multiplication for TI-89 BASIC.
 *
 * Implements scalar arithmetic with finite-overflow/NaN `DOMAIN_ERROR` guards,
 * element-wise list and matrix operations (`+`, `-`, `.*`, `./`, `.^`), and
 * true matrix multiplication (`A * B` for `m×k * k×n → m×n`).
 */

import { createErrorResult } from "../backend.js";

/**
 * @typedef {import("../backend.js").ErrorResult} ErrorResult
 * @typedef {import("./eval.js").EvalResult} EvalResult
 * @typedef {import("./memory.js").VmValue} VmValue
 */

/** @param {VmValue} value @returns {EvalResult} */
function okVal(value) {
  return { ok: true, value };
}

/** Maximum expanded nodes allowed in a nested list value. */
export const MAX_LIST_NODES = 8192;

/** Maximum nesting depth allowed in a nested list value. */
export const MAX_LIST_DEPTH = 32;

/**
 * Count total expanded nodes in a list/value tree, stopping early if the node
 * count exceeds `maxNodes` or list nesting depth exceeds `maxDepth`.
 *
 * @param {VmValue} value - Value to measure.
 * @param {number} [maxNodes] - Maximum expanded nodes allowed.
 * @param {number} [maxDepth] - Maximum list nesting depth allowed.
 * @returns {number} Expanded node count, or `-1` if either budget is exceeded.
 */
export function countListNodes(
  value,
  maxNodes = MAX_LIST_NODES,
  maxDepth = MAX_LIST_DEPTH,
) {
  /** @type {Array<{ v: VmValue, d: number }>} */
  const stack = [{ v: value, d: 0 }];
  let count = 0;
  while (stack.length > 0) {
    const cur = /** @type {{ v: VmValue, d: number }} */ (stack.pop());
    count += 1;
    if (count > maxNodes) return -1;
    if (cur.v.kind === "list") {
      if (cur.d >= maxDepth) return -1;
      for (let i = 0; i < cur.v.items.length; i += 1) {
        stack.push({ v: cur.v.items[i], d: cur.d + 1 });
      }
    }
  }
  return count;
}

/**
 * Validate a candidate list value against `MAX_LIST_NODES` and `MAX_LIST_DEPTH`.
 *
 * @param {VmValue} value - Candidate list (or coerced matrix) value.
 * @returns {EvalResult}
 */
export function checkListBudget(value) {
  if (value.kind === "list" && countListNodes(value) < 0) {
    return createErrorResult(
      "DOMAIN_ERROR",
      "List exceeds maximum size or nesting depth",
    );
  }
  return okVal(value);
}

/**
 * Guard a scalar arithmetic result against `NaN` and finite-operand overflow.
 *
 * Allows `±Infinity` only when an operand was already non-finite (e.g. `∞ + 1`).
 *
 * @param {number} result - Computed IEEE-754 number.
 * @param {boolean} operandsFinite - True when all inputs were finite numbers.
 * @returns {{ ok: true, n: number } | ErrorResult}
 */
export function guardFinite(result, operandsFinite) {
  if (Number.isNaN(result) || (operandsFinite && !Number.isFinite(result))) {
    return createErrorResult(
      "DOMAIN_ERROR",
      "Arithmetic result is undefined or non-finite",
    );
  }
  return { ok: true, n: result };
}

/**
 * Apply a binary scalar arithmetic operator with zero-division and domain guards.
 *
 * @param {string} op - Base operator (`+`, `-`, `*`, `/`, `^`).
 * @param {number} a - Left numeric operand.
 * @param {number} b - Right numeric operand.
 * @returns {{ ok: true, n: number } | ErrorResult}
 */
export function applyScalarOp(op, a, b) {
  const finite = Number.isFinite(a) && Number.isFinite(b);
  if (op === "+") return guardFinite(a + b, finite);
  if (op === "-") return guardFinite(a - b, finite);
  if (op === "*") return guardFinite(a * b, finite);
  if (op === "/") {
    if (b === 0) {
      return createErrorResult("DIVIDE_BY_ZERO", "Division by zero");
    }
    return guardFinite(a / b, finite);
  }
  return guardFinite(a ** b, finite);
}

/**
 * Perform true matrix multiplication `a * b` (`m×k * k×n → m×n`).
 *
 * @param {Extract<VmValue, { kind: "mat" }>} a - Left matrix.
 * @param {Extract<VmValue, { kind: "mat" }>} b - Right matrix.
 * @returns {EvalResult}
 */
export function multiplyMatrices(a, b) {
  if (a.cols !== b.rows) {
    return createErrorResult(
      "DIMENSION_MISMATCH",
      `Matrix multiplication dimension mismatch: ${a.rows}x${a.cols} * ${b.rows}x${b.cols}`,
    );
  }
  const rows = a.rows;
  const cols = b.cols;
  const inner = a.cols;
  /** @type {number[]} */
  const data = new Array(rows * cols);
  for (let r = 0; r < rows; r += 1) {
    for (let c = 0; c < cols; c += 1) {
      let sum = 0;
      let allFinite = true;
      for (let k = 0; k < inner; k += 1) {
        const av = a.data[r * inner + k];
        const bv = b.data[k * cols + c];
        if (!Number.isFinite(av) || !Number.isFinite(bv)) allFinite = false;
        sum += av * bv;
      }
      const checked = guardFinite(sum, allFinite);
      if (!checked.ok) return checked;
      data[r * cols + c] = checked.n;
    }
  }
  return okVal({ kind: "mat", rows, cols, data });
}

/** @param {string} op @param {number} rows @param {number} cols @param {number[]} a @param {number[]} b @returns {EvalResult} */
function mapMatData(op, rows, cols, a, b) {
  /** @type {number[]} */
  const data = [];
  for (let i = 0; i < a.length; i += 1) {
    const r = applyScalarOp(op, a[i], b[i]);
    if (!r.ok) return r;
    data.push(r.n);
  }
  return okVal({ kind: "mat", rows, cols, data });
}

/** @param {string} op @param {VmValue[]} a @param {VmValue[]} b @returns {EvalResult} */
function mapListItems(op, a, b) {
  /** @type {VmValue[]} */
  const items = [];
  for (let i = 0; i < a.length; i += 1) {
    const r = evalArithmetic(op, a[i], b[i]);
    if (!r.ok) return r;
    items.push(r.value);
  }
  return okVal({ kind: "list", items });
}

/**
 * Evaluate a binary arithmetic operator (`+`, `-`, `*`, `/`, `^`, and dotted forms).
 *
 * @param {string} op - Operator token.
 * @param {VmValue} left - Left evaluated operand.
 * @param {VmValue} right - Right evaluated operand.
 * @returns {EvalResult}
 */
export function evalArithmetic(op, left, right) {
  const baseOp = op.startsWith(".") ? op.slice(1) : op;
  if (left.kind === "num" && right.kind === "num") {
    const r = applyScalarOp(baseOp, left.value, right.value);
    return r.ok ? okVal({ kind: "num", value: r.n }) : r;
  }
  if (left.kind === "list" && right.kind === "list") {
    if (left.items.length !== right.items.length) {
      return createErrorResult("DIMENSION_MISMATCH", "List lengths mismatch");
    }
    return mapListItems(baseOp, left.items, right.items);
  }
  if (left.kind === "list" && right.kind === "num") {
    return mapListItems(
      baseOp,
      left.items,
      left.items.map(() => right),
    );
  }
  if (left.kind === "num" && right.kind === "list") {
    return mapListItems(
      baseOp,
      right.items.map(() => left),
      right.items,
    );
  }
  if (left.kind === "mat" && right.kind === "mat") {
    if (op === "*") return multiplyMatrices(left, right);
    if (left.rows !== right.rows || left.cols !== right.cols) {
      return createErrorResult("DIMENSION_MISMATCH", "Matrix dims mismatch");
    }
    return mapMatData(baseOp, left.rows, left.cols, left.data, right.data);
  }
  if (left.kind === "mat" && right.kind === "num") {
    const rhs = new Array(left.data.length).fill(right.value);
    return mapMatData(baseOp, left.rows, left.cols, left.data, rhs);
  }
  if (left.kind === "num" && right.kind === "mat") {
    const lhs = new Array(right.data.length).fill(left.value);
    return mapMatData(baseOp, right.rows, right.cols, lhs, right.data);
  }
  return createErrorResult("TYPE_ERROR", `Invalid operands for '${op}'`);
}
