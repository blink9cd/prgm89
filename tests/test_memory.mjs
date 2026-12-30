/**
 * Unit tests for virtual folder memory, archiving, and storage persistence.
 */

import assert from "node:assert/strict";
import test from "node:test";
import { createMemory } from "../src/vm/memory.js";

/**
 * Create an in-memory StorageLike fake for persistence tests.
 */
function createFakeStorage() {
  const backing = new Map();
  return {
    backing,
    storage: {
      getItem: (k) => backing.get(k) ?? null,
      setItem: (k, v) => {
        backing.set(k, v);
      },
      removeItem: (k) => {
        backing.delete(k);
      },
    },
  };
}

/**
 * Helper to build a DecodedEntry fixture with shared metadata defaults.
 *
 * @param {string} folder
 * @param {string} name
 * @param {Record<string, unknown>} payload
 * @returns {any}
 */
function makeEntry(folder, name, payload) {
  return { folder, name, typeId: 0xdc, attributes: 0, ...payload };
}

/**
 * Assert that a MemoryResult failed with a specific error code.
 *
 * @param {import("../src/vm/memory.js").MemoryResult} res
 * @param {string} code
 */
function assertErr(res, code) {
  assert.equal(res.ok, false);
  if (!res.ok) {
    assert.equal(res.error.code, code);
  }
}

test("createMemory scopes variables by folder, enforces Archive read-only, and persists saves", () => {
  const { storage } = createFakeStorage();
  const mem = createMemory({ storage });

  assert.equal(mem.getFold(), "main");
  assert.equal(mem.setFold("bevpsv5"), "main");
  assert.equal(mem.getFold(), "bevpsv5");

  assert.equal(
    mem.setVar("save", { kind: "mat", rows: 1, cols: 2, data: [10, 20] }).ok,
    true,
  );
  assert.equal(mem.archiveVar("save").ok, true);
  assertErr(mem.setVar("save", { kind: "num", value: 1 }), "ARCHIVED_VAR");
  assertErr(mem.delVar("save"), "ARCHIVED_VAR");

  assert.equal(mem.unarchiveVar("save").ok, true);
  assert.equal(mem.getType("save"), "MAT");
});

test("folder switching, case-insensitivity, and folder\\var qualified references", () => {
  const mem = createMemory();

  assert.equal(mem.setFold("  "), "main");
  assert.equal(mem.getFold(), "main");

  assert.equal(mem.setVar("Score", { kind: "num", value: 42 }).ok, true);
  assert.deepEqual(mem.getVar("score"), { kind: "num", value: 42 });
  assert.deepEqual(mem.getVar("MAIN\\SCORE"), { kind: "num", value: 42 });

  assert.equal(mem.setFold("Game"), "main");
  assert.equal(mem.getFold(), "game");
  assert.equal(mem.getVar("score"), undefined);
  assert.deepEqual(mem.getVar("main\\score"), { kind: "num", value: 42 });

  assert.equal(
    mem.setVar("other\\Flag", { kind: "bool", value: true }).ok,
    true,
  );
  assert.equal(mem.getType("OTHER\\flag"), "EXPR");
  assert.equal(mem.getType("missing"), "NONE");
  assert.equal(mem.getType("no_such_folder\\x"), "NONE");
});

test("invalid variable names return structured errors and undefined lookups", () => {
  const mem = createMemory();
  for (const bad of ["", "   ", "\\x", "main\\", "a\\b\\c"]) {
    assert.equal(mem.getVar(bad), undefined);
    assert.equal(mem.getType(bad), "NONE");
    assertErr(mem.setVar(bad, { kind: "num", value: 1 }), "INVALID_VAR_NAME");
    assertErr(mem.delVar(bad), "INVALID_VAR_NAME");
    assertErr(mem.archiveVar(bad), "INVALID_VAR_NAME");
    assertErr(mem.unarchiveVar(bad), "INVALID_VAR_NAME");
  }
});

