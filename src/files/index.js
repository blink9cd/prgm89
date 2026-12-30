/**
 * Unified TI-89 / TI-68k archive unpacking API.
 *
 * Parses a TI-68k link container and dispatches each variable entry to the
 * appropriate decoder (ASM classifier, EStack program/function detokenizer,
 * PIC bitmap decoder, string decoder, or EStack list, matrix, and expression
 * decoders), falling back to a raw entry with error metadata if an individual
 * payload fails to decode.
 */

import { LINK_TYPE, parseLinkFile } from "./container.js";
import { decodeStringVar, isAsmProgram } from "./data.js";
import { detokenizeProgram } from "./detokenize.js";
import {
  decodeEStackExpr,
  decodeEStackList,
  decodeEStackMatrix,
} from "./estack_data.js";
import { decodePic } from "./pic.js";
import {
  MAX_SKIN_BYTES,
  MAX_SKIN_KEYS,
  TI89_SKIN_KEYMAP,
  findSkinKeyAt,
  parseSkin,
} from "./skin.js";

export {
  LINK_TYPE,
  MAX_SKIN_BYTES,
  MAX_SKIN_KEYS,
  TI89_SKIN_KEYMAP,
  decodeEStackExpr,
  decodeEStackList,
  decodeEStackMatrix,
  decodePic,
  decodeStringVar,
  detokenizeProgram,
  findSkinKeyAt,
  isAsmProgram,
  parseLinkFile,
  parseSkin,
};

/**
 * @typedef {import("../backend.js").ErrorDetail} ErrorDetail
 * @typedef {import("../backend.js").ErrorResult} ErrorResult
 * @typedef {import("./container.js").LinkEntry} LinkEntry
 * @typedef {import("./estack_data.js").EStackValue} EStackValue
 */

/**
 * Shared metadata fields present on every unpacked archive entry.
 *
 * @typedef {object} EntryMetadata
 * @property {string} folder - Folder name containing the variable.
 * @property {string} name - Variable name.
 * @property {number} typeId - TI-68k link container variable type byte.
 * @property {number} attributes - Variable attribute flags byte.
 */

/**
 * Unpacked Motorola 68k assembly program entry.
 *
 * @typedef {EntryMetadata & {
 *   kind: "asm",
 *   size: number,
 *   data: Uint8Array,
 * }} AsmDecodedEntry
 */

/**
 * Unpacked TI-89 BASIC program or function entry.
 *
 * @typedef {EntryMetadata & {
 *   kind: "prgm" | "func",
 *   source: string,
 *   unknownTags: number[],
 * }} ProgramDecodedEntry
 */

/**
 * Unpacked `.89i` monochrome PIC sprite entry.
 *
 * @typedef {EntryMetadata & {
 *   kind: "pic",
 *   width: number,
 *   height: number,
 *   pixels: Uint8Array,
 * }} PicDecodedEntry
 */

/**
 * Unpacked `.89s` string variable entry.
 *
 * @typedef {EntryMetadata & {
 *   kind: "str",
 *   value: string,
 * }} StringDecodedEntry
 */

/**
 * Unpacked `.89l` list variable entry.
 *
 * @typedef {EntryMetadata & {
 *   kind: "list",
 *   items: EStackValue[],
 * }} ListDecodedEntry
 */

/**
 * Unpacked `.89m` numeric matrix variable entry.
 *
 * @typedef {EntryMetadata & {
 *   kind: "mat",
 *   rows: number,
 *   cols: number,
 *   data: number[],
 * }} MatrixDecodedEntry
 */

/**
 * Unpacked `.89e` scalar numeric variable entry.
 *
 * @typedef {EntryMetadata & {
 *   kind: "num",
 *   value: number,
 * }} NumDecodedEntry
 */

/**
 * Unpacked `.89e` symbolic expression variable entry.
 *
 * @typedef {EntryMetadata & {
 *   kind: "expr",
 *   source: string,
 * }} ExprDecodedEntry
 */

/**
 * Unpacked raw entry for unsupported variable types or decode fallbacks.
 *
 * @typedef {EntryMetadata & {
 *   kind: "raw",
 *   data: Uint8Array,
 *   error?: ErrorDetail,
 * }} RawDecodedEntry
 */

