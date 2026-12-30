/**
 * Authentic 12 MHz TI-89 BASIC instruction cost weights for VM stepping.
 *
 * Weights drawing and picture-blit commands proportionally to their real
 * hardware execution time on a 12 MHz Motorola 68000 TI-89 calculator.
 */

/** @typedef {import("./compiler.js").VmOp} VmOp */

/** Cost weight for simple control-flow, arithmetic, and variable ops. */
export const SIMPLE_OP_COST = 1;
/** Cost weight for pixel, line, circle, and text drawing commands. */
export const DRAW_OP_COST = 5;
/** Cost weight for full-screen clear and picture-blit commands. */
export const BLIT_OP_COST = 14;

const DRAW_COMMANDS = new Set([
  "pxlon",
  "pxloff",
  "pxlchg",
  "pxlline",
  "pxlhorz",
  "pxlvert",
  "pxlcrcl",
  "pxltext",
  "pton",
  "ptoff",
  "ptchg",
  "pttext",
  "line",
  "circle",
  "disp",
  "output",
]);

const BLIT_COMMANDS = new Set([
  "rclpic",
  "rplcpic",
  "xorpic",
  "andpic",
  "stopic",
  "clrdraw",
  "clrgraph",
  "clrio",
  "cyclepic",
]);

/**
 * Return the weighted execution cost of a single compiled VM instruction.
 *
 * @param {VmOp} inst - Compiled VM instruction.
 * @returns {number} Positive integer cost weight.
 */
export function getOpCost(inst) {
  if (inst.op !== "command") {
    return SIMPLE_OP_COST;
  }
  const name = inst.name.toLowerCase();
  if (BLIT_COMMANDS.has(name)) {
    return BLIT_OP_COST;
  }
  if (DRAW_COMMANDS.has(name)) {
    return DRAW_OP_COST;
  }
  return SIMPLE_OP_COST;
}