test("localScope shadows unqualified variables only and never folder\\name", () => {
  const mem = createMemory();
  mem.setVar("x", { kind: "num", value: 1 });
  mem.setVar("g", { kind: "num", value: 9 });

  /** @type {Map<string, import("../src/vm/memory.js").VmValue>} */
  const localScope = new Map([["x", { kind: "num", value: 100 }]]);

  assert.deepEqual(mem.getVar("X", localScope), { kind: "num", value: 100 });
  assert.deepEqual(mem.getVar("main\\x", localScope), {
    kind: "num",
    value: 1,
  });
  assert.deepEqual(mem.getVar("g", localScope), { kind: "num", value: 9 });

  assert.equal(
    mem.setVar("x", { kind: "str", value: "local" }, localScope).ok,
    true,
  );
  assert.deepEqual(localScope.get("x"), { kind: "str", value: "local" });
  assert.deepEqual(mem.getVar("main\\x", localScope), {
    kind: "num",
    value: 1,
  });
  assert.equal(mem.getType("x", localScope), "STR");

  // Undeclared variable writes to active folder, not localScope.
  assert.equal(mem.setVar("y", { kind: "num", value: 2 }, localScope).ok, true);
  assert.equal(localScope.has("y"), false);
  assert.deepEqual(mem.getVar("y"), { kind: "num", value: 2 });

  // Deleting a declared local removes it from localScope only.
  assert.equal(mem.delVar("x", localScope).ok, true);
  assert.equal(localScope.has("x"), false);
  assert.deepEqual(mem.getVar("x", localScope), { kind: "num", value: 1 });

  // Deleting absent variables succeeds as a no-op.
  assert.equal(mem.delVar("nonexistent").ok, true);
  assert.equal(mem.delVar("missing_folder\\x").ok, true);
});

test("copyVar deep-clones lists, matrices, pics, asm, and primitives, and respects guards", () => {
  const mem = createMemory();

  const origList = {
    kind: "list",
    items: [
      { kind: "num", value: 1 },
      { kind: "list", items: [{ kind: "str", value: "inner" }] },
    ],
  };
  const origMat = { kind: "mat", rows: 2, cols: 2, data: [1, 2, 3, 4] };
  const origPic = {
    kind: "pic",
    width: 2,
    height: 1,
    pixels: new Uint8Array([1, 0]),
  };
  const origAsm = {
    kind: "asm",
    name: "a",
    folder: "main",
    size: 2,
    data: new Uint8Array([0x4e, 0x75]),
  };

  mem.setVar("l1", origList);
  mem.setVar("m1", origMat);
  mem.setVar("p1", origPic);
  mem.setVar("a1", origAsm);
  mem.setVar("n1", { kind: "num", value: 7 });

  assert.equal(mem.copyVar("l1", "l2").ok, true);
  assert.equal(mem.copyVar("m1", "m2").ok, true);
  assert.equal(mem.copyVar("p1", "p2").ok, true);
  assert.equal(mem.copyVar("a1", "a2").ok, true);
  assert.equal(mem.copyVar("n1", "n2").ok, true);

  origList.items[0] = { kind: "num", value: 999 };
  origMat.data[0] = 999;
  origPic.pixels[0] = 0;
  origAsm.data[0] = 0x00;

  const l2 = mem.getVar("l2");
  assert.equal(l2?.kind, "list");
  if (l2?.kind === "list") {
    assert.deepEqual(l2.items[0], { kind: "num", value: 1 });
  }
  const m2 = mem.getVar("m2");
  assert.equal(m2?.kind, "mat");
  if (m2?.kind === "mat") assert.equal(m2.data[0], 1);
  const p2 = mem.getVar("p2");
  assert.equal(p2?.kind, "pic");
  if (p2?.kind === "pic") assert.equal(p2.pixels[0], 1);
  const a2 = mem.getVar("a2");
  assert.equal(a2?.kind, "asm");
  if (a2?.kind === "asm") assert.equal(a2.data[0], 0x4e);
  assert.deepEqual(mem.getVar("n2"), { kind: "num", value: 7 });

  assertErr(mem.copyVar("doesnotexist", "dst"), "UNDEFINED_VAR");
  assert.equal(mem.archiveVar("n2").ok, true);
  assertErr(mem.copyVar("n1", "n2"), "ARCHIVED_VAR");
});

