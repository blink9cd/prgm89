/**
 * Tests for native in-LCD TI-89 keyboard interaction in `Dialog`, `PopUp`,
 * and `Toolbar` wait states.
 */

import assert from "node:assert/strict";
import test from "node:test";
import { createBasicBackend, TI89_KEYS } from "../src/index.js";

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

test("waiting_dialog pre-populates from memory and handles Request/DropDown keys in-LCD", () => {
  const src = [
    "main()",
    ":Prgm",
    ':"AB"→uname',
    ":2→umode",
    ":Dialog",
    ':Title "Setup"',
    ':Text "Welcome"',
    ':Request "Name",uname',
    ':DropDown "Mode",{"Easy","Med","Hard"},umode',
    ":EndDlog",
    ":ok→dok",
    ":EndPrgm",
  ].join("\n");
  const storage = makeStorage();
  const backend = createBasicBackend({ storage });
  const entry = prgm("main", src);
  assert.equal(backend.load(makeArchive([entry]), entry).ok, true);

  assert.equal(backend.step(100).state, "waiting_dialog");
  const snap0 = new Uint8Array(backend.getFramebuffer().pixels);

  // Focus starts on Request ("uname" pre-populated as "AB"): append 'C', backspace, clear, type "HI"
  backend.sendKey(TI89_KEYS.F1); // unhandled key on request ignored
  backend.sendKey(67); // 'C' -> "ABC"
  const snapAfterChar = new Uint8Array(backend.getFramebuffer().pixels);
  assert.notDeepEqual(snapAfterChar, snap0);

  backend.sendKey(TI89_KEYS.BACKSPACE); // -> "AB"
  backend.sendKey(TI89_KEYS.CLEAR); // -> ""
  backend.sendKey(TI89_KEYS.NEGATE); // -> "-"
  backend.sendKey(72); // 'H' -> "-H"
  backend.sendKey(73); // 'I' -> "-HI"

  // DOWN moves focus to DropDown ("umode" pre-populated as 2 = "Med")
  backend.sendKey(TI89_KEYS.DOWN);
  const snapDropdownFocused = new Uint8Array(backend.getFramebuffer().pixels);

  // LEFT cycles backward (2 -> 1 = "Easy"), then LEFT wraps (1 -> 3 = "Hard")
  backend.sendKey(TI89_KEYS.F1); // unhandled key on dropdown ignored
  backend.sendKey(TI89_KEYS.LEFT);
  backend.sendKey(TI89_KEYS.LEFT);
  assert.notDeepEqual(
    new Uint8Array(backend.getFramebuffer().pixels),
    snapDropdownFocused,
  );

  // RIGHT opens monochrome dropdown list; UP moves highlight; unhandled key ignored; ESC closes without committing
  backend.sendKey(TI89_KEYS.RIGHT);
  const snapListOpen = new Uint8Array(backend.getFramebuffer().pixels);
  backend.sendKey(TI89_KEYS.F1); // unhandled key while dropdown list is open
  backend.sendKey(TI89_KEYS.UP); // 3 -> 2
  assert.notDeepEqual(
    new Uint8Array(backend.getFramebuffer().pixels),
    snapListOpen,
  );
  backend.sendKey(TI89_KEYS.ESC); // closes list without canceling dialog
  assert.equal(backend.step(10).state, "waiting_dialog");

  // Reopen list with RIGHT, DOWN wraps 3 -> 1, DOWN -> 2, ENTER commits 2 and closes list
  backend.sendKey(TI89_KEYS.RIGHT);
  backend.sendKey(TI89_KEYS.DOWN);
  backend.sendKey(TI89_KEYS.DOWN);
  backend.sendKey(TI89_KEYS.ENTER);
  assert.equal(backend.step(10).state, "waiting_dialog");

  // UP wraps back to Request, ENTER submits dialog (ok = 1)
  backend.sendKey(TI89_KEYS.UP);
  backend.sendKey(TI89_KEYS.ENTER);

  assert.equal(backend.step(100).state, "halted");
  const saved = JSON.parse(
    /** @type {string} */ (storage.getItem("prgm89_save_demo")),
  );
  assert.equal(saved.vars.uname.value.value, "-HI");
  assert.equal(saved.vars.umode.value.value, 2);
  assert.equal(saved.vars.dok.value.value, 1);
});

