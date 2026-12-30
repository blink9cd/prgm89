/**
 * Unit and property-based tests for the TI-68k link container parser.
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import fc from "fast-check";
import {
  LINK_TYPE,
  MAX_ENTRIES,
  MAX_FILE_BYTES,
  parseLinkFile,
} from "../src/files/container.js";

/**
 * Write a null-padded ASCII string into a byte array.
 *
 * @param {Uint8Array} target - Destination buffer.
 * @param {number} offset - Start byte offset.
 * @param {number} length - Fixed field length in bytes.
 * @param {string} value - ASCII text to encode.
 */
function writeAscii(target, offset, length, value) {
  for (let i = 0; i < length; i += 1) {
    target[offset + i] = i < value.length ? value.charCodeAt(i) & 0x7f : 0;
  }
}

/**
 * Write an unsigned 16-bit little-endian integer.
 *
 * @param {Uint8Array} target - Destination buffer.
 * @param {number} offset - Start byte offset.
 * @param {number} value - Value to write.
 */
function writeUint16LE(target, offset, value) {
  target[offset] = value & 0xff;
  target[offset + 1] = (value >>> 8) & 0xff;
}

/**
 * Write an unsigned 32-bit little-endian integer.
 *
 * @param {Uint8Array} target - Destination buffer.
 * @param {number} offset - Start byte offset.
 * @param {number} value - Value to write.
 */
function writeUint32LE(target, offset, value) {
  target[offset] = value & 0xff;
  target[offset + 1] = (value >>> 8) & 0xff;
  target[offset + 2] = (value >>> 16) & 0xff;
  target[offset + 3] = (value >>> 24) & 0xff;
}

/**
 * Assert that a parser result is an error with the expected code.
 *
 * @param {ReturnType<typeof parseLinkFile>} result - Parser return value.
 * @param {string} expectedCode - Expected structured error code.
 */
function assertError(result, expectedCode) {
  assert.equal(result.ok, false);
  if (!result.ok) {
    assert.equal(result.error.code, expectedCode);
  }
}

/**
 * Build a valid TI-68k link file byte buffer from declarative descriptors.
 *
 * @param {object} [options] - Link file fields.
 * @param {string} [options.magic] - 8-byte header magic.
 * @param {string} [options.defaultFolder] - Default folder name.
 * @param {string} [options.comment] - Header comment string.
 * @param {Array<{
 *   name: string,
 *   typeId: number,
 *   attributes?: number,
 *   varCount?: number,
 *   payload?: Uint8Array,
 *   leadIn?: Uint8Array,
 * }>} [options.entries] - Entry descriptors in table order.
 * @returns {Uint8Array} Serialized TI-68k link file.
 */
function buildLinkFile(options = {}) {
  const magic = options.magic ?? "**TI89**";
  const defaultFolder = options.defaultFolder ?? "main";
  const comment = options.comment ?? "Test link file";
  const entries = options.entries ?? [
    {
      name: "hello",
      typeId: LINK_TYPE.PRGM,
      attributes: 0,
      payload: new Uint8Array([0x01, 0x02, 0x03]),
    },
  ];

  const headerSize = 60;
  const entrySize = 16;
  const tableEnd = headerSize + entries.length * entrySize;
  const dataRegionStart = tableEnd + 6;

  let dataBytesLength = 0;
  for (const entry of entries) {
    if (entry.typeId !== LINK_TYPE.FOLDER) {
      const leadIn = entry.leadIn ?? new Uint8Array([0, 0, 0, 0]);
      const payload = entry.payload ?? new Uint8Array(0);
      dataBytesLength += leadIn.length + payload.length + 2;
    }
  }

  const totalSize = dataRegionStart + dataBytesLength;
  const bytes = new Uint8Array(totalSize);

  writeAscii(bytes, 0, 8, magic);
  bytes[8] = 0x01;
  bytes[9] = 0x00;
  writeAscii(bytes, 10, 8, defaultFolder);
  writeAscii(bytes, 18, 40, comment);
  writeUint16LE(bytes, 58, entries.length);

  let cursor = dataRegionStart;
  for (let i = 0; i < entries.length; i += 1) {
    const entry = entries[i];
    const rowOffset = headerSize + i * entrySize;
    if (entry.typeId === LINK_TYPE.FOLDER) {
      writeUint32LE(bytes, rowOffset, 0);
      writeAscii(bytes, rowOffset + 4, 8, entry.name);
      bytes[rowOffset + 12] = entry.typeId;
      bytes[rowOffset + 13] = entry.attributes ?? 0;
      writeUint16LE(bytes, rowOffset + 14, entry.varCount ?? 0);
    } else {
      const leadIn = entry.leadIn ?? new Uint8Array([0, 0, 0, 0]);
      const payload = entry.payload ?? new Uint8Array(0);
      writeUint32LE(bytes, rowOffset, cursor);
      writeAscii(bytes, rowOffset + 4, 8, entry.name);
      bytes[rowOffset + 12] = entry.typeId;
      bytes[rowOffset + 13] = entry.attributes ?? 0;
      writeUint16LE(bytes, rowOffset + 14, 0);

      bytes.set(leadIn, cursor);
      bytes.set(payload, cursor + leadIn.length);
      const checksumOffset = cursor + leadIn.length + payload.length;
      let checksum = 0;
      for (let j = cursor; j < checksumOffset; j += 1) {
        checksum = (checksum + bytes[j]) & 0xffff;
      }
      writeUint16LE(bytes, checksumOffset, checksum);
      cursor = checksumOffset + 2;
    }
  }

  writeUint32LE(bytes, tableEnd, totalSize);
  bytes[tableEnd + 4] = 0xa5;
  bytes[tableEnd + 5] = 0x5a;

  return bytes;
}

