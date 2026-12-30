/**
 * Extended TI-68k AMS EStack token tables merged into `src/files/tokens.js`.
 *
 * Kept in a dedicated module so primary and instruction token lookup tables
 * remain compact and readable.
 */

/**
 * @typedef {import("./tokens.js").TokenSpec} TokenSpec
 */

/**
 * Additional primary single-byte TI-68k math, list, string, and matrix tags.
 *
 * @type {Readonly<Record<number, TokenSpec>>}
 */
export const EXTRA_PRIMARY_TOKENS = Object.freeze({
  0x44: { kind: "func", text: "cos", arity: 1 },
  0x45: { kind: "func", text: "sin", arity: 1 },
  0x46: { kind: "func", text: "tan", arity: 1 },
  0x4d: { kind: "func", text: "ceiling", arity: 1 },
  0x50: { kind: "func", text: "sign", arity: 1 },
  0x51: { kind: "func", text: "sqrt", arity: 1 },
  0x53: { kind: "func", text: "ln", arity: 1 },
  0x57: { kind: "func", text: "log", arity: 1 },
  0x61: { kind: "func", text: "sum", arity: 1 },
  0x6a: { kind: "func", text: "rowDim", arity: 1 },
  0x6b: { kind: "func", text: "colDim", arity: 1 },
  0xa4: { kind: "func", text: "max", arity: 2 },
  0xa5: { kind: "func", text: "min", arity: 2 },
  0xa6: { kind: "func", text: "mod", arity: 2 },
  0xa7: { kind: "func", text: "remain", arity: 2 },
  0xac: { kind: "func", text: "colAugment", arity: 2 },
  0xc0: { kind: "func", text: "round", arity: "varargs" },
  0xc1: { kind: "func", text: "format", arity: "varargs" },
  0xc2: { kind: "func", text: "when", arity: "varargs" },
  0xc3: { kind: "func", text: "subMat", arity: "varargs" },
  0xd2: { kind: "func", text: "seq", arity: "varargs" },
});

/**
 * Additional `0xE4` (`EXT_INSTR`) TI-89 BASIC statement sub-tags.
 *
 * @type {Readonly<Record<number, TokenSpec>>}
 */
export const EXTRA_EXT_INSTR_TOKENS = Object.freeze({
  0x01: { kind: "stmt", text: "ClrHome", arity: 0 },
  0x02: { kind: "stmt", text: "ClrErr", arity: 0 },
  0x03: { kind: "stmt", text: "ClrTable", arity: 0 },
  0x04: { kind: "stmt", text: "Custom", arity: 0 },
  0x05: { kind: "stmt", text: "Cycle", arity: 0, skipJumpOffset: true },
  0x0c: { kind: "stmt", text: "EndCustm", arity: 0 },
  0x14: { kind: "stmt", text: "EndTry", arity: 0 },
  0x1a: { kind: "stmt", text: "PassErr", arity: 0 },
  0x1b: { kind: "stmt", text: "Stop", arity: 0 },
  0x1f: { kind: "stmt", text: "Try", arity: 0 },
  0x32: { kind: "stmt", text: "PxlHorz", arity: 1 },
  0x33: { kind: "stmt", text: "PxlVert", arity: 1 },
  0x35: { kind: "stmt", text: "NewFold", arity: 1 },
  0x40: { kind: "stmt", text: "Rename", arity: 2 },
  0x41: { kind: "stmt", text: "Fill", arity: 2 },
  0x45: { kind: "stmt", text: "Item", arity: 2 },
  0x46: { kind: "stmt", text: "PxlChg", arity: 2 },
  0x47: { kind: "stmt", text: "PxlOff", arity: 2 },
  0x48: { kind: "stmt", text: "PxlOn", arity: 2 },
  0x4b: { kind: "stmt", text: "MoveVar", arity: 3 },
  0x4e: { kind: "stmt", text: "Output", arity: 3 },
  0x57: { kind: "stmt", text: "Request", arity: "varargs" },
  0x58: { kind: "stmt", text: "Input", arity: "varargs" },
  0x59: { kind: "stmt", text: "InputStr", arity: "varargs" },
  0x5a: { kind: "stmt", text: "Prompt", arity: "varargs" },
  0x5d: { kind: "stmt", text: "AndPic", arity: "varargs" },
  0x61: { kind: "stmt", text: "CyclePic", arity: "varargs" },
  0x78: { kind: "stmt", text: "PxlCrcl", arity: "varargs" },
  0x7e: { kind: "stmt", text: "DelFold", arity: "varargs" },
  0x83: { kind: "stmt", text: "SortD", arity: "varargs" },
  0x85: { kind: "stmt", text: "FnOff", arity: "varargs" },
  0x86: { kind: "stmt", text: "FnOn", arity: "varargs" },
  0x87: { kind: "stmt", text: "PlotsOff", arity: "varargs" },
  0x88: { kind: "stmt", text: "PlotsOn", arity: "varargs" },
});