/**
 * Union of all unpacked TI-89 variable entry variants.
 *
 * @typedef {AsmDecodedEntry | ProgramDecodedEntry | PicDecodedEntry | StringDecodedEntry | ListDecodedEntry | MatrixDecodedEntry | NumDecodedEntry | ExprDecodedEntry | RawDecodedEntry} DecodedEntry
 */

/**
 * Successful output from unpacking a TI-68k link container.
 *
 * @typedef {object} UnpackArchiveResult
 * @property {true} ok - Discriminant indicating success.
 * @property {string} magic - Recognized 8-byte header magic string.
 * @property {string} defaultFolder - Header default folder name.
 * @property {string} comment - Header comment string.
 * @property {DecodedEntry[]} entries - Decoded entries in table order.
 */

/**
 * Decode a single link container entry according to its type and payload.
 *
 * @param {LinkEntry} entry - Parsed link entry.
 * @returns {DecodedEntry} Decoded entry variant.
 */
function decodeEntry(entry) {
  /** @type {EntryMetadata} */
  const meta = {
    folder: entry.folder,
    name: entry.name,
    typeId: entry.typeId,
    attributes: entry.attributes,
  };

  if (isAsmProgram(entry.typeId, entry.data)) {
    return {
      ...meta,
      kind: "asm",
      size: entry.data.length,
      data: entry.data,
    };
  }

  if (entry.typeId === LINK_TYPE.PRGM || entry.typeId === LINK_TYPE.FUNC) {
    const decoded = detokenizeProgram(entry.data, entry.name);
    if (decoded.ok) {
      return {
        ...meta,
        kind: decoded.kind,
        source: decoded.source,
        unknownTags: decoded.unknownTags,
      };
    }
    return {
      ...meta,
      kind: "raw",
      error: decoded.error,
      data: entry.data,
    };
  }

  if (entry.typeId === LINK_TYPE.PIC) {
    const decoded = decodePic(entry.data);
    if (decoded.ok) {
      return {
        ...meta,
        kind: "pic",
        width: decoded.width,
        height: decoded.height,
        pixels: decoded.pixels,
      };
    }
    return {
      ...meta,
      kind: "raw",
      error: decoded.error,
      data: entry.data,
    };
  }

  if (entry.typeId === LINK_TYPE.STR) {
    const decoded = decodeStringVar(entry.data);
    if (decoded.ok) {
      return {
        ...meta,
        kind: "str",
        value: decoded.value,
      };
    }
    return {
      ...meta,
      kind: "raw",
      error: decoded.error,
      data: entry.data,
    };
  }

  if (entry.typeId === LINK_TYPE.LIST) {
    const decoded = decodeEStackList(entry.data);
    if (decoded.ok) {
      return { ...meta, kind: "list", items: decoded.items };
    }
    return { ...meta, kind: "raw", error: decoded.error, data: entry.data };
  }

  if (entry.typeId === LINK_TYPE.MATRIX) {
    const decoded = decodeEStackMatrix(entry.data);
    if (decoded.ok) {
      return {
        ...meta,
        kind: "mat",
        rows: decoded.rows,
        cols: decoded.cols,
        data: decoded.data,
      };
    }
    return { ...meta, kind: "raw", error: decoded.error, data: entry.data };
  }

  if (entry.typeId === LINK_TYPE.EXPR) {
    const decoded = decodeEStackExpr(entry.data);
    if (decoded.ok) {
      return decoded.kind === "num"
        ? { ...meta, kind: "num", value: decoded.value }
        : { ...meta, kind: "expr", source: decoded.source };
    }
    return { ...meta, kind: "raw", error: decoded.error, data: entry.data };
  }

  return {
    ...meta,
    kind: "raw",
    data: entry.data,
  };
}

/**
 * Parse and decode a TI-68k link container buffer into typed entries.
 *
 * Never throws on malformed inputs; container-level failures return an
 * `ErrorResult`, while per-entry decode failures degrade to `kind: "raw"`
 * with an attached `error` detail.
 *
 * @param {Uint8Array} bytes - Raw link container bytes.
 * @returns {UnpackArchiveResult | ErrorResult} Unpacked archive or error.
 */
export function unpackArchive(bytes) {
  const parsed = parseLinkFile(bytes);
  if (!parsed.ok) {
    return parsed;
  }

  return {
    ok: true,
    magic: parsed.magic,
    defaultFolder: parsed.defaultFolder,
    comment: parsed.comment,
    entries: parsed.entries.map(decodeEntry),
  };
}
