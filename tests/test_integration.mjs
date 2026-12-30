/**
 * End-to-end integration tests for the TI-89 BASIC archive unpacker, parser,
 * display framebuffer, and step-based VM backend.
 */

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import {
  createBasicBackend,
  parseProgram,
  unpackArchive,
} from "../src/index.js";

/**
 * Create an in-memory `StorageLike` fake backed by a `Map`.
 *
 * @returns {import("../src/vm/memory.js").StorageLike & { store: Map<string, string> }}
 */
function createMemoryStorage() {
  /** @type {Map<string, string>} */
  const store = new Map();
  return {
    store,
    getItem(key) {
      return store.has(key) ? (store.get(key) ?? null) : null;
    },
    setItem(key, value) {
      store.set(key, value);
    },
    removeItem(key) {
      store.delete(key);
    },
  };
}

/**
 * Create a deterministic PRNG returning numbers in `[0, 1)`.
 *
 * @param {number} [seed]
 * @returns {() => number}
 */
function createSeededRng(seed = 1337) {
  let state = seed >>> 0;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 0x100000000;
  };
}

/**
 * Count lit pixels in a monochrome framebuffer.
 *
 * @param {import("../src/backend.js").FramebufferLike} fb
 * @returns {number}
 */
function countLitPixels(fb) {
  let count = 0;
  for (let i = 0; i < fb.pixels.length; i += 1) {
    if (fb.pixels[i] !== 0) count += 1;
  }
  return count;
}

/**
 * Build a synthetic `DecodedEntry` for a TI-89 BASIC program.
 *
 * @param {string} name
 * @param {string} source
 * @param {string} [folder]
 * @returns {import("../src/files/index.js").DecodedEntry}
 */
function makePrgm(name, source, folder = "game") {
  return {
    folder,
    name,
    typeId: 0x12,
    attributes: 0,
    kind: "prgm",
    source,
    unknownTags: [],
  };
}

test("unpacks and executes samples/demo_hello.89p end-to-end", () => {
  const sampleUrl = new URL("../samples/demo_hello.89p", import.meta.url);
  const bytes = new Uint8Array(readFileSync(sampleUrl));
  const archive = unpackArchive(bytes);
  assert.equal(archive.ok, true);
  assert.equal(archive.entries.length, 1);

  const entry = archive.entries[0];
  assert.equal(entry.kind, "prgm");
  assert.equal(parseProgram(entry.source).ok, true);

  const backend = createBasicBackend();
  assert.equal(backend.canRun(entry), true);
  assert.equal(backend.load(archive, entry).ok, true);

  // demo_hello.89p runs ClrIO, Disp "Hello, TI-89!", Pause.
  const paused = backend.step(200);
  assert.equal(paused.state, "waiting_pause");

  const fb = backend.getFramebuffer();
  assert.equal(fb.width, 160);
  assert.equal(fb.height, 100);
  assert.ok(
    countLitPixels(fb) > 0,
    "expected rendered text pixels in framebuffer",
  );

  // Resume from Pause with ENTER and verify clean halt.
  backend.sendKey(13);
  const done = backend.step(200);
  assert.equal(done.state, "halted");
  backend.dispose();
});

