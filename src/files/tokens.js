/**
 * TI-68k AMS EStack tag constants and lookup tables for TI-89 BASIC
 * detokenization.
 *
 * Defines primary EStack tags, single-letter variable ranges (`r..z`, `a..q`),
 * system variable sub-tags (`0x1C`), and extended system/instruction sub-tag
 * tables (`0xE3`, `0xE4`).
 */

import { EXTRA_EXT_INSTR_TOKENS, EXTRA_PRIMARY_TOKENS } from "./tokens_ext.js";

/** Trailing variable tag for TI-89 BASIC programs and functions (`FUNC_TAG`). */
export const PRGM_TAG = 0xdc;

/** Maximum recursive EStack expression depth before aborting. */
export const MAX_DEPTH = 128;

/** Structural and primitive TI-68k AMS EStack primary tag bytes. */
export const TAG = Object.freeze({
  VAR_NAME: 0x00,
  VAR_R_START: 0x02,
  VAR_Z_END: 0x0a,
  VAR_A_START: 0x0b,
  VAR_Q_END: 0x1b,
  SYS_VAR: 0x1c,
  POSINT: 0x1f,
  NEGINT: 0x20,
  FLOAT: 0x23,
  STR: 0x2d,
  INDEX: 0xd5,
  LIST: 0xd9,
  USERFUNC: 0xda,
  PRGM: PRGM_TAG,
  EXT_SYSTEM: 0xe3,
  EXT_INSTR: 0xe4,
  END: 0xe5,
  COMMENT: 0xe6,
  COLON: 0xe7,
  NEWLINE: 0xe8,
  BEGIN_SENTINEL: 0xe9,
  LOCAL_REF: 0xf0,
});

/** Sub-tags under `0xE4` (`EXT_INSTR`) that open program or function blocks. */
export const BLOCK_SUBTAG = Object.freeze({
  FUNC: 0x17,
  PRGM: 0x19,
});

/**
 * System variable sub-tag names under `0x1C` (`SYS_VAR`).
 *
 * @type {Readonly<Record<number, string>>}
 */
export const SYS_VAR_NAMES = Object.freeze({
  0x5a: "ok",
  0x5b: "errornum",
});

/**
 * Descriptor for a table-driven EStack token.
 *
 * @typedef {object} TokenSpec
 * @property {"const" | "prefix" | "postfix" | "infix" | "func" | "stmt"} kind - Formatting category.
 * @property {string} text - Emitted operator, keyword, or function name.
 * @property {number | "varargs"} [arity] - Child expression count or `"varargs"` (terminated by `0xE5`).
 * @property {number} [prec] - Operator precedence for parenthesization.
 * @property {boolean} [swapOperands] - True when EStack pops right operand before left operand.
 * @property {boolean} [rightAssoc] - True for right-associative infix operators (`^`, `.^`).
 * @property {boolean} [skipJumpOffset] - True when preceded by a 2-byte AMS jump offset.
 * @property {string} [suffix] - Optional trailing keyword (e.g. `" Then"`).
 */

/**
 * Primary single-byte TI-68k AMS EStack token table.
 *
 * @type {Readonly<Record<number, TokenSpec>>}
 */