test("waiting_dialog ESC cancels dialog and text-only dialog confirms on ENTER", () => {
  const src = [
    "main()",
    ":Prgm",
    ':"KEEP"→x',
    ":Dialog",
    ':Request "X",x',
    ":EndDlog",
    ":ok→ok1",
    ":Dialog",
    ':Text "Notice"',
    ":EndDlog",
    ":ok→ok2",
    ":EndPrgm",
  ].join("\n");
  const storage = makeStorage();
  const backend = createBasicBackend({ storage });
  const entry = prgm("main", src);
  assert.equal(backend.load(makeArchive([entry]), entry).ok, true);

  assert.equal(backend.step(100).state, "waiting_dialog");
  backend.sendKey(TI89_KEYS.CLEAR);
  backend.sendKey(TI89_KEYS.ESC); // cancel -> ok1 = 0, x remains "KEEP"

  assert.equal(backend.step(100).state, "waiting_dialog");
  // UP/DOWN on single-page text-only dialog are safe no-ops; ENTER confirms -> ok2 = 1
  backend.sendKey(TI89_KEYS.DOWN);
  backend.sendKey(TI89_KEYS.UP);
  backend.sendKey(TI89_KEYS.ENTER);

  assert.equal(backend.step(100).state, "halted");
  const saved = JSON.parse(
    /** @type {string} */ (storage.getItem("prgm89_save_demo")),
  );
  assert.equal(saved.vars.x.value.value, "KEEP");
  assert.equal(saved.vars.ok1.value.value, 0);
  assert.equal(saved.vars.ok2.value.value, 1);
});

test("waiting_dialog defaults unset and out-of-range memory values cleanly", () => {
  const src = [
    "main()",
    ":Prgm",
    ":99→badidx",
    ":Dialog",
    ':Request "Empty",unsetstr',
    ':DropDown "Bad",{"A","B"},badidx',
    ':DropDown "Unset",{"X","Y"},unsetidx',
    ":EndDlog",
    ":EndPrgm",
  ].join("\n");
  const storage = makeStorage();
  const backend = createBasicBackend({ storage });
  const entry = prgm("main", src);
  assert.equal(backend.load(makeArchive([entry]), entry).ok, true);
  assert.equal(backend.step(100).state, "waiting_dialog");
  backend.sendKey(TI89_KEYS.ENTER);
  assert.equal(backend.step(100).state, "halted");
  const saved = JSON.parse(
    /** @type {string} */ (storage.getItem("prgm89_save_demo")),
  );
  assert.equal(saved.vars.unsetstr.value.value, "");
  assert.equal(saved.vars.badidx.value.value, 1);
  assert.equal(saved.vars.unsetidx.value.value, 1);
});

