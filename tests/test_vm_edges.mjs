import assert from "node:assert/strict";
import test from "node:test";
import { createFramebuffer } from "../src/display/framebuffer.js";
import { createBasicBackend, createShimRegistry } from "../src/index.js";
import { executeStore } from "../src/vm/commands.js";
import { createMemory } from "../src/vm/memory.js";

/**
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
 * Run a single snippet and return its final `StepStatus`.
 *
 * @param {string} body
 * @param {import("../src/vm/vm.js").BasicBackendOptions} [opts]
 */
function runSnippet(body, opts) {
  const backend = createBasicBackend(opts);
  const entry = prgm("main", `main()\n:Prgm\n${body}\n:EndPrgm`);
  const loaded = backend.load(makeArchive([entry]), entry);
  if (!loaded.ok) return { loaded, status: null, backend };
  return { loaded, status: backend.step(200), backend };
}

test("zrand shim direct invocation uses default rng and null locals", () => {
  const shims = createShimRegistry();
  const zrand = shims.get("zrand");
  assert.ok(zrand);
  const mem = createMemory();
  const res = zrand([{ kind: "str", value: "deck" }], {
    mem,
    fb: createFramebuffer(),
    locals: null,
    keyQueue: [],
  });
  assert.equal(res.ok, true);
  const deck = mem.getVar("deck");
  assert.ok(deck && deck.kind === "list" && deck.items.length === 52);
  const stored = executeStore(
    { type: "ident", name: "x" },
    { kind: "num", value: 7 },
    { mem, fb: createFramebuffer(), locals: null, keyQueue: [] },
  );
  assert.equal(stored.ok, true);
});

test("compiler rejects Exit/Cycle outside loops and supports bare body & multi-ElseIf", () => {
  for (const body of [
    ":Exit",
    ":Cycle",
    ":If 1 Then\n:Exit\n:EndIf",
    ":If 0 Then\n:1→a\n:ElseIf 1 Then\n:Exit\n:EndIf",
    ":If 0 Then\n:1→a\n:Else\n:Exit\n:EndIf",
  ]) {
    const r = runSnippet(body);
    assert.equal(r.loaded.ok, false);
  }
  const backend = createBasicBackend();
  const bare = prgm(
    "bare",
    "0→x\nIf x=1 Then\n1→y\nElseIf x=2 Then\n2→y\nElseIf x=0 Then\n3→y\nEndIf\nLoop\nx+1→x\nIf x<2\nCycle\nExit\nEndLoop",
  );
  assert.equal(backend.load(makeArchive([bare]), bare).ok, true);
  assert.equal(backend.step(200).state, "halted");
});

test("store targets: indirection, lists, matrices, and error paths", () => {
  const ok = runSnippet(
    [
      ':5→#("v1")',
      ":{1,2}→a",
      ":9→a[1]",
      ":7→a[3]",
      ":[[1,2][3,4]]→m",
      ":8→m[2,1]",
      ':Goto "oklbl"',
      ":Lbl oklbl",
      ":1+2",
    ].join("\n"),
  );
  assert.equal(ok.status?.state, "halted");

  for (const bad of [
    ":1→#(badvar)",
    ":1→#(5)",
    ":1→undef[1]",
    ":{1}→a\n:1→a[badvar]",
    ':{1}→a\n:1→a["x"]',
    ":{1}→a\n:1→a[1.5]",
    ":{1}→a\n:1→a[5]",
    ":{1}→a\n:1→a[0]",
    ":[[1,2][3,4]]→m\n:1→m[1]",
    ":[[1,2][3,4]]→m\n:1→m[0,1]",
    ":[[1,2][3,4]]→m\n:1→m[3,1]",
    ":[[1,2][3,4]]→m\n:1→m[1,0]",
    ":[[1,2][3,4]]→m\n:1→m[1,3]",
    ':[[1,2][3,4]]→m\n:"x"→m[1,1]',
    ":5→x\n:1→x[1]",
    ":1→#(1)[1]",
    ":badvar→x",
    ":badvar",
  ]) {
    const r = runSnippet(bad);
    assert.equal(r.status?.state, "error", `expected error for: ${bad}`);
  }
});

