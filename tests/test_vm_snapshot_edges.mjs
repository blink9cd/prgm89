import assert from "node:assert/strict";
import test from "node:test";
import { createBasicBackend } from "../src/index.js";
import { formatValuePreview } from "../src/vm/debug_view.js";
import { createMemory } from "../src/vm/memory.js";
import {
  deserializeVmValue,
  deserializeWaitState,
  hasUnsafeKeysOrDepth,
  parseMemorySnapshot,
  serializeWaitState,
} from "../src/vm/snapshot_codec.js";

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

test("memory.listVars handles nonexistent folder and debug_view handles empty/error edge cases", () => {
  const mem = createMemory();
  assert.deepEqual(mem.listVars("missing"), []);

  // formatValuePreview fallback for code value kinds
  assert.equal(
    formatValuePreview({ kind: "prgm", name: "p", folder: "main", source: "" }),
    "<prgm>",
  );

  // Idle VM exportSnapshot (no loadedEntry, empty callStack)
  const vm = createBasicBackend();
  const idleSnap = vm.exportSnapshot();
  assert.equal(idleSnap.program, null);

  // Empty program (0 ops) -> line is null even while running
  const emptyEntry = prgm("empty", "empty()\n:Prgm\n:EndPrgm");
  vm.load(makeArchive([emptyEntry]), emptyEntry);
  assert.equal(vm.getDebugState().line, null);

  // Error with and without optional fields, plus non-empty keyQueue & halted export
  const entry = prgm("p", "p()\n:Prgm\n:1→x\n:EndPrgm");
  vm.load(makeArchive([entry]), entry);
  const base = vm.exportSnapshot();
  assert.deepEqual(
    vm.importSnapshot({
      ...base,
      status: "error",
      keyQueue: [13],
      lastError: { code: "ERR", message: "boom" },
    }),
    { ok: true },
  );
  assert.equal(vm.getDebugState().state, "error");
  assert.equal(vm.getDebugState().line, 3);
  assert.deepEqual(
    vm.importSnapshot({
      ...base,
      status: "error",
      lastError: {
        code: "ERR",
        message: "m",
        program: "p",
        line: 3,
        command: "cmd",
      },
    }),
    { ok: true },
  );
  // Halted export with loadedEntry present
  vm.load(makeArchive([entry]), entry);
  assert.equal(vm.step(50).state, "halted");
  assert.equal(vm.exportSnapshot().program, "p");
});

