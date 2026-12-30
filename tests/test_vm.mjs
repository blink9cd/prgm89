import assert from "node:assert/strict";
import test from "node:test";
import { createFramebuffer } from "../src/display/framebuffer.js";
import { createBasicBackend, createShimRegistry } from "../src/index.js";
import { executeCommand } from "../src/vm/commands.js";
import { createMemory } from "../src/vm/memory.js";

/**
 * Create a minimal archive containing the given entries.
 *
 * @param {import("../src/files/index.js").DecodedEntry[]} entries
 * @param {string} [defaultFolder]
 * @returns {import("../src/files/index.js").UnpackArchiveResult}
 */
function makeArchive(entries, defaultFolder = "demo") {
  return {
    ok: true,
    magic: "**TI89**",
    defaultFolder,
    comment: "",
    entries,
  };
}

/**
 * Create a `prgm` archive entry from TI-89 BASIC source.
 *
 * @param {string} name
 * @param {string} source
 * @param {string} [folder]
 * @returns {import("../src/files/index.js").DecodedEntry}
 */
function prgm(name, source, folder = "demo") {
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

/**
 * Create an in-memory `StorageLike` mock.
 */
function makeStorage() {
  /** @type {Map<string, string>} */
  const map = new Map();
  return {
    map,
    /** @param {string} k */
    getItem(k) {
      return map.has(k) ? /** @type {string} */ (map.get(k)) : null;
    },
    /** @param {string} k @param {string} v */
    setItem(k, v) {
      map.set(k, v);
    },
    /** @param {string} k */
    removeItem(k) {
      map.delete(k);
    },
  };
}

test("BasicBackend executes zrand shim and displays deck length", () => {
  const backend = createBasicBackend({ rng: () => 0.25 });
  const archive = makeArchive([
    prgm(
      "main",
      'main()\n:Prgm\n:zrand("deck1")\n:PxlText string(dim(deck1)),10,10\n:EndPrgm',
    ),
    {
      folder: "demo",
      name: "zrand",
      typeId: 0x21,
      attributes: 0,
      kind: "asm",
      size: 10,
      data: new Uint8Array(10),
    },
  ]);
  assert.equal(backend.name, "prgm89");
  assert.equal(backend.canRun(archive.entries[0]), true);
  assert.equal(backend.canRun(archive.entries[1]), true);
  const loaded = backend.load(archive, archive.entries[0]);
  assert.equal(loaded.ok, true);
  const status = backend.step(100);
  assert.equal(status.state, "halted");
  const fb = backend.getFramebuffer();
  assert.equal(fb.width, 160);
  assert.equal(fb.height, 100);
  assert.equal(fb.pixels.length, 16000);
});

test("createShimRegistry validates zrand arguments and supports custom shims", () => {
  const shims = createShimRegistry();
  assert.equal(shims.has("ZRAND"), true);
  assert.equal(shims.has("unknown"), false);

  let called = false;
  shims.register("myShim", () => {
    called = true;
    return { ok: true };
  });
  assert.equal(shims.has("MYSHIM"), true);

  const backend = createBasicBackend({ shims });
  const archive = makeArchive([
    prgm("main", "main()\n:Prgm\n:myShim()\n:EndPrgm"),
    prgm("bad1", "bad1()\n:Prgm\n:zrand()\n:EndPrgm"),
    prgm("bad2", "bad2()\n:Prgm\n:zrand(42)\n:EndPrgm"),
  ]);
  assert.equal(backend.load(archive, archive.entries[0]).ok, true);
  assert.equal(backend.step(20).state, "halted");
  assert.equal(called, true);

  assert.equal(backend.load(archive, archive.entries[1]).ok, true);
  const err1 = backend.step(20);
  assert.equal(err1.state, "error");
  assert.equal(err1.error.code, "ARITY_ERROR");

  assert.equal(backend.load(archive, archive.entries[2]).ok, true);
  const err2 = backend.step(20);
  assert.equal(err2.state, "error");
  assert.equal(err2.error.code, "TYPE_ERROR");
});

test("BasicBackend control flow: If/ElseIf/Else, For, While, Loop, Exit, Cycle, Goto", () => {
  const src = [
    "main()",
    ":Prgm",
    ":Local i,s",
    ":0→s",
    ":For i,1,5",
    ":If i=2 Then",
    ":Cycle",
    ":ElseIf i=5 Then",
    ":Exit",
    ":Else",
    ":s+i→s",
    ":EndIf",
    ":EndFor",
    ":For i,4,2,−1",
    ":s+i→s",
    ":EndFor",
    ":For i,10,1,1",
    ":999→s",
    ":EndFor",
    ":0→i",
    ":While i<3",
    ":i+1→i",
    ":If i=1",
    ":Cycle",
    ":s+10→s",
    ":EndWhile",
    ":Loop",
    ":s+1→s",
    ":Exit",
    ":EndLoop",
    ':Goto #("done"&"1")',
    ":0→s",
    ":Lbl done1",
    ":s→res",
    ":EndPrgm",
  ].join("\n");
  const storage = makeStorage();
  const backend = createBasicBackend({ storage });
  const archive = makeArchive([prgm("main", src)]);
  assert.equal(backend.load(archive, archive.entries[0]).ok, true);
  assert.equal(backend.step(500).state, "halted");
  const saved = JSON.parse(
    /** @type {string} */ (storage.getItem("prgm89_save_demo")),
  );
  // s = (1+3+4) + (4+3+2) + (10+10) + 1 = 8 + 9 + 20 + 1 = 38
  assert.equal(saved.vars.res.value.value, 38);
});

test("BasicBackend executes Dialog, Toolbar, PopUp, and Pause flows", () => {
  const src = [
    "main()",
    ":Prgm",
    ":Dialog",
    ':Title "Setup"',
    ':Text "Choose"',
    ':Request "Name",uname',
    ':DropDown "Mode",{"A","B"},umode',
    ":EndDlog",
    ":ok→dok",
    ':PopUp {"One","Two"},pchoice',
    ":ok→pok",
    ':Pause "Hold"',
    ":Toolbar",
    ':Title "Game"',
    ':Item "Play",lplay',
    ':Title "Quit",lquit',
    ":EndTbar",
    ":Lbl lplay",
    ":1→picked",
    ":Stop",
    ":Lbl lquit",
    ":2→picked",
    ":EndPrgm",
  ].join("\n");
  const storage = makeStorage();
  const backend = createBasicBackend({ storage });
  const archive = makeArchive([prgm("main", src)]);
  assert.equal(backend.load(archive, archive.entries[0]).ok, true);

  const s1 = backend.step(100);
  assert.equal(s1.state, "waiting_dialog");
  assert.equal(s1.spec.title, "Setup");
  backend.getFramebuffer();
  backend.submitDialog({
    ok: true,
    values: new Map([
      ["uname", "Ace"],
      ["umode", 2],
    ]),
  });

  const s2 = backend.step(100);
  assert.equal(s2.state, "waiting_popup");
  backend.getFramebuffer();
  backend.selectPopup(2);

  const s3 = backend.step(100);
  assert.equal(s3.state, "waiting_pause");
  assert.equal(s3.displayText, "Hold");
  backend.getFramebuffer();
  backend.sendKey(13);

  const s4 = backend.step(100);
  assert.equal(s4.state, "waiting_toolbar");
  backend.getFramebuffer();
  backend.selectToolbar("lplay");

  const s5 = backend.step(100);
  assert.equal(s5.state, "halted");
  const saved = JSON.parse(
    /** @type {string} */ (storage.getItem("prgm89_save_demo")),
  );
  assert.equal(saved.vars.uname.value.value, "Ace");
  assert.equal(saved.vars.umode.value.value, 2);
  assert.equal(saved.vars.dok.value.value, 1);
  assert.equal(saved.vars.pchoice.value.value, 2);
  assert.equal(saved.vars.pok.value.value, 1);
  assert.equal(saved.vars.picked.value.value, 1);
});

test("BasicBackend getKey() idle-poll yields after 8 empty reads", () => {
  const src = [
    "main()",
    ":Prgm",
    ":0→k",
    ":While k=0",
    ":getKey()→k",
    ":EndWhile",
    ":k→got",
    ":EndPrgm",
  ].join("\n");
  const storage = makeStorage();
  const backend = createBasicBackend({ storage });
  const archive = makeArchive([prgm("main", src)]);
  assert.equal(backend.load(archive, archive.entries[0]).ok, true);

  // Large budget should still yield early due to 8 empty getKey() reads.
  const s1 = backend.step(10000);
  assert.equal(s1.state, "running");

  backend.sendKey(337);
  const s2 = backend.step(100);
  assert.equal(s2.state, "halted");
  const saved = JSON.parse(
    /** @type {string} */ (storage.getItem("prgm89_save_demo")),
  );
  assert.equal(saved.vars.got.value.value, 337);
});

test("BasicBackend executes graphics, IO, PIC, storage, and SortA/SortD commands", () => {
  const src = [
    "main()",
    ":Prgm",
    ":ClrDraw",
    ":PxlOn 2,3",
    ":PxlOff 2,3",
    ":PxlChg 2,3",
    ":PxlLine 0,0,5,5,1",
    ':PxlText "Hi",10,10',
    ":StoPic pic1,0,0,10,10",
    ':StoPic #("pic2")',
    ":ClrGraph",
    ":RclPic pic1,1,1",
    ':RplcPic #("pic1"),2,2',
    ":XorPic pic1,3,3",
    ":AndPic pic1,4,4",
    ":ClrIO",
    ":DispHome",
    ':Disp "A",42',
    ":Disp",
    ':Output 10,10,"Out"',
    ":{3,1,2}→nums",
    ":SortA nums",
    ":CopyVar nums,nums2",
    ":SortD nums2",
    ":Archive nums2",
    ":UnArchiv nums2",
    ":DelVar nums2",
    ":setFold(demo)",
    ':setGraph("Axes","OFF")',
    ':setMode("Graph","FUNCTION")',
    ":EndPrgm",
  ].join("\n");
  const storage = makeStorage();
  const backend = createBasicBackend({ storage });
  const archive = makeArchive([prgm("main", src)]);
  assert.equal(backend.load(archive, archive.entries[0]).ok, true);
  const st = backend.step(500);
  assert.equal(st.state, "halted");
  const saved = JSON.parse(
    /** @type {string} */ (storage.getItem("prgm89_save_demo")),
  );
  assert.deepEqual(
    saved.vars.nums.value.items.map(
      /** @param {{ value: number }} x */ (x) => x.value,
    ),
    [1, 2, 3],
  );
  assert.equal(saved.vars.nums2, undefined);
});

test("BasicBackend subprogram calls, stores, call-depth guard, and error states", () => {
  const archive = makeArchive([
    prgm("main", "main()\n:Prgm\n:sub1(5)\n:EndPrgm"),
    prgm("sub1", "sub1(x)\n:Prgm\n:x*2→out\n:Return\n:EndPrgm"),
    prgm("rec", "rec()\n:Prgm\n:rec()\n:EndPrgm"),
    prgm("badcmd", "badcmd()\n:Prgm\n:ZoomStd\n:EndPrgm"),
    prgm("badasm", "badasm()\n:Prgm\n:rawasm()\n:EndPrgm"),
    {
      folder: "demo",
      name: "rawasm",
      typeId: 0x21,
      attributes: 0,
      kind: "asm",
      size: 4,
      data: new Uint8Array(4),
    },
  ]);
  const storage = makeStorage();
  const backend = createBasicBackend({ storage });

  assert.equal(backend.load(archive, archive.entries[0]).ok, true);
  assert.equal(backend.step(100).state, "halted");
  const saved = JSON.parse(
    /** @type {string} */ (storage.getItem("prgm89_save_demo")),
  );
  assert.equal(saved.vars.out.value.value, 10);

  assert.equal(backend.load(archive, archive.entries[2]).ok, true);
  const depthErr = backend.step(500);
  assert.equal(depthErr.state, "error");
  assert.equal(depthErr.error.code, "MAX_CALL_DEPTH");

  assert.equal(backend.load(archive, archive.entries[3]).ok, true);
  assert.equal(backend.step(50).state, "halted");
  const cmdErr = executeCommand("unknowncmd", [], {
    mem: createMemory(),
    fb: createFramebuffer(),
    locals: null,
    keyQueue: [],
  });
  assert.equal(cmdErr.ok, false);
  if (!cmdErr.ok) assert.equal(cmdErr.error.code, "UNIMPLEMENTED_COMMAND");

  assert.equal(backend.load(archive, archive.entries[4]).ok, true);
  const asmErr = backend.step(50);
  assert.equal(asmErr.state, "error");
  assert.equal(asmErr.error.code, "UNSHIMMED_ASM");

  backend.resetSave();
  backend.reset();
  backend.dispose();
  assert.equal(backend.step(10).state, "halted");
});
