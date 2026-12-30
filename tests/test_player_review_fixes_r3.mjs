/**
 * Regression tests for Round 10 & Round 11 Pro Review player findings:
 * - Round 10 L2: `quickSave` enforces `MAX_SNAPSHOT_BYTES` before persisting;
 *   `quickLoad` passes the raw localStorage string directly to `importSnapshot`
 *   so size bounds are enforced before `JSON.parse`, while treating `"null"`
 *   and storage read errors as no quick save available.
 * - Round 11 L1: `loadFile` and `loadSkinFile` catch `file.arrayBuffer()`
 *   rejections, surfacing an error banner for the current load and suppressing
 *   stale-sequence rejections.
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createBasicBackend } from "../src/index.js";
import { parseHeaderLine } from "../src/player/inspector_panel.js";
import {
  MAX_CATALOG_BYTES,
  fetchCatalogItems,
  selectEntryAndBackend,
} from "../src/player/loader.js";
import { MAX_SNAPSHOT_BYTES } from "../src/vm/index.js";
import {
  DEMO_HELLO_BYTES,
  buildTestSkinBytes,
  createDomHarness,
  createMockBackend,
  flushMicrotasks,
} from "./player_harness.mjs";

describe("Round 10 L2: quickSave and quickLoad enforce MAX_SNAPSHOT_BYTES", () => {
  it("rejects oversized quickSave without writing to storage or overwriting in-memory state", async () => {
    const h = createDomHarness({ html: "<prgm89-player></prgm89-player>" });
    try {
      const player = /** @type {any} */ (
        h.document.querySelector("prgm89-player")
      );
      const status = player.shadowRoot.querySelector(".prgm89-status");
      const hugePayload = "x".repeat(MAX_SNAPSHOT_BYTES + 16);
      const { backend } = createMockBackend();
      /** @type {any} */ (backend).exportSnapshot = () => ({
        version: 1,
        blob: hugePayload,
      });
      /** @type {any} */ (backend).importSnapshot = () => ({ ok: true });
      player.registerBackend(backend);
      assert.equal(await player.loadArchiveBytes(DEMO_HELLO_BYTES), true);

      assert.equal(player.quickSave(), false);
      assert.match(status.textContent ?? "", /maximum allowed size/i);
      assert.equal(h.window.localStorage.getItem("prgm89:v1:quicksave"), null);
    } finally {
      h.close();
    }
  });

  it("rejects oversized quickLoad before JSON.parse and handles 'null' and throwing storage", async () => {
    const h = createDomHarness({ html: "<prgm89-player></prgm89-player>" });
    try {
      const player = /** @type {any} */ (
        h.document.querySelector("prgm89-player")
      );
      const status = player.shadowRoot.querySelector(".prgm89-status");
      const realBackend = createBasicBackend();
      player.registerBackend(realBackend);
      assert.equal(await player.loadArchiveBytes(DEMO_HELLO_BYTES), true);

      // Oversized localStorage payload is passed raw to importSnapshot and rejected pre-parse
      const oversized = `{"blob":"${"a".repeat(MAX_SNAPSHOT_BYTES)}"}`;
      h.window.localStorage.setItem("prgm89:v1:quicksave", oversized);
      assert.equal(player.quickLoad(), false);
      assert.match(status.textContent ?? "", /maximum allowed size/i);

      // Literal "null" is treated as no quick save available
      h.window.localStorage.setItem("prgm89:v1:quicksave", "null");
      assert.equal(player.quickLoad(), false);
      assert.match(status.textContent ?? "", /no quick save/i);

      // Storage getItem throwing falls back to no quick save available
      const proto = Object.getPrototypeOf(h.window.localStorage);
      const origGetItem = proto.getItem;
      proto.getItem = () => {
        throw new Error("storage blocked");
      };
      try {
        assert.equal(player.quickLoad(), false);
        assert.match(status.textContent ?? "", /no quick save/i);
      } finally {
        proto.getItem = origGetItem;
      }
    } finally {
      h.close();
    }
  });
});