test("multi-program Dialog, Toolbar, PopUp, PIC blitting, Archive/UnArchiv, and persistence", () => {
  const storage = createMemoryStorage();

  // Synthetic 8x8 solid checkerboard PIC entry.
  const picPixels = new Uint8Array(64);
  for (let i = 0; i < 64; i += 1) {
    picPixels[i] = i % 2 === 0 ? 1 : 0;
  }

  /** @type {import("../src/files/index.js").DecodedEntry} */
  const spritePic = {
    folder: "game",
    name: "sprite",
    typeId: 0x10,
    attributes: 0,
    kind: "pic",
    width: 8,
    height: 8,
    pixels: picPixels,
  };

  /** @type {import("../src/files/index.js").DecodedEntry} */
  const zrandAsm = {
    folder: "game",
    name: "zrand",
    typeId: 0x21,
    attributes: 0,
    kind: "asm",
    size: 4,
    data: new Uint8Array([0x4e, 0x75, 0x00, 0xf3]),
  };

  const helperPrgm = makePrgm(
    "helper",
    [
      "helper(bonus)",
      ":Prgm",
      ":Local tally,board",
      ':zrand("deck")',
      ":{{1,2},{3,4}}→board",
      ":0→board[1,2]",
      ":bonus→tally[1]",
      ":dim(deck)→tally[2]",
      ":tally[1]+tally[2]+board[2,2]→score",
      ":EndPrgm",
    ].join("\n"),
  );

  const mainPrgm = makePrgm(
    "main",
    [
      "main()",
      ":Prgm",
      ":setFold(game)",
      ':If getType(runs)="NONE" Then',
      ":0→runs",
      ":Else",
      ":UnArchiv runs",
      ":EndIf",
      ":0→cancels",
      ":Lbl ask",
      ":Dialog",
      ':Title "Setup"',
      ':Request "Name",pname',
      ':DropDown "Mode",{"Easy","Hard"},mode',
      ":EndDlog",
      ":If ok≠1 Then",
      ":cancels+1→cancels",
      ":Goto ask",
      ":EndIf",
      ":Toolbar",
      ':Title "Play",playlbl',
      ':Title "Quit",quitlbl',
      ":EndTbar",
      ":Lbl playlbl",
      ":0→choice",
      ':PopUp {"Deal","Skip"},choice',
      ":ClrDraw",
      ":RclPic sprite,10,10",
      ":RplcPic sprite,10,30",
      ":XorPic sprite,10,10",
      ":StoPic snap,10,30,8,8",
      ":RclPic snap,50,30",
      ":getType(snap)→snaptype",
      ":helper(choice*10)",
      ":runs+1→runs",
      ":Archive runs",
      ":Lbl quitlbl",
      ":EndPrgm",
    ].join("\n"),
  );

  /** @type {import("../src/files/index.js").UnpackArchiveResult} */
  const archive = {
    ok: true,
    magic: "**TI89**",
    defaultFolder: "game",
    comment: "Synthetic integration suite archive",
    entries: [mainPrgm, helperPrgm, spritePic, zrandAsm],
  };

  // Run 1: cancel dialog once, confirm dialog, pick Toolbar + PopUp, blit PICs, archive runs.
  const backend1 = createBasicBackend({ storage, rng: createSeededRng(99) });
  assert.equal(backend1.load(archive, mainPrgm).ok, true);

  const dlg1 = backend1.step(500);
  assert.equal(dlg1.state, "waiting_dialog");
  backend1.submitDialog({ ok: false, values: new Map() });

  // Canceled dialog looped back to Lbl ask.
  const dlg2 = backend1.step(500);
  assert.equal(dlg2.state, "waiting_dialog");
  backend1.submitDialog({
    ok: true,
    values: new Map([
      ["pname", "Alex"],
      ["mode", 2],
    ]),
  });

  const tbar = backend1.step(500);
  assert.equal(tbar.state, "waiting_toolbar");
  backend1.selectToolbar("playlbl");

  const popup = backend1.step(500);
  assert.equal(popup.state, "waiting_popup");
  backend1.selectPopup(1);

  const halted1 = backend1.step(2000);
  assert.equal(halted1.state, "halted");
  assert.ok(
    countLitPixels(backend1.getFramebuffer()) >= 32,
    "expected RplcPic sprite pixels on framebuffer after XorPic erased first copy",
  );
  assert.ok(storage.store.size > 0, "expected persisted save entry in storage");

  const savedRaw = storage.store.get("prgm89_save_game");
  assert.ok(savedRaw);
  const saved = JSON.parse(savedRaw);
  assert.equal(saved.vars.runs.value.value, 1);
  assert.equal(saved.vars.runs.archived, true);
  assert.equal(saved.vars.cancels.value.value, 1);
  assert.equal(saved.vars.pname.value.value, "Alex");
  assert.equal(saved.vars.mode.value.value, 2);
  assert.equal(saved.vars.score.value.value, 66);
  assert.equal(saved.vars.snaptype.value.value, "PIC");

  // Run 2: fresh backend restores persisted archived `runs`, unarchives, and increments to 2.
  const backend2 = createBasicBackend({ storage, rng: createSeededRng(99) });
  assert.equal(backend2.load(archive, mainPrgm).ok, true);
  assert.equal(backend2.step(500).state, "waiting_dialog");
  backend2.submitDialog({
    ok: true,
    values: new Map([
      ["pname", "Alex"],
      ["mode", 1],
    ]),
  });
  assert.equal(backend2.step(500).state, "waiting_toolbar");
  backend2.selectToolbar("playlbl");
  assert.equal(backend2.step(500).state, "waiting_popup");
  backend2.selectPopup(2);
  assert.equal(backend2.step(2000).state, "halted");

  const savedRaw2 = storage.store.get("prgm89_save_game");
  assert.ok(savedRaw2);
  const saved2 = JSON.parse(savedRaw2);
  assert.equal(saved2.vars.runs.value.value, 2);
  assert.equal(saved2.vars.score.value.value, 76);

  // resetSave() clears persisted storage so Run 3 starts fresh at runs = 1.
  backend2.resetSave("game");
  assert.equal(storage.store.has("prgm89_save_game"), false);

  const backend3 = createBasicBackend({ storage, rng: createSeededRng(99) });
  assert.equal(backend3.load(archive, mainPrgm).ok, true);
  assert.equal(backend3.step(500).state, "waiting_dialog");
  backend3.submitDialog({
    ok: true,
    values: new Map([
      ["pname", "Fresh"],
      ["mode", 1],
    ]),
  });
  assert.equal(backend3.step(500).state, "waiting_toolbar");
  backend3.selectToolbar("playlbl");
  assert.equal(backend3.step(500).state, "waiting_popup");
  backend3.selectPopup(1);
  assert.equal(backend3.step(2000).state, "halted");

  const savedRaw3 = storage.store.get("prgm89_save_game");
  assert.ok(savedRaw3);
  const saved3 = JSON.parse(savedRaw3);
  assert.equal(saved3.vars.runs.value.value, 1);
  assert.equal(saved3.vars.pname.value.value, "Fresh");
});

