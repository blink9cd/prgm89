import assert from "node:assert/strict";
import test from "node:test";
import {
  createFramebuffer,
  GRAPH_HEIGHT,
  LCD_WIDTH,
} from "../src/display/framebuffer.js";
import { createBasicBackend, createShimRegistry } from "../src/index.js";
import { MAX_SNAPSHOT_BYTES, SNAPSHOT_VERSION } from "../src/vm/snapshot.js";

/**
 * @param {import("../src/files/index.js").DecodedEntry[]} entries
 * @param {string} [defaultFolder]
 * @returns {import("../src/files/index.js").UnpackArchiveResult}
 */
function makeArchive(entries, defaultFolder = "demo") {
  return { ok: true, magic: "**TI89**", defaultFolder, comment: "", entries };
}

/**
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
 * @param {string} name
 * @param {string} source
 * @param {string} [folder]
 * @returns {import("../src/files/index.js").DecodedEntry}
 */
function func(name, source, folder = "demo") {
  return {
    folder,
    name,
    typeId: 0x13,
    attributes: 0,
    kind: "func",
    source,
    unknownTags: [],
  };
}

test("Framebuffer exportBuffers/importBuffers round-trips and rejects malformed input", () => {
  const fb1 = createFramebuffer();
  fb1.pxlOn(5, 10);
  fb1.pxlOn(20, 40);
  fb1.disp("LINE 1");
  fb1.disp("LINE 2");
  fb1.setScreenMode("io");
  const exported = fb1.exportBuffers();

  const fb2 = createFramebuffer();
  assert.deepEqual(fb2.importBuffers(exported), { ok: true });
  assert.equal(fb2.pxlTest(5, 10), true);
  assert.equal(fb2.pxlTest(20, 40), true);
  assert.deepEqual(fb2.compose(), fb1.compose());

  // Accepts Uint8Array inputs as well.
  const fb3 = createFramebuffer();
  assert.deepEqual(
    fb3.importBuffers({
      ...exported,
      graphPixels: new Uint8Array(exported.graphPixels),
      ioPixels: new Uint8Array(exported.ioPixels),
    }),
    { ok: true },
  );
  assert.deepEqual(fb3.compose(), fb1.compose());

  // Malformed payloads must fail without mutating fb2.
  const before = new Uint8Array(fb2.compose());
  const badPayloads = [
    null,
    [],
    "bad",
    { ...exported, graphPixels: [0, 1] },
    { ...exported, ioPixels: [0, 1] },
    { ...exported, graphPixels: new Array(LCD_WIDTH * GRAPH_HEIGHT).fill(2) },
    { ...exported, screenMode: "bogus" },
    { ...exported, ioCursorRow: -1 },
    { ...exported, ioCursorRow: 99 },
    { ...exported, ioCursorRow: 1.5 },
  ];
  for (const bad of badPayloads) {
    const res = fb2.importBuffers(bad);
    assert.equal(res.ok, false);
  }
  assert.deepEqual(fb2.compose(), before);
  assert.equal(fb2.pxlTest(5, 10), true);
});

test("BasicBackend snapshot round-trips mid-loop, call stack, locals, and Try blocks", () => {
  const srcMain = [
    "main()",
    ":Prgm",
    ":Local acc,unused",
    ":0→acc",
    ":For i,1,4",
    ":Try",
    ":sub(i)",
    ":acc+res→acc",
    ":Else",
    ":ClrErr",
    ":EndTry",
    ":EndFor",
    ":acc→total",
    ":EndPrgm",
  ].join("\n");
  const srcSub = [
    "sub(n)",
    ":Prgm",
    ":Local tmp",
    ":n*10→tmp",
    ":tmp→res",
    ":EndPrgm",
  ].join("\n");

  const entry = prgm("main", srcMain);
  const archive = makeArchive([entry, prgm("sub", srcSub)]);

  const vm = createBasicBackend();
  assert.deepEqual(vm.load(archive, entry), { ok: true });
  // Step partway into the loop / subprogram call.
  assert.equal(vm.step(8).state, "running");

  const snap = vm.exportSnapshot();
  assert.equal(snap.version, SNAPSHOT_VERSION);
  const snapJson = JSON.stringify(snap);

  // Run to completion from original state to get expected final total (10+20+30+40=100).
  while (vm.step(20).state === "running") {
    // step until halted
  }
  assert.equal(vm.getDebugState().state, "halted");
  assert.equal(
    vm.getDebugState().vars.find((v) => v.name === "total")?.preview,
    "100",
  );

  // Restore snapshot from JSON string and verify it resumes and produces 100 again.
  assert.deepEqual(vm.importSnapshot(snapJson), { ok: true });
  assert.equal(vm.getDebugState().state, "running");
  while (vm.step(20).state === "running") {
    // step until halted
  }
  assert.equal(vm.getDebugState().state, "halted");
  assert.equal(
    vm.getDebugState().vars.find((v) => v.name === "total")?.preview,
    "100",
  );
});

