/**
 * Unit and JSDOM tests for `src/player/library_db.js` and Drop-to-Library
 * persistence in `<prgm89-player>` (IndexedDB + macOS native hook).
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  LIBRARY_DB_NAME,
  deleteLibraryItem,
  getLibraryItem,
  isLibraryDbAvailable,
  listLibraryItems,
  makeLibraryItemId,
  saveLibraryItem,
} from "../src/player/library_db.js";
import {
  DEMO_HELLO_BYTES,
  buildTestSkinBytes,
  createDomHarness,
  flushMicrotasks,
} from "./player_harness.mjs";

/**
 * Create a lightweight in-memory `IDBFactory` mock supporting open, upgrade,
 * put, get, getAll, delete, and fault injection.
 *
 * @param {object} [options]
 * @param {boolean} [options.failOpen]
 * @param {boolean} [options.failRequest]
 * @param {boolean} [options.abortTx]
 * @param {boolean} [options.throwOnOpen]
 * @param {boolean} [options.forceUpgrade]
 * @param {Map<string, unknown>} [options.backing]
 */
function createMockIndexedDb(options = {}) {
  /** @type {Map<string, unknown>} */
  const backing = options.backing ?? new Map();
  let storeExists = backing.size > 0;

  /** @param {() => unknown} run @param {() => void} onSettled */
  function makeReq(run, onSettled) {
    /** @type {any} */
    const req = {
      result: undefined,
      error: null,
      onsuccess: null,
      onerror: null,
    };
    queueMicrotask(() => {
      if (options.failRequest) {
        req.error = new Error("idb-req-fail");
        req.onerror?.({ target: req });
      } else {
        req.result = run();
        req.onsuccess?.({ target: req });
      }
      queueMicrotask(onSettled);
    });
    return req;
  }

  const db = {
    objectStoreNames: { contains: () => storeExists },
    createObjectStore() {
      storeExists = true;
      return {};
    },
    transaction() {
      /** @type {any} */
      const tx = {
        oncomplete: null,
        onerror: null,
        onabort: null,
        objectStore() {
          /** @param {() => unknown} run */
          const runOp = (run) =>
            makeReq(run, () => {
              if (options.failRequest) {
                tx.onerror?.({ target: tx });
              } else if (options.abortTx) {
                tx.onabort?.({ target: tx });
              } else {
                tx.oncomplete?.({ target: tx });
              }
            });
          return {
            put(/** @type {any} */ val) {
              return runOp(() => {
                backing.set(val.id, val);
                return val.id;
              });
            },
            get(/** @type {string} */ key) {
              return runOp(() => backing.get(key));
            },
            getAll() {
              return runOp(() => [...backing.values()]);
            },
            delete(/** @type {string} */ key) {
              return runOp(() => {
                backing.delete(key);
                return undefined;
              });
            },
          };
        },
      };
      return tx;
    },
    close() {},
  };

  return {
    backing,
    indexedDB: {
      open() {
        if (options.throwOnOpen) {
          throw new Error("SecurityError");
        }
        /** @type {any} */
        const req = {
          result: db,
          error: null,
          onupgradeneeded: null,
          onsuccess: null,
          onerror: null,
        };
        queueMicrotask(() => {
          if (options.failOpen) {
            req.error = new Error("open-failed");
            req.onerror?.({ target: req });
            return;
          }
          if (!storeExists || options.forceUpgrade) {
            req.onupgradeneeded?.({ target: req });
          }
          req.onsuccess?.({ target: req });
        });
        return req;
      },
    },
  };
}

