/**
 * Regression tests for Round 1 Pro Review player, loader, and macOS boot fixes:
 * - M4: `sendKey()` refreshes `#waitStatus` while paused for LCD hit-testing
 * - M5: monotonic `loadSeq` guard prevents stale async loads from overwriting newer loads
 * - M6: failed `loadArchiveBytes` leaves the active running loop and `#waitStatus` intact
 * - M8 & N1: stable identity selection in `renderGameOptions`, `app_boot.js` sync, `lastGameValue` sync
 * - L10: `Content-Length` pre-check, streamed byte-limit enforcement, and catalog validation
 * - N5: native `keepInLibrary` clears pending bytes after handoff
 */

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { createErrorResult } from "../src/backend.js";
import { TI89_KEYS, createBasicBackend } from "../src/index.js";
import { renderGameOptions } from "../src/player/dom.js";
import {
  MAX_FILE_BYTES,
  fetchArchiveBytes,
  fetchCatalogItems,
  readResponseBytesWithLimit,
} from "../src/player/loader.js";
import { fetchSkinBytes } from "../src/player/skin_decode.js";
import {
  DEMO_HELLO_BYTES,
  createDomHarness,
  createMockBackend,
  flushMicrotasks,
} from "./player_harness.mjs";

describe("Round 1 review regressions: sendKey, loadSeq, failed load preservation", () => {
  it("M4: refreshes #waitStatus inside sendKey() while paused so LCD clicks hit updated toolbar", async () => {
    const h = createDomHarness({ html: "<prgm89-player></prgm89-player>" });
    try {
      const player = /** @type {any} */ (
        h.document.querySelector("prgm89-player")
      );
      const realBackend = createBasicBackend();
      const origLoad = realBackend.load.bind(realBackend);
      realBackend.load = () => {
        const entry = {
          folder: "main",
          name: "tb",
          typeId: 0x12,
          attributes: 0,
          kind: /** @type {const} */ ("prgm"),
          source:
            'tb()\n:Prgm\n:ToolBar\n:Title "File"\n:Item "Go",lgo\n:EndTBar\n:Lbl lgo\n:1→picked\n:EndPrgm',
          unknownTags: [],
        };
        return origLoad(
          {
            ok: true,
            magic: "**TI89**",
            defaultFolder: "main",
            comment: "",
            entries: [entry],
          },
          entry,
        );
      };
      player.registerBackend(realBackend);
      player.setSpeed("turbo");
      assert.equal(await player.loadArchiveBytes(DEMO_HELLO_BYTES), true);
      h.flushRaf(); // enters waiting_toolbar (closed)

      // Pause the player, then press F1 to open dropdown menu 0 while paused
      player.setPaused(true);
      player.sendKey(TI89_KEYS.F1);
      assert.equal(h.getPendingRafCount(), 0);

      // Click item 0 inside the opened dropdown (LCD y=20 -> clientY=40 on 320x200 rect)
      const canvas = player.shadowRoot.querySelector("canvas");
      canvas.dispatchEvent(
        new h.window.MouseEvent("click", { clientX: 20, clientY: 40 }),
      );
      player.setPaused(false);
      h.flushRaf();
      assert.equal(
        realBackend.getDebugState().vars.find((v) => v.name === "picked")
          ?.preview,
        "1",
      );
    } finally {
      h.close();
    }
  });

  it("M5: discards stale loadFromUrl and loadFile results when a newer load supersedes them", async () => {
    /** @type {(v: unknown) => void} */
    let resolveSlow = () => {};
    const slowPromise = new Promise((r) => {
      resolveSlow = r;
    });
    const h = createDomHarness({
      fetchImpl: (url) => {
        if (url === "/slow.89p") {
          return slowPromise;
        }
        return Promise.resolve({
          ok: true,
          status: 200,
          arrayBuffer: async () => DEMO_HELLO_BYTES.buffer.slice(0),
        });
      },
    });
    try {
      const player = /** @type {any} */ (
        h.document.createElement("prgm89-player")
      );
      const { backend, calls } = createMockBackend();
      player.registerBackend(backend);
      h.document.body.appendChild(player);

      const slowLoad = player.loadFromUrl("/slow.89p");
      assert.equal(await player.loadArchiveBytes(DEMO_HELLO_BYTES), true);
      const loadsAfterFast = calls.filter((c) => c.type === "load").length;

      resolveSlow({
        ok: true,
        status: 200,
        arrayBuffer: async () => DEMO_HELLO_BYTES.buffer.slice(0),
      });
      assert.equal(await slowLoad, false);
      assert.equal(
        calls.filter((c) => c.type === "load").length,
        loadsAfterFast,
      );

      // Slow loadFile superseded by a newer loadArchiveBytes is also discarded
      /** @type {(v: ArrayBuffer) => void} */
      let resolveFileBuf = () => {};
      const slowFile = {
        name: "slow.89p",
        size: DEMO_HELLO_BYTES.byteLength,
        arrayBuffer: () =>
          new Promise((r) => {
            resolveFileBuf = r;
          }),
      };
      const slowFileLoad = player.loadFile(/** @type {any} */ (slowFile));
      assert.equal(await player.loadArchiveBytes(DEMO_HELLO_BYTES), true);
      const loadsAfterSecond = calls.filter((c) => c.type === "load").length;
      resolveFileBuf(DEMO_HELLO_BYTES.buffer.slice(0));
      assert.equal(await slowFileLoad, false);
      assert.equal(
        calls.filter((c) => c.type === "load").length,
        loadsAfterSecond,
      );
    } finally {
      h.close();
    }
  });

  it("M6: failed loadArchiveBytes does not freeze the currently running program or clear waitStatus", async () => {
    const h = createDomHarness({ html: "<prgm89-player></prgm89-player>" });
    try {
      const player = /** @type {any} */ (
        h.document.querySelector("prgm89-player")
      );
      const { backend, calls } = createMockBackend({
        statuses: [{ state: "running" }, { state: "running" }],
      });
      player.registerBackend(backend);
      assert.equal(await player.loadArchiveBytes(DEMO_HELLO_BYTES), true);
      assert.equal(h.getPendingRafCount(), 1);

      // Corrupt archive fails without stopping the active rAF loop
      assert.equal(
        await player.loadArchiveBytes(new Uint8Array([1, 2])),
        false,
      );
      assert.equal(h.getPendingRafCount(), 1);

      // Failing backend load also leaves active rAF loop intact
      const failingBackend = createMockBackend({
        name: "fail-only",
        canRun: () => true,
        load: () => createErrorResult("BAD_LOAD", "broken"),
      });
      player.registerBackend(failingBackend.backend);
      assert.equal(await player.loadArchiveBytes(DEMO_HELLO_BYTES), false);
      assert.equal(h.getPendingRafCount(), 1);

      h.flushRaf();
      assert.ok(calls.some((c) => c.type === "step"));
    } finally {
      h.close();
    }
  });
});