test("BasicBackend snapshot preserves all TI-89 value types, folders, archive flags, and pixels", () => {
  const src = [
    "main()",
    ":Prgm",
    ":42→n",
    ':"hello"→s',
    ":(1=1)→b",
    ":{1,{2,3}}→l",
    ":[1,2;3,4]→m",
    ":PxlOn 3,4",
    ":StoPic p1,0,0,8,8",
    ":Archive n",
    ":NewFold extra",
    ":99→z",
    ":SetFold(demo)",
    ':Disp "HI"',
    ":Pause",
    ":EndPrgm",
  ].join("\n");
  const entry = prgm("main", src);
  const archive = makeArchive([
    entry,
    func("f1", "f1(x)\n:Func\n:Return x+1\n:EndFunc"),
    {
      folder: "demo",
      name: "helper",
      typeId: 0x21,
      attributes: 0,
      kind: "asm",
      size: 3,
      data: new Uint8Array([1, 2, 3]),
      unknownTags: [],
    },
  ]);

  const vm = createBasicBackend();
  assert.deepEqual(vm.load(archive, entry), { ok: true });
  const st = vm.step(200);
  assert.equal(st.state, "waiting_pause");

  const snapJson = JSON.stringify(vm.exportSnapshot());
  const fbBefore = new Uint8Array(vm.getFramebuffer().pixels);

  // Restore into a completely fresh backend instance!
  const vm2 = createBasicBackend();
  assert.deepEqual(vm2.importSnapshot(JSON.parse(snapJson)), { ok: true });
  assert.deepEqual(vm2.getFramebuffer().pixels, fbBefore);
  assert.equal(vm2.step(10).state, "waiting_pause");

  const dbg = vm2.getDebugState();
  assert.equal(dbg.folder, "demo");
  assert.equal(dbg.state, "waiting_pause");
  assert.equal(dbg.vars.find((v) => v.name === "n")?.type, "NUM");
  assert.equal(dbg.vars.find((v) => v.name === "s")?.type, "STR");
  assert.equal(dbg.vars.find((v) => v.name === "b")?.type, "EXPR");
  assert.equal(dbg.vars.find((v) => v.name === "l")?.type, "LIST");
  assert.equal(dbg.vars.find((v) => v.name === "m")?.type, "MAT");
  assert.equal(dbg.vars.find((v) => v.name === "p1")?.type, "PIC");

  // Dismiss pause and verify archived variable still rejects writes.
  vm2.sendKey(13);
  assert.equal(vm2.step(50).state, "halted");
  const snapAfter = vm2.exportSnapshot();
  const demoVars = /** @type {Record<string, { archived: boolean }>} */ (
    /** @type {{ memory: { folders: Record<string, unknown> } }} */ (snapAfter)
      .memory.folders.demo
  );
  assert.equal(demoVars.n.archived, true);
});