test("snapshot_codec validates all value, waitState, memory, and depth edge cases", () => {
  // hasUnsafeKeysOrDepth: excessive depth & forbidden nested keys
  /** @type {unknown} */
  let deep = 1;
  for (let i = 0; i < 70; i += 1) deep = [deep];
  assert.equal(hasUnsafeKeysOrDepth(deep, 0), true);
  assert.equal(hasUnsafeKeysOrDepth([{ constructor: 1 }], 0), true);
  assert.equal(hasUnsafeKeysOrDepth({ nested: { prototype: 1 } }, 0), true);
  assert.equal(hasUnsafeKeysOrDepth(Object.create(null), 0), false);

  // deserializeVmValue rejections across every kind
  let deepList = { kind: "num", value: 1 };
  for (let i = 0; i < 35; i += 1) {
    deepList = /** @type {any} */ ({ kind: "list", items: [deepList] });
  }
  const badValues = [
    null,
    new Date(),
    deepList,
    { kind: "num", value: Number.NaN },
    { kind: "str", value: 123 },
    { kind: "bool", value: "yes" },
    { kind: "list", items: "not-array" },
    { kind: "list", items: [{ kind: "num", value: "bad" }] },
    { kind: "mat", rows: 1, cols: 2, data: [1] },
    { kind: "mat", rows: 1, cols: 1, data: [Number.POSITIVE_INFINITY] },
    { kind: "pic", width: 999, height: 1, pixels: [] },
    { kind: "pic", width: 2, height: 1, pixels: [0, 9] },
    { kind: "prgm", name: 1, folder: "a", source: "" },
    { kind: "func", name: "f", folder: "a", source: 123 },
    { kind: "asm", name: "a", folder: "f", size: 2, data: [1] },
    { kind: "asm", name: "a", folder: "f", size: 1, data: [300] },
    { kind: "unknown" },
  ];
  for (const v of badValues) {
    assert.equal(deserializeVmValue(v), null);
  }

  // Dialog waitState with openDropdown, dropdownIndex, parseExpr, and no title
  const dlgWait = {
    kind: /** @type {const} */ ("dialog"),
    spec: {
      items: [
        {
          type: /** @type {const} */ ("request"),
          prompt: "X?",
          variable: "x",
          parseExpr: true,
        },
        {
          type: /** @type {const} */ ("dropdown"),
          prompt: "D",
          choices: ["A"],
          variable: "d",
        },
      ],
    },
    state: {
      focusIndex: 1,
      values: new Map([
        ["x", "1"],
        ["d", 1],
      ]),
      openDropdown: true,
      dropdownIndex: 0,
    },
  };
  const serDlg = serializeWaitState(dlgWait);
  const deserDlg = deserializeWaitState(serDlg);
  assert.equal(deserDlg?.kind, "dialog");
  // Dialog waitState without optional openDropdown/dropdownIndex
  const serDlgMin = serializeWaitState({
    kind: "dialog",
    spec: { items: [] },
    state: { focusIndex: 0, values: new Map() },
  });
  assert.equal(deserializeWaitState(serDlgMin)?.kind, "dialog");

  // Toolbar subitem without target is rejected (L4)
  const tbarNoTarget = {
    kind: "toolbar",
    spec: { menus: [{ label: "M", items: [{ label: "Sub" }] }] },
    openMenuIndex: 0,
    selectedItemIndex: 0,
  };
  assert.equal(deserializeWaitState(tbarNoTarget), undefined);

  // Malformed waitStates
  const badWaits = [
    42,
    { kind: "dialog", spec: null, state: {} },
    { kind: "dialog", spec: { title: 1, items: [] }, state: {} },
    { kind: "dialog", spec: { items: [null] }, state: {} },
    { kind: "dialog", spec: { items: [{ type: "bad" }] }, state: {} },
    {
      kind: "dialog",
      spec: {
        items: [{ type: "dropdown", prompt: "P", variable: "v", choices: [1] }],
      },
      state: {},
    },
    { kind: "dialog", spec: { items: [] }, state: null },
    {
      kind: "dialog",
      spec: { items: [] },
      state: { focusIndex: -1, values: [] },
    },
    {
      kind: "dialog",
      spec: { items: [] },
      state: { focusIndex: 0, values: [["k", true]] },
    },
    {
      kind: "dialog",
      spec: { items: [] },
      state: { focusIndex: 0, values: [], openDropdown: "no" },
    },
    {
      kind: "dialog",
      spec: { items: [] },
      state: { focusIndex: 0, values: [], dropdownIndex: -1 },
    },
    { kind: "toolbar", spec: null, openMenuIndex: 0, selectedItemIndex: 0 },
    {
      kind: "toolbar",
      spec: { menus: [null] },
      openMenuIndex: 0,
      selectedItemIndex: 0,
    },
    {
      kind: "toolbar",
      spec: { menus: [{ label: "M", items: [null] }] },
      openMenuIndex: 0,
      selectedItemIndex: 0,
    },
    {
      kind: "toolbar",
      spec: { menus: [{ label: "M", items: [{ label: "S", target: 123 }] }] },
      openMenuIndex: 0,
      selectedItemIndex: 0,
    },
    { kind: "popup", spec: null, selectedIndex: 0 },
    {
      kind: "popup",
      spec: { items: ["A"], targetVar: "x" },
      selectedIndex: -1,
    },
  ];
  for (const w of badWaits) {
    assert.equal(deserializeWaitState(w), undefined);
  }

  // parseMemorySnapshot rejections
  /** @type {Record<string, Record<string, unknown>>} */
  const tooManyFolders = {};
  for (let i = 0; i < 65; i += 1) tooManyFolders[`f${i}`] = {};
  /** @type {Record<string, unknown>} */
  const tooManyVars = {};
  for (let i = 0; i < 513; i += 1) tooManyVars[`v${i}`] = {};

  const badMems = [
    { currentFolder: "", folders: {} },
    { currentFolder: "main", folders: null },
    { currentFolder: "main", folders: tooManyFolders },
    { currentFolder: "main", folders: { main: null } },
    { currentFolder: "main", folders: { main: tooManyVars } },
    { currentFolder: "main", folders: { main: { "": {} } } },
    { currentFolder: "main", folders: { main: { x: null } } },
    {
      currentFolder: "main",
      folders: {
        main: {
          x: {
            value: { kind: "num", value: 1 },
            archived: "no",
            isStatic: false,
            isStaticCode: false,
          },
        },
      },
    },
  ];
  for (const m of badMems) {
    assert.equal(parseMemorySnapshot(m), null);
  }
});

