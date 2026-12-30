/**
 * TI-89 BASIC `errornum` code mapping and `Try...Else...EndTry` stack-unwinding
 * helpers shared by the virtual machine and synchronous `Func` evaluator.
 */

/**
 * @typedef {import("./compiler.js").CompiledProgram} CompiledProgram
 * @typedef {import("./memory.js").VmValue} VmValue
 */

/**
 * Active VM call frame on the execution stack.
 *
 * @typedef {object} CallFrame
 * @property {CompiledProgram} program - Compiled program or function.
 * @property {number} pc - Next instruction index.
 * @property {Map<string, VmValue | undefined>} locals - Local variable scope.
 * @property {Map<number, { stop: number, step: number }>} forStates - Active `For` loop bounds.
 * @property {number[]} tryStack - Active `Else` handler PCs inside this frame.
 */

/** Default TI-89 `errornum` when no specific error-code mapping exists. */
export const DEFAULT_ERRORNUM = 999;

/**
 * Mapping from VM error codes to standard TI-89 numeric `errornum` values.
 *
 * @type {Readonly<Record<string, number>>}
 */
export const ERROR_CODE_TO_NUM = Object.freeze({
  UNDEFINED_VAR: 180,
  UNKNOWN_FUNCTION: 180,
  DIVIDE_BY_ZERO: 210,
  DIV_BY_ZERO: 210,
  DIMENSION_MISMATCH: 240,
  INDEX_OUT_OF_BOUNDS: 250,
  TYPE_ERROR: 260,
  DOMAIN_ERROR: 260,
  ARCHIVED_VAR: 290,
  UNDEFINED_LABEL: 570,
  MAX_CALL_DEPTH: 670,
  INVALID_VAR_NAME: 750,
  MAX_DEPTH: 830,
  MAX_DEPTH_EXCEEDED: 830,
  SYNTAX_ERROR: 910,
  ARITY_ERROR: 930,
});

/**
 * Map a VM error code string to its numeric TI-89 `errornum` code.
 *
 * @param {string} code - Machine-readable VM error code.
 * @returns {number} Standard TI-89 `errornum` integer.
 */
export function errorCodeToNum(code) {
  return Object.hasOwn(ERROR_CODE_TO_NUM, code)
    ? ERROR_CODE_TO_NUM[code]
    : DEFAULT_ERRORNUM;
}

/**
 * Unwind `callStack` to the nearest active `Try` handler at or above `minDepth`.
 *
 * @param {CallFrame[]} callStack - Active VM call stack.
 * @param {number} [minDepth] - Lowest stack index permitted to catch.
 * @returns {boolean} True if a `Try` handler caught the error.
 */
export function unwindToTryHandler(callStack, minDepth = 0) {
  for (let i = callStack.length - 1; i >= minDepth; i -= 1) {
    const frame = callStack[i];
    if (frame.tryStack.length > 0) {
      const elsePc = /** @type {number} */ (frame.tryStack.pop());
      callStack.length = i + 1;
      frame.pc = elsePc;
      return true;
    }
  }
  return false;
}

/**
 * Jump `frame` to a resolved label destination while unwinding any exited `Try` blocks.
 *
 * @param {CallFrame} frame - Active VM call frame.
 * @param {string} labelKey - Lowercase label name.
 * @param {number} dest - Resolved instruction index.
 */
export function jumpToLabel(frame, labelKey, dest) {
  const dstDepth = /** @type {number} */ (
    frame.program.labelTryDepth.get(labelKey)
  );
  while (frame.tryStack.length > dstDepth) frame.tryStack.pop();
  frame.pc = dest;
}

/**
 * Create a fresh {@link CallFrame} for `program` and optional initial `locals`.
 *
 * @param {CompiledProgram} program - Compiled program or function.
 * @param {Map<string, VmValue | undefined>} [locals] - Initial local scope.
 * @returns {CallFrame}
 */
export function createCallFrame(program, locals = new Map()) {
  return { program, pc: 0, locals, forStates: new Map(), tryStack: [] };
}