test("BasicBackend snapshot round-trips dialog, toolbar, popup, pause-text, and ASM shims", () => {
  // Dialog wait state
  const dlgEntry = prgm(
    "dlg",
    [
      "dlg()",
      ":Prgm",
      ":Dialog",
      ':Title "T"',
      ':Text "Info"',
      ':Request "Name",uname',
      ':DropDown "Opt",{"A","B"},opt',
      ":EndDlog",
      ":EndPrgm",
    ].join("\n"),
  );
  const vm = createBasicBackend();
  vm.load(makeArchive([dlgEntry]), dlgEntry);
  assert.equal(vm.step(50).state, "waiting_dialog");
  const dlgSnap = JSON.stringify(vm.exportSnapshot());
  const vmDlg = createBasicBackend();
  assert.deepEqual(vmDlg.importSnapshot(dlgSnap), { ok: true });
  assert.equal(vmDlg.step(10).state, "waiting_dialog");
  vmDlg.submitDialog({
    ok: true,
    values: new Map([
      ["uname", "Ada"],
      ["opt", 2],
    ]),
  });
  assert.equal(vmDlg.step(50).state, "halted");

  // Toolbar wait state
  const tbarEntry = prgm(
    "tbar",
    [
      "tbar()",
      ":Prgm",
      ":Toolbar",
      ':Title "File"',
      ':Item "Go",go_lbl',
      ":EndTbar",
      ":Lbl go_lbl",
      ":1→done",
      ":EndPrgm",
    ].join("\n"),
  );
  vm.load(makeArchive([tbarEntry]), tbarEntry);
  assert.equal(vm.step(50).state, "waiting_toolbar");
  const tbarSnap = JSON.stringify(vm.exportSnapshot());
  const vmTbar = createBasicBackend();
  assert.deepEqual(vmTbar.importSnapshot(tbarSnap), { ok: true });
  assert.equal(vmTbar.step(10).state, "waiting_toolbar");
  vmTbar.selectToolbar("go_lbl");
  assert.equal(vmTbar.step(50).state, "halted");

  // PopUp wait state
  const popEntry = prgm(
    "pop",
    'pop()\n:Prgm\n:PopUp {"One","Two"},choice\n:EndPrgm',
  );
  vm.load(makeArchive([popEntry]), popEntry);
  assert.equal(vm.step(50).state, "waiting_popup");
  const popSnap = JSON.stringify(vm.exportSnapshot());
  const vmPop = createBasicBackend();
  assert.deepEqual(vmPop.importSnapshot(popSnap), { ok: true });
  assert.equal(vmPop.step(10).state, "waiting_popup");
  vmPop.selectPopup(2);
  assert.equal(vmPop.step(50).state, "halted");

  // Pause with displayText + CyclePic + settings + error state
  const pauseEntry = prgm(
    "p2",
    [
      "p2()",
      ":Prgm",
      ':setGraph("Axes","OFF")',
      ':setMode("Graph","FUNCTION")',
      ":PxlOn 1,1",
      ":StoPic f1,0,0,4,4",
      ":StoPic f2,0,0,4,4",
      ':CyclePic "f",2',
      ':Pause "WAIT"',
      ":1/0→x",
      ":EndPrgm",
    ].join("\n"),
  );
  vm.load(makeArchive([pauseEntry]), pauseEntry);
  vm.step(50); // yields after CyclePic with 2 frames queued
  const cycleSnap = JSON.stringify(vm.exportSnapshot());
  const vmCycle = createBasicBackend();
  assert.deepEqual(vmCycle.importSnapshot(cycleSnap), { ok: true });
  assert.equal(vmCycle.step(50).state, "running"); // blits remaining frame
  assert.equal(vmCycle.step(50).state, "waiting_pause");
  const pauseSnap = JSON.stringify(vmCycle.exportSnapshot());
  assert.deepEqual(vmCycle.importSnapshot(pauseSnap), { ok: true });
  vmCycle.sendKey(13);
  const errRes = vmCycle.step(50);
  assert.equal(errRes.state, "error");
  const errSnap = JSON.stringify(vmCycle.exportSnapshot());
  const vmErr = createBasicBackend();
  assert.deepEqual(vmErr.importSnapshot(errSnap), { ok: true });
  assert.equal(vmErr.step(10).state, "error");
  assert.equal(vmErr.getDebugState().state, "error");

  // Shimmed ASM entry on call stack
  const shims = createShimRegistry();
  shims.register("myasm", () => ({ ok: true }));
  const asmEntry = {
    folder: "demo",
    name: "myasm",
    typeId: 0x21,
    attributes: 0,
    kind: /** @type {const} */ ("asm"),
    size: 2,
    data: new Uint8Array([0, 1]),
    unknownTags: [],
  };
  const vmAsm = createBasicBackend({ shims });
  assert.deepEqual(vmAsm.load(makeArchive([asmEntry]), asmEntry), { ok: true });
  const asmSnap = JSON.stringify(vmAsm.exportSnapshot());
  const vmAsm2 = createBasicBackend({ shims });
  assert.deepEqual(vmAsm2.importSnapshot(asmSnap), { ok: true });
  assert.equal(vmAsm2.step(10).state, "halted");
});