export const PRIMARY_TOKENS = Object.freeze({
  ...EXTRA_PRIMARY_TOKENS,
  // Constants
  0x1e: { kind: "const", text: "" },
  0x24: { kind: "const", text: "π" },
  0x25: { kind: "const", text: "e" },
  0x26: { kind: "const", text: "i" },
  0x27: { kind: "const", text: "-∞" },
  0x28: { kind: "const", text: "∞" },
  0x2a: { kind: "const", text: "undef" },
  0x2b: { kind: "const", text: "false" },
  0x2c: { kind: "const", text: "true" },

  // Built-in math, string, list, and matrix functions
  0x54: { kind: "func", text: "abs", arity: 1 },
  0x55: { kind: "func", text: "floor", arity: 1 },
  0x56: { kind: "func", text: "int", arity: 1 },
  0x6c: { kind: "func", text: "dim", arity: 1 },
  0x6e: { kind: "func", text: "newList", arity: 1 },
  0x7a: { kind: "prefix", text: "-", prec: 10 },

  // Store, logical, relational, and arithmetic operators
  0x7f: { kind: "infix", text: " ⇒ ", prec: 2 },
  0x80: { kind: "infix", text: "→", prec: 1, swapOperands: true },
  0x82: { kind: "infix", text: " xor ", prec: 3, swapOperands: true },
  0x83: { kind: "infix", text: " or ", prec: 3, swapOperands: true },
  0x84: { kind: "infix", text: " and ", prec: 4, swapOperands: true },
  0x85: { kind: "infix", text: "<", prec: 6 },
  0x86: { kind: "infix", text: "≤", prec: 6 },
  0x87: { kind: "infix", text: "=", prec: 6 },
  0x88: { kind: "infix", text: "≥", prec: 6 },
  0x89: { kind: "infix", text: ">", prec: 6 },
  0x8a: { kind: "infix", text: "≠", prec: 6 },
  0x8b: { kind: "infix", text: "+", prec: 8, swapOperands: true },
  0x8c: { kind: "infix", text: ".+", prec: 8, swapOperands: true },
  0x8d: { kind: "infix", text: "-", prec: 8, swapOperands: true },
  0x8e: { kind: "infix", text: ".-", prec: 8, swapOperands: true },
  0x8f: { kind: "infix", text: "*", prec: 9 },
  0x90: { kind: "infix", text: ".*", prec: 9 },
  0x91: { kind: "infix", text: "/", prec: 9 },
  0x92: { kind: "infix", text: "./", prec: 9 },
  0x93: { kind: "infix", text: "^", prec: 11, rightAssoc: true },
  0x94: { kind: "infix", text: ".^", prec: 11, rightAssoc: true },
  0x95: { kind: "prefix", text: "not ", prec: 5 },
  0x96: { kind: "postfix", text: "!", prec: 12 },
  0x97: { kind: "postfix", text: "%", prec: 12 },
  0x98: { kind: "postfix", text: "°", prec: 12 },
  0x99: { kind: "postfix", text: "ʳ", prec: 12 },
  0x9a: { kind: "postfix", text: "ᵀ", prec: 12 },

  // Matrix, string, and random functions
  0xad: { kind: "func", text: "augment", arity: 2 },
  0xae: { kind: "func", text: "newMat", arity: 2 },
  0xce: { kind: "func", text: "left", arity: "varargs" },
  0xcf: { kind: "func", text: "right", arity: "varargs" },
  0xd0: { kind: "func", text: "mid", arity: "varargs" },
  0xd6: { kind: "func", text: "rand", arity: "varargs" },
});

/**
 * Extended `0xE3` (`EXT_SYSTEM`) system function and operator sub-tag table.
 *
 * @type {Readonly<Record<number, TokenSpec>>}
 */
export const EXT_SYSTEM_TOKENS = Object.freeze({
  0x01: { kind: "prefix", text: "#", prec: 13 },
  0x02: { kind: "func", text: "getKey", arity: "varargs" },
  0x03: { kind: "func", text: "getFold", arity: 0 },
  0x06: { kind: "func", text: "ord", arity: 1 },
  0x07: { kind: "func", text: "expr", arity: 1 },
  0x08: { kind: "func", text: "char", arity: 1 },
  0x09: { kind: "func", text: "string", arity: 1 },
  0x0a: { kind: "func", text: "getType", arity: 1 },
  0x0b: { kind: "func", text: "getMode", arity: 1 },
  0x0c: { kind: "func", text: "setFold", arity: 1 },
  0x0d: { kind: "func", text: "ptTest", arity: 2 },
  0x0e: { kind: "func", text: "pxlTest", arity: 2 },
  0x0f: { kind: "func", text: "setGraph", arity: 2 },
  0x11: { kind: "func", text: "setMode", arity: "varargs" },
  0x13: { kind: "func", text: "inString", arity: "varargs" },
  0x14: { kind: "infix", text: "&", prec: 7, swapOperands: true },
});

/**
 * Extended `0xE4` (`EXT_INSTR`) TI-89 BASIC statement sub-tag table.
 *
 * @type {Readonly<Record<number, TokenSpec>>}
 */