describe("Round 11 L1: loadFile and loadSkinFile catch arrayBuffer() rejections", () => {
  it("handles rejecting file.arrayBuffer() in loadFile for current and stale loads", async () => {
    const h = createDomHarness({ html: "<prgm89-player></prgm89-player>" });
    try {
      const player = /** @type {any} */ (
        h.document.querySelector("prgm89-player")
      );
      const status = player.shadowRoot.querySelector(".prgm89-status");
      const { backend } = createMockBackend();
      player.registerBackend(backend);

      // Stale-seq rejection is suppressed without overwriting the status banner
      /** @type {(err: Error) => void} */
      let rejectStale = () => {};
      const staleFile = {
        name: "stale.89p",
        size: 16,
        arrayBuffer: () =>
          new Promise((_resolve, reject) => {
            rejectStale = reject;
          }),
      };
      const stalePromise = player.loadFile(staleFile);

      // Current-seq rejection surfaces the error banner and returns false
      /** @type {(err: Error) => void} */
      let rejectCurrent = () => {};
      const currentFile = {
        name: "broken.89p",
        size: 16,
        arrayBuffer: () =>
          new Promise((_resolve, reject) => {
            rejectCurrent = reject;
          }),
      };
      const currentPromise = player.loadFile(currentFile);

      rejectStale(new Error("stale disk error"));
      assert.equal(await stalePromise, false);
      assert.equal(status.textContent ?? "", "");

      rejectCurrent(new Error("disk read failed"));
      assert.equal(await currentPromise, false);
      assert.equal(status.textContent, "Unable to read file.");
    } finally {
      h.close();
    }
  });

  it("handles rejecting file.arrayBuffer() in loadSkinFile for current and stale loads", async () => {
    const h = createDomHarness({ html: "<prgm89-player></prgm89-player>" });
    try {
      const player = /** @type {any} */ (
        h.document.querySelector("prgm89-player")
      );
      const status = player.shadowRoot.querySelector(".prgm89-status");

      // Stale-seq rejection is suppressed without overwriting the status banner
      /** @type {(err: Error) => void} */
      let rejectStale = () => {};
      const staleSkin = {
        name: "stale.skn",
        size: 16,
        arrayBuffer: () =>
          new Promise((_resolve, reject) => {
            rejectStale = reject;
          }),
      };
      const stalePromise = player.loadSkinFile(staleSkin);

      // Current-seq rejection surfaces the error banner and returns false
      /** @type {(err: Error) => void} */
      let rejectCurrent = () => {};
      const currentSkin = {
        name: "broken.skn",
        size: 16,
        arrayBuffer: () =>
          new Promise((_resolve, reject) => {
            rejectCurrent = reject;
          }),
      };
      const currentPromise = player.loadSkinFile(currentSkin);

      rejectStale(new Error("stale skin read failed"));
      assert.equal(await stalePromise, false);
      assert.equal(status.textContent ?? "", "");

      rejectCurrent(new Error("skin read failed"));
      assert.equal(await currentPromise, false);
      assert.equal(status.textContent, "Unable to read skin file.");
    } finally {
      h.close();
    }
  });
});

describe("Round 12 player review regressions (L1, L2, L3)", () => {
  it("L1: validates optional catalog entry/controls types and guards non-string entryName", async () => {
    const cat = await fetchCatalogItems(
      /** @type {any} */ (
        async () => ({
          ok: true,
          status: 200,
          arrayBuffer: async () =>
            new TextEncoder().encode(
              JSON.stringify([
                { name: "BadEntry", url: "/a.89p", entry: 42 },
                { name: "BadControls", url: "/b.89p", controls: ["Arrows"] },
                { name: "Plain", url: "/c.89p" },
                {
                  name: "Full",
                  url: "/d.89p",
                  entry: "main",
                  controls: "Arrows: move",
                },
              ]),
            ).buffer,
        })
      ),
      "/catalog.json",
    );
    assert.equal(cat.ok, true);
    if (cat.ok) {
      assert.deepEqual(cat.games, [
        { name: "Plain", url: "/c.89p" },
        {
          name: "Full",
          url: "/d.89p",
          entry: "main",
          controls: "Arrows: move",
        },
      ]);
    }

    const { backend } = createMockBackend();
    const entryA = /** @type {any} */ ({ name: "alpha", kind: "prgm" });
    const entryB = /** @type {any} */ ({ name: "beta", kind: "prgm" });
    const unpacked = /** @type {any} */ ({ entries: [entryA, entryB] });
    assert.equal(
      selectEntryAndBackend(unpacked, [backend], /** @type {any} */ (123))
        ?.entry,
      entryA,
    );
    assert.equal(selectEntryAndBackend(unpacked, [backend], "")?.entry, entryA);
    assert.equal(
      selectEntryAndBackend(unpacked, [backend], "BETA")?.entry,
      entryB,
    );
  });

  it("L2: fetchCatalogItems rejects catalogs exceeding MAX_CATALOG_BYTES", async () => {
    const oversized = new Uint8Array(MAX_CATALOG_BYTES + 1);
    const res = await fetchCatalogItems(
      /** @type {any} */ (
        async () => ({
          ok: true,
          status: 200,
          arrayBuffer: async () => oversized.buffer,
        })
      ),
      "/huge.json",
    );
    assert.equal(res.ok, false);
    if (!res.ok) {
      assert.equal(res.message, "Catalog exceeds maximum allowed size.");
    }
  });

  it("L3: loadCatalog ignores superseded responses and cancels on disconnectedCallback", async () => {
    /** @type {Array<(res: any) => void>} */
    const resolvers = [];
    const h = createDomHarness({
      fetchImpl: () =>
        new Promise((resolve) => {
          resolvers.push(resolve);
        }),
    });
    try {
      const player = /** @type {any} */ (
        h.document.createElement("prgm89-player")
      );
      h.document.body.appendChild(player);
      await flushMicrotasks();

      const firstPromise = player.loadCatalog("/first.json");
      const secondPromise = player.loadCatalog("/second.json");

      // Second catalog resolves first
      resolvers[1]({
        ok: true,
        arrayBuffer: async () =>
          new TextEncoder().encode(
            JSON.stringify([{ name: "Second", url: "/second.89p" }]),
          ).buffer,
      });
      assert.equal(await secondPromise, true);
      assert.deepEqual(player.games, [{ name: "Second", url: "/second.89p" }]);

      // Stale first catalog resolves later and is discarded
      resolvers[0]({
        ok: true,
        arrayBuffer: async () =>
          new TextEncoder().encode(
            JSON.stringify([{ name: "First", url: "/first.89p" }]),
          ).buffer,
      });
      assert.equal(await firstPromise, false);
      assert.deepEqual(player.games, [{ name: "Second", url: "/second.89p" }]);

      // Disconnecting while a catalog fetch is in flight cancels it
      const thirdPromise = player.loadCatalog("/third.json");
      player.remove();
      resolvers[2]({
        ok: true,
        arrayBuffer: async () =>
          new TextEncoder().encode(
            JSON.stringify([{ name: "Third", url: "/third.89p" }]),
          ).buffer,
      });
      assert.equal(await thirdPromise, false);
      assert.deepEqual(player.games, [{ name: "Second", url: "/second.89p" }]);
    } finally {
      h.close();
    }
  });
});