test("waiting_popup handles UP/DOWN wrapping, ENTER select, and ESC cancel in-LCD", () => {
  const src = [
    "main()",
    ":Prgm",
    ':PopUp {"One","Two","Three"},p1',
    ":ok→ok1",
    ':PopUp {"A","B"},p2',
    ":ok→ok2",
    ":PopUp {},p3",
    ":ok→ok3",
    ":EndPrgm",
  ].join("\n");
  const storage = makeStorage();
  const backend = createBasicBackend({ storage });
  const entry = prgm("main", src);
  assert.equal(backend.load(makeArchive([entry]), entry).ok, true);

  assert.equal(backend.step(100).state, "waiting_popup");
  const snap0 = new Uint8Array(backend.getFramebuffer().pixels);
  backend.sendKey(TI89_KEYS.UP); // wraps 0 -> 2 ("Three")
  assert.notDeepEqual(new Uint8Array(backend.getFramebuffer().pixels), snap0);
  backend.sendKey(TI89_KEYS.DOWN); // wraps 2 -> 0 ("One")
  backend.sendKey(TI89_KEYS.DOWN); // 0 -> 1 ("Two")
  backend.sendKey(TI89_KEYS.F1); // unhandled key ignored
  backend.sendKey(TI89_KEYS.ENTER); // selects 2

  assert.equal(backend.step(100).state, "waiting_popup");
  backend.sendKey(TI89_KEYS.ESC); // cancels -> ok2 = 0

  assert.equal(backend.step(100).state, "waiting_popup");
  backend.sendKey(TI89_KEYS.DOWN); // empty popup ignores nav/enter
  backend.sendKey(TI89_KEYS.ENTER);
  assert.equal(backend.step(10).state, "waiting_popup");
  backend.sendKey(TI89_KEYS.ESC); // cancels -> ok3 = 0

  assert.equal(backend.step(100).state, "halted");
  const saved = JSON.parse(
    /** @type {string} */ (storage.getItem("prgm89_save_demo")),
  );
  assert.equal(saved.vars.p1.value.value, 2);
  assert.equal(saved.vars.ok1.value.value, 1);
  assert.equal(saved.vars.ok2.value.value, 0);
  assert.equal(saved.vars.ok3.value.value, 0);
});

test("waiting_toolbar handles F1-F5 dropdowns, UP/DOWN/LEFT/RIGHT, ENTER, and ESC in-LCD", () => {
  const src = [
    "main()",
    ":Prgm",
    ":Toolbar",
    ':Title "File"',
    ':Item "New",lnew',
    ':Item "Save",lsave',
    ':Title "Direct",ldir',
    ':Title "Empty"',
    ":EndTbar",
    ":99→picked",
    ":Goto done",
    ":Lbl lnew",
    ":1→picked",
    ":Goto done",
    ":Lbl lsave",
    ":2→picked",
    ":Goto done",
    ":Lbl ldir",
    ":3→picked",
    ":Goto done",
    ":Lbl empty",
    ":4→picked",
    ":Lbl done",
    ":EndPrgm",
  ].join("\n");
  const storage = makeStorage();
  const backend = createBasicBackend({ storage });
  const entry = prgm("main", src);
  assert.equal(backend.load(makeArchive([entry]), entry).ok, true);

  assert.equal(backend.step(100).state, "waiting_toolbar");
  const closedSnap = new Uint8Array(backend.getFramebuffer().pixels);

  // Unhandled key & out-of-range F5 when closed are ignored
  backend.sendKey(TI89_KEYS.DOWN);
  backend.sendKey(TI89_KEYS.F5);

  // Open F1 dropdown
  backend.sendKey(TI89_KEYS.F1);
  const openSnap = new Uint8Array(backend.getFramebuffer().pixels);
  assert.notDeepEqual(openSnap, closedSnap);
  const stOpen = backend.step(10);
  assert.equal(stOpen.state, "waiting_toolbar");
  assert.equal(stOpen.spec.openMenuIndex, 0);

  // Pressing F1 again toggles it closed
  backend.sendKey(TI89_KEYS.F1);
  assert.deepEqual(new Uint8Array(backend.getFramebuffer().pixels), closedSnap);

  // Reopen F1, move DOWN to "Save", UP back to "New", unhandled key ignored
  backend.sendKey(TI89_KEYS.F1);
  backend.sendKey(TI89_KEYS.DOWN);
  const downSnap = new Uint8Array(backend.getFramebuffer().pixels);
  assert.notDeepEqual(downSnap, openSnap);
  backend.sendKey(TI89_KEYS.UP);
  backend.sendKey(TI89_KEYS.BACKSPACE);

  // RIGHT switches tab to Direct, LEFT switches back to File
  backend.sendKey(TI89_KEYS.RIGHT);
  backend.sendKey(TI89_KEYS.LEFT);
  // ESC closes dropdown without dismissing toolbar
  backend.sendKey(TI89_KEYS.ESC);
  assert.equal(backend.step(10).state, "waiting_toolbar");

  // Open F1, DOWN to "Save", ENTER jumps to lsave (picked = 2)
  backend.sendKey(TI89_KEYS.F1);
  backend.sendKey(TI89_KEYS.DOWN);
  backend.sendKey(TI89_KEYS.ENTER);

  assert.equal(backend.step(100).state, "halted");
  const saved = JSON.parse(
    /** @type {string} */ (storage.getItem("prgm89_save_demo")),
  );
  assert.equal(saved.vars.picked.value.value, 2);

  // Direct F2 tab jumps immediately to ldir (picked = 3)
  backend.reset();
  assert.equal(backend.step(100).state, "waiting_toolbar");
  backend.sendKey(TI89_KEYS.F2);
  assert.equal(backend.step(100).state, "halted");
  const saved2 = JSON.parse(
    /** @type {string} */ (storage.getItem("prgm89_save_demo")),
  );
  assert.equal(saved2.vars.picked.value.value, 3);

  // Empty F3 tab is a safe no-op (stays in waiting_toolbar)
  backend.reset();
  assert.equal(backend.step(100).state, "waiting_toolbar");
  backend.sendKey(TI89_KEYS.F3);
  assert.equal(backend.step(10).state, "waiting_toolbar");

  // Open F1, LEFT wraps to Empty tab, ENTER is also a safe no-op
  backend.sendKey(TI89_KEYS.F1);
  backend.sendKey(TI89_KEYS.LEFT);
  backend.sendKey(TI89_KEYS.ENTER);
  assert.equal(backend.step(10).state, "waiting_toolbar");
});

