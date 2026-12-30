/**
 * Expression evaluator for TI-89 BASIC AST nodes.
 *
 * Evaluates literals, folder/local variables, the `ok` system flag, `#(expr)`
 * indirection, unary/postfix/binary operators (including element-wise list and
 * matrix arithmetic and TI-89 bool-string equality), 1-based indexing, and
 * built-in function calls.
 */

import { createErrorResult } from "../backend.js";
import { MAX_EXPR_DEPTH, callBuiltin, coerceListOrMat } from "./builtins.js";
import { MAX_STRING_LEN } from "./builtins_extra.js";
import { executeStore } from "./commands.js";
import { checkListBudget, evalArithmetic, guardFinite } from "./matrix_ops.js";

export { MAX_EXPR_DEPTH };

const DEG_TO_RAD = Math.PI / 180;
const RAD_TO_DEG = 180 / Math.PI;

/**
 * @typedef {import("../backend.js").ErrorResult} ErrorResult
 * @typedef {import("../display/framebuffer.js").Framebuffer} Framebuffer
 * @typedef {import("../parser/expr.js").ExprNode} ExprNode
 * @typedef {import("./memory.js").VirtualMemory} VirtualMemory
 * @typedef {import("./memory.js").VmValue} VmValue
 */

/**
 * Evaluation context shared by the expression evaluator and built-in functions.
 *
 * @typedef {object} EvalContext
 * @property {VirtualMemory} mem - Virtual folder memory instance.
 * @property {Framebuffer} fb - 160x100 monochrome framebuffer.
 * @property {Map<string, VmValue | undefined> | null} locals - Active local scope map, or `null`.
 * @property {number[]} keyQueue - FIFO queue of pending TI-89 keycodes.
 * @property {() => number} [rng] - Optional deterministic PRNG returning `[0, 1)`.
 * @property {() => number} [clock] - Optional clock returning milliseconds (defaults to `Date.now`).
 * @property {(seed: number) => void} [seedRng] - Optional callback to re-seed the VM PRNG (`RandSeed`).
 * @property {(frames: Extract<VmValue, { kind: "pic" }>[]) => void} [startCyclePic] - Optional callback to queue remaining `CyclePic` frames across VM ticks.
 * @property {number} [okFlag] - System `ok` flag (`1` confirmed, `0` canceled).
 * @property {number} [errornum] - Active TI-89 `errornum` code (`0` when clear).
 * @property {number} [emptyKeyReads] - Counter incremented on empty `getKey()` reads.
 * @property {number} [exprDepth] - Current nested `expr(...)` recursion depth.
 * @property {Map<string, string>} [graphSettings] - Optional storage for `setGraph`.
 * @property {Map<string, string>} [modeSettings] - Optional storage for `setMode`.
 * @property {(name: string, args: VmValue[]) => EvalResult} [callUserFunc] - Optional synchronous user `Func` evaluator.
 */

/** @typedef {{ ok: true, value: VmValue } | ErrorResult} EvalResult */

/** @param {VmValue} value @returns {EvalResult} */
function okVal(value) {
  return { ok: true, value };
}

/**
 * Format a {@link VmValue} as a TI-89 BASIC display string.
 *
 * @param {VmValue} value - Runtime value to format.
 * @returns {string} Display string representation.
 */
export function toDisplayString(value) {
  if (value.kind === "num") return String(value.value);
  if (value.kind === "str") return value.value;
  if (value.kind === "bool") return value.value ? "true" : "false";
  if (value.kind === "list") {
    return `{${value.items.map(toDisplayString).join(",")}}`;
  }
  if (value.kind === "mat") {
    /** @type {string[]} */
    const rows = [];
    for (let r = 0; r < value.rows; r += 1) {
      const start = r * value.cols;
      rows.push(value.data.slice(start, start + value.cols).join(","));
    }
    return `[${rows.join(";")}]`;
  }
  if (value.kind === "pic") return "[pic]";
  return value.name;
}

/**
 * Convert a {@link VmValue} to a boolean truth value for conditions and logic.
 *
 * @param {VmValue} value - Runtime value to test.
 * @returns {boolean} Truthiness of `value`.
 */
export function isTruthy(value) {
  if (value.kind === "bool") return value.value;
  if (value.kind === "num") return Boolean(value.value);
  if (value.kind === "str") return value.value.length > 0;
  if (value.kind === "list") return value.items.length > 0;
  if (value.kind === "mat") return value.data.length > 0;
  return true;
}

