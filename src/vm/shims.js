/**
 * ASM shim registry for TI-89 BASIC programs.
 *
 * Provides a case-insensitive registry of JavaScript shims that replace small
 * helper 68k ASM programs (such as `zrand`, which generates a Fisher-Yates
 * shuffled 52-card deck list `{1..52}` into a named variable).
 */

import { createErrorResult } from "../backend.js";
import { flibShim } from "./flib_shim.js";

/**
 * @typedef {import("../backend.js").ErrorResult} ErrorResult
 * @typedef {import("./eval.js").EvalContext} EvalContext
 * @typedef {import("./memory.js").VmValue} VmValue
 */

/**
 * Result returned by an ASM shim invocation.
 *
 * @typedef {{ ok: true } | ErrorResult} ShimResult
 */

/**
 * Function signature for a registered ASM shim.
 *
 * @typedef {(args: VmValue[], ctx: EvalContext) => ShimResult} ShimFn
 */

/**
 * Case-insensitive registry of ASM shims.
 *
 * @typedef {object} ShimRegistry
 * @property {(name: string) => boolean} has - Return whether a shim is registered.
 * @property {(name: string) => ShimFn | undefined} get - Retrieve a shim by name.
 * @property {(name: string, fn: ShimFn) => void} register - Register or replace a shim.
 */

const DECK_SIZE = 52;

/**
 * Built-in `zrand(varName)` shim: Fisher-Yates shuffle of `1..52` stored into `varName`.
 *
 * @param {VmValue[]} args - Evaluated call arguments (`[varName]`).
 * @param {EvalContext} ctx - Active VM evaluation context.
 * @returns {ShimResult}
 */
function zrandShim(args, ctx) {
  if (args.length !== 1) {
    return createErrorResult(
      "ARITY_ERROR",
      `zrand() expects 1 argument, got ${args.length}`,
    );
  }
  const target = args[0];
  if (target.kind !== "str") {
    return createErrorResult(
      "TYPE_ERROR",
      "zrand() expects a string variable name",
    );
  }
  const deck = Array.from({ length: DECK_SIZE }, (_, idx) => idx + 1);
  const rng = ctx.rng ?? Math.random;
  for (let i = deck.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rng() * (i + 1));
    const tmp = deck[i];
    deck[i] = deck[j];
    deck[j] = tmp;
  }
  /** @type {VmValue} */
  const listValue = {
    kind: "list",
    items: deck.map((value) => ({ kind: "num", value })),
  };
  return ctx.mem.setVar(target.value, listValue, ctx.locals ?? undefined);
}

/**
 * Create a new ASM shim registry pre-populated with `zrand` and `flib`.
 *
 * @returns {ShimRegistry}
 */
export function createShimRegistry() {
  /** @type {Map<string, ShimFn>} */
  const entries = new Map([
    ["zrand", zrandShim],
    ["flib", flibShim],
  ]);

  return {
    has(name) {
      return entries.has(name.trim().toLowerCase());
    },
    get(name) {
      return entries.get(name.trim().toLowerCase());
    },
    register(name, fn) {
      entries.set(name.trim().toLowerCase(), fn);
    },
  };
}