test("BasicBackend importSnapshot rejects corrupt, oversized, and prototype-pollution payloads without mutating live VM", () => {
  const entry = prgm("main", "main()\n:Prgm\n:7→keep\n:Pause\n:EndPrgm");
  const vm = createBasicBackend();
  vm.load(makeArchive([entry]), entry);
  assert.equal(vm.step(20).state, "waiting_pause");
  const valid = vm.exportSnapshot();
  const beforeFb = new Uint8Array(vm.getFramebuffer().pixels);
  const beforeDbg = vm.getDebugState();

  const invalidInputs = [
    "{truncated json",
    " ".repeat(MAX_SNAPSHOT_BYTES + 1),
    null,
    42,
    [],
    { ...valid, version: 999 },
    { ...valid, status: "unknown" },
    { ...valid, okFlag: 5 },
    { ...valid, errornum: -1 },
    { ...valid, emptyKeyReads: -1 },
    { ...valid, keyQueue: ["bad"] },
    { ...valid, cycleFrames: ["bad"] },
    { ...valid, graphSettings: [["k", 123]] },
    { ...valid, modeSettings: ["bad"] },
    { ...valid, lastError: { code: 123, message: "x" } },
    { ...valid, memory: null },
    { ...valid, memory: { currentFolder: "__proto__", folders: {} } },
    {
      ...valid,
      callStack: [
        {
          program: "nope",
          folder: "demo",
          pc: 0,
          locals: {},
          forStates: [],
          tryStack: [],
        },
      ],
    },
    {
      ...valid,
      callStack: [
        {
          program: "main",
          folder: "demo",
          pc: 9999,
          locals: {},
          forStates: [],
          tryStack: [],
        },
      ],
    },
    {
      ...valid,
      callStack: [
        {
          program: "main",
          folder: "demo",
          pc: 0,
          locals: {},
          forStates: [],
          tryStack: [9999],
        },
      ],
    },
    {
      ...valid,
      callStack: [
        {
          program: "main",
          folder: "demo",
          pc: 0,
          locals: {},
          forStates: [["bad", {}]],
          tryStack: [],
        },
      ],
    },
    {
      ...valid,
      callStack: [
        {
          program: "main",
          folder: "demo",
          pc: 0,
          locals: { x: { kind: "bogus" } },
          forStates: [],
          tryStack: [],
        },
      ],
    },
    { ...valid, waitState: { kind: "bogus" } },
    { ...valid, waitState: { kind: "pause", displayText: 123 } },
    {
      ...valid,
      waitState: {
        kind: "popup",
        spec: { items: [1], targetVar: "x" },
        selectedIndex: 0,
      },
    },
    {
      ...valid,
      waitState: {
        kind: "dialog",
        spec: {
          title: "T",
          items: [
            { type: "text", text: "Hello" },
            { type: "request", prompt: "X?", targetVar: "x" },
          ],
        },
        state: {
          focusIndex: 0,
          scrollOffset: 0,
          values: [["x", ""]],
        },
      },
    },
    { ...valid, framebuffer: { bad: true } },
    JSON.parse('{"__proto__":{"polluted":true},"version":1}'),
  ];

  for (const bad of invalidInputs) {
    const res = vm.importSnapshot(bad);
    assert.equal(res.ok, false);
  }

  // Live VM state and framebuffer must be completely untouched.
  assert.deepEqual(vm.getDebugState(), beforeDbg);
  assert.deepEqual(vm.getFramebuffer().pixels, beforeFb);
  assert.equal({}["polluted"], undefined);
});