test("waiting_toolbar activates F6 and F7 tabs on a 7-menu toolbar", () => {
  const src = [
    "main()",
    ":Prgm",
    ":Toolbar",
    ':Title "T1",l1',
    ':Title "T2",l2',
    ':Title "T3",l3',
    ':Title "T4",l4',
    ':Title "T5",l5',
    ':Title "T6",l6',
    ':Title "T7",l7',
    ":EndTbar",
    ":0→picked",
    ":Goto done",
    ":Lbl l1",
    ":1→picked",
    ":Goto done",
    ":Lbl l2",
    ":2→picked",
    ":Goto done",
    ":Lbl l3",
    ":3→picked",
    ":Goto done",
    ":Lbl l4",
    ":4→picked",
    ":Goto done",
    ":Lbl l5",
    ":5→picked",
    ":Goto done",
    ":Lbl l6",
    ":6→picked",
    ":Goto done",
    ":Lbl l7",
    ":7→picked",
    ":Lbl done",
    ":EndPrgm",
  ].join("\n");
  const storage = makeStorage();
  const backend = createBasicBackend({ storage });
  const entry = prgm("main", src);
  assert.equal(backend.load(makeArchive([entry]), entry).ok, true);

  assert.equal(backend.step(100).state, "waiting_toolbar");
  backend.sendKey(TI89_KEYS.F6);
  assert.equal(backend.step(100).state, "halted");
  const saved6 = JSON.parse(
    /** @type {string} */ (storage.getItem("prgm89_save_demo")),
  );
  assert.equal(saved6.vars.picked.value.value, 6);

  backend.reset();
  assert.equal(backend.step(100).state, "waiting_toolbar");
  backend.sendKey(TI89_KEYS.F7);
  assert.equal(backend.step(100).state, "halted");
  const saved7 = JSON.parse(
    /** @type {string} */ (storage.getItem("prgm89_save_demo")),
  );
  assert.equal(saved7.vars.picked.value.value, 7);
});