describe("library_db.js IndexedDB helper", () => {
  it("falls back gracefully when indexedDB is unavailable or fails", async () => {
    assert.equal(LIBRARY_DB_NAME, "prgm89_library");
    assert.equal(makeLibraryItemId("game", "demo.89p"), "game:demo.89p");
    assert.equal(isLibraryDbAvailable(null), false);
    assert.equal(isLibraryDbAvailable({}), false);

    const hostile = {};
    Object.defineProperty(hostile, "indexedDB", {
      get() {
        throw new Error("denied");
      },
    });
    assert.equal(isLibraryDbAvailable(/** @type {any} */ (hostile)), false);

    const sample = {
      kind: /** @type {const} */ ("game"),
      name: "demo.89p",
      bytes: DEMO_HELLO_BYTES,
    };
    assert.equal(await saveLibraryItem(sample, {}), false);
    assert.deepEqual(await listLibraryItems(undefined, {}), []);
    assert.equal(await getLibraryItem("game:demo.89p", {}), null);
    assert.equal(await deleteLibraryItem("game:demo.89p", {}), false);

    const openFail = createMockIndexedDb({ failOpen: true });
    assert.equal(await saveLibraryItem(sample, openFail), false);
    assert.deepEqual(await listLibraryItems(undefined, openFail), []);

    const throwOpen = createMockIndexedDb({ throwOnOpen: true });
    assert.equal(await saveLibraryItem(sample, throwOpen), false);

    const reqFail = createMockIndexedDb({ failRequest: true });
    assert.equal(await saveLibraryItem(sample, reqFail), false);
    assert.deepEqual(await listLibraryItems(undefined, reqFail), []);
    assert.equal(await getLibraryItem("game:demo.89p", reqFail), null);
    assert.equal(await deleteLibraryItem("game:demo.89p", reqFail), false);

    // Commit-time transaction abort must cause saveLibraryItem to return false
    const abortTx = createMockIndexedDb({ abortTx: true });
    assert.equal(await saveLibraryItem(sample, abortTx), false);
  });

  it("round-trips games and skins, skips malformed records, and handles upgrade when store exists", async () => {
    const idbHost = createMockIndexedDb({ forceUpgrade: true });
    assert.equal(isLibraryDbAvailable(idbHost), true);

    const skinBytes = buildTestSkinBytes("Saved Skin");
    assert.equal(
      await saveLibraryItem(
        { kind: "game", name: "hello.89p", bytes: DEMO_HELLO_BYTES },
        idbHost,
      ),
      true,
    );
    assert.equal(
      await saveLibraryItem(
        { kind: "skin", name: "Saved Skin.skn", bytes: skinBytes },
        idbHost,
      ),
      true,
    );

    // Malformed & non-numeric addedAt records
    idbHost.backing.set("bad:null", null);
    idbHost.backing.set("bad:1", { id: "bad:1", kind: "other" });
    idbHost.backing.set("game:legacy.89p", {
      id: "game:legacy.89p",
      kind: "game",
      name: "legacy.89p",
      bytes: DEMO_HELLO_BYTES,
      addedAt: "not-a-number",
    });
    assert.equal(await getLibraryItem("bad:1", idbHost), null);
    const legacy = await getLibraryItem("game:legacy.89p", idbHost);
    assert.equal(legacy?.addedAt, 0);

    const all = await listLibraryItems(undefined, idbHost);
    assert.equal(all.length, 3);
    const gamesOnly = await listLibraryItems("game", idbHost);
    assert.equal(gamesOnly.length, 2);

    const fetched = await getLibraryItem("skin:Saved Skin.skn", idbHost);
    assert.ok(fetched);
    assert.deepEqual(fetched.bytes, skinBytes);

    assert.equal(await deleteLibraryItem("game:hello.89p", idbHost), true);
    assert.equal(await getLibraryItem("game:hello.89p", idbHost), null);
  });
});

