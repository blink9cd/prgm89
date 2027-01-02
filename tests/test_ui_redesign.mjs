import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { TI89_KEYS } from "../src/player/keymap.js";
import { createDomHarness, DEMO_HELLO_BYTES } from "./player_harness.mjs";

describe("PRGM-89 floating Settings and Source popovers", () => {
  it("keeps Settings and Source popovers mutually exclusive and dismissible via close, outside click, and Escape", () => {
    const h = createDomHarness({ html: "<prgm89-player></prgm89-player>" });
    try {
      const player = /** @type {any} */ (
        h.document.querySelector("prgm89-player")
      );
      const sr = player.shadowRoot;
      const toolsBtn = sr.querySelector(".prgm89-tools-btn");
      const toolsDrawer = sr.querySelector(".prgm89-tools-drawer");
      const sourceBtn = sr.querySelector(".prgm89-source-btn");
      const sourceDrawer = sr.querySelector(".prgm89-source-drawer");

      toolsBtn.click();
      assert.equal(toolsDrawer.hidden, false);
      sourceBtn.click();
      assert.equal(sourceDrawer.hidden, false);
      assert.equal(toolsDrawer.hidden, true);
      toolsBtn.click();
      assert.equal(toolsDrawer.hidden, false);
      assert.equal(sourceDrawer.hidden, true);

      sr.querySelector(".prgm89-tools-close-btn").click();
      assert.equal(toolsDrawer.hidden, true);

      toolsBtn.click();
      sr.querySelector(".prgm89-chassis").click();
      assert.equal(toolsDrawer.hidden, true);

      sourceBtn.click();
      sr.querySelector(".prgm89-chassis").click();
      assert.equal(sourceDrawer.hidden, true);

      player.focus();
      toolsBtn.click();
      player.dispatchEvent(
        new h.window.KeyboardEvent("keydown", {
          key: "Escape",
          bubbles: true,
          cancelable: true,
        }),
      );
      assert.equal(toolsDrawer.hidden, true);

      sourceBtn.click();
      player.dispatchEvent(
        new h.window.KeyboardEvent("keydown", {
          key: "Escape",
          bubbles: true,
          cancelable: true,
        }),
      );
      assert.equal(sourceDrawer.hidden, true);
      sourceBtn.click();
      sr.querySelector(".prgm89-source-close-btn").click();
      assert.equal(sourceDrawer.hidden, true);
    } finally {
      h.close();
    }
  });

  it("places Load… beside Game in the first toolbar row with neutral styling", () => {
    const h = createDomHarness({ html: "<prgm89-player></prgm89-player>" });
    try {
      const player = /** @type {any} */ (
        h.document.querySelector("prgm89-player")
      );
      const sr = player.shadowRoot;
      const rows = sr.querySelectorAll(".prgm89-utility-bar > .prgm89-bar-row");
      assert.equal(rows.length, 2);
      const firstRow = rows[0];
      const loadBtn = firstRow.querySelector(".prgm89-load-btn");
      assert.ok(loadBtn, "Load… button should be in the first toolbar row");
      assert.ok(firstRow.querySelector(".prgm89-game-select"));
      assert.equal(loadBtn.classList.contains("prgm89-btn-primary"), false);
    } finally {
      h.close();
    }
  });

  it("adds a locally loaded game to the Game dropdown and selects it immediately", async () => {
    const h = createDomHarness({ html: "<prgm89-player></prgm89-player>" });
    try {
      const player = /** @type {any} */ (
        h.document.querySelector("prgm89-player")
      );
      player.games = [{ name: "Snake89", url: "/snake89.89p" }];
      const sr = player.shadowRoot;
      const gameSelect = sr.querySelector(".prgm89-game-select");
      const keepBtn = sr.querySelector(".prgm89-keep-library-btn");
      const localFile = {
        name: "blackjack.89p",
        size: DEMO_HELLO_BYTES.length,
        async arrayBuffer() {
          return DEMO_HELLO_BYTES.buffer.slice(
            DEMO_HELLO_BYTES.byteOffset,
            DEMO_HELLO_BYTES.byteOffset + DEMO_HELLO_BYTES.byteLength,
          );
        },
      };

      assert.equal(await player.loadFile(localFile), true);
      const labels = Array.from(gameSelect.options).map((o) => o.textContent);
      assert.ok(labels.includes("blackjack.89p"));
      assert.equal(
        gameSelect.options[gameSelect.selectedIndex]?.textContent,
        "blackjack.89p",
      );
      assert.equal(keepBtn.disabled, false);

      // Loading the same filename again updates in place without duplicating options
      assert.equal(await player.loadFile(localFile), true);
      const deduped = Array.from(gameSelect.options).filter(
        (o) => o.textContent === "blackjack.89p",
      );
      assert.equal(deduped.length, 1);

      // Loading a local file with the same name as a URL-backed catalog entry preserves the URL entry
      const sameNameFile = {
        name: "Snake89",
        size: DEMO_HELLO_BYTES.length,
        async arrayBuffer() {
          return DEMO_HELLO_BYTES.buffer.slice(
            DEMO_HELLO_BYTES.byteOffset,
            DEMO_HELLO_BYTES.byteOffset + DEMO_HELLO_BYTES.byteLength,
          );
        },
      };
      assert.equal(await player.loadFile(sameNameFile), true);
      assert.equal(player.games[0].url, "/snake89.89p");
      assert.equal(
        gameSelect.options[gameSelect.selectedIndex]?.textContent,
        "Snake89 (local)",
      );

      // Invalid archive file does not enter the Game dropdown
      const badBytes = new Uint8Array([1, 2, 3, 4]);
      const badFile = {
        name: "broken.89p",
        size: badBytes.length,
        async arrayBuffer() {
          return badBytes.buffer;
        },
      };
      assert.equal(await player.loadFile(badFile), false);
      assert.equal(
        Array.from(gameSelect.options).some(
          (o) => o.textContent === "broken.89p",
        ),
        false,
      );
    } finally {
      h.close();
    }
  });

  it("recovers from runtime errors via Restart button, ENTER/ESC/QUIT, or Quick Load", async () => {
    const h = createDomHarness({ html: "<prgm89-player></prgm89-player>" });
    try {
      const player = /** @type {any} */ (
        h.document.querySelector("prgm89-player")
      );
      let failNext = true;
      let stepState = "running";
      let resetCount = 0;
      let sentKeys = 0;
      const backend = {
        id: "mock-error",
        name: "Mock Error",
        canRun() {
          return true;
        },
        load() {
          return { ok: true };
        },
        step() {
          if (failNext) {
            return {
              state: "error",
              error: {
                code: "TYPE_ERROR",
                message: "Operator '&' expects two strings",
              },
            };
          }
          return { state: stepState };
        },
        sendKey() {
          sentKeys += 1;
        },
        getFramebuffer() {
          return { pixels: new Uint8Array(160 * 100) };
        },
        exportSnapshot() {
          return { ok: true };
        },
        importSnapshot() {
          failNext = false;
          stepState = "running";
          return { ok: true };
        },
        reset() {
          resetCount += 1;
          failNext = false;
          stepState = "halted";
        },
        resetSave() {},
        dispose() {},
      };
      player.setAttribute("speed", "turbo");
      player.registerBackend(backend);
      assert.equal(await player.loadArchiveBytes(DEMO_HELLO_BYTES), true);
      assert.equal(player.quickSave(), true);
      player.stepFrame();

      const sr = player.shadowRoot;
      const status = sr.querySelector(".prgm89-status");
      const statusText = status.querySelector(".prgm89-status-text");
      assert.equal(status.hidden, false);
      assert.equal(statusText.getAttribute("role"), "status");
      assert.equal(statusText.getAttribute("aria-live"), "polite");
      assert.match(statusText.textContent, /Operator '&' expects two strings/);
      const restartBtn = status.querySelector(".prgm89-status-action-btn");
      assert.ok(restartBtn, "Error banner should include a Restart button");
      assert.equal(statusText.contains(restartBtn), false);

      // Non-recovery key in error state does not reset or forward to backend
      player.sendKey(65);
      assert.equal(resetCount, 0);
      assert.equal(sentKeys, 0);

      // Pause/unpause in error state stays halted without re-announcing error
      player.setPaused(true);
      player.setPaused(false);
      assert.equal(resetCount, 0);

      // Clicking Restart resets backend, clears banner, and restores focus
      restartBtn.click();
      assert.equal(resetCount, 1);
      assert.equal(status.hidden, true);
      assert.equal(h.document.activeElement, player);

      // Pressing ESC, ENTER, or QUIT while in error state also recovers
      for (const key of [TI89_KEYS.ESC, TI89_KEYS.ENTER, TI89_KEYS.QUIT]) {
        failNext = true;
        player.stepFrame();
        assert.equal(status.hidden, false);
        player.sendKey(key);
        assert.equal(status.hidden, true);
      }
      assert.equal(resetCount, 4);

      // Quick Load from error state clears #inErrorState so keys reach running backend
      failNext = true;
      player.stepFrame();
      assert.equal(status.hidden, false);
      assert.equal(player.quickLoad(), true);
      player.sendKey(65);
      assert.equal(sentKeys, 1);
      assert.equal(resetCount, 4);

      // Failed archive load from error state clears #inErrorState so ENTER does not restart old backend
      failNext = true;
      player.stepFrame();
      assert.equal(status.hidden, false);
      assert.equal(
        await player.loadArchiveBytes(new Uint8Array([0, 1, 2])),
        false,
      );
      player.sendKey(TI89_KEYS.ENTER);
      assert.equal(resetCount, 4);

      // Disconnecting in error state clears error banner cleanly
      failNext = true;
      player.stepFrame();
      assert.equal(status.hidden, false);
      player.remove();
      assert.equal(status.hidden, true);
    } finally {
      h.close();
    }
  });
});