/** @param {string} name @param {EvalContext} ctx @returns {EvalResult} */
function lookupVariable(name, ctx) {
  const val = ctx.mem.getVar(name, ctx.locals ?? undefined);
  if (val !== undefined) return okVal(val);
  const lower = name.toLowerCase();
  if (lower === "ok") return okVal({ kind: "num", value: ctx.okFlag ?? 1 });
  if (lower === "errornum") {
    return okVal({ kind: "num", value: ctx.errornum ?? 0 });
  }
  if (lower === "π") return okVal({ kind: "num", value: Math.PI });
  if (lower === "e") return okVal({ kind: "num", value: Math.E });
  if (lower === "∞") {
    return okVal({ kind: "num", value: Number.POSITIVE_INFINITY });
  }
  if (lower === "undef") return okVal({ kind: "str", value: "undef" });
  return createErrorResult("UNDEFINED_VAR", `Undefined variable: ${name}`);
}

/** @param {VmValue} val @returns {EvalResult} */
function negateValue(val) {
  if (val.kind === "num") return okVal({ kind: "num", value: -val.value });
  if (val.kind === "list") {
    /** @type {VmValue[]} */
    const items = [];
    for (const item of val.items) {
      const neg = negateValue(item);
      if (!neg.ok) return neg;
      items.push(neg.value);
    }
    return okVal({ kind: "list", items });
  }
  if (val.kind === "mat") {
    return okVal({
      kind: "mat",
      rows: val.rows,
      cols: val.cols,
      data: val.data.map((n) => -n),
    });
  }
  return createErrorResult(
    "TYPE_ERROR",
    "Unary '-' expects a number, list, or matrix",
  );
}

/** @param {boolean} b @param {string} s @returns {boolean} */
function boolEqualsString(b, s) {
  const lower = s.toLowerCase();
  if (lower === "true") return b === true;
  if (lower === "false") return b === false;
  return false;
}

/** @param {VmValue} a @param {VmValue} b @returns {boolean} */
function valuesEqual(a, b) {
  if (a.kind === "bool" && b.kind === "str") {
    return boolEqualsString(a.value, b.value);
  }
  if (a.kind === "str" && b.kind === "bool") {
    return boolEqualsString(b.value, a.value);
  }
  if (a.kind !== b.kind) return false;
  if (a.kind === "num" && b.kind === "num") return a.value === b.value;
  if (a.kind === "str" && b.kind === "str") return a.value === b.value;
  if (a.kind === "bool" && b.kind === "bool") return a.value === b.value;
  if (a.kind === "list" && b.kind === "list") {
    return (
      a.items.length === b.items.length &&
      a.items.every((item, i) => valuesEqual(item, b.items[i]))
    );
  }
  if (a.kind === "mat" && b.kind === "mat") {
    return (
      a.rows === b.rows &&
      a.cols === b.cols &&
      a.data.every((n, i) => n === b.data[i])
    );
  }
  return false;
}

/** @param {string} op @param {VmValue} left @param {VmValue} right @returns {EvalResult} */
function evalComparison(op, left, right) {
  if (op === "=" || op === "≠") {
    const eq = valuesEqual(left, right);
    return okVal({ kind: "bool", value: op === "=" ? eq : !eq });
  }
  if (
    (left.kind === "num" && right.kind === "num") ||
    (left.kind === "str" && right.kind === "str")
  ) {
    const a = left.value;
    const b = right.value;
    const res =
      op === "<" ? a < b : op === "≤" ? a <= b : op === ">" ? a > b : a >= b;
    return okVal({ kind: "bool", value: res });
  }
  return createErrorResult(
    "TYPE_ERROR",
    `Operator '${op}' expects two numbers or two strings`,
  );
}

