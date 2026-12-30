/**
 * Unit and property-based tests for `.89i` PIC sprite decoding and
 * TI-89 ASM/string variable decoders.
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import fc from "fast-check";
import { LINK_TYPE } from "../src/files/container.js";
import {
  MAX_PIC_HEIGHT,
  MAX_PIC_WIDTH,
  PIC_TAG,
  decodePic,
} from "../src/files/pic.js";
import {
  ASM_TAG,
  STR_TAG,
  decodeStringVar,
  isAsmProgram,
} from "../src/files/data.js";

/**
 * Build a valid `.89i` PIC variable payload buffer.
 *
 * @param {number} width - Sprite width in pixels.
 * @param {number} height - Sprite height in pixels.
 * @param {number[]} bitmap - Packed MSB-first bitmap rows.
 * @returns {Uint8Array} Serialized PIC variable payload.
 */
function buildPicPayload(width, height, bitmap) {
  const bodySize = 4 + bitmap.length + 1;
  const bytes = new Uint8Array(2 + bodySize);
  bytes[0] = (bodySize >>> 8) & 0xff;
  bytes[1] = bodySize & 0xff;
  bytes[2] = (height >>> 8) & 0xff;
  bytes[3] = height & 0xff;
  bytes[4] = (width >>> 8) & 0xff;
  bytes[5] = width & 0xff;
  bytes.set(bitmap, 6);
  bytes[bytes.length - 1] = PIC_TAG;
  return bytes;
}

/**
 * Build a valid `.89s` string variable payload buffer.
 *
 * @param {number[]} charBytes - Raw single-byte character codes.
 * @returns {Uint8Array} Serialized string variable payload.
 */
function buildStringPayload(charBytes) {
  const bodySize = 1 + charBytes.length + 1 + 1;
  const bytes = new Uint8Array(2 + bodySize);
  bytes[0] = (bodySize >>> 8) & 0xff;
  bytes[1] = bodySize & 0xff;
  bytes[2] = 0x00;
  bytes.set(charBytes, 3);
  bytes[bytes.length - 2] = 0x00;
  bytes[bytes.length - 1] = STR_TAG;
  return bytes;
}

/**
 * Assert that a decoder result is an error with the expected code.
 *
 * @param {{ ok: boolean, error?: { code: string, message: string } }} result - Decoder return value.
 * @param {string} expectedCode - Expected structured error code.
 */
function assertError(result, expectedCode) {
  assert.equal(result.ok, false);
  assert.ok(result.error);
  assert.equal(result.error.code, expectedCode);
}

describe("pic and data constants", () => {
  it("exports expected PIC, ASM, and STR constants", () => {
    assert.equal(MAX_PIC_WIDTH, 240);
    assert.equal(MAX_PIC_HEIGHT, 128);
    assert.equal(PIC_TAG, 0xdf);
    assert.equal(ASM_TAG, 0xf3);
    assert.equal(STR_TAG, 0x2d);
  });
});

describe("decodePic valid inputs", () => {
  it("decodes an 8x2 byte-aligned sprite MSB-first", () => {
    // Row 0: 0b10100101 = 0xA5, Row 1: 0b01101000 = 0x68
    const payload = buildPicPayload(8, 2, [0xa5, 0x68]);
    const result = decodePic(payload);
    assert.equal(result.ok, true);
    if (!result.ok) {
      return;
    }

    assert.equal(result.width, 8);
    assert.equal(result.height, 2);
    assert.deepEqual(
      Array.from(result.pixels),
      [1, 0, 1, 0, 0, 1, 0, 1, 0, 1, 1, 0, 1, 0, 0, 0],
    );
  });

  it("decodes a non-byte-aligned 5x3 sprite ignoring trailing row padding bits", () => {
    // Row 0: 0b11010_111 = 0xD7 -> [1, 1, 0, 1, 0]
    // Row 1: 0b00101_010 = 0x2A -> [0, 0, 1, 0, 1]
    // Row 2: 0b10001_101 = 0x8D -> [1, 0, 0, 0, 1]
    const payload = buildPicPayload(5, 3, [0xd7, 0x2a, 0x8d]);
    const result = decodePic(payload);
    assert.equal(result.ok, true);
    if (!result.ok) {
      return;
    }

    assert.equal(result.width, 5);
    assert.equal(result.height, 3);
    assert.deepEqual(
      Array.from(result.pixels),
      [1, 1, 0, 1, 0, 0, 0, 1, 0, 1, 1, 0, 0, 0, 1],
    );
  });

  it("decodes a multi-byte-row non-aligned 10x2 sprite", () => {
    // Row 0: 0xFF, 0x80 -> 8 ones + [1, 0]
    // Row 1: 0x00, 0x40 -> 8 zeros + [0, 1]
    const payload = buildPicPayload(10, 2, [0xff, 0x80, 0x00, 0x40]);
    const result = decodePic(payload);
    assert.equal(result.ok, true);
    if (!result.ok) {
      return;
    }

    assert.equal(result.width, 10);
    assert.equal(result.height, 2);
    assert.deepEqual(
      Array.from(result.pixels),
      [1, 1, 1, 1, 1, 1, 1, 1, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1],
    );
  });
});

