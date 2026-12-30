/**
 * Unit and CLI integration tests for the unified TI-89 archive unpacker,
 * audit CLI, and synthetic hand-verification sample.
 */

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import {
  createErrorResult,
  unpackArchive as rootUnpackArchive,
} from "../src/index.js";
import {
  LINK_TYPE,
  decodePic,
  decodeStringVar,
  detokenizeProgram,
  isAsmProgram,
  parseLinkFile,
  unpackArchive,
} from "../src/files/index.js";
import { ASM_TAG, STR_TAG } from "../src/files/data.js";
import { PIC_TAG } from "../src/files/pic.js";
import { PRGM_TAG, TAG } from "../src/files/tokens.js";

const TESTS_DIR = path.dirname(fileURLToPath(import.meta.url));
const PROJECT_ROOT = path.resolve(TESTS_DIR, "..");
const AUDIT_CLI = path.join(PROJECT_ROOT, "tools", "audit_archive.mjs");
const SAMPLE_FILE = path.join(PROJECT_ROOT, "samples", "demo_hello.89p");

/** @param {Uint8Array} buf @param {number} off @param {number} len @param {string} str */
function writeAscii(buf, off, len, str) {
  for (let i = 0; i < len; i += 1) {
    buf[off + i] = i < str.length ? str.charCodeAt(i) & 0x7f : 0;
  }
}

/** @param {Uint8Array} buf @param {number} off @param {number} val */
function writeUint16LE(buf, off, val) {
  buf[off] = val & 0xff;
  buf[off + 1] = (val >>> 8) & 0xff;
}

/** @param {Uint8Array} buf @param {number} off @param {number} val */
function writeUint32LE(buf, off, val) {
  buf[off] = val & 0xff;
  buf[off + 1] = (val >>> 8) & 0xff;
  buf[off + 2] = (val >>> 16) & 0xff;
  buf[off + 3] = (val >>> 24) & 0xff;
}

/**
 * Build a valid TI-68k link container buffer from variable entry descriptors.
 *
 * @param {object} options
 * @param {string} [options.defaultFolder]
 * @param {string} [options.comment]
 * @param {Array<{ name: string, typeId: number, payload: Uint8Array }>} options.entries
 * @returns {Uint8Array}
 */
function buildLinkFile(options) {
  const defaultFolder = options.defaultFolder ?? "main";
  const comment = options.comment ?? "Test archive";
  const entries = options.entries;
  const tableEnd = 60 + entries.length * 16;
  const dataRegionStart = tableEnd + 6;
  const dataBytesLength = entries.reduce(
    (sum, e) => sum + 4 + e.payload.length + 2,
    0,
  );
  const totalSize = dataRegionStart + dataBytesLength;
  const bytes = new Uint8Array(totalSize);

  writeAscii(bytes, 0, 8, "**TI89**");
  bytes[8] = 0x01;
  writeAscii(bytes, 10, 8, defaultFolder);
  writeAscii(bytes, 18, 40, comment);
  writeUint16LE(bytes, 58, entries.length);

  let dataCursor = dataRegionStart;
  for (let i = 0; i < entries.length; i += 1) {
    const entry = entries[i];
    const tableOffset = 60 + i * 16;
    writeUint32LE(bytes, tableOffset, dataCursor);
    writeAscii(bytes, tableOffset + 4, 8, entry.name);
    bytes[tableOffset + 12] = entry.typeId;
    bytes.set(entry.payload, dataCursor + 4);
    const checksumOffset = dataCursor + 4 + entry.payload.length;
    let checksum = 0;
    for (let j = dataCursor; j < checksumOffset; j += 1) {
      checksum = (checksum + bytes[j]) & 0xffff;
    }
    writeUint16LE(bytes, checksumOffset, checksum);
    dataCursor = checksumOffset + 2;
  }

  writeUint32LE(bytes, tableEnd, totalSize);
  bytes[tableEnd + 4] = 0xa5;
  bytes[tableEnd + 5] = 0x5a;
  return bytes;
}

/** @param {number[]} bodyBytes @returns {Uint8Array} */
function buildProgramPayload(bodyBytes) {
  const size = bodyBytes.length + 1;
  return new Uint8Array([
    (size >>> 8) & 0xff,
    size & 0xff,
    ...bodyBytes,
    PRGM_TAG,
  ]);
}