test("For loop error paths and archived variable guards", () => {
  for (const bad of [
    ":For i,badvar,5\n:EndFor",
    ":For i,1,badvar\n:EndFor",
    ":For i,1,5,badvar\n:EndFor",
    ':For i,"a",5\n:EndFor',
    ':For i,1,"a"\n:EndFor',
    ':For i,1,5,"a"\n:EndFor',
    ":1→k\n:Archive k\n:For k,1,3\n:EndFor",
    ':For i,1,3\n:"bad"→i\n:EndFor',
    ":For i,1,3\n:Archive i\n:EndFor",
  ]) {
    const r = runSnippet(bad);
    assert.equal(r.status?.state, "error", `expected error for: ${bad}`);
  }
});

test("graphics, PIC, storage, and SortA/SortD edge and error cases", () => {
  const ok = runSnippet(
    [
      ":PxlLine 0,0,2,2",
      ":StoPic p1",
      ":StoPic p2,0,0",
      ":RclPic p1",
      ':{"b","a","b","c"}→s',
      ":{2,1,3,4}→n",
      ":SortA s,n",
      ":SortD s,n",
      ":CopyVar n,n2",
    ].join("\n"),
  );
  assert.equal(ok.status?.state, "halted");

  for (const bad of [
    ":Disp badvar",
    ":Output 1,2",
    ":Output badvar,2,3",
    ":Output 1,2,badvar",
    ":PxlOn 1",
    ':PxlOn "a",1',
    ":PxlLine 1,2,3",
    ":PxlText 1,2",
    ":PxlText badvar,1,2",
    ":PxlText 1,badvar,2",
    ":RclPic p1,1",
    ":RclPic #(1)",
    ":RclPic missing",
    ":StoPic p1\n:RclPic p1,badvar,0",
    ":StoPic p1,1",
    ":StoPic #(1)",
    ":StoPic p1,badvar,0",
    ":SortA",
    ":SortA #(1)",
    ":5→x\n:SortA x",
    ':{1,"a"}→mix\n:SortA mix',
    ":{1,2}→a\n:{1}→b\n:SortA a,b",
    ":{2,1}→a\n:Archive a\n:SortA a",
    ":CopyVar a",
    ":CopyVar #(1),b",
    ":CopyVar a,#(1)",
    ":CopyVar missing,b",
    ":Archive",
    ":Archive #(1)",
    ":Archive missing",
    ":DelVar",
    ":1→a\n:Archive a\n:DelVar a",
  ]) {
    const r = runSnippet(bad);
    assert.equal(r.status?.state, "error", `expected error for: ${bad}`);
  }
});

test("Dialog, Toolbar, PopUp, and Pause error and cancel paths", () => {
  // Pause without expression + cancel Dialog + cancel PopUp + no-op callbacks
  const src = [
    "main()",
    ":Prgm",
    ":Pause",
    ":Dialog",
    ':Text "Hi"',
    ":EndDlog",
    ':PopUp {"A"},p',
    ":Toolbar",
    ':Title "T",missinglbl',
    ":EndTbar",
    ":EndPrgm",
  ].join("\n");
  const backend = createBasicBackend();
  const entry = prgm("main", src);
  assert.equal(backend.load(makeArchive([entry]), entry).ok, true);

  // Calling UI callbacks before waiting is a no-op
  backend.submitDialog({ ok: true, values: new Map() });
  backend.selectToolbar("x");
  backend.selectPopup(1);

  const s1 = backend.step(10);
  assert.equal(s1.state, "waiting_pause");
  assert.equal(s1.displayText, undefined);
  assert.equal(backend.step(10).state, "waiting_pause");
  backend.sendKey(13);

  const s2 = backend.step(10);
  assert.equal(s2.state, "waiting_dialog");
  assert.equal(backend.step(10).state, "waiting_dialog");
  backend.submitDialog({ ok: false, values: new Map() });

  const s3 = backend.step(10);
  assert.equal(s3.state, "waiting_popup");
  assert.equal(backend.step(10).state, "waiting_popup");
  backend.selectPopup(0);

  const s4 = backend.step(10);
  assert.equal(s4.state, "waiting_toolbar");
  assert.equal(backend.step(10).state, "waiting_toolbar");
  backend.selectToolbar("missinglbl");
  const s5 = backend.step(10);
  assert.equal(s5.state, "error");
  assert.equal(s5.error.code, "UNDEFINED_LABEL");

  // UI error cases
  for (const bad of [
    ":Pause badvar",
    ':Dialog\n:Title "a","b"\n:EndDlog',
    ":Dialog\n:Title badvar\n:EndDlog",
    ':Dialog\n:Request "a"\n:EndDlog',
    ":Dialog\n:Request badvar,x\n:EndDlog",
    ':Dialog\n:Request "a",#(1)\n:EndDlog',
    ':Dialog\n:DropDown "a",{"x"}\n:EndDlog',
    ':Dialog\n:DropDown badvar,{"x"},v\n:EndDlog',
    ':Dialog\n:DropDown "a",badvar,v\n:EndDlog',
    ':Dialog\n:DropDown "a",5,v\n:EndDlog',
    ':Dialog\n:DropDown "a",{"x"},#(1)\n:EndDlog',
    ':Toolbar\n:Title "a",b,c\n:EndTbar',
    ":Toolbar\n:Title badvar\n:EndTbar",
    ':Toolbar\n:Title "a",#(1)\n:EndTbar',
    ':Toolbar\n:Item "a"\n:EndTbar',
    ':Toolbar\n:Item "a",lbl\n:EndTbar',
    ':Toolbar\n:Title "T"\n:Item badvar,lbl\n:EndTbar',
    ':Toolbar\n:Title "T"\n:Item "a",#(1)\n:EndTbar',
    ':PopUp {"a"}',
    ":PopUp badvar,p",
    ":PopUp 5,p",
    ':PopUp {"a"},#(1)',
  ]) {
    const r = runSnippet(bad);
    assert.equal(r.status?.state, "error", `expected error for: ${bad}`);
  }
});