test("importSnapshot handles cross-folder program lookup and callStack validation edges", () => {
  const mainEntry = prgm(
    "main",
    "main()\n:Prgm\n:other\\sub()\n:EndPrgm",
    "demo",
  );
  const subEntry = prgm("sub", "sub()\n:Prgm\n:Pause\n:EndPrgm", "other");
  const vm = createBasicBackend();
  vm.load(makeArchive([mainEntry, subEntry], "demo"), mainEntry);
  assert.equal(vm.step(50).state, "waiting_pause");

  // Snapshot when currentFolder is "demo" but top frame "sub" lives in "other"
  const snap = vm.exportSnapshot();
  const vm2 = createBasicBackend();
  assert.deepEqual(vm2.importSnapshot(snap), { ok: true });
  assert.equal(vm2.step(10).state, "waiting_pause");

  // Frame with folder: null resolves via fallback folder scan
  const stackCopy = structuredClone(snap);
  /** @type {any[]} */ (stackCopy.callStack)[1].folder = null;
  assert.deepEqual(vm2.importSnapshot(stackCopy), { ok: true });

  // CallStack validation edge cases
  const badStacks = [
    "not-array",
    [null],
    [
      {
        program: "main",
        folder: "demo",
        pc: 0,
        locals: { "": null },
        forStates: [],
        tryStack: [],
      },
    ],
    [
      {
        program: "main",
        folder: "demo",
        pc: 0,
        locals: {},
        forStates: [[0, { stop: 1, step: Number.NaN }]],
        tryStack: [],
      },
    ],
  ];
  for (const callStack of badStacks) {
    assert.equal(vm.importSnapshot({ ...snap, callStack }).ok, false);
  }

  // Uncompilable program source in snapshot memory
  const badSrcSnap = structuredClone(snap);
  /** @type {any} */ (badSrcSnap.memory).folders.demo.main.value.source =
    "main()\n:Prgm\n:If\n:EndPrgm";
  assert.equal(vm.importSnapshot(badSrcSnap).ok, false);

  // Non-array cycleFrames and non-array graphSettings
  assert.equal(vm.importSnapshot({ ...snap, cycleFrames: "bad" }).ok, false);
  assert.equal(vm.importSnapshot({ ...snap, graphSettings: "bad" }).ok, false);

  // Cross-field validation: error without lastError, waitState with empty stack or non-running status
  const beforeDbg = vm.getDebugState();
  assert.equal(
    vm.importSnapshot({ ...snap, status: "error", lastError: null }).ok,
    false,
  );
  assert.equal(vm.importSnapshot({ ...snap, callStack: [] }).ok, false);
  assert.equal(vm.importSnapshot({ ...snap, status: "halted" }).ok, false);
  assert.equal(vm.importSnapshot({ ...snap, program: 123 }).ok, false);
  assert.deepEqual(vm.getDebugState(), beforeDbg);

  // Inner collection caps (frame locals, forStates, tryStack, dialog/toolbar/popup)
  /** @type {Record<string, null>} */
  const tooManyLocals = Object.fromEntries(
    Array.from({ length: 257 }, (_, i) => [`l${i}`, null]),
  );
  const frame0 = /** @type {any[]} */ (snap.callStack)[0];
  const badCaps = [
    { ...snap, callStack: [{ ...frame0, locals: tooManyLocals }] },
    { ...snap, callStack: [{ ...frame0, tryStack: new Array(65).fill(0) }] },
  ];
  for (const s of badCaps) assert.equal(vm.importSnapshot(s).ok, false);

  const overWaits = [
    {
      kind: "dialog",
      spec: {
        items: Array.from({ length: 65 }, (_, i) => ({
          type: "text",
          text: `t${i}`,
        })),
      },
      state: { focusIndex: 0, values: [] },
    },
    {
      kind: "dialog",
      spec: { items: [] },
      state: {
        focusIndex: 0,
        values: Array.from({ length: 65 }, (_, i) => [`v${i}`, "x"]),
      },
    },
    {
      kind: "toolbar",
      spec: {
        menus: Array.from({ length: 65 }, (_, i) => ({
          label: `M${i}`,
          items: [],
        })),
      },
      openMenuIndex: -1,
      selectedItemIndex: 0,
    },
    {
      kind: "popup",
      spec: {
        items: Array.from({ length: 65 }, (_, i) => `P${i}`),
        targetVar: "x",
      },
      selectedIndex: 0,
    },
  ];
  for (const w of overWaits) assert.equal(deserializeWaitState(w), undefined);

  // Halted snapshot round-trip into fresh VM and reused VM preserves restored program name
  const pA = prgm("alpha", "alpha()\n:Prgm\n:1→x\n:EndPrgm");
  const pB = prgm("beta", "beta()\n:Prgm\n:2→y\n:EndPrgm");
  const vmA = createBasicBackend();
  vmA.load(makeArchive([pA]), pA);
  assert.equal(vmA.step(50).state, "halted");
  const haltedAlphaSnap = vmA.exportSnapshot();
  assert.equal(haltedAlphaSnap.program, "alpha");

  const vmFresh = createBasicBackend();
  assert.deepEqual(vmFresh.importSnapshot(haltedAlphaSnap), { ok: true });
  assert.equal(vmFresh.getDebugState().program, "alpha");
  assert.equal(vmFresh.exportSnapshot().program, "alpha");

  const vmReused = createBasicBackend();
  vmReused.load(makeArchive([pB]), pB);
  assert.deepEqual(vmReused.importSnapshot(haltedAlphaSnap), { ok: true });
  assert.equal(vmReused.getDebugState().program, "alpha");
});