describe("parseLinkFile constants", () => {
  it("exports expected limits and frozen LINK_TYPE map", () => {
    assert.equal(MAX_FILE_BYTES, 512 * 1024);
    assert.equal(MAX_ENTRIES, 512);
    assert.equal(Object.isFrozen(LINK_TYPE), true);
    assert.deepEqual(LINK_TYPE, {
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
  });
});

describe("parseLinkFile valid inputs", () => {
  it("parses a multi-entry .89g group with folder switching", () => {
    const file = buildLinkFile({
      magic: "**TI89**",
      defaultFolder: "main",
      comment: "Multi-folder archive",
      entries: [
        { name: "folderA", typeId: LINK_TYPE.FOLDER, varCount: 2 },
        {
          name: "prog1",
          typeId: LINK_TYPE.PRGM,
          attributes: 1,
          payload: new Uint8Array([0x10, 0x20, 0x30]),
        },
        {
          name: "pic1",
          typeId: LINK_TYPE.PIC,
          attributes: 2,
          payload: new Uint8Array([0xaa, 0xbb]),
        },
        { name: "folderB", typeId: LINK_TYPE.FOLDER, varCount: 1 },
        {
          name: "msg",
          typeId: LINK_TYPE.STR,
          attributes: 0,
          payload: new Uint8Array([0x41, 0x42, 0x43, 0x44]),
        },
        { name: "", typeId: LINK_TYPE.FOLDER, varCount: 1 },
        {
          name: "fallback",
          typeId: LINK_TYPE.EXPR,
          attributes: 0,
          payload: new Uint8Array([0x7f]),
        },
      ],
    });

    const result = parseLinkFile(file);
    assert.equal(result.ok, true);
    if (!result.ok) {
      return;
    }

    assert.equal(result.magic, "**TI89**");
    assert.equal(result.defaultFolder, "main");
    assert.equal(result.comment, "Multi-folder archive");
    assert.deepEqual(result.entries, [
      {
        folder: "folderA",
        name: "prog1",
        typeId: LINK_TYPE.PRGM,
        attributes: 1,
        data: new Uint8Array([0x10, 0x20, 0x30]),
      },
      {
        folder: "folderA",
        name: "pic1",
        typeId: LINK_TYPE.PIC,
        attributes: 2,
        data: new Uint8Array([0xaa, 0xbb]),
      },
      {
        folder: "folderB",
        name: "msg",
        typeId: LINK_TYPE.STR,
        attributes: 0,
        data: new Uint8Array([0x41, 0x42, 0x43, 0x44]),
      },
      {
        folder: "main",
        name: "fallback",
        typeId: LINK_TYPE.EXPR,
        attributes: 0,
        data: new Uint8Array([0x7f]),
      },
    ]);
  });

  it("parses a single-entry .89p using defaultFolder and main fallback", () => {
    const withFolder = parseLinkFile(
      buildLinkFile({
        defaultFolder: "games",
        comment: "Single program",
        entries: [
          {
            name: "pong",
            typeId: LINK_TYPE.PRGM,
            payload: new Uint8Array([0x05, 0x06]),
          },
        ],
      }),
    );
    assert.equal(withFolder.ok, true);
    if (withFolder.ok) {
      assert.equal(withFolder.defaultFolder, "games");
      assert.equal(withFolder.entries[0].folder, "games");
      assert.equal(withFolder.entries[0].name, "pong");
      assert.deepEqual(
        withFolder.entries[0].data,
        new Uint8Array([0x05, 0x06]),
      );
    }

    const emptyDefault = parseLinkFile(
      buildLinkFile({
        defaultFolder: "",
        comment: "",
        entries: [
          {
            name: "calc",
            typeId: LINK_TYPE.FUNC,
            payload: new Uint8Array([0x99]),
          },
        ],
      }),
    );
    assert.equal(emptyDefault.ok, true);
    if (emptyDefault.ok) {
      assert.equal(emptyDefault.defaultFolder, "");
      assert.equal(emptyDefault.entries[0].folder, "main");
    }
  });

  it("accepts **TI92P* magic", () => {
    const result = parseLinkFile(
      buildLinkFile({
        magic: "**TI92P*",
        defaultFolder: "ti92",
        entries: [
          {
            name: "demo",
            typeId: LINK_TYPE.PRGM,
            payload: new Uint8Array([0x01]),
          },
        ],
      }),
    );
    assert.equal(result.ok, true);
    if (result.ok) {
      assert.equal(result.magic, "**TI92P*");
      assert.equal(result.entries[0].folder, "ti92");
    }
  });
});

describe("parseLinkFile error handling", () => {
  it("rejects non-Uint8Array, oversized, and truncated inputs", () => {
    for (const input of [null, undefined, "abc", [1, 2], new ArrayBuffer(90)]) {
      assertError(parseLinkFile(/** @type {any} */ (input)), "INVALID_INPUT");
    }
    assertError(
      parseLinkFile(new Uint8Array(MAX_FILE_BYTES + 1)),
      "FILE_TOO_LARGE",
    );
    for (const length of [0, 10, 85]) {
      assertError(parseLinkFile(new Uint8Array(length)), "TRUNCATED_FILE");
    }
  });

  it("rejects bad header magic, signature, and entryCount", () => {
    assertError(
      parseLinkFile(buildLinkFile({ magic: "**TI83**" })),
      "INVALID_MAGIC",
    );

    const badSig1 = buildLinkFile();
    badSig1[8] = 0x02;
    assertError(parseLinkFile(badSig1), "INVALID_SIGNATURE");

    const badSig2 = buildLinkFile();
    badSig2[9] = 0x01;
    assertError(parseLinkFile(badSig2), "INVALID_SIGNATURE");

    const zeroEntries = buildLinkFile();
    writeUint16LE(zeroEntries, 58, 0);
    assertError(parseLinkFile(zeroEntries), "INVALID_ENTRY_COUNT");

    const tooManyEntries = buildLinkFile();
    writeUint16LE(tooManyEntries, 58, MAX_ENTRIES + 1);
    assertError(parseLinkFile(tooManyEntries), "INVALID_ENTRY_COUNT");
  });

  it("rejects truncated table, bad fileSize, and bad 0xA5 0x5A marker", () => {
    const truncatedTable = buildLinkFile();
    writeUint16LE(truncatedTable, 58, 10);
    assertError(parseLinkFile(truncatedTable), "TRUNCATED_FILE");

    const tableEnd = 60 + 16;
    const badSize = buildLinkFile();
    writeUint32LE(badSize, tableEnd, badSize.length + 4);
    assertError(parseLinkFile(badSize), "FILE_SIZE_MISMATCH");

    const badMarker1 = buildLinkFile();
    badMarker1[tableEnd + 4] = 0x00;
    assertError(parseLinkFile(badMarker1), "INVALID_MARKER");

    const badMarker2 = buildLinkFile();
    badMarker2[tableEnd + 5] = 0x00;
    assertError(parseLinkFile(badMarker2), "INVALID_MARKER");
  });

  it("rejects folder-only files, invalid offsets, short blocks, and bad checksum", () => {
    const folderOnly = buildLinkFile({
      entries: [
        { name: "onlyfld", typeId: LINK_TYPE.FOLDER, varCount: 0 },
        { name: "other", typeId: LINK_TYPE.FOLDER, varCount: 0 },
      ],
    });
    assertError(parseLinkFile(folderOnly), "NO_VARIABLE_ENTRIES");

    const tooEarly = buildLinkFile();
    writeUint32LE(tooEarly, 60, 10);
    assertError(parseLinkFile(tooEarly), "INVALID_DATA_OFFSET");

    const tooLate = buildLinkFile();
    writeUint32LE(tooLate, 60, tooLate.length);
    assertError(parseLinkFile(tooLate), "INVALID_DATA_OFFSET");

    const nonMonotonic = buildLinkFile({
      entries: [
        {
          name: "var1",
          typeId: LINK_TYPE.STR,
          payload: new Uint8Array([1, 2]),
        },
        {
          name: "var2",
          typeId: LINK_TYPE.STR,
          payload: new Uint8Array([3, 4]),
        },
      ],
    });
    writeUint32LE(nonMonotonic, 60 + 16, 60 + 2 * 16 + 6);
    assertError(parseLinkFile(nonMonotonic), "INVALID_DATA_OFFSET");

    const shortBlock = buildLinkFile({
      entries: [
        {
          name: "tiny",
          typeId: LINK_TYPE.STR,
          leadIn: new Uint8Array([0, 0]),
          payload: new Uint8Array(0),
        },
        {
          name: "next",
          typeId: LINK_TYPE.STR,
          payload: new Uint8Array([0x11, 0x22]),
        },
      ],
    });
    assertError(parseLinkFile(shortBlock), "TRUNCATED_VARIABLE_BLOCK");

    const badChecksum = buildLinkFile();
    badChecksum[badChecksum.length - 1] ^= 0xff;
    assertError(parseLinkFile(badChecksum), "CHECKSUM_MISMATCH");
  });
});

describe("parseLinkFile fuzzing", () => {
  it("never throws on arbitrary byte arrays", () => {
    fc.assert(
      fc.property(fc.uint8Array({ maxLength: 512 }), (bytes) => {
        const result = parseLinkFile(bytes);
        assert.equal(typeof result.ok, "boolean");
      }),
      { numRuns: 300 },
    );
  });
});
