/**
 * TI-68k link container parser for `.89g`, `.89p`, `.89e`, `.89i`, `.89l`,
 * `.89m`, `.89s`, `.89f`, and `.89z` files.
 *
 * Parses the 60-byte header, 16-byte entry table with folder state tracking,
 * trailer size and `0xA5 0x5A` marker, variable payload slices, and per-variable
 * trailing 16-bit checksums without throwing on malformed input.
 */

import { createErrorResult } from "../backend.js";

/** Maximum accepted link file size in bytes (512 KiB). */
export const MAX_FILE_BYTES = 512 * 1024;

/** Maximum accepted number of entries in a link file entry table. */
export const MAX_ENTRIES = 512;

/** TI-68k link file variable and folder type identifiers. */
export const LINK_TYPE = Object.freeze({
  EXPR: 0x00,
  LIST: 0x04,
  MATRIX: 0x06,
  STR: 0x0c,
  PIC: 0x10,
  PRGM: 0x12,
  FUNC: 0x13,
  FOLDER: 0x1f,
  ASM: 0x21,
});

const HEADER_SIZE = 60;
const ENTRY_SIZE = 16;
const TRAILER_SIZE = 6;
const CHECKSUM_SIZE = 2;
const VARIABLE_LEAD_IN_SIZE = 4;
const MIN_VARIABLE_BLOCK_SIZE = VARIABLE_LEAD_IN_SIZE + CHECKSUM_SIZE;
const MIN_FILE_BYTES = 86;
const MAGIC_TI89 = "**TI89**";
const MAGIC_TI92P = "**TI92P*";
const DEFAULT_FOLDER_NAME = "main";

/**
 * @typedef {import("../backend.js").ErrorResult} ErrorResult
 */

/**
 * A parsed variable entry from a TI-68k link container.
 *
 * @typedef {object} LinkEntry
 * @property {string} folder - Folder name containing this variable.
 * @property {string} name - Variable name (up to 8 ASCII characters).
 * @property {number} typeId - TI-68k variable type byte.
 * @property {number} attributes - Variable attribute flags byte.
 * @property {Uint8Array} data - Variable payload bytes after the 4-byte lead-in.
 */

/**
 * Successful parse output for a TI-68k link container.
 *
 * @typedef {object} LinkFileResult
 * @property {true} ok - Discriminant indicating success.
 * @property {string} magic - Recognized 8-byte header magic string.
 * @property {string} defaultFolder - Header default folder field.
 * @property {string} comment - Header comment string.
 * @property {LinkEntry[]} entries - Extracted variable entries in table order.
 */

/**
 * Parsed header metadata.
 *
 * @typedef {object} ParsedHeader
 * @property {true} ok - Discriminant indicating success.
 * @property {string} magic - Header magic string.
 * @property {string} defaultFolder - Default folder name from bytes 10..17.
 * @property {string} comment - Comment string from bytes 18..57.
 * @property {number} entryCount - Number of entries declared in the entry table.
 */

/**
 * Intermediate variable descriptor prior to payload slicing.
 *
 * @typedef {object} RawVariableDescriptor
 * @property {string} folder - Active folder name for this variable.
 * @property {string} name - Variable name.
 * @property {number} typeId - TI-68k variable type byte.
 * @property {number} attributes - Variable attribute flags byte.
 * @property {number} dataOffset - Absolute byte offset to the variable block.
 */

/**
 * Read an unsigned 16-bit little-endian integer.
 *
 * @param {Uint8Array} bytes - Source buffer.
 * @param {number} offset - Start byte offset.
 * @returns {number} Decoded uint16 value.
 */
function readUint16LE(bytes, offset) {
  return bytes[offset] | (bytes[offset + 1] << 8);
}

/**
 * Read an unsigned 32-bit little-endian integer.
 *
 * @param {Uint8Array} bytes - Source buffer.
 * @param {number} offset - Start byte offset.
 * @returns {number} Decoded uint32 value.
 */
function readUint32LE(bytes, offset) {
  return (
    (bytes[offset] |
      (bytes[offset + 1] << 8) |
      (bytes[offset + 2] << 16) |
      (bytes[offset + 3] << 24)) >>>
    0
  );
}

/**
 * Decode a null-padded ASCII field up to the first NUL byte.
 *
 * @param {Uint8Array} bytes - Source buffer.
 * @param {number} start - Start byte offset.
 * @param {number} length - Maximum field length in bytes.
 * @returns {string} Decoded ASCII string.
 */
