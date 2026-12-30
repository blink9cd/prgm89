/**
 * Public entry point for the prgm89 package.
 */

export { createErrorResult } from "./backend.js";
export { LCD_PALETTES, createCanvasAdapter } from "./display/canvas.js";
export {
  MAX_SKIN_BYTES,
  TI89_SKIN_KEYMAP,
  findSkinKeyAt,
  parseSkin,
  unpackArchive,
} from "./files/index.js";
export { parseExpression, parseProgram } from "./parser/index.js";
export {
  TI89_KEYS,
  Prgm89PlayerElement,
  definePlayer,
} from "./player/index.js";
export {
  IDLE_KEY_YIELD_THRESHOLD,
  MAX_CALL_DEPTH,
  createBasicBackend,
  createShimRegistry,
} from "./vm/index.js";