describe("Drop-to-Library workflow in <prgm89-player>", () => {
  it("persists local games and skins to IndexedDB, updates duplicates, auto-restores, and warns when unavailable", async () => {
    const sharedBacking = new Map();
    const skinBytes = buildTestSkinBytes("Lib Skin");
    const h = createDomHarness();
    try {
      const origGetContext = h.window.HTMLCanvasElement.prototype.getContext;
      h.window.HTMLCanvasElement.prototype.getContext = function getContext(t) {
        const ctx = origGetContext.call(this, t);
        if (ctx) ctx.drawImage = () => {};
        return ctx;
      };
      /** @type {any} */ (h.window).createImageBitmap = async () => ({
        close() {},
      });

      const player = /** @type {any} */ (
        h.document.createElement("prgm89-player")
      );
      h.document.body.appendChild(player);

      const keepBtn = player.shadowRoot.querySelector(
        ".prgm89-keep-library-btn",
      );
      const status = player.shadowRoot.querySelector(".prgm89-status");
      assert.equal(keepBtn.disabled, true);
      assert.equal(await player.keepInLibrary(), false);

      // Load local .89p while IndexedDB is unavailable -> Keep warns cleanly
      const localGame = {
        name: "mygame.89p",
        size: DEMO_HELLO_BYTES.byteLength,
        arrayBuffer: async () => DEMO_HELLO_BYTES.buffer.slice(0),
      };
      assert.equal(await player.loadFile(localGame), true);
      assert.equal(keepBtn.disabled, false);
      assert.equal(await player.keepInLibrary(), false);
      assert.match(status.textContent ?? "", /unavailable/i);

      // Enable IndexedDB -> Keep saves game and adds/selects in gameSelect
      const mockIdb = createMockIndexedDb({ backing: sharedBacking });
      /** @type {any} */ (h.window).indexedDB = mockIdb.indexedDB;

      keepBtn.click();
      await flushMicrotasks(16);
      assert.equal(keepBtn.disabled, true);
      assert.equal(
        player.games.some((/** @type {any} */ g) => g.name === "mygame.89p"),
        true,
      );

      // Saving the same game name again updates in place without duplicating
      assert.equal(await player.loadFile(localGame), true);
      assert.equal(await player.keepInLibrary(), true);
      assert.equal(
        player.games.filter((/** @type {any} */ g) => g.name === "mygame.89p")
          .length,
        1,
      );

      // Load local .skn and Keep in Library (new + overwrite, single read, no duplicate)
      let skinReadCount = 0;
      const localSkin = {
        name: "LibSkin.skn",
        size: skinBytes.byteLength,
        arrayBuffer: async () => {
          skinReadCount += 1;
          return skinBytes.buffer.slice(
            skinBytes.byteOffset,
            skinBytes.byteOffset + skinBytes.byteLength,
          );
        },
      };
      assert.equal(await player.loadFile(localSkin), true);
      assert.equal(skinReadCount, 1);
      assert.equal(await player.keepInLibrary(), true);
      assert.equal(
        player.skins.filter((/** @type {any} */ s) => s.name === "LibSkin")
          .length,
        1,
      );
      assert.equal(await player.loadSkinFile(localSkin), true);
      assert.equal(skinReadCount, 2);
      // Clearing skins before Keep still appends the saved skin cleanly
      player.skins = [];
      assert.equal(await player.keepInLibrary(), true);
      assert.equal(
        player.skins.filter((/** @type {any} */ s) => s.name === "LibSkin")
          .length,
        1,
      );

      // Fresh <prgm89-player> auto-restores both game and skin on connect; second restore is idempotent
      const player2 = /** @type {any} */ (
        h.document.createElement("prgm89-player")
      );
      h.document.body.appendChild(player2);
      await flushMicrotasks(16);
      assert.equal(
        player2.games.some((/** @type {any} */ g) => g.name === "mygame.89p"),
        true,
      );
      assert.equal(
        player2.skins.some((/** @type {any} */ s) => s.name === "LibSkin"),
        true,
      );
      assert.equal(await player2.restoreLibrary(), 2);

      // macOS native hook overrides IndexedDB (both false and true outcomes)
      /** @type {Array<{ kind: string, name: string }>} */
      const nativeSaved = [];
      player.onSaveToLibrary = async () => false;
      assert.equal(await player.loadFile(localGame), true);
      assert.equal(await player.keepInLibrary(), false);
      assert.equal(keepBtn.disabled, false);

      player.onSaveToLibrary = async (/** @type {any} */ item) => {
        nativeSaved.push({ kind: item.kind, name: item.name });
        return true;
      };
      assert.equal(await player.keepInLibrary(), true);
      assert.equal(keepBtn.disabled, true);
      assert.match(status.textContent ?? "", /saving mygame\.89p to library/i);
      assert.deepEqual(nativeSaved, [{ kind: "game", name: "mygame.89p" }]);
    } finally {
      h.close();
    }
  });

  it("preserves restored IndexedDB games when data-catalog resolves asynchronously", async () => {
    const sharedBacking = new Map();
    const idbHost = createMockIndexedDb({ backing: sharedBacking });
    await saveLibraryItem(
      { kind: "game", name: "saved_local.89p", bytes: DEMO_HELLO_BYTES },
      idbHost,
    );

    /** @type {(v: unknown) => void} */
    let resolveCatalog = () => {};
    const catalogPromise = new Promise((resolve) => {
      resolveCatalog = resolve;
    });
    const h = createDomHarness({
      fetchImpl: () => catalogPromise,
    });
    try {
      /** @type {any} */ (h.window).indexedDB = idbHost.indexedDB;
      const player = /** @type {any} */ (
        h.document.createElement("prgm89-player")
      );
      player.setAttribute("data-catalog", "/catalog.json");
      h.document.body.appendChild(player);

      resolveCatalog({
        ok: true,
        arrayBuffer: async () =>
          new TextEncoder().encode(
            JSON.stringify([{ name: "Remote Demo", url: "/remote.89p" }]),
          ).buffer,
      });
      await flushMicrotasks(16);

      const names = player.games.map((/** @type {any} */ g) => g.name);
      assert.deepEqual(names, ["Remote Demo", "saved_local.89p"]);
    } finally {
      h.close();
    }
  });

  it("disambiguates restored local games that collide with URL-backed catalog entries", async () => {
    const sharedBacking = new Map();
    const idbHost = createMockIndexedDb({ backing: sharedBacking });
    await saveLibraryItem(
      { kind: "game", name: "Snake89", bytes: DEMO_HELLO_BYTES },
      idbHost,
    );
    const h = createDomHarness({
      html: "<prgm89-player></prgm89-player>",
    });
    try {
      /** @type {any} */ (h.window).indexedDB = idbHost.indexedDB;
      const player = /** @type {any} */ (
        h.document.querySelector("prgm89-player")
      );
      player.games = [{ name: "Snake89", url: "./demo_snake89.89p" }];
      assert.equal(await player.restoreLibrary(), 1);
      assert.equal(
        player.games.some(
          (/** @type {any} */ g) => g.name === "Snake89" && Boolean(g.url),
        ),
        true,
      );
      assert.equal(
        player.games.some(
          (/** @type {any} */ g) => g.name === "Snake89 (local)" && !g.url,
        ),
        true,
      );
      // Calling restoreLibrary again does not duplicate the disambiguated local entry
      assert.equal(await player.restoreLibrary(), 1);
      assert.equal(
        player.games.filter(
          (/** @type {any} */ g) => g.name === "Snake89 (local)",
        ).length,
        1,
      );
    } finally {
      h.close();
    }
  });
});