function readAscii(bytes, start, length) {
  let result = "";
  const end = start + length;
  for (let i = start; i < end; i += 1) {
    const code = bytes[i];
    if (code === 0) {
      break;
    }
    result += String.fromCharCode(code);
  }
  return result;
}

/**
 * Compute the 16-bit additive checksum over a byte range `[start, end)`.
 *
 * @param {Uint8Array} bytes - Source buffer.
 * @param {number} start - Inclusive start offset.
 * @param {number} end - Exclusive end offset.
 * @returns {number} Lower 16 bits of the byte sum.
 */
function computeChecksum(bytes, start, end) {
  let sum = 0;
  for (let i = start; i < end; i += 1) {
    sum = (sum + bytes[i]) & 0xffff;
  }
  return sum;
}

/**
 * Parse and validate the 60-byte TI-68k link container header.
 *
 * @param {Uint8Array} bytes - Full link file buffer.
 * @returns {ParsedHeader | ErrorResult} Parsed header or structured error.
 */
function parseHeader(bytes) {
  const magic = readAscii(bytes, 0, 8);
  if (magic !== MAGIC_TI89 && magic !== MAGIC_TI92P) {
    return createErrorResult(
      "INVALID_MAGIC",
      `Unsupported TI-68k header magic: "${magic}"`,
    );
  }

  if (bytes[8] !== 0x01 || bytes[9] !== 0x00) {
    return createErrorResult(
      "INVALID_SIGNATURE",
      "Invalid TI-68k link header signature bytes",
    );
  }

  const defaultFolder = readAscii(bytes, 10, 8);
  const comment = readAscii(bytes, 18, 40);
  const entryCount = readUint16LE(bytes, 58);
  if (entryCount < 1 || entryCount > MAX_ENTRIES) {
    return createErrorResult(
      "INVALID_ENTRY_COUNT",
      `Entry count ${entryCount} out of allowed range [1, ${MAX_ENTRIES}]`,
    );
  }

  return {
    ok: true,
    magic,
    defaultFolder,
    comment,
    entryCount,
  };
}

/**
 * Parse the 16-byte entry table records and track folder transitions.
 *
 * @param {Uint8Array} bytes - Full link file buffer.
 * @param {number} entryCount - Number of entries in the table.
 * @param {string} defaultFolder - Default folder name from the header.
 * @returns {{ ok: true, descriptors: RawVariableDescriptor[] } | ErrorResult}
 *   Variable descriptors or structured error if no variables exist.
 */
function parseEntryTable(bytes, entryCount, defaultFolder) {
  let activeFolder = defaultFolder || DEFAULT_FOLDER_NAME;
  /** @type {RawVariableDescriptor[]} */
  const descriptors = [];

  for (let i = 0; i < entryCount; i += 1) {
    const offset = HEADER_SIZE + i * ENTRY_SIZE;
    const dataOffset = readUint32LE(bytes, offset);
    const name = readAscii(bytes, offset + 4, 8);
    const typeId = bytes[offset + 12];
    const attributes = bytes[offset + 13];

    if (typeId === LINK_TYPE.FOLDER) {
      activeFolder = name || DEFAULT_FOLDER_NAME;
    } else {
      descriptors.push({
        folder: activeFolder,
        name,
        typeId,
        attributes,
        dataOffset,
      });
    }
  }

  if (descriptors.length === 0) {
    return createErrorResult(
      "NO_VARIABLE_ENTRIES",
      "Link file contains no variable entries",
    );
  }

  return { ok: true, descriptors };
}

/**
 * Validate variable data offsets, verify per-variable checksums, and extract
 * payload slices.
 *
 * @param {Uint8Array} bytes - Full link file buffer.
 * @param {RawVariableDescriptor[]} descriptors - Variable descriptors in order.
 * @param {number} dataRegionStart - Earliest valid byte offset for variable data.
 * @returns {{ ok: true, entries: LinkEntry[] } | ErrorResult}
 *   Extracted link entries or structured error.
 */