describe("Round 13 player review regressions (L1, L2)", () => {
  it("L1: fetchCatalogItems filters out items with empty or whitespace-only URLs", async () => {
    const cat = await fetchCatalogItems(
      /** @type {any} */ (
        async () => ({
          ok: true,
          status: 200,
          arrayBuffer: async () =>
            new TextEncoder().encode(
              JSON.stringify([
                { name: "Broken", url: "" },
                { name: "Space", url: "   " },
                { name: "Valid", url: "/valid.89p" },
              ]),
            ).buffer,
        })
      ),
      "/catalog.json",
    );
    assert.equal(cat.ok, true);
    if (cat.ok) {
      assert.deepEqual(cat.games, [{ name: "Valid", url: "/valid.89p" }]);
    }
  });

  it("L2: restoreLibrary parses header name when a saved skin filename strips to empty", async () => {
    const validSkinBytes = buildTestSkinBytes("Named");
    const invalidSkinBytes = new Uint8Array([1, 2, 3]);
    /** @param {Array<{ id: string, kind: string, name: string, bytes: Uint8Array, addedAt: number }>} stored */
    async function restoreWithItems(stored) {
      const h = createDomHarness();
      try {
        /** @type {any} */ (h.window).indexedDB = {
          open() {
            /** @type {any} */
            const req = {};
            queueMicrotask(() => {
              req.result = {
                objectStoreNames: { contains: () => true },
                transaction: () => ({
                  objectStore: () => ({
                    getAll() {
                      /** @type {any} */
                      const r = {};
                      queueMicrotask(() => {
                        r.result = stored;
                        r.onsuccess?.();
                      });
                      return r;
                    },
                  }),
                }),
                close() {},
              };
              req.onsuccess?.();
            });
            return req;
          },
        };
        const player = /** @type {any} */ (
          h.document.createElement("prgm89-player")
        );
        h.document.body.appendChild(player);
        await flushMicrotasks();
        return player.skins.map((/** @type {any} */ s) => s.name);
      } finally {
        h.close();
      }
    }

    assert.deepEqual(
      await restoreWithItems([
        {
          id: "skin:.skn",
          kind: "skin",
          name: ".skn",
          bytes: validSkinBytes,
          addedAt: 1,
        },
      ]),
      ["Named"],
    );
    assert.deepEqual(
      await restoreWithItems([
        {
          id: "skin:.skn",
          kind: "skin",
          name: ".skn",
          bytes: invalidSkinBytes,
          addedAt: 2,
        },
      ]),
      ["Custom Skin"],
    );
  });
});

describe("Stage 7 Security #2: linear header parsing in inspector_panel", () => {
  it("parses valid headers and rejects pathological whitespace in linear time", () => {
    assert.deepEqual(parseHeaderLine("// main\\demo"), {
      folder: "main",
      name: "demo",
    });
    assert.equal(parseHeaderLine(":Disp 1"), null);
    assert.equal(parseHeaderLine("//nospace\\demo"), null);
    assert.equal(parseHeaderLine("// \\demo"), null);
    assert.equal(parseHeaderLine("// main\\"), null);
    assert.equal(parseHeaderLine("// no-backslash"), null);

    const evil = "// " + " ".repeat(50000);
    const t0 = performance.now();
    assert.equal(parseHeaderLine(evil), null);
    const elapsedMs = performance.now() - t0;
    assert.ok(
      elapsedMs < 50,
      `Expected linear time < 50ms, took ${elapsedMs}ms`,
    );
  });
});