test("archiveVar and unarchiveVar fail on undefined variables", () => {
  const mem = createMemory();
  assertErr(mem.archiveVar("missing"), "UNDEFINED_VAR");
  assertErr(mem.unarchiveVar("missing"), "UNDEFINED_VAR");
});

test("loadArchiveEntries populates prgm, func, pic, asm, str and ignores raw/nameless entries", () => {
  const mem = createMemory();
  mem.loadArchiveEntries([
    makeEntry("Game", "Start", {
      kind: "prgm",
      source: "Prgm\nEndPrgm",
      unknownTags: [],
    }),
    makeEntry("Game", "Helper", {
      kind: "func",
      source: "Func\nReturn 1\nEndFunc",
      unknownTags: [],
    }),
    makeEntry("Game", "Sprite", {
      kind: "pic",
      width: 2,
      height: 2,
      pixels: new Uint8Array([1, 0, 1, 0]),
    }),
    makeEntry("Game", "Blit", {
      kind: "asm",
      size: 2,
      data: new Uint8Array([0x4e, 0x75]),
    }),
    makeEntry("", "Banner", { kind: "str", value: "Hello" }),
    makeEntry("Game", "IgnoredRaw", {
      kind: "raw",
      data: new Uint8Array([1, 2, 3]),
    }),
    makeEntry("Game", "   ", { kind: "str", value: "nameless" }),
  ]);

  assert.equal(mem.getType("game\\start"), "PRGM");
  assert.equal(mem.getType("game\\helper"), "FUNC");
  assert.equal(mem.getType("game\\sprite"), "PIC");
  assert.equal(mem.getType("game\\blit"), "ASM");
  assert.equal(mem.getType("main\\banner"), "STR");
  assert.equal(mem.getType("game\\ignoredraw"), "NONE");
});

