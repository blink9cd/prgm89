/**
 * Headless VM integration tests for the bundled `samples/demo_snake89.89p`
 * interactive TI-89 BASIC game (unpack, audit, boot, steering, eating/scoring,
 * wall collision Game Over, Enter restart, and Esc clean exit).
 */

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { TI89_KEYS, createBasicBackend } from "../src/index.js";
import {
  createFrameTiming,
  stepWithBudget,
  unpackAndResolveArchive,
} from "../src/player/loader.js";

const SNAKE_URL = new URL("../samples/demo_snake89.89p", import.meta.url);
const AUDIT_CLI = fileURLToPath(
  new URL("../tools/audit_archive.mjs", import.meta.url),
);
const SNAKE_PATH = fileURLToPath(SNAKE_URL);

/**
 * Count lit pixels in a framebuffer region `[y0, y1) x [x0, x1)`.
 *
 * @param {Uint8Array} pixels
 * @param {number} width
 * @param {number} y0
 * @param {number} y1
 * @param {number} x0
 * @param {number} x1
 * @returns {number}
 */
function countLitRegion(pixels, width, y0, y1, x0, x1) {
  let lit = 0;
  for (let y = y0; y < y1; y += 1) {
    for (let x = x0; x < x1; x += 1) {
      lit += pixels[y * width + x];
    }
  }
  return lit;
}

/**
 * Advance the VM by `frames` cooperative step ticks, asserting no runtime error.
 *
 * @param {ReturnType<typeof createBasicBackend>} backend
 * @param {number} frames
 * @param {number} [budget=600]
 */
function stepFrames(backend, frames, budget = 600) {
  let status = { state: "running" };
  for (let i = 0; i < frames; i += 1) {
    status = backend.step(budget);
    assert.notEqual(
      status.state,
      "error",
      status.state === "error"
        ? `VM error: ${status.error.code} ${status.error.message}`
        : "",
    );
  }
  return status;
}

/**
 * Return the current numeric/list preview of a local or folder variable from debug state.
 *
 * @param {ReturnType<typeof createBasicBackend>} backend
 * @param {string} name
 * @returns {string | undefined}
 */
function readVarPreview(backend, name) {
  return backend.getDebugState().vars.find((v) => v.name === name)?.preview;
}

