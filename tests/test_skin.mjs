/**
 * Unit and property-based tests for the TiEmu v2.00 `.skn` parser.
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import fc from "fast-check";
import {
  MAX_SKIN_BYTES,
  MAX_SKIN_DIMENSION,
  MAX_SKIN_PIXELS,
  TI89_SKIN_KEYMAP,
  findSkinKeyAt,
  parseSkin,
} from "../src/files/skin.js";

/**
 * Build a minimal valid JPEG payload with an SOF0 marker for `(width, height)`.
 *
 * @param {number} width
 * @param {number} height
 * @param {number} [sofMarker=0xc0]
 * @returns {Uint8Array}
 */
function buildMinimalJpeg(width, height, sofMarker = 0xc0) {
  return new Uint8Array([
    0xff,
    0xd8, // SOI
    0xff,
    0xe0, // APP0
    0x00,
    0x04,
    0x00,
    0x00,
    0xff,
    0xd0, // RST0 standalone marker
    0xff,
    0xff, // Padding 0xFF before SOF
    sofMarker,
    0x00,
    0x0b, // Segment length (11 bytes)
    0x08, // Precision
    (height >> 8) & 0xff,
    height & 0xff,
    (width >> 8) & 0xff,
    width & 0xff,
    0x03, // Components
    0x01,
    0x11,
    0x00,
    0xff,
    0xd9, // EOI
  ]);
}

/**
 * Build a valid TiEmu v2.00 `.skn` binary buffer for testing.
 *
 * @param {object} [options]
 * @param {string} [options.magic="TiEmu v2.00"]
 * @param {boolean} [options.littleEndian=true]
 * @param {number} [options.endianFlag]
 * @param {string} [options.name="Test TI-89"]
 * @param {string} [options.author="Tester"]
 * @param {number} [options.colorType=0]
 * @param {number} [options.lcdWhite=0xcfe0cc]
 * @param {number} [options.lcdBlack=0x222e31]
 * @param {string} [options.calcType="TI-89TM"]
 * @param {[number, number, number, number]} [options.lcdRect]
 * @param {Array<[number, number, number, number]>} [options.keys]
 * @param {Uint8Array} [options.jpeg]
 * @param {number} [options.jpegOffsetOverride]
 * @returns {Uint8Array}
 */
function buildSyntheticSkin(options = {}) {
  const magic = options.magic ?? "TiEmu v2.00";
  const le = options.littleEndian ?? true;
  const endianFlag = options.endianFlag ?? (le ? 0xfeedbabe : 0xbebaedfe);
  const name = options.name ?? "Test TI-89";
  const author = options.author ?? "Tester";
  const colorType = options.colorType ?? 0;
  const lcdWhite = options.lcdWhite ?? 0xcfe0cc;
  const lcdBlack = options.lcdBlack ?? 0x222e31;
  const calcType = options.calcType ?? "TI-89TM";
  const lcdRect = options.lcdRect ?? [20, 30, 180, 130];
  const keys = options.keys ?? [
    [10, 140, 40, 160], // 0: F1
    [50, 140, 80, 160], // 1: F2
    [0, 0, 0, 0], // 2: empty rect
  ];
  const jpeg = options.jpeg ?? buildMinimalJpeg(300, 600);

  const enc = new TextEncoder();
  const nameBytes = enc.encode(name);
  const authorBytes = enc.encode(author);

  const headerSize =
    16 +
    4 +
    4 +
    4 +
    nameBytes.length +
    4 +
    authorBytes.length +
    12 +
    8 +
    16 +
    4 +
    keys.length * 16;

  const out = new Uint8Array(headerSize + jpeg.length);
  const dv = new DataView(out.buffer);

  out.set(enc.encode(magic).subarray(0, 16), 0);
  dv.setUint32(16, endianFlag, true);
  dv.setUint32(20, options.jpegOffsetOverride ?? headerSize, le);

  let off = 24;
  dv.setUint32(off, nameBytes.length, le);
  off += 4;
  out.set(nameBytes, off);
  off += nameBytes.length;

  dv.setUint32(off, authorBytes.length, le);
  off += 4;
  out.set(authorBytes, off);
  off += authorBytes.length;

  dv.setUint32(off, colorType, le);
  off += 4;
  dv.setUint32(off, lcdWhite, le);
  off += 4;
  dv.setUint32(off, lcdBlack, le);
  off += 4;

  out.set(enc.encode(calcType).subarray(0, 8), off);
  off += 8;

  for (const val of lcdRect) {
    dv.setUint32(off, val, le);
    off += 4;
  }

  dv.setUint32(off, keys.length, le);
  off += 4;

  for (const rect of keys) {
    for (const val of rect) {
      dv.setUint32(off, val, le);
      off += 4;
    }
  }

  out.set(jpeg, headerSize);
  return out;
}