/** @param {ExprNode} targetNode @param {ExprNode[]} indexNodes @param {EvalContext} ctx @returns {EvalResult} */
function evalIndex(targetNode, indexNodes, ctx) {
  const targetRes = evalExpression(targetNode, ctx);
  if (!targetRes.ok) return targetRes;
  /** @type {number[]} */
  const idxs = [];
  for (const idxExpr of indexNodes) {
    const idxRes = evalExpression(idxExpr, ctx);
    if (!idxRes.ok) return idxRes;
    if (idxRes.value.kind !== "num" || !Number.isInteger(idxRes.value.value)) {
      return createErrorResult("TYPE_ERROR", "Index must be an integer");
    }
    idxs.push(idxRes.value.value);
  }
  const target = targetRes.value;
  if (target.kind === "list") {
    if (idxs.length !== 1 || idxs[0] < 1 || idxs[0] > target.items.length) {
      return createErrorResult(
        "INDEX_OUT_OF_BOUNDS",
        "List index out of bounds",
      );
    }
    return okVal(target.items[idxs[0] - 1]);
  }
  if (target.kind === "mat") {
    if (idxs.length === 1) {
      const r = idxs[0];
      if (r < 1 || r > target.rows) {
        return createErrorResult(
          "INDEX_OUT_OF_BOUNDS",
          "Matrix row out of bounds",
        );
      }
      const start = (r - 1) * target.cols;
      return okVal({
        kind: "list",
        items: target.data
          .slice(start, start + target.cols)
          .map((value) => ({ kind: "num", value })),
      });
    }
    if (idxs.length === 2) {
      const [r, c] = idxs;
      if (r < 1 || r > target.rows || c < 1 || c > target.cols) {
        return createErrorResult(
          "INDEX_OUT_OF_BOUNDS",
          "Matrix index out of bounds",
        );
      }
      return okVal({
        kind: "num",
        value: target.data[(r - 1) * target.cols + (c - 1)],
      });
    }
    return createErrorResult(
      "INDEX_OUT_OF_BOUNDS",
      "Matrix takes 1 or 2 indices",
    );
  }
  return createErrorResult("TYPE_ERROR", "Target is not indexable");
}

/** @param {string} op @param {ExprNode} leftNode @param {ExprNode} rightNode @param {EvalContext} ctx @returns {EvalResult} */
function evalBinary(op, leftNode, rightNode, ctx) {
  if (op === "and" || op === "or" || op === "⇒") {
    const leftRes = evalExpression(leftNode, ctx);
    if (!leftRes.ok) return leftRes;
    const leftBool = isTruthy(leftRes.value);
    if (op === "and" && !leftBool) return okVal({ kind: "bool", value: false });
    if (op === "or" && leftBool) return okVal({ kind: "bool", value: true });
    if (op === "⇒" && !leftBool) return okVal({ kind: "bool", value: true });
    const rightRes = evalExpression(rightNode, ctx);
    if (!rightRes.ok) return rightRes;
    return okVal({ kind: "bool", value: isTruthy(rightRes.value) });
  }
  const leftRes = evalExpression(leftNode, ctx);
  if (!leftRes.ok) return leftRes;
  const rightRes = evalExpression(rightNode, ctx);
  if (!rightRes.ok) return rightRes;
  if (op === "xor") {
    return okVal({
      kind: "bool",
      value: isTruthy(leftRes.value) !== isTruthy(rightRes.value),
    });
  }
  if (op === "&") {
    if (leftRes.value.kind !== "str" || rightRes.value.kind !== "str") {
      return createErrorResult(
        "TYPE_ERROR",
        "Operator '&' expects two strings",
      );
    }
    if (
      leftRes.value.value.length + rightRes.value.value.length >
      MAX_STRING_LEN
    ) {
      return createErrorResult(
        "DOMAIN_ERROR",
        `String length exceeds maximum (${MAX_STRING_LEN})`,
      );
    }
    return okVal({
      kind: "str",
      value: leftRes.value.value + rightRes.value.value,
    });
  }
  if (
    op === "=" ||
    op === "≠" ||
    op === "<" ||
    op === "≤" ||
    op === ">" ||
    op === "≥"
  ) {
    return evalComparison(op, leftRes.value, rightRes.value);
  }
  return evalArithmetic(op, leftRes.value, rightRes.value);
}

/**
 * Evaluate a parsed TI-89 BASIC expression AST node against `ctx`.
 *
 * @param {ExprNode} node - Expression AST node.
 * @param {EvalContext} ctx - Active evaluation context.
 * @returns {EvalResult} Evaluated runtime value or structured error result.
 */