test("persistFolder, restoreFolder, and resetSave round-trip mutable vars without clobbering archive entries", () => {
  const { backing, storage } = createFakeStorage();
  const archiveFixtures = [
    makeEntry("rpg", "play", {
      kind: "prgm",
      source: "Prgm\nEndPrgm",
      unknownTags: [],
    }),
    makeEntry("rpg", "mapstr", { kind: "str", value: "STATIC_MAP" }),
  ];

  const mem1 = createMemory({ storage, storagePrefix: "test_ti89_" });
  mem1.loadArchiveEntries(archiveFixtures);
  mem1.setFold("rpg");
  mem1.setVar("hp", { kind: "num", value: 100 });
  mem1.setVar("hero", { kind: "str", value: "Link" });
  mem1.setVar("alive", { kind: "bool", value: true });
  mem1.setVar("inv", {
    kind: "list",
    items: [
      { kind: "num", value: 1 },
      { kind: "str", value: "sword" },
    ],
  });
  mem1.setVar("grid", { kind: "mat", rows: 1, cols: 2, data: [3, 4] });
  mem1.setVar("userpic", {
    kind: "pic",
    width: 1,
    height: 1,
    pixels: new Uint8Array([1]),
  });
  mem1.setVar("mixedlist", {
    kind: "list",
    items: [{ kind: "pic", width: 1, height: 1, pixels: new Uint8Array([1]) }],
  });
  mem1.archiveVar("grid");

  assert.equal(mem1.persistFolder("rpg"), true);
  assert.equal(backing.has("test_ti89_rpg"), true);

  const mem2 = createMemory({ storage, storagePrefix: "test_ti89_" });
  mem2.loadArchiveEntries(archiveFixtures);

  // Inject colliding static key and malformed persisted entries.
  const saved = JSON.parse(backing.get("test_ti89_rpg") ?? "{}");
  Object.assign(saved.vars, {
    play: { value: { kind: "num", value: 999 }, archived: false },
    "": { value: { kind: "num", value: 1 }, archived: false },
    bad1: { value: null, archived: false },
    bad2: { value: { kind: "num", value: "nan" }, archived: false },
    bad3: { value: { kind: "str", value: 123 }, archived: false },
    bad4: { value: { kind: "bool", value: "yes" }, archived: false },
    bad5: { value: { kind: "list", items: [{ kind: "x" }] }, archived: false },
    bad6: { value: { kind: "list", items: "nope" }, archived: false },
    bad7: {
      value: { kind: "mat", rows: 2, cols: 2, data: [1] },
      archived: false,
    },
    bad8: "not_an_object",
  });
  backing.set("test_ti89_rpg", JSON.stringify(saved));

  assert.equal(mem2.restoreFolder("rpg"), true);
  assert.equal(mem2.getType("rpg\\play"), "PRGM");
  assert.deepEqual(mem2.getVar("rpg\\mapstr"), {
    kind: "str",
    value: "STATIC_MAP",
  });
  assert.deepEqual(mem2.getVar("rpg\\hp"), { kind: "num", value: 100 });
  assert.deepEqual(mem2.getVar("rpg\\hero"), { kind: "str", value: "Link" });
  assert.deepEqual(mem2.getVar("rpg\\alive"), { kind: "bool", value: true });
  assert.deepEqual(mem2.getVar("rpg\\inv"), {
    kind: "list",
    items: [
      { kind: "num", value: 1 },
      { kind: "str", value: "sword" },
    ],
  });
  assert.deepEqual(mem2.getVar("rpg\\grid"), {
    kind: "mat",
    rows: 1,
    cols: 2,
    data: [3, 4],
  });
  assertErr(
    mem2.setVar("rpg\\grid", { kind: "num", value: 0 }),
    "ARCHIVED_VAR",
  );
  assert.equal(mem2.getVar("rpg\\bad1"), undefined);
  assert.equal(mem2.getVar("rpg\\bad7"), undefined);
  assert.equal(mem2.getVar("rpg\\userpic"), undefined);
  assert.equal(mem2.getVar("rpg\\mixedlist"), undefined);

  mem2.setFold("rpg");
  mem2.resetSave();
  assert.equal(backing.has("test_ti89_rpg"), false);
  assert.equal(mem2.getVar("hp"), undefined);
  assert.equal(mem2.getVar("grid"), undefined);
  assert.equal(mem2.getType("play"), "PRGM");
  assert.deepEqual(mem2.getVar("mapstr"), { kind: "str", value: "STATIC_MAP" });

  mem2.resetSave("empty_folder");
  mem2.resetSave("   ");
});

test("persistence gracefully handles missing storage, quota errors, and corrupted payloads", () => {
  const noStoreMem = createMemory();
  noStoreMem.setVar("x", { kind: "num", value: 1 });
  assert.equal(noStoreMem.persistFolder(), false);
  assert.equal(noStoreMem.restoreFolder(), false);
  noStoreMem.resetSave();
  assert.equal(noStoreMem.getVar("x"), undefined);

  const throwingStorage = {
    getItem: () => {
      throw new Error("SecurityError");
    },
    setItem: () => {
      throw new Error("QuotaExceededError");
    },
    removeItem: () => {
      throw new Error("SecurityError");
    },
  };
  const throwMem = createMemory({ storage: throwingStorage });
  throwMem.setVar("x", { kind: "num", value: 1 });
  assert.equal(throwMem.persistFolder("main"), false);
  assert.equal(throwMem.restoreFolder("main"), false);
  throwMem.resetSave("main");

  const { backing, storage } = createFakeStorage();
  const mem = createMemory({ storage });
  assert.equal(mem.restoreFolder("main"), false);

  backing.set("prgm89_save_main", "{not valid json");
  assert.equal(mem.restoreFolder("main"), false);

  backing.set("prgm89_save_main", JSON.stringify({ wrong: true }));
  assert.equal(mem.restoreFolder("main"), false);

  backing.set("prgm89_save_main", "null");
  assert.equal(mem.restoreFolder("main"), false);

  assert.equal(mem.persistFolder("unused"), true);
  assert.equal(mem.persistFolder("   "), true);
  assert.equal(mem.restoreFolder("   "), true);
});