test("VM load/step/call/goto/reset edge cases and folder fallbacks", () => {
  const shims = createShimRegistry();
  let shimRan = false;
  shims.register("noopasm", () => {
    shimRan = true;
    return { ok: true };
  });
  const backend = createBasicBackend({ shims });
  backend.reset(); // before load

  /** @type {import("../src/files/index.js").DecodedEntry} */
  const picEntry = {
    folder: "",
    name: "p",
    typeId: 0x10,
    attributes: 0,
    kind: "pic",
    width: 1,
    height: 1,
    pixels: new Uint8Array(1),
  };
  /** @type {import("../src/files/index.js").DecodedEntry} */
  const asmEntry = {
    folder: "",
    name: "noopasm",
    typeId: 0x21,
    attributes: 0,
    kind: "asm",
    size: 2,
    data: new Uint8Array(2),
  };
  /** @type {import("../src/files/index.js").DecodedEntry} */
  const rawAsm = {
    folder: "",
    name: "unshimmed",
    typeId: 0x21,
    attributes: 0,
    kind: "asm",
    size: 2,
    data: new Uint8Array(2),
  };

  assert.equal(backend.canRun(picEntry), false);
  assert.equal(backend.canRun(rawAsm), false);
  assert.equal(backend.canRun(asmEntry), true);
  assert.equal(backend.load(makeArchive([picEntry], ""), picEntry).ok, false);

  // Load shimmed ASM entry directly with fallback to "main" folder
  assert.equal(backend.load(makeArchive([asmEntry], ""), asmEntry).ok, true);
  assert.equal(backend.step(10).state, "halted");
  assert.equal(shimRan, true);

  // Cached subprogram calls, Local shadowing param, top-level Return, budget yield
  const archive = makeArchive([
    prgm("main", "main()\n:Prgm\n:sub(1)\n:sub(2)\n:Return\n:EndPrgm"),
    prgm("sub", "sub(x)\n:Prgm\n:Local x\n:x+1→y\n:EndPrgm"),
    prgm("badparse", "badparse(\n:Prgm\n:EndPrgm"),
    prgm("badsub", "badsub()\n:Prgm\n:Exit\n:EndPrgm"),
    prgm("callbad", "callbad()\n:Prgm\n:badsub()\n:EndPrgm"),
    prgm("callarity", "callarity()\n:Prgm\n:sub()\n:EndPrgm"),
    prgm("callargerr", "callargerr()\n:Prgm\n:sub(badvar)\n:EndPrgm"),
    prgm("shimargerr", "shimargerr()\n:Prgm\n:zrand(badvar)\n:EndPrgm"),
    prgm("unkfn", "unkfn()\n:Prgm\n:noSuchFn()\n:EndPrgm"),
    prgm("conderr", "conderr()\n:Prgm\n:If badvar\n:1→a\n:EndPrgm"),
    prgm("gotoerr1", "gotoerr1()\n:Prgm\n:Goto #(1)\n:EndPrgm"),
    prgm("gotoerr2", "gotoerr2()\n:Prgm\n:Goto missing\n:EndPrgm"),
  ]);

  assert.equal(backend.load(archive, archive.entries[0]).ok, true);
  // Step with budget 1 to hit budget-exhausted `{ state: "running" }`
  assert.equal(backend.step(1).state, "running");
  assert.equal(backend.step(100).state, "halted");
  assert.equal(backend.step(10).state, "halted");
  backend.reset();
  assert.equal(backend.step(100).state, "halted");

  // Parse error on load is transactional and leaves prior halted state intact
  assert.equal(backend.load(archive, archive.entries[2]).ok, false);
  assert.equal(backend.step(10).state, "halted");

  for (let i = 4; i < archive.entries.length; i += 1) {
    assert.equal(backend.load(archive, archive.entries[i]).ok, true);
    assert.equal(backend.step(50).state, "error");
  }
});