function extractEntries(bytes, descriptors, dataRegionStart) {
  for (let i = 0; i < descriptors.length; i += 1) {
    const offset = descriptors[i].dataOffset;
    if (offset < dataRegionStart || offset >= bytes.length) {
      return createErrorResult(
        "INVALID_DATA_OFFSET",
        `Variable data offset ${offset} is outside [${dataRegionStart}, ${bytes.length})`,
      );
    }
    if (i > 0 && offset <= descriptors[i - 1].dataOffset) {
      return createErrorResult(
        "INVALID_DATA_OFFSET",
        `Variable data offset ${offset} is not strictly increasing`,
      );
    }
  }

  /** @type {LinkEntry[]} */
  const entries = [];
  for (let i = 0; i < descriptors.length; i += 1) {
    const descriptor = descriptors[i];
    const blockEnd =
      i + 1 < descriptors.length ? descriptors[i + 1].dataOffset : bytes.length;
    if (blockEnd - descriptor.dataOffset < MIN_VARIABLE_BLOCK_SIZE) {
      return createErrorResult(
        "TRUNCATED_VARIABLE_BLOCK",
        `Variable "${descriptor.name}" block is shorter than ${MIN_VARIABLE_BLOCK_SIZE} bytes`,
      );
    }

    const checksumOffset = blockEnd - CHECKSUM_SIZE;
    const computedChecksum = computeChecksum(
      bytes,
      descriptor.dataOffset,
      checksumOffset,
    );
    const expectedChecksum = readUint16LE(bytes, checksumOffset);
    if (computedChecksum !== expectedChecksum) {
      return createErrorResult(
        "CHECKSUM_MISMATCH",
        `Checksum mismatch for "${descriptor.name}": expected 0x${expectedChecksum.toString(16).padStart(4, "0")}, got 0x${computedChecksum.toString(16).padStart(4, "0")}`,
      );
    }

    entries.push({
      folder: descriptor.folder,
      name: descriptor.name,
      typeId: descriptor.typeId,
      attributes: descriptor.attributes,
      data: bytes.subarray(
        descriptor.dataOffset + VARIABLE_LEAD_IN_SIZE,
        checksumOffset,
      ),
    });
  }

  return { ok: true, entries };
}

/**
 * Parse a TI-68k link container binary buffer.
 *
 * Validates structure, bounds, folder mapping, variable block layout, and the
 * trailing 16-bit checksum. Never throws on malformed inputs.
 *
 * @param {Uint8Array} bytes - Raw link container bytes.
 * @returns {LinkFileResult | ErrorResult} Parsed link file or structured error.
 */
export function parseLinkFile(bytes) {
  if (!(bytes instanceof Uint8Array)) {
    return createErrorResult("INVALID_INPUT", "Expected a Uint8Array input");
  }

  if (bytes.length > MAX_FILE_BYTES) {
    return createErrorResult(
      "FILE_TOO_LARGE",
      `File size ${bytes.length} exceeds limit of ${MAX_FILE_BYTES} bytes`,
    );
  }

  if (bytes.length < MIN_FILE_BYTES) {
    return createErrorResult(
      "TRUNCATED_FILE",
      `File size ${bytes.length} is smaller than minimum ${MIN_FILE_BYTES} bytes`,
    );
  }

  const header = parseHeader(bytes);
  if (!header.ok) {
    return header;
  }

  const tableEnd = HEADER_SIZE + header.entryCount * ENTRY_SIZE;
  const dataRegionStart = tableEnd + TRAILER_SIZE;
  if (dataRegionStart > bytes.length) {
    return createErrorResult(
      "TRUNCATED_FILE",
      "File is truncated before the end of the entry table and trailer",
    );
  }

  const declaredSize = readUint32LE(bytes, tableEnd);
  if (declaredSize !== bytes.length) {
    return createErrorResult(
      "FILE_SIZE_MISMATCH",
      `Declared file size ${declaredSize} does not match actual size ${bytes.length}`,
    );
  }

  if (bytes[tableEnd + 4] !== 0xa5 || bytes[tableEnd + 5] !== 0x5a) {
    return createErrorResult(
      "INVALID_MARKER",
      "Missing required 0xA5 0x5A link container trailer marker",
    );
  }

  const tableResult = parseEntryTable(
    bytes,
    header.entryCount,
    header.defaultFolder,
  );
  if (!tableResult.ok) {
    return tableResult;
  }

  const entriesResult = extractEntries(
    bytes,
    tableResult.descriptors,
    dataRegionStart,
  );
  if (!entriesResult.ok) {
    return entriesResult;
  }

  return {
    ok: true,
    magic: header.magic,
    defaultFolder: header.defaultFolder,
    comment: header.comment,
    entries: entriesResult.entries,
  };
}
