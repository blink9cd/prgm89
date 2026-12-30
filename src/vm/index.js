/**
 * Public entry point for the TI-89 BASIC virtual machine, memory, and shims.
 */

export { DEFAULT_ERRORNUM, errorCodeToNum } from "./errors.js";
export {
  MAX_EXPR_DEPTH,
  evalExpression,
  isTruthy,
  toDisplayString,
} from "./eval.js";
export { MAX_FUNC_STEPS } from "./func_eval.js";
export { createMemory } from "./memory.js";
export { createShimRegistry } from "./shims.js";
export { MAX_SNAPSHOT_BYTES } from "./snapshot.js";
export {
  IDLE_KEY_YIELD_THRESHOLD,
  MAX_CALL_DEPTH,
  createBasicBackend,
} from "./vm.js";