test("BasicBackend getDebugState reports program, line, folder, state, and bounded sorted vars", () => {
  const vm = createBasicBackend();
  const empty = vm.getDebugState();
  assert.deepEqual(empty, {
    program: null,
    line: null,
    folder: "main",
    state: "halted",
    vars: [],
  });

  const src = [
    "main()",
    ":Prgm",
    ":Local a,u",
    ":10→a",
    ':"' + "x".repeat(60) + '"→longs',
    ":{1,2,3,4,5,6,7,8,9,10,11,12,13,14,15,16,17,18,19,20}→longl",
    ":[1,2,3;4,5,6;7,8,9]→mat1",
    ":(1=2)→flag",
    ":PxlOn 1,1",
    ":StoPic pic1,0,0,5,6",
    ":Pause",
    ":EndPrgm",
  ].join("\n");
  const entry = prgm("main", src);
  vm.load(makeArchive([entry]), entry);

  const running = vm.getDebugState();
  assert.equal(running.program, "main");
  assert.equal(running.line, 3);
  assert.equal(running.folder, "demo");
  assert.equal(running.state, "running");

  assert.equal(vm.step(200).state, "waiting_pause");
  const paused = vm.getDebugState();
  assert.equal(paused.state, "waiting_pause");
  assert.equal(paused.line, 11);

  const names = paused.vars.map((v) => v.name);
  assert.deepEqual(names, [...names].sort());
  assert.deepEqual(
    paused.vars.find((v) => v.name === "a"),
    { name: "a", type: "NUM", preview: "10" },
  );
  assert.deepEqual(
    paused.vars.find((v) => v.name === "u"),
    { name: "u", type: "NONE", preview: "undef" },
  );
  assert.equal(paused.vars.find((v) => v.name === "flag")?.preview, "false");
  assert.equal(
    paused.vars.find((v) => v.name === "pic1")?.preview,
    "<pic 6x5>",
  );
  const longStr = paused.vars.find((v) => v.name === "longs");
  assert.ok(
    longStr && longStr.preview.length <= 40 && longStr.preview.includes("..."),
  );
  const longList = paused.vars.find((v) => v.name === "longl");
  assert.ok(
    longList &&
      longList.preview.length <= 40 &&
      longList.preview.includes("..."),
  );

  vm.sendKey(13);
  assert.equal(vm.step(50).state, "halted");
  const halted = vm.getDebugState();
  assert.equal(halted.state, "halted");
  assert.equal(halted.line, null);
});