test("indexed store into unassigned Local auto-promotes to list at index 1", () => {
  const ok = runSnippet(":Local s\n:10→s[1]\n:20→s[2]\n:s[1]+s[2]→res");
  assert.equal(ok.status?.state, "halted");

  for (const bad of [":Local s\n:10→s[2]", ":Local s\n:10→s[1,1]"]) {
    const oob = runSnippet(bad);
    assert.equal(oob.status?.state, "error");
    assert.equal(
      oob.status?.state === "error" ? oob.status.error.code : "",
      "INDEX_OUT_OF_BOUNDS",
    );
  }

  const qual = runSnippet(":Local s\n:10→demo\\s[1]");
  assert.equal(qual.status?.state, "error");
  assert.equal(
    qual.status?.state === "error" ? qual.status.error.code : "",
    "UNDEFINED_VAR",
  );
});

test("Goto into For body returns RUNTIME_ERROR instead of throwing", () => {
  for (const src of [
    ":Goto inside\n:For i,1,3\n:Lbl inside\n:EndFor",
    ":1→i\n:Goto inside\n:For i,1,3\n:Lbl inside\n:EndFor",
  ]) {
    const res = runSnippet(src);
    assert.equal(res.status?.state, "error");
    assert.equal(
      res.status?.state === "error" ? res.status.error.code : "",
      "RUNTIME_ERROR",
    );
  }
});

test("Toolbar wait dismisses on ESC (264) or empty label and falls through past EndTbar", () => {
  const src = [
    ":tb()",
    ":Prgm",
    ":Toolbar",
    ':Title "A",la',
    ":EndTbar",
    ':Disp "EXITED"',
    ":Goto done",
    ":Lbl la",
    ':Disp "A"',
    ":Lbl done",
    ":EndPrgm",
  ].join("\n");

  for (const dismiss of ["esc", "empty"]) {
    const entry = prgm("tb", src);
    const backend = createBasicBackend();
    backend.load(makeArchive([entry]), entry);
    assert.equal(backend.step(50).state, "waiting_toolbar");
    if (dismiss === "esc") {
      backend.sendKey(264);
    } else {
      backend.selectToolbar("");
    }
    assert.equal(backend.step(50).state, "halted");
  }
});

test("dispose before load does not persist or overwrite saved main folder", () => {
  const saved = new Map([["prgm89_save_main", '{"score":42}']]);
  /** @type {string[]} */
  const writes = [];
  const storage = {
    getItem: (/** @type {string} */ k) => saved.get(k) ?? null,
    setItem: (/** @type {string} */ k, /** @type {string} */ v) => {
      writes.push(k);
      saved.set(k, v);
    },
    removeItem: (/** @type {string} */ k) => {
      saved.delete(k);
    },
  };
  const backend = createBasicBackend({ storage });
  backend.dispose();
  assert.deepEqual(writes, []);
  assert.equal(saved.get("prgm89_save_main"), '{"score":42}');

  const entry = prgm("main", "main()\n:Prgm\n:99→score\n:EndPrgm");
  assert.equal(backend.load(makeArchive([entry]), entry).ok, true);
  assert.equal(backend.step(20).state, "halted");
  backend.dispose();
  assert.ok(writes.length >= 1);
});