/** @param {number} openSub @param {number} closeSub @param {number[]} inner @returns {Uint8Array} */
function buildBlockPayload(openSub, closeSub, inner) {
  return buildProgramPayload([
    TAG.BEGIN_SENTINEL,
    closeSub,
    TAG.EXT_INSTR,
    0x00,
    TAG.NEWLINE,
    ...inner,
    0x00,
    TAG.NEWLINE,
    openSub,
    TAG.EXT_INSTR,
    TAG.END,
    0x00,
    0x01,
    0x00,
  ]);
}

/** @param {number} width @param {number} height @param {number[]} bitmap @returns {Uint8Array} */
function buildPicPayload(width, height, bitmap) {
  const size = 4 + bitmap.length + 1;
  return new Uint8Array([
    (size >>> 8) & 0xff,
    size & 0xff,
    (height >>> 8) & 0xff,
    height & 0xff,
    (width >>> 8) & 0xff,
    width & 0xff,
    ...bitmap,
    PIC_TAG,
  ]);
}

/** @param {string} value @returns {Uint8Array} */
function buildStringPayload(value) {
  const chars = Array.from(value, (ch) => ch.charCodeAt(0) & 0xff);
  const size = chars.length + 3;
  return new Uint8Array([
    (size >>> 8) & 0xff,
    size & 0xff,
    0x00,
    ...chars,
    0x00,
    STR_TAG,
  ]);
}

/** @param {string[]} args */
function runAudit(args) {
  return spawnSync(process.execPath, [AUDIT_CLI, ...args], {
    encoding: "utf8",
  });
}

describe("prgm89-files public exports", () => {
  it("exports unified unpackArchive and underlying decoders", () => {
    assert.equal(typeof unpackArchive, "function");
    assert.equal(rootUnpackArchive, unpackArchive);
    assert.equal(typeof createErrorResult, "function");
    assert.equal(typeof parseLinkFile, "function");
    assert.equal(typeof decodePic, "function");
    assert.equal(typeof decodeStringVar, "function");
    assert.equal(typeof isAsmProgram, "function");
    assert.equal(typeof detokenizeProgram, "function");
    assert.equal(LINK_TYPE.PRGM, 0x12);
  });
});

describe("unpackArchive", () => {
  it("propagates container parse errors unchanged", () => {
    const res = unpackArchive(new Uint8Array([1, 2, 3]));
    assert.equal(res.ok, false);
    if (!res.ok) {
      assert.equal(res.error.code, "TRUNCATED_FILE");
    }
  });

  it("decodes asm, prgm, func, pic, str, raw, and malformed fallbacks", () => {
    const validPrgm = buildBlockPayload(0x19, 0x12, [0x67, TAG.EXT_INSTR]);
    const validFunc = buildBlockPayload(0x17, 0x0f, [
      TAG.END,
      0x2c,
      0x52,
      TAG.EXT_INSTR,
    ]);
    const badPrgm = new Uint8Array([0x00, 0x01, 0x00]);
    const validPic = buildPicPayload(8, 2, [0xaa, 0x55]);
    const badPic = new Uint8Array([0x00, 0x01, 0x00]);
    const validStr = buildStringPayload("hello");
    const badStr = new Uint8Array([0x00, 0x01, 0x00]);
    const asmByTag = new Uint8Array([0x4e, 0x75, ASM_TAG]);
    const rawList = new Uint8Array([0x00, 0x02, 0x01, 0xd9]);

    const archive = buildLinkFile({
      defaultFolder: "demo",
      comment: "Mixed archive",
      entries: [
        {
          name: "asm1",
          typeId: LINK_TYPE.ASM,
          payload: new Uint8Array([0x4e, 0x75]),
        },
        { name: "asm2", typeId: LINK_TYPE.PRGM, payload: asmByTag },
        { name: "prog1", typeId: LINK_TYPE.PRGM, payload: validPrgm },
        { name: "fn1", typeId: LINK_TYPE.FUNC, payload: validFunc },
        { name: "badp", typeId: LINK_TYPE.PRGM, payload: badPrgm },
        { name: "spr1", typeId: LINK_TYPE.PIC, payload: validPic },
        { name: "badpic", typeId: LINK_TYPE.PIC, payload: badPic },
        { name: "str1", typeId: LINK_TYPE.STR, payload: validStr },
        { name: "badstr", typeId: LINK_TYPE.STR, payload: badStr },
        { name: "lst1", typeId: 0x0b, payload: rawList },
      ],
    });

    const result = unpackArchive(archive);
    assert.equal(result.ok, true);
    if (!result.ok) {
      return;
    }

    assert.equal(result.magic, "**TI89**");
    assert.equal(result.defaultFolder, "demo");
    assert.equal(result.comment, "Mixed archive");
    assert.equal(result.entries.length, 10);

    const [
      asm1,
      asm2,
      prog1,
      fn1,
      badp,
      spr1,
      badpicEntry,
      str1,
      badstrEntry,
      lst1,
    ] = result.entries;

    assert.equal(asm1.kind, "asm");
    if (asm1.kind === "asm") {
      assert.equal(asm1.size, 2);
      assert.deepEqual(Array.from(asm1.data), [0x4e, 0x75]);
    }

    assert.equal(asm2.kind, "asm");
    if (asm2.kind === "asm") {
      assert.equal(asm2.size, 3);
    }

    assert.equal(prog1.kind, "prgm");
    if (prog1.kind === "prgm") {
      assert.equal(prog1.source, ":prog1()\n:Prgm\n:ClrIO\n:EndPrgm");
      assert.deepEqual(prog1.unknownTags, []);
    }

    assert.equal(fn1.kind, "func");
    if (fn1.kind === "func") {
      assert.equal(fn1.source, ":fn1()\n:Func\n:Return true\n:EndFunc");
      assert.deepEqual(fn1.unknownTags, []);
    }

    assert.equal(badp.kind, "raw");
    if (badp.kind === "raw") {
      assert.equal(badp.error?.code, "TRUNCATED_PROGRAM");
      assert.deepEqual(Array.from(badp.data), Array.from(badPrgm));
    }

    assert.equal(spr1.kind, "pic");
    if (spr1.kind === "pic") {
      assert.equal(spr1.width, 8);
      assert.equal(spr1.height, 2);
      assert.equal(spr1.pixels.length, 16);
    }

    assert.equal(badpicEntry.kind, "raw");
    if (badpicEntry.kind === "raw") {
      assert.equal(badpicEntry.error?.code, "TRUNCATED_PIC");
    }

    assert.equal(str1.kind, "str");
    if (str1.kind === "str") {
      assert.equal(str1.value, "hello");
    }

    assert.equal(badstrEntry.kind, "raw");
    if (badstrEntry.kind === "raw") {
      assert.equal(badstrEntry.error?.code, "TRUNCATED_STRING");
    }

    assert.equal(lst1.kind, "raw");
    if (lst1.kind === "raw") {
      assert.equal(lst1.error, undefined);
      assert.deepEqual(Array.from(lst1.data), Array.from(rawList));
    }
  });
});