export const EXT_INSTR_TOKENS = Object.freeze({
  ...EXTRA_EXT_INSTR_TOKENS,
  0x08: { kind: "stmt", text: "Dialog", arity: 0 },
  0x0b: { kind: "stmt", text: "Else", arity: 0 },
  0x0d: { kind: "stmt", text: "EndDlog", arity: 0 },
  0x0e: { kind: "stmt", text: "EndFor", arity: 0, skipJumpOffset: true },
  0x0f: { kind: "stmt", text: "EndFunc", arity: 0 },
  0x10: { kind: "stmt", text: "EndIf", arity: 0 },
  0x11: { kind: "stmt", text: "EndLoop", arity: 0, skipJumpOffset: true },
  0x12: { kind: "stmt", text: "EndPrgm", arity: 0 },
  0x13: { kind: "stmt", text: "EndTbar", arity: 0 },
  0x15: { kind: "stmt", text: "EndWhile", arity: 0, skipJumpOffset: true },
  0x16: { kind: "stmt", text: "Exit", arity: 0, skipJumpOffset: true },
  0x17: { kind: "stmt", text: "Func", arity: 0 },
  0x18: { kind: "stmt", text: "Loop", arity: 0 },
  0x19: { kind: "stmt", text: "Prgm", arity: 0 },
  0x1d: { kind: "stmt", text: "Toolbar", arity: 0 },
  0x2f: { kind: "stmt", text: "Goto", arity: 1 },
  0x30: { kind: "stmt", text: "Lbl", arity: 1 },
  0x39: { kind: "stmt", text: "ElseIf", arity: 1, suffix: " Then" },
  0x3a: { kind: "stmt", text: "If", arity: 1 },
  0x3b: { kind: "stmt", text: "If", arity: 1, suffix: " Then" },
  0x3d: { kind: "stmt", text: "While", arity: 1 },
  0x3f: { kind: "stmt", text: "CopyVar", arity: 2 },
  0x44: { kind: "stmt", text: "PopUp", arity: 2 },
  0x4c: { kind: "stmt", text: "DropDown", arity: 3 },
  0x4f: { kind: "stmt", text: "PxlText", arity: 3 },
  0x51: { kind: "stmt", text: "Pause", arity: "varargs" },
  0x52: { kind: "stmt", text: "Return", arity: "varargs" },
  0x54: { kind: "stmt", text: "ClrDraw", arity: "varargs" },
  0x56: { kind: "stmt", text: "Title", arity: "varargs" },
  0x5e: { kind: "stmt", text: "RclPic", arity: "varargs" },
  0x5f: { kind: "stmt", text: "RplcPic", arity: "varargs" },
  0x60: { kind: "stmt", text: "XorPic", arity: "varargs" },
  0x62: { kind: "stmt", text: "Text", arity: "varargs" },
  0x64: { kind: "stmt", text: "StoPic", arity: "varargs" },
  0x67: { kind: "stmt", text: "ClrIO", arity: 0 },
  0x68: { kind: "stmt", text: "Disp", arity: "varargs" },
  0x74: { kind: "stmt", text: "For", arity: "varargs" },
  0x79: { kind: "stmt", text: "PxlLine", arity: "varargs" },
  0x7b: { kind: "stmt", text: "ClrGraph", arity: "varargs" },
  0x7d: { kind: "stmt", text: "Local", arity: "varargs" },
  0x7f: { kind: "stmt", text: "DelVar", arity: "varargs" },
  0x82: { kind: "stmt", text: "SortA", arity: "varargs" },
  0x8a: { kind: "stmt", text: "DispHome", arity: 0 },
  0x8c: { kind: "stmt", text: "Archive", arity: "varargs" },
  0x8d: { kind: "stmt", text: "UnArchiv", arity: "varargs" },
});

/**
 * Map from extended prefix tag byte to its sub-tag lookup table.
 *
 * @type {Readonly<Record<number, Readonly<Record<number, TokenSpec>>>>}
 */
export const EXT_TABLES = Object.freeze({
  [TAG.EXT_SYSTEM]: EXT_SYSTEM_TOKENS,
  [TAG.EXT_INSTR]: EXT_INSTR_TOKENS,
});