describe("Round 1 review regressions: catalog identity, lastGameValue, byte limits, native keepInLibrary", () => {
  it("M8 & N1: preserves selection by game identity on reorder and syncs lastGameValue after loadFromUrl", async () => {
    const h = createDomHarness({
      fetchImpl: async (url) => {
        if (url === "/good.89p") {
          return {
            ok: true,
            status: 200,
            arrayBuffer: async () => DEMO_HELLO_BYTES.buffer.slice(0),
          };
        }
        return { ok: false, status: 404 };
      },
    });
    try {
      const player = /** @type {any} */ (
        h.document.createElement("prgm89-player")
      );
      h.document.body.appendChild(player);
      const select = player.shadowRoot.querySelector(".prgm89-game-select");

      player.games = [
        { name: "Good", url: "/good.89p" },
        { name: "Missing", url: "/missing.89p" },
      ];
      // Programmatic loadFromUrl syncs select.value and lastGameValue
      assert.equal(await player.loadFromUrl("/good.89p"), true);
      assert.equal(select.value, "0");

      // Reordering/prepending a new game keeps "Good" selected at its new index
      renderGameOptions(select, [
        { name: "Alpha", url: "/alpha.89p" },
        { name: "Good", url: "/good.89p" },
        { name: "Missing", url: "/missing.89p" },
      ]);
      assert.equal(select.value, "1");

      // Removing the selected game resets selection to ""
      renderGameOptions(select, [{ name: "Alpha", url: "/alpha.89p" }]);
      assert.equal(select.value, "");

      // Restore games, load via loadFromUrl, then fail a select change -> reverts to "0" not ""
      player.games = [
        { name: "Good", url: "/good.89p" },
        { name: "Missing", url: "/missing.89p" },
      ];
      assert.equal(await player.loadFromUrl("/good.89p"), true);
      select.value = "1";
      select.dispatchEvent(new h.window.Event("change"));
      await flushMicrotasks();
      assert.equal(select.value, "0");

      // Verify mac_app/app_boot.js orders bundled demos first and wires setControlsHint
      const appBoot = readFileSync(
        new URL("../mac_app/app_boot.js", import.meta.url),
        "utf8",
      );
      assert.match(appBoot, /setControlsHint/);
      assert.match(appBoot, /\[\.\.\.BUNDLED_DEMOS,\s*\.\.\.userGames\]/);
    } finally {
      h.close();
    }
  });

  it("L10: enforces Content-Length, streamed reader byte limits, arrayBuffer fallback, and catalog schema", async () => {
    // 1. Content-Length pre-check rejects before reading body
    let bodyRead = false;
    const headerTooBig = await readResponseBytesWithLimit(
      /** @type {any} */ ({
        headers: { get: () => String(MAX_FILE_BYTES + 1) },
        arrayBuffer: async () => {
          bodyRead = true;
          return new ArrayBuffer(0);
        },
      }),
      MAX_FILE_BYTES,
      "Too big",
    );
    assert.deepEqual(headerTooBig, { ok: false, message: "Too big" });
    assert.equal(bodyRead, false);

    // 2. Streamed reader succeeds for multi-chunk payload within limit
    const streamOk = await readResponseBytesWithLimit(
      /** @type {any} */ ({
        headers: { get: () => "5" },
        body: {
          getReader() {
            const chunks = [new Uint8Array([1, 2]), new Uint8Array([3, 4, 5])];
            let i = 0;
            return {
              async read() {
                if (i < chunks.length) {
                  return { done: false, value: chunks[i++] };
                }
                return { done: true, value: undefined };
              },
              async cancel() {},
            };
          },
        },
      }),
      10,
      "Too big",
    );
    assert.equal(streamOk.ok, true);
    if (streamOk.ok) {
      assert.deepEqual([...streamOk.bytes], [1, 2, 3, 4, 5]);
    }

    // 3. Streamed reader cancels and fails when cumulative chunks exceed limit
    let canceled = false;
    const streamTooBig = await readResponseBytesWithLimit(
      /** @type {any} */ ({
        body: {
          getReader() {
            return {
              async read() {
                return { done: false, value: new Uint8Array(6) };
              },
              async cancel() {
                canceled = true;
              },
            };
          },
        },
      }),
      10,
      "Stream limit",
    );
    assert.deepEqual(streamTooBig, { ok: false, message: "Stream limit" });
    assert.equal(canceled, true);

    // 4. arrayBuffer() fallback enforces limit in fetchArchiveBytes & fetchSkinBytes
    const archTooBig = await fetchArchiveBytes(
      /** @type {any} */ (
        async () => ({
          ok: true,
          status: 200,
          arrayBuffer: async () => new ArrayBuffer(MAX_FILE_BYTES + 1),
        })
      ),
      "/big.89p",
    );
    assert.equal(archTooBig.ok, false);

    const skinHeaderTooBig = await fetchSkinBytes(
      /** @type {any} */ (
        async () => ({
          ok: true,
          status: 200,
          headers: { get: () => String(4 * 1024 * 1024 + 1) },
        })
      ),
      "/big.skn",
    );
    assert.equal(skinHeaderTooBig.ok, false);

    // 5. fetchCatalogItems filters malformed entries
    const cat = await fetchCatalogItems(
      /** @type {any} */ (
        async () => ({
          ok: true,
          status: 200,
          arrayBuffer: async () =>
            new TextEncoder().encode(
              JSON.stringify([
                null,
                "bad",
                ["array"],
                { name: "   ", url: "/empty.89p" },
                { name: "NoUrl" },
                { name: "Valid", url: "/ok.89p" },
              ]),
            ).buffer,
        })
      ),
      "/catalog.json",
    );
    assert.equal(cat.ok, true);
    if (cat.ok) {
      assert.deepEqual(cat.games, [{ name: "Valid", url: "/ok.89p" }]);
    }
  });

  it("N5: native keepInLibrary clears pendingLibrary after handoff", async () => {
    const h = createDomHarness({ html: "<prgm89-player></prgm89-player>" });
    try {
      const player = /** @type {any} */ (
        h.document.querySelector("prgm89-player")
      );
      let hookCalls = 0;
      player.onSaveToLibrary = async () => {
        hookCalls += 1;
        return true;
      };
      const fakeFile = {
        name: "hello.89p",
        size: DEMO_HELLO_BYTES.byteLength,
        arrayBuffer: async () => DEMO_HELLO_BYTES.buffer.slice(0),
      };
      assert.equal(await player.loadFile(/** @type {any} */ (fakeFile)), true);
      assert.equal(await player.keepInLibrary(), true);
      assert.equal(hookCalls, 1);
      // Pending bytes were cleared, so a second keepInLibrary() is a no-op
      assert.equal(await player.keepInLibrary(), false);
      assert.equal(hookCalls, 1);
    } finally {
      h.close();
    }
  });
});