describe("samples/demo_snake89.89p interactive VM integration", () => {
  it("detokenizes cleanly with zero unknown tags and passes tools/audit_archive.mjs", () => {
    const bytes = new Uint8Array(readFileSync(SNAKE_URL));
    const backend = createBasicBackend();
    const resolved = unpackAndResolveArchive(bytes, [backend]);
    backend.dispose();
    assert.equal(resolved.ok, true);
    if (!resolved.ok) return;

    assert.equal(resolved.entry.folder, "demo");
    assert.equal(resolved.entry.name, "snake89");
    assert.equal(resolved.entry.kind, "prgm");
    assert.deepEqual(resolved.entry.unknownTags, []);

    const lines = resolved.entry.source.split("\n");
    assert.ok(
      lines.length >= 30 && lines.length <= 100,
      `unexpected line count: ${lines.length}`,
    );
    assert.match(resolved.entry.source, /PxlText "PRESS ENTER"/);
    assert.match(resolved.entry.source, /PxlText "GAME OVER"/);

    const rawJson = execFileSync(
      process.execPath,
      [AUDIT_CLI, "--input", SNAKE_PATH, "--json"],
      { encoding: "utf8" },
    );
    const report = JSON.parse(rawJson);
    assert.equal(report.magic, "**TI89**");
    assert.equal(report.entryCount, 1);
    assert.deepEqual(report.unknownTags, []);
    assert.equal(report.entries[0].name, "snake89");
  });

  it("boots, renders LCD pixels, eats food to grow/score, steers, hits wall -> Game Over, and restarts on Enter", () => {
    const bytes = new Uint8Array(readFileSync(SNAKE_URL));
    let rngStep = 0;
    const backend = createBasicBackend({
      rng: () => {
        rngStep += 1;
        return (((rngStep * 0.37) % 1) + 1) % 1;
      },
    });
    const resolved = unpackAndResolveArchive(bytes, [backend]);
    assert.equal(resolved.ok, true);
    if (!resolved.ok) {
      backend.dispose();
      return;
    }

    try {
      const loaded = backend.load(resolved.unpacked, resolved.entry);
      assert.equal(loaded.ok, true);

      // Boot: title/start screen waits for ENTER without moving or dying
      stepFrames(backend, 2);
      const titleFb = backend.getFramebuffer();
      const titlePixels = new Uint8Array(titleFb.pixels);
      assert.equal(titleFb.width, 160);
      assert.equal(titleFb.height, 100);
      assert.ok(
        countLitRegion(titlePixels, titleFb.width, 20, 70, 20, 140) > 150,
        "expected SNAKE89 title/start prompt pixels on LCD",
      );
      // Stepping 30 frames without pressing ENTER keeps the title screen unchanged
      stepFrames(backend, 30);
      assert.deepEqual(
        [...backend.getFramebuffer().pixels],
        [...titlePixels],
        "expected Snake89 to wait on start screen until ENTER is pressed",
      );

      // Press ENTER to start playing
      backend.sendKey(TI89_KEYS.ENTER);
      stepFrames(backend, 2);
      const bootFb = backend.getFramebuffer();
      const bootPixels = new Uint8Array(bootFb.pixels);
      assert.notDeepEqual(
        [...bootPixels],
        [...titlePixels],
        "expected playfield redraw after pressing ENTER on start screen",
      );
      assert.ok(
        countLitRegion(bootPixels, bootFb.width, 0, 100, 0, 160) > 400,
        "expected playfield border, header, snake, and food pixels on LCD",
      );

      // Snake starts at (18, 8) moving right toward initial food at (24, 8):
      // Verify Authentic mode speed: 2.0 seconds of 60Hz frames is enough to
      // move 6 cells and eat the initial food at (24, 8) (score increments >= 1).
      const timing = createFrameTiming();
      let nowMs = 0;
      for (let f = 0; f < 120; f += 1) {
        nowMs += 1000 / 60;
        const st = stepWithBudget(backend, "authentic", () => nowMs, timing);
        assert.equal(st.state, "running");
      }
      const afterEatText = backend.getDebugState().line;
      assert.ok(afterEatText !== null);
      assert.ok(
        Number(readVarPreview(backend, "sc") ?? "0") >= 1,
        `expected Snake89 in Authentic mode to eat food within 2s, got sc=${readVarPreview(backend, "sc")}`,
      );
      // Verify score incremented and snake grew (check pixels in header/playfield changed)
      const eatFb = backend.getFramebuffer();
      assert.notDeepEqual(
        [...eatFb.pixels],
        [...bootPixels],
        "expected LCD pixels to update after snake moves and eats food",
      );

      // Steer UP (338) and advance until hitting top wall (y < 1) -> Game Over
      backend.sendKey(TI89_KEYS.UP);
      stepFrames(backend, 45);
      const overFb = backend.getFramebuffer();
      const overPixels = new Uint8Array(overFb.pixels);
      // Center band of LCD (rows 40..72) holds "GAME OVER" / "SCORE:" / "ENTER=PLAY"
      const centerLit = countLitRegion(
        overPixels,
        overFb.width,
        40,
        75,
        45,
        120,
      );
      assert.ok(
        centerLit > 120,
        `expected GAME OVER text pixels in center band, got ${centerLit}`,
      );

      // Press ENTER (13) to restart cleanly
      backend.sendKey(TI89_KEYS.ENTER);
      stepFrames(backend, 3);
      const restartFb = backend.getFramebuffer();
      assert.notDeepEqual(
        [...restartFb.pixels],
        [...overPixels],
        "expected clean restart redraw after pressing ENTER",
      );
      // Restarted LCD clears Game Over text (LCD rows 60..74) and redraws
      // initial 3-segment snake (18px) + food (4px) = 22px on LCD rows 56..58
      const restartedBelowSnake = countLitRegion(
        restartFb.pixels,
        restartFb.width,
        60,
        74,
        45,
        120,
      );
      assert.equal(
        restartedBelowSnake,
        0,
        "expected Game Over text cleared on restart",
      );
      const restartedSnakeAndFood = countLitRegion(
        restartFb.pixels,
        restartFb.width,
        56,
        59,
        45,
        120,
      );
      assert.equal(
        restartedSnakeAndFood,
        22,
        "expected exact 18px initial snake + 4px food after restart",
      );

      // Steer DOWN, LEFT, RIGHT without crashing, then press ESC twice to halt cleanly
      backend.sendKey(TI89_KEYS.DOWN);
      stepFrames(backend, 4);
      backend.sendKey(TI89_KEYS.LEFT);
      stepFrames(backend, 4);
      backend.sendKey(TI89_KEYS.ESC);
      stepFrames(backend, 4);
      backend.sendKey(TI89_KEYS.ESC);
      const finalStatus = stepFrames(backend, 4);
      assert.equal(finalStatus.state, "halted");
      assert.equal(readVarPreview(backend, "nonexistent"), undefined);
    } finally {
      backend.dispose();
    }
  });
});