describe("decodePic error handling", () => {
  it("rejects non-Uint8Array and truncated payloads", () => {
    for (const input of [
      null,
      undefined,
      "pic",
      [1, 2, 3],
      new ArrayBuffer(8),
    ]) {
      assertError(decodePic(/** @type {any} */ (input)), "INVALID_INPUT");
    }

    for (const length of [0, 1, 6]) {
      assertError(decodePic(new Uint8Array(length)), "TRUNCATED_PIC");
    }
  });

  it("rejects bodySize mismatch and invalid PIC tag", () => {
    const badSize = buildPicPayload(8, 1, [0xff]);
    badSize[1] += 1;
    assertError(decodePic(badSize), "PIC_SIZE_MISMATCH");

    const badTag = buildPicPayload(8, 1, [0xff]);
    badTag[badTag.length - 1] = 0x00;
    assertError(decodePic(badTag), "INVALID_PIC_TAG");
  });

  it("rejects out-of-range height and width dimensions", () => {
    assertError(
      decodePic(buildPicPayload(8, 0, [0x00])),
      "INVALID_PIC_DIMENSIONS",
    );
    assertError(
      decodePic(buildPicPayload(8, MAX_PIC_HEIGHT + 1, [0x00])),
      "INVALID_PIC_DIMENSIONS",
    );
    assertError(
      decodePic(buildPicPayload(0, 1, [0x00])),
      "INVALID_PIC_DIMENSIONS",
    );
    assertError(
      decodePic(buildPicPayload(MAX_PIC_WIDTH + 1, 1, [0x00])),
      "INVALID_PIC_DIMENSIONS",
    );
  });

  it("rejects bitmap length mismatch against width and height", () => {
    // 8x2 expects 2 bitmap bytes, but only 1 is supplied (with matching bodySize)
    const tooShortBitmap = buildPicPayload(8, 2, [0xaa]);
    assertError(decodePic(tooShortBitmap), "PIC_BITMAP_SIZE_MISMATCH");

    // 8x1 expects 1 bitmap byte, but 2 are supplied (with matching bodySize)
    const tooLongBitmap = buildPicPayload(8, 1, [0xaa, 0xbb]);
    assertError(decodePic(tooLongBitmap), "PIC_BITMAP_SIZE_MISMATCH");
  });
});

describe("isAsmProgram", () => {
  it("returns true for LINK_TYPE.ASM regardless of payload", () => {
    assert.equal(isAsmProgram(LINK_TYPE.ASM, new Uint8Array(0)), true);
    assert.equal(isAsmProgram(LINK_TYPE.ASM, /** @type {any} */ (null)), true);
  });

  it("returns true when payload ends with ASM_TAG for non-ASM typeId", () => {
    assert.equal(
      isAsmProgram(LINK_TYPE.PRGM, new Uint8Array([0x00, 0x02, ASM_TAG])),
      true,
    );
  });

  it("returns false for non-ASM typeId with non-Uint8Array, empty, or non-ASM tag payload", () => {
    assert.equal(
      isAsmProgram(LINK_TYPE.PRGM, /** @type {any} */ (undefined)),
      false,
    );
    assert.equal(isAsmProgram(LINK_TYPE.PRGM, new Uint8Array(0)), false);
    assert.equal(
      isAsmProgram(LINK_TYPE.PRGM, new Uint8Array([0x00, 0x02, 0xdc])),
      false,
    );
  });
});

describe("decodeStringVar valid inputs", () => {
  it("decodes empty, ASCII, and high-byte Latin-1 strings", () => {
    const emptyResult = decodeStringVar(buildStringPayload([]));
    assert.equal(emptyResult.ok, true);
    if (emptyResult.ok) {
      assert.equal(emptyResult.value, "");
    }

    const asciiResult = decodeStringVar(buildStringPayload([0x48, 0x69, 0x21]));
    assert.equal(asciiResult.ok, true);
    if (asciiResult.ok) {
      assert.equal(asciiResult.value, "Hi!");
    }

    const highByteResult = decodeStringVar(
      buildStringPayload([0x41, 0xe9, 0xff]),
    );
    assert.equal(highByteResult.ok, true);
    if (highByteResult.ok) {
      assert.equal(highByteResult.value, "A\u00e9\u00ff");
    }
  });
});

describe("decodeStringVar error handling", () => {
  it("rejects non-Uint8Array and truncated payloads", () => {
    for (const input of [null, undefined, "str", [0, 3, 0, 0, 0x2d]]) {
      assertError(decodeStringVar(/** @type {any} */ (input)), "INVALID_INPUT");
    }

    for (const length of [0, 1, 4]) {
      assertError(decodeStringVar(new Uint8Array(length)), "TRUNCATED_STRING");
    }
  });

  it("rejects bodySize mismatch, invalid tag, and missing NUL delimiters", () => {
    const badSize = buildStringPayload([0x41]);
    badSize[1] += 2;
    assertError(decodeStringVar(badSize), "STRING_SIZE_MISMATCH");

    const badTag = buildStringPayload([0x41]);
    badTag[badTag.length - 1] = 0x2e;
    assertError(decodeStringVar(badTag), "INVALID_STRING_TAG");

    const badLeadingNull = buildStringPayload([0x41]);
    badLeadingNull[2] = 0x01;
    assertError(decodeStringVar(badLeadingNull), "INVALID_STRING_DELIMITER");

    const badTrailingNull = buildStringPayload([0x41]);
    badTrailingNull[badTrailingNull.length - 2] = 0x01;
    assertError(decodeStringVar(badTrailingNull), "INVALID_STRING_DELIMITER");
  });
});

describe("pic and string fuzzing", () => {
  it("decodePic never throws on arbitrary byte arrays", () => {
    fc.assert(
      fc.property(fc.uint8Array({ maxLength: 512 }), (bytes) => {
        const result = decodePic(bytes);
        assert.equal(typeof result.ok, "boolean");
      }),
      { numRuns: 300 },
    );
  });

  it("decodeStringVar never throws on arbitrary byte arrays", () => {
    fc.assert(
      fc.property(fc.uint8Array({ maxLength: 512 }), (bytes) => {
        const result = decodeStringVar(bytes);
        assert.equal(typeof result.ok, "boolean");
      }),
      { numRuns: 300 },
    );
  });
});