test("M6 end-to-end: Try/errornum, user Func, PxlCrcl/InputStr, seq/sum/inString, MoveVar, flib", () => {
  const storage = createMemoryStorage();

  /** @type {import("../src/files/index.js").DecodedEntry} */
  const sqFunc = {
    folder: "m6",
    name: "sq",
    typeId: 0x13,
    attributes: 0,
    kind: "func",
    source: ["sq(n)", ":Func", ":Return n*n", ":EndFunc"].join("\n"),
    unknownTags: [],
  };

  const mainPrgm = makePrgm(
    "m6main",
    [
      "m6main()",
      ":Prgm",
      ":setFold(m6)",
      ":Try",
      ":1/0→bad",
      ":Else",
      ":errornum→caught",
      ":ClrErr",
      ":EndTry",
      ":seq(sq(k),k,1,4)→squares",
      ":sum(squares)→total",
      ':inString("TI-89 BASIC","BASIC")→pos',
      ':InputStr "Tag",tag',
      ":ClrDraw",
      ":PxlCrcl 30,40,8",
      ':flib("box:5,5,15,25;invert_rect:6,6,14,24;pixel_test:10,10,pix;random:6,roll")',
      ":NewFold vault",
      ":MoveVar total,m6,vault",
      ":setFold(m6)",
      ":vault\\total→savedtotal",
      ":EndPrgm",
    ].join("\n"),
    "m6",
  );

  /** @type {import("../src/files/index.js").UnpackArchiveResult} */
  const archive = {
    ok: true,
    magic: "**TI89**",
    defaultFolder: "m6",
    comment: "M6 integration test",
    entries: [mainPrgm, sqFunc],
  };

  const backend = createBasicBackend({ storage, rng: createSeededRng(7) });
  assert.equal(backend.load(archive, mainPrgm).ok, true);

  // InputStr suspends in a single-field Dialog wait state.
  const waiting = backend.step(500);
  assert.equal(waiting.state, "waiting_dialog");
  backend.submitDialog({
    ok: true,
    values: new Map([["tag", "M6-OK"]]),
  });

  const done = backend.step(2000);
  assert.equal(done.state, "halted");
  assert.ok(countLitPixels(backend.getFramebuffer()) > 40);

  const savedRaw = storage.store.get("prgm89_save_m6");
  assert.ok(savedRaw);
  const saved = JSON.parse(savedRaw);
  assert.equal(saved.vars.caught.value.value, 210);
  assert.equal(saved.vars.savedtotal.value.value, 30);
  assert.equal(saved.vars.pos.value.value, 7);
  assert.equal(saved.vars.tag.value.value, "M6-OK");
  assert.equal(saved.vars.pix.value.value, 1);
  assert.ok(
    saved.vars.roll.value.value >= 1 && saved.vars.roll.value.value <= 6,
  );
  backend.dispose();
});