export function evalExpression(node, ctx) {
  if (node.type === "number") return okVal({ kind: "num", value: node.value });
  if (node.type === "string") return okVal({ kind: "str", value: node.value });
  if (node.type === "boolean")
    return okVal({ kind: "bool", value: node.value });
  if (node.type === "ident") return lookupVariable(node.name, ctx);

  if (node.type === "indirect") {
    const res = evalExpression(node.expr, ctx);
    if (!res.ok) return res;
    if (res.value.kind !== "str") {
      return createErrorResult(
        "TYPE_ERROR",
        "Indirection '#' expects a string",
      );
    }
    return lookupVariable(res.value.value, ctx);
  }

  if (node.type === "unary") {
    const res = evalExpression(node.operand, ctx);
    if (!res.ok) return res;
    if (node.op === "not") {
      return okVal({ kind: "bool", value: !isTruthy(res.value) });
    }
    if (node.op === "-") return negateValue(res.value);
    if (
      res.value.kind === "num" ||
      res.value.kind === "list" ||
      res.value.kind === "mat"
    ) {
      return res;
    }
    return createErrorResult(
      "TYPE_ERROR",
      "Unary '+' expects num, list, or mat",
    );
  }

  if (node.type === "postfix") {
    const res = evalExpression(node.operand, ctx);
    if (!res.ok) return res;
    if (node.op === "ᵀ") {
      if (res.value.kind !== "mat") {
        return createErrorResult("TYPE_ERROR", "Postfix 'ᵀ' expects a matrix");
      }
      const { rows, cols, data } = res.value;
      /** @type {number[]} */
      const transposed = new Array(rows * cols);
      for (let r = 0; r < rows; r += 1) {
        for (let c = 0; c < cols; c += 1) {
          transposed[c * rows + r] = data[r * cols + c];
        }
      }
      return okVal({ kind: "mat", rows: cols, cols: rows, data: transposed });
    }
    if (res.value.kind !== "num") {
      return createErrorResult(
        "TYPE_ERROR",
        `Postfix '${node.op}' expects a number`,
      );
    }
    if (node.op === "°" || node.op === "ʳ") {
      const isDeg = ctx.modeSettings?.get("angle")?.toUpperCase() === "DEGREE";
      const val = res.value.value;
      const converted =
        node.op === "°"
          ? isDeg
            ? val
            : val * DEG_TO_RAD
          : isDeg
            ? val * RAD_TO_DEG
            : val;
      const checked = guardFinite(converted, Number.isFinite(val));
      if (!checked.ok) return checked;
      return okVal({ kind: "num", value: checked.n });
    }
    if (node.op === "%")
      return okVal({ kind: "num", value: res.value.value / 100 });
    const n = res.value.value;
    if (!Number.isInteger(n) || n < 0) {
      return createErrorResult(
        "DOMAIN_ERROR",
        "Factorial expects integer >= 0",
      );
    }
    if (n > 170) return okVal({ kind: "num", value: Infinity });
    let acc = 1;
    for (let i = 2; i <= n; i += 1) acc *= i;
    return okVal({ kind: "num", value: acc });
  }

  if (node.type === "binary")
    return evalBinary(node.op, node.left, node.right, ctx);

  if (node.type === "list") {
    /** @type {VmValue[]} */
    const items = [];
    for (const el of node.elements) {
      const res = evalExpression(el, ctx);
      if (!res.ok) return res;
      items.push(res.value);
    }
    return checkListBudget(coerceListOrMat(items));
  }

  if (node.type === "matrix") {
    const rowCount = node.rows.length;
    const colCount = node.rows[0].length;
    /** @type {number[]} */
    const data = [];
    for (const row of node.rows) {
      if (row.length !== colCount) {
        return createErrorResult(
          "DIMENSION_MISMATCH",
          "Matrix row length mismatch",
        );
      }
      for (const cell of row) {
        const res = evalExpression(cell, ctx);
        if (!res.ok) return res;
        if (res.value.kind !== "num") {
          return createErrorResult(
            "TYPE_ERROR",
            "Matrix elements must be numbers",
          );
        }
        data.push(res.value.value);
      }
    }
    return okVal({ kind: "mat", rows: rowCount, cols: colCount, data });
  }

  if (node.type === "index") return evalIndex(node.target, node.indices, ctx);
  if (node.type === "store") {
    const valRes = evalExpression(node.value, ctx);
    if (!valRes.ok) return valRes;
    const storeRes = executeStore(node.target, valRes.value, ctx);
    if (!storeRes.ok) return storeRes;
    return okVal(valRes.value);
  }

  return callBuiltin(
    node.callee,
    node.args,
    ctx,
    evalExpression,
    toDisplayString,
    isTruthy,
  );
}