describe("TiEmu .skn parser", () => {
  it("parses a valid little-endian TiEmu v2.00 skin with JPEG dimensions", () => {
    const raw = buildSyntheticSkin();
    const res = parseSkin(raw);
    assert.equal(res.ok, true);
    if (!res.ok) return;

    assert.equal(res.name, "Test TI-89");
    assert.equal(res.author, "Tester");
    assert.equal(res.calcType, "TI-89TM");
    assert.equal(res.colorType, 0);
    assert.equal(res.lcdWhite, 0xcfe0cc);
    assert.equal(res.lcdBlack, 0x222e31);
    assert.equal(res.width, 300);
    assert.equal(res.height, 600);
    assert.deepEqual(res.lcdRect, {
      left: 20,
      top: 30,
      right: 180,
      bottom: 130,
    });
    assert.equal(res.keys.length, 3);
    assert.equal(res.keys[0].keycode, TI89_SKIN_KEYMAP[0]);
    assert.equal(res.keys[1].keycode, TI89_SKIN_KEYMAP[1]);
    assert.equal(res.jpegBytes[0], 0xff);
    assert.equal(res.jpegBytes[1], 0xd8);
  });

  it("parses big-endian skins and legacy 0x00000001 / 0x01000000 endian flags", () => {
    const be = parseSkin(
      buildSyntheticSkin({
        littleEndian: false,
        jpeg: buildMinimalJpeg(400, 800, 0xc2),
      }),
    );
    assert.equal(be.ok, true);
    if (be.ok) {
      assert.equal(be.width, 400);
      assert.equal(be.height, 800);
    }

    const leFlag1 = parseSkin(
      buildSyntheticSkin({ littleEndian: true, endianFlag: 0x00000001 }),
    );
    assert.equal(leFlag1.ok, true);

    const beFlag1 = parseSkin(
      buildSyntheticSkin({ littleEndian: false, endianFlag: 0x01000000 }),
    );
    assert.equal(beFlag1.ok, true);
  });

  it("maps pointer coordinates via findSkinKeyAt and ignores unmapped/empty keys", () => {
    const keys = [];
    for (let i = 0; i < 55; i += 1) {
      keys.push([0, 0, 0, 0]);
    }
    keys[0] = [10, 140, 40, 160]; // F1
    keys[6] = [45, 140, 75, 160]; // Shift (unmapped null)
    keys[49] = [200, 500, 260, 560]; // ENTER
    keys[52] = [100, 500, 150, 560]; // Out-of-keymap index (unmapped null)

    const res = parseSkin(buildSyntheticSkin({ keys }));
    assert.equal(res.ok, true);
    if (!res.ok) return;

    assert.equal(findSkinKeyAt(res, 25, 150)?.keycode, TI89_SKIN_KEYMAP[0]);
    assert.equal(findSkinKeyAt(res, 230, 530)?.keycode, TI89_SKIN_KEYMAP[49]);
    assert.equal(findSkinKeyAt(res, 50, 150), null);
    assert.equal(findSkinKeyAt(res, 120, 530), null);
    assert.equal(findSkinKeyAt(res, 5, 5), null);
    assert.equal(findSkinKeyAt(res, Number.NaN, 150), null);
    assert.equal(findSkinKeyAt(res, 25, Number.POSITIVE_INFINITY), null);
  });

  it("rejects non-Uint8Array, oversized, truncated, and bad-header inputs", () => {
    const notBytes = parseSkin(/** @type {any} */ ("not-bytes"));
    assert.equal(notBytes.ok, false);

    const oversized = parseSkin(new Uint8Array(MAX_SKIN_BYTES + 1));
    assert.equal(oversized.ok, false);
    if (!oversized.ok) assert.equal(oversized.error.code, "SKIN_TOO_LARGE");

    const tiny = parseSkin(new Uint8Array(10));
    assert.equal(tiny.ok, false);
    if (!tiny.ok) assert.equal(tiny.error.code, "SKIN_TRUNCATED");

    const badMagic = parseSkin(buildSyntheticSkin({ magic: "VTI v2.5" }));
    assert.equal(badMagic.ok, false);
    if (!badMagic.ok) assert.equal(badMagic.error.code, "SKIN_UNSUPPORTED");

    const badEndian = parseSkin(buildSyntheticSkin({ endianFlag: 0xdeadbeef }));
    assert.equal(badEndian.ok, false);
    if (!badEndian.ok) assert.equal(badEndian.error.code, "SKIN_INVALID");
  });

  it("rejects truncated strings, colors, calcType, rects, keys, and bad offsets", () => {
    const valid = buildSyntheticSkin();
    // Truncate at every structural boundary inside the header
    for (const cut of [25, 30, 40, 48, 56, 65, 80, 95, 110]) {
      const res = parseSkin(valid.subarray(0, cut));
      assert.equal(res.ok, false, `Expected failure at truncation ${cut}`);
    }

    // Excessive key count (> 256)
    const manyKeys = new Array(257).fill([0, 0, 0, 0]);
    const tooMany = parseSkin(buildSyntheticSkin({ keys: manyKeys }));
    assert.equal(tooMany.ok, false);
    if (!tooMany.ok) assert.equal(tooMany.error.code, "SKIN_INVALID");

    // Invalid LCD rect (zero width / inverted)
    const badLcd = parseSkin(
      buildSyntheticSkin({ lcdRect: [100, 50, 100, 90] }),
    );
    assert.equal(badLcd.ok, false);

    // LCD rect outside JPEG dimensions
    const oobLcd = parseSkin(
      buildSyntheticSkin({ lcdRect: [20, 30, 350, 130] }),
    );
    assert.equal(oobLcd.ok, false);

    // jpegOffset before header end or beyond buffer
    const earlyOffset = parseSkin(
      buildSyntheticSkin({ jpegOffsetOverride: 10 }),
    );
    assert.equal(earlyOffset.ok, false);

    const lateOffset = parseSkin(
      buildSyntheticSkin({ jpegOffsetOverride: valid.length + 10 }),
    );
    assert.equal(lateOffset.ok, false);
  });

  it("rejects malformed JPEG payloads (missing SOI, truncated segments, no SOF, zero dims)", () => {
    const badSoi = parseSkin(
      buildSyntheticSkin({ jpeg: new Uint8Array([0x00, 0x00, 0x00, 0x00]) }),
    );
    assert.equal(badSoi.ok, false);

    const noSof = parseSkin(
      buildSyntheticSkin({ jpeg: new Uint8Array([0xff, 0xd8, 0xff, 0xd9]) }),
    );
    assert.equal(noSof.ok, false);

    const sosBeforeSof = parseSkin(
      buildSyntheticSkin({
        jpeg: new Uint8Array([0xff, 0xd8, 0xff, 0xda, 0x00]),
      }),
    );
    assert.equal(sosBeforeSof.ok, false);

    const badSegLen = parseSkin(
      buildSyntheticSkin({
        jpeg: new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x01, 0x00]),
      }),
    );
    assert.equal(badSegLen.ok, false);

    const truncSeg = parseSkin(
      buildSyntheticSkin({
        jpeg: new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x20, 0x00]),
      }),
    );
    assert.equal(truncSeg.ok, false);

    const zeroDims = parseSkin(
      buildSyntheticSkin({ jpeg: buildMinimalJpeg(0, 600) }),
    );
    assert.equal(zeroDims.ok, false);

    const nonMarkerNoise = parseSkin(
      buildSyntheticSkin({
        jpeg: new Uint8Array([0xff, 0xd8, 0x12, 0x34, 0xff, 0xff]),
      }),
    );
    assert.equal(nonMarkerNoise.ok, false);

    const truncSof = parseSkin(
      buildSyntheticSkin({
        jpeg: new Uint8Array([0xff, 0xd8, 0xff, 0xc0, 0x00, 0x04, 0x08, 0x01]),
      }),
    );
    assert.equal(truncSof.ok, false);

    const truncMarkerLen = parseSkin(
      buildSyntheticSkin({
        jpeg: new Uint8Array([0xff, 0xd8, 0xff, 0xe1, 0x00]),
      }),
    );
    assert.equal(truncMarkerLen.ok, false);

    const eofAfterApp0 = parseSkin(
      buildSyntheticSkin({
        jpeg: new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x02]),
      }),
    );
    assert.equal(eofAfterApp0.ok, false);
  });

  it("rejects crafted JPEG payloads with dimensions exceeding MAX_SKIN_DIMENSION / MAX_SKIN_PIXELS", () => {
    assert.equal(MAX_SKIN_DIMENSION, 4096);
    assert.equal(MAX_SKIN_PIXELS, 4096 * 4096);

    const bomb = parseSkin(
      buildSyntheticSkin({ jpeg: buildMinimalJpeg(16384, 16384) }),
    );
    assert.equal(bomb.ok, false);
    if (!bomb.ok) {
      assert.equal(bomb.error.code, "SKIN_INVALID_JPEG");
      assert.match(bomb.error.message, /16384x16384/);
    }

    const wide = parseSkin(
      buildSyntheticSkin({ jpeg: buildMinimalJpeg(5000, 200) }),
    );
    assert.equal(wide.ok, false);
    if (!wide.ok) assert.equal(wide.error.code, "SKIN_INVALID_JPEG");

    const tall = parseSkin(
      buildSyntheticSkin({ jpeg: buildMinimalJpeg(200, 5000) }),
    );
    assert.equal(tall.ok, false);
    if (!tall.ok) assert.equal(tall.error.code, "SKIN_INVALID_JPEG");
  });

  it("never throws on arbitrary random byte inputs (fast-check fuzz)", () => {
    fc.assert(
      fc.property(fc.uint8Array({ minLength: 0, maxLength: 512 }), (bytes) => {
        const res = parseSkin(bytes);
        assert.equal(typeof res.ok, "boolean");
      }),
      { numRuns: 200 },
    );
  });
});
