/**
 * Regression tests for Milestone 8 polish items:
 * - Inspector multi-entry active-line resolution and DOM memoization
 * - Pending library clearing, dropdown selection preservation, and IDB resilience
 * - Diamond modifier `.skn` parity, snapshot codec bounds, and UI/a11y polish
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { renderGameOptions } from "../src/player/dom.js";
import {
  buildInspectorPanel,
  renderInspectorPanel,
} from "../src/player/inspector_panel.js";
import {
  deleteLibraryItem,
  getLibraryItem,
  listLibraryItems,
  saveLibraryItem,
} from "../src/player/library_db.js";
import {
  DEMO_HELLO_BYTES,
  buildTestSkinBytes,
  createDomHarness,
} from "./player_harness.mjs";

describe("Inspector multi-entry line resolution and DOM memoization", () => {
  it("highlights exact 1-based line across multi-entry archives and reuses DOM spans in place", () => {
    const h = createDomHarness({ html: "<div></div>" });
    try {
      const refs = buildInspectorPanel(h.document);
      const multiSource = [
        "// main\\helper",
        "helper()",
        ":Prgm",
        ':Disp "H"',
        ":EndPrgm",
        "",
        "// sub\\game",
        "game()",
        ":Prgm",
        ":1→x",
        ':Pause "GO"',
        ":EndPrgm",
      ].join("\n");

      const baseDbg = {
        program: "game",
        folder: "sub",
        line: 4,
        state: /** @type {const} */ ("waiting_pause"),
        vars: [{ name: "x", type: "NUM", preview: "1" }],
      };

      renderInspectorPanel(refs, multiSource, baseDbg);
      const active1 = refs.sourceCode.querySelector(
        ".prgm89-source-line-active",
      );
      assert.equal(active1?.textContent?.trim(), ':Pause "GO"');
      const firstSpan = refs.sourceCode.children[0];
      const firstTable = refs.inspectorVars.firstChild;

      // Identical state re-render is a complete DOM no-op
      renderInspectorPanel(refs, multiSource, { ...baseDbg });
      assert.equal(refs.sourceCode.children[0], firstSpan);
      assert.equal(refs.inspectorVars.firstChild, firstTable);

      // Moving only the active line toggles class in place without rebuilding spans
      renderInspectorPanel(refs, multiSource, { ...baseDbg, line: 3 });
      assert.equal(refs.sourceCode.children[0], firstSpan);
      assert.equal(
        refs.sourceCode
          .querySelector(".prgm89-source-line-active")
          ?.textContent?.trim(),
        ":1→x",
      );

      // Folder fallback matches program header even when active folder changed
      renderInspectorPanel(refs, multiSource, {
        ...baseDbg,
        folder: "other",
        line: 2,
      });
      assert.equal(
        refs.sourceCode
          .querySelector(".prgm89-source-line-active")
          ?.textContent?.trim(),
        ":Prgm",
      );

      // Unknown program, null program, and out-of-bounds line highlight nothing
      renderInspectorPanel(refs, multiSource, {
        ...baseDbg,
        program: "missing",
        line: 1,
      });
      assert.equal(
        refs.sourceCode.querySelector(".prgm89-source-line-active"),
        null,
      );
      renderInspectorPanel(refs, multiSource, {
        ...baseDbg,
        program: null,
        line: 1,
      });
      assert.equal(
        refs.sourceCode.querySelector(".prgm89-source-line-active"),
        null,
      );
      renderInspectorPanel(refs, multiSource, {
        ...baseDbg,
        program: "helper",
        line: 99,
      });
      assert.equal(
        refs.sourceCode.querySelector(".prgm89-source-line-active"),
        null,
      );

      // Raw source without headers uses 1-based line directly and bounds-checks it
      renderInspectorPanel(refs, "a\nb", { ...baseDbg, line: 2 });
      assert.equal(
        refs.sourceCode.querySelector(".prgm89-source-line-active")
          ?.textContent,
        "b",
      );
      renderInspectorPanel(refs, "a\nb", { ...baseDbg, line: 5 });
      assert.equal(
        refs.sourceCode.querySelector(".prgm89-source-line-active"),
        null,
      );
    } finally {
      h.close();
    }
  });
});