test("audit_archive CLI disambiguates case-insensitive .txt filename collisions", () => {
  const sampleBytes = new Uint8Array(
    readFileSync(new URL("../samples/demo_hello.89p", import.meta.url)),
  );
  const entryStart = 60 + 16 + 6;
  const payload = sampleBytes.subarray(entryStart + 4, sampleBytes.length - 2);
  const names = ["Foo", "foo", "FOO"];
  const tableEnd = 60 + names.length * 16;
  const dataStart = tableEnd + 6;
  const totalSize = dataStart + names.length * (4 + payload.length + 2);
  const archive = new Uint8Array(totalSize);
  archive.set(sampleBytes.subarray(0, 58), 0);
  archive[58] = names.length;
  let cursor = dataStart;
  for (let i = 0; i < names.length; i += 1) {
    const off = 60 + i * 16;
    archive[off] = cursor & 0xff;
    archive[off + 1] = (cursor >>> 8) & 0xff;
    archive[off + 2] = (cursor >>> 16) & 0xff;
    archive[off + 3] = (cursor >>> 24) & 0xff;
    for (let j = 0; j < names[i].length; j += 1) {
      archive[off + 4 + j] = names[i].charCodeAt(j);
    }
    archive[off + 12] = 0x12;
    archive.set(payload, cursor + 4);
    let sum = 0;
    for (let j = cursor; j < cursor + 4 + payload.length; j += 1) {
      sum = (sum + archive[j]) & 0xffff;
    }
    archive[cursor + 4 + payload.length] = sum & 0xff;
    archive[cursor + 4 + payload.length + 1] = (sum >>> 8) & 0xff;
    cursor += 4 + payload.length + 2;
  }
  archive[tableEnd] = totalSize & 0xff;
  archive[tableEnd + 1] = (totalSize >>> 8) & 0xff;
  archive[tableEnd + 2] = (totalSize >>> 16) & 0xff;
  archive[tableEnd + 3] = (totalSize >>> 24) & 0xff;
  archive[tableEnd + 4] = 0xa5;
  archive[tableEnd + 5] = 0x5a;

  const tmp = mkdtempSync(path.join(tmpdir(), "prgm89-audit-collision-"));
  try {
    const archivePath = path.join(tmp, "collide.89g");
    const outDir = path.join(tmp, "out");
    writeFileSync(archivePath, archive);
    const cliPath = fileURLToPath(
      new URL("../tools/audit_archive.mjs", import.meta.url),
    );
    execFileSync(process.execPath, [
      cliPath,
      "--input",
      archivePath,
      "--out-dir",
      outDir,
    ]);
    const txts = readdirSync(outDir)
      .filter((f) => f.endsWith(".txt"))
      .sort();
    assert.equal(txts.length, 3);
    assert.deepEqual(txts.map((f) => f.toLowerCase()).sort(), [
      "demo__foo.txt",
      "demo__foo_2.txt",
      "demo__foo_3.txt",
    ]);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});