describe("samples/demo_hello.89p and tools/audit_archive.mjs", () => {
  it("unpacks samples/demo_hello.89p cleanly", () => {
    const bytes = new Uint8Array(fs.readFileSync(SAMPLE_FILE));
    const result = unpackArchive(bytes);
    assert.equal(result.ok, true);
    if (!result.ok) {
      return;
    }

    assert.equal(result.defaultFolder, "demo");
    assert.equal(result.entries.length, 1);
    const entry = result.entries[0];
    assert.equal(entry.folder, "demo");
    assert.equal(entry.name, "hello");
    assert.equal(entry.kind, "prgm");
    if (entry.kind === "prgm") {
      assert.deepEqual(entry.unknownTags, []);
      assert.match(entry.source, /:hello\(\)/);
      assert.match(entry.source, /:ClrIO/);
      assert.match(entry.source, /:Disp "Hello, TI-89!"/);
      assert.match(entry.source, /:Pause/);
    }
  });

  it("runs audit_archive.mjs with --json and human output", () => {
    const jsonRun = runAudit(["--input", SAMPLE_FILE, "--json"]);
    assert.equal(jsonRun.status, 0, jsonRun.stderr);
    const report = JSON.parse(jsonRun.stdout);
    assert.equal(report.magic, "**TI89**");
    assert.equal(report.defaultFolder, "demo");
    assert.equal(report.entryCount, 1);
    assert.deepEqual(report.unknownTags, []);
    assert.deepEqual(report.asmEntries, []);
    assert.deepEqual(report.picEntries, []);
    assert.ok(report.commands.includes("ClrIO"));
    assert.ok(report.commands.includes("Disp"));
    assert.ok(report.commands.includes("Pause"));

    const textRun = runAudit(["--input", SAMPLE_FILE]);
    assert.equal(textRun.status, 0, textRun.stderr);
    assert.match(textRun.stdout, /demo\\hello/);
    assert.match(textRun.stdout, /ClrIO/);
  });

  it("reports unknownTags, ASM entries, PIC dimensions, and function calls", () => {
    const tmpDir = fs.mkdtempSync(
      path.join(os.tmpdir(), "prgm89-audit-mixed-"),
    );
    try {
      // Program with unknown tag 0xFE and dim(1) call
      const prgmWithUnknown = buildBlockPayload(0x19, 0x12, [
        0xfe,
        0x00,
        TAG.NEWLINE,
        0x01,
        0x01,
        TAG.POSINT,
        0x6c,
      ]);
      const mixed = buildLinkFile({
        defaultFolder: "mix",
        comment: "Audit mixed test",
        entries: [
          { name: "p1", typeId: LINK_TYPE.PRGM, payload: prgmWithUnknown },
          {
            name: "a1",
            typeId: LINK_TYPE.ASM,
            payload: new Uint8Array([0x4e, 0x75]),
          },
          {
            name: "i1",
            typeId: LINK_TYPE.PIC,
            payload: buildPicPayload(8, 2, [0xff, 0x00]),
          },
          {
            name: "s1",
            typeId: LINK_TYPE.STR,
            payload: buildStringPayload("ok"),
          },
          {
            name: "r1",
            typeId: LINK_TYPE.LIST,
            payload: new Uint8Array([0x00, 0x01, 0xd9]),
          },
        ],
      });
      const mixedPath = path.join(tmpDir, "mixed.89g");
      fs.writeFileSync(mixedPath, mixed);

      const jsonRun = runAudit(["--input", mixedPath, "--json"]);
      assert.equal(jsonRun.status, 0, jsonRun.stderr);
      const report = JSON.parse(jsonRun.stdout);
      assert.deepEqual(report.unknownTags, [0xfe]);
      assert.deepEqual(report.asmEntries, [
        { folder: "mix", name: "a1", size: 2 },
      ]);
      assert.deepEqual(report.picEntries, [
        { folder: "mix", name: "i1", width: 8, height: 2 },
      ]);
      assert.ok(report.commands.includes("dim"));

      const textRun = runAudit(["--input", mixedPath]);
      assert.equal(textRun.status, 0, textRun.stderr);
      assert.match(textRun.stdout, /0xFE/);
      assert.match(textRun.stdout, /ASM entries \(1\): mix\\a1 \(2B\)/);
      assert.match(textRun.stdout, /PIC entries \(1\): mix\\i1 \(8x2\)/);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("writes detokenized .txt sources and inventory.json with --out-dir", () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "prgm89-audit-test-"));
    try {
      const run = runAudit([
        "--input",
        SAMPLE_FILE,
        "--out-dir",
        tmpDir,
        "--json",
      ]);
      assert.equal(run.status, 0, run.stderr);

      const inventoryPath = path.join(tmpDir, "inventory.json");
      const sourcePath = path.join(tmpDir, "demo__hello.txt");
      assert.equal(fs.existsSync(inventoryPath), true);
      assert.equal(fs.existsSync(sourcePath), true);

      const inventory = JSON.parse(fs.readFileSync(inventoryPath, "utf8"));
      assert.equal(inventory.entryCount, 1);
      const sourceText = fs.readFileSync(sourcePath, "utf8");
      assert.match(sourceText, /:Disp "Hello, TI-89!"/);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("prints usage on --help and exits 2 on invalid CLI arguments", () => {
    const helpRun = runAudit(["--help"]);
    assert.equal(helpRun.status, 0);
    assert.match(helpRun.stdout, /audit_archive\.mjs/);
    assert.match(helpRun.stdout, /--input/);
    assert.match(helpRun.stdout, /--out-dir/);
    assert.match(helpRun.stdout, /--json/);
    assert.match(helpRun.stdout, /Prerequisites:/);

    for (const badArgs of [
      [],
      ["--unknown"],
      ["positional.89p"],
      ["--input"],
      ["--input", SAMPLE_FILE, "--out-dir"],
    ]) {
      const badRun = runAudit(badArgs);
      assert.equal(
        badRun.status,
        2,
        `Expected exit 2 for ${JSON.stringify(badArgs)}`,
      );
    }
  });

  it("exits 1 when input is missing, invalid, or --out-dir cannot be written", () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "prgm89-audit-bad-"));
    try {
      assert.equal(
        runAudit(["--input", path.join(tmpDir, "missing.89p")]).status,
        1,
      );

      const invalidPath = path.join(tmpDir, "bad.89p");
      fs.writeFileSync(invalidPath, new Uint8Array([0x01, 0x02, 0x03]));
      assert.equal(runAudit(["--input", invalidPath]).status, 1);
      assert.equal(
        runAudit(["--input", SAMPLE_FILE, "--out-dir", invalidPath]).status,
        1,
      );
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