describe("Pending library clearing, dropdown preservation, and IDB resilience", () => {
  it("clears pendingLibrary on non-local loads and preserves dropdown selection", async () => {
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
      const sr = player.shadowRoot;
      const keepBtn = sr.querySelector(".prgm89-keep-library-btn");
      const localGame = {
        name: "drop.89p",
        size: DEMO_HELLO_BYTES.byteLength,
        arrayBuffer: async () => DEMO_HELLO_BYTES.buffer.slice(0),
      };
      assert.equal(await player.loadFile(localGame), true);
      assert.equal(keepBtn.disabled, false);

      // Non-local loadArchiveBytes clears pendingLibrary
      assert.equal(await player.loadArchiveBytes(DEMO_HELLO_BYTES), true);
      assert.equal(keepBtn.disabled, true);

      // clearSkin also clears pendingLibrary
      assert.equal(await player.loadFile(localGame), true);
      assert.equal(keepBtn.disabled, false);
      player.clearSkin();
      assert.equal(keepBtn.disabled, true);

      // Skin file with dot-only name falls back to parsed skin name / Custom Skin
      const skinBytes = buildTestSkinBytes("NamedSkin");
      assert.equal(
        await player.loadSkinFile({
          name: ".skn",
          size: skinBytes.byteLength,
          arrayBuffer: async () =>
            skinBytes.buffer.slice(
              skinBytes.byteOffset,
              skinBytes.byteOffset + skinBytes.byteLength,
            ),
        }),
        true,
      );
      assert.equal(player.skins[player.skins.length - 1].name, "NamedSkin");

      const namelessBytes = buildTestSkinBytes("");
      assert.equal(
        await player.loadSkinFile({
          name: ".skn",
          size: namelessBytes.byteLength,
          arrayBuffer: async () =>
            namelessBytes.buffer.slice(
              namelessBytes.byteOffset,
              namelessBytes.byteOffset + namelessBytes.byteLength,
            ),
        }),
        true,
      );
      assert.equal(player.skins[player.skins.length - 1].name, "Custom Skin");

      // Saving a dot-only `.skn` name exercises toSkinDisplayName fallback
      /** @type {any} */ (h.window).indexedDB = {
        open() {
          /** @type {any} */
          const req = {};
          queueMicrotask(() => {
            req.result = {
              transaction() {
                /** @type {any} */
                const tx = {
                  oncomplete: null,
                  objectStore: () => ({
                    put() {
                      /** @type {any} */
                      const r = {};
                      queueMicrotask(() => {
                        r.onsuccess?.();
                        queueMicrotask(() => tx.oncomplete?.());
                      });
                      return r;
                    },
                  }),
                };
                return tx;
              },
              close() {},
            };
            req.onsuccess?.();
          });
          return req;
        },
      };
      assert.equal(await player.keepInLibrary(), true);

      // renderGameOptions preserves selected value when still present, resets when gone
      const sel = sr.querySelector(".prgm89-game-select");
      renderGameOptions(sel, [{ name: "A" }, { name: "B" }]);
      sel.value = "1";
      renderGameOptions(sel, [{ name: "A" }, { name: "B" }, { name: "C" }]);
      assert.equal(sel.value, "1");
      renderGameOptions(sel, [{ name: "A" }]);
      assert.equal(sel.value, "");
    } finally {
      h.close();
    }
  });

  it("handles IDB onblocked, synchronous transaction throws, and deterministic sorting", async () => {
    const blockedHost = {
      indexedDB: {
        open() {
          /** @type {any} */
          const req = {};
          queueMicrotask(() => req.onblocked?.());
          return req;
        },
      },
    };
    assert.deepEqual(
      await listLibraryItems(undefined, /** @type {any} */ (blockedHost)),
      [],
    );

    let closeCount = 0;
    const throwingTxHost = {
      indexedDB: {
        open() {
          /** @type {any} */
          const req = {};
          queueMicrotask(() => {
            req.result = {
              transaction() {
                throw new Error("tx failed");
              },
              close() {
                closeCount += 1;
              },
            };
            req.onsuccess?.();
          });
          return req;
        },
      },
    };
    const hostAny = /** @type {any} */ (throwingTxHost);
    assert.equal(
      await saveLibraryItem(
        { kind: "game", name: "a.89p", bytes: new Uint8Array([1]) },
        hostAny,
      ),
      false,
    );
    assert.deepEqual(await listLibraryItems(undefined, hostAny), []);
    assert.equal(await getLibraryItem("game:a.89p", hostAny), null);
    assert.equal(await deleteLibraryItem("game:a.89p", hostAny), false);
    assert.equal(closeCount, 4);

    const records = [
      {
        id: "game:beta",
        kind: "game",
        name: "beta",
        bytes: new Uint8Array([1]),
        addedAt: 1,
      },
      {
        id: "game:alpha1",
        kind: "game",
        name: "alpha",
        bytes: new Uint8Array([1]),
        addedAt: 2,
      },
      {
        id: "game:Alpha",
        kind: "game",
        name: "Alpha",
        bytes: new Uint8Array([1]),
        addedAt: 3,
      },
      {
        id: "game:alpha2",
        kind: "game",
        name: "alpha",
        bytes: new Uint8Array([1]),
        addedAt: 4,
      },
      {
        id: "game:Zeta",
        kind: "game",
        name: "Zeta",
        bytes: new Uint8Array([1]),
        addedAt: 5,
      },
      {
        id: "game:zeta",
        kind: "game",
        name: "zeta",
        bytes: new Uint8Array([1]),
        addedAt: 6,
      },
    ];
    const sortHost = {
      indexedDB: {
        open() {
          /** @type {any} */
          const req = {};
          queueMicrotask(() => {
            req.result = {
              transaction: () => ({
                objectStore: () => ({
                  getAll() {
                    /** @type {any} */
                    const r = {};
                    queueMicrotask(() => {
                      r.result = records;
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
      },
    };
    const sorted = await listLibraryItems(
      undefined,
      /** @type {any} */ (sortHost),
    );
    assert.deepEqual(
      sorted.map((i) => i.name),
      ["Alpha", "alpha", "alpha", "beta", "Zeta", "zeta"],
    );
  });
});
