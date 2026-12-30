/**
 * Shared JSDOM test harness and fixture builders for `<prgm89-player>` tests.
 */

import { readFileSync } from "node:fs";
import { JSDOM } from "jsdom";
import { definePlayer } from "../src/index.js";

export const DEMO_HELLO_BYTES = new Uint8Array(
  readFileSync(new URL("../samples/demo_hello.89p", import.meta.url)),
);

/**
 * Flush pending microtask turns deterministically without fixed timer sleeps.
 *
 * @param {number} [turns=8] - Number of microtask turns to yield.
 */
export async function flushMicrotasks(turns = 8) {
  for (let i = 0; i < turns; i += 1) {
    await Promise.resolve();
  }
}

/**
 * Create an isolated JSDOM test harness with mock 2D canvas and manual rAF queue.
 *
 * @param {object} [options]
 * @param {string} [options.html] - Initial document body HTML.
 * @param {(url: string) => Promise<any>} [options.fetchImpl] - Custom fetch stub.
 */
export function createDomHarness(options = {}) {
  const dom = new JSDOM(
    `<!doctype html><html><body>${options.html ?? ""}</body></html>`,
    { url: "https://example.test/" },
  );
  const { window } = dom;

  /** @type {Array<{ id: number, cb: FrameRequestCallback }>} */
  let rafQueue = [];
  let nextRafId = 1;
  /** @type {number[]} */
  const canceledRafs = [];
  let nowMs = 0;

  window.requestAnimationFrame = (cb) => {
    const id = nextRafId;
    nextRafId += 1;
    rafQueue.push({ id, cb });
    return id;
  };
  window.cancelAnimationFrame = (id) => {
    canceledRafs.push(id);
    rafQueue = rafQueue.filter((item) => item.id !== id);
  };
  Object.defineProperty(window, "performance", {
    configurable: true,
    value: { now: () => nowMs },
  });
  if (options.fetchImpl) {
    /** @type {any} */ (window).fetch = options.fetchImpl;
  }

  let putImageDataCount = 0;
  window.HTMLCanvasElement.prototype.getContext = function getContext(type) {
    if (type !== "2d") return null;
    return /** @type {any} */ ({
      imageSmoothingEnabled: true,
      createImageData(w, h) {
        return { width: w, height: h, data: new Uint8ClampedArray(w * h * 4) };
      },
      putImageData() {
        putImageDataCount += 1;
      },
      fillRect() {},
      strokeRect() {},
    });
  };
  window.HTMLCanvasElement.prototype.getBoundingClientRect =
    function getBoundingClientRect() {
      return /** @type {any} */ ({
        left: 0,
        top: 0,
        right: 320,
        bottom: 200,
        width: 320,
        height: 200,
      });
    };

  definePlayer("prgm89-player", window);

  /** Flush one queued animation frame. */
  function flushRaf(advanceMs = 16) {
    const batch = rafQueue;
    rafQueue = [];
    nowMs += advanceMs;
    for (const item of batch) {
      item.cb(nowMs);
    }
  }

  return {
    dom,
    window,
    document: window.document,
    flushRaf,
    getPendingRafCount: () => rafQueue.length,
    getCanceledRafs: () => canceledRafs,
    getPutImageDataCount: () => putImageDataCount,
    advanceClock: (ms) => {
      nowMs += ms;
    },
    close: () => dom.window.close(),
  };
}

/**
 * Create a stub `RuntimeBackend` with configurable `step` outcomes.
 *
 * @param {object} [overrides]
 */
export function createMockBackend(overrides = {}) {
  const fb = { width: 160, height: 100, pixels: new Uint8Array(160 * 100) };
  /** @type {Array<{ type: string, payload?: unknown }>} */
  const calls = [];
  /** @type {Array<import("../src/backend.js").StepStatus>} */
  const statuses = overrides.statuses ?? [{ state: "halted" }];
  let stepIndex = 0;

  const backend = {
    name: overrides.name ?? "mock-backend",
    canRun: overrides.canRun ?? (() => true),
    load:
      overrides.load ??
      ((archive, entry) => {
        calls.push({ type: "load", payload: { archive, entry } });
        return { ok: true };
      }),
    step(budget) {
      if (budget === 0) {
        const cur = Math.min(Math.max(0, stepIndex - 1), statuses.length - 1);
        return statuses[cur];
      }
      calls.push({ type: "step", payload: budget });
      if (overrides.onStep) overrides.onStep();
      const idx = Math.min(stepIndex, statuses.length - 1);
      stepIndex += 1;
      return statuses[idx];
    },
    sendKey(keycode) {
      calls.push({ type: "sendKey", payload: keycode });
    },
    submitDialog(result) {
      calls.push({ type: "submitDialog", payload: result });
    },
    selectToolbar(label) {
      calls.push({ type: "selectToolbar", payload: label });
    },
    selectPopup(index) {
      calls.push({ type: "selectPopup", payload: index });
    },
    getFramebuffer: () => fb,
    reset() {
      calls.push({ type: "reset" });
    },
    resetSave(folder) {
      calls.push({ type: "resetSave", payload: folder });
    },
    dispose() {
      calls.push({ type: "dispose" });
    },
  };

  return { backend, calls };
}

/**
 * Build a minimal valid TI-89 link container containing one entry.
 *
 * @param {string} name
 * @param {number} typeId
 * @param {Uint8Array} payload
 * @returns {Uint8Array}
 */
export function buildSingleEntryArchive(name, typeId, payload) {
  const headerSize = 60;
  const tableSize = 16;
  const trailerSize = 6;
  const leadInSize = 4;
  const dataOffset = headerSize + tableSize + trailerSize;
  const totalSize = dataOffset + leadInSize + payload.length + 2;
  const buf = new Uint8Array(totalSize);
  const enc = new TextEncoder();

  buf.set(enc.encode("**TI89**"), 0);
  buf[8] = 0x01;
  buf[9] = 0x00;
  buf.set(enc.encode("main"), 10);
  buf[58] = 1;

  buf[60] = dataOffset & 0xff;
  buf[61] = (dataOffset >> 8) & 0xff;
  buf[62] = (dataOffset >> 16) & 0xff;
  buf[63] = (dataOffset >> 24) & 0xff;
  buf.set(enc.encode(name.slice(0, 8)), 64);
  buf[72] = typeId;

  buf[76] = totalSize & 0xff;
  buf[77] = (totalSize >> 8) & 0xff;
  buf[78] = (totalSize >> 16) & 0xff;
  buf[79] = (totalSize >> 24) & 0xff;
  buf[80] = 0xa5;
  buf[81] = 0x5a;

  buf.set(payload, dataOffset + leadInSize);
  let sum = 0;
  for (
    let i = dataOffset;
    i < dataOffset + leadInSize + payload.length;
    i += 1
  ) {
    sum = (sum + buf[i]) & 0xffff;
  }
  buf[totalSize - 2] = sum & 0xff;
  buf[totalSize - 1] = (sum >> 8) & 0xff;
  return buf;
}

/**
 * Build a minimal valid JPEG header+EOI buffer with the given dimensions.
 *
 * @param {number} w - Image width in pixels.
 * @param {number} h - Image height in pixels.
 * @returns {Uint8Array}
 */
export function buildJpeg(w, h) {
  return new Uint8Array([
    0xff,
    0xd8,
    0xff,
    0xc0,
    0x00,
    0x0b,
    0x08,
    (h >> 8) & 0xff,
    h & 0xff,
    (w >> 8) & 0xff,
    w & 0xff,
    0x03,
    0x01,
    0x11,
    0x00,
    0xff,
    0xd9,
  ]);
}

/**
 * Build a minimal valid TiEmu v2.00 `.skn` buffer for tests.
 *
 * @param {string} [name="Ultra TI-89"] - Skin display name.
 * @returns {Uint8Array}
 */
export function buildTestSkinBytes(name = "Ultra TI-89") {
  const enc = new TextEncoder();
  const nameBytes = enc.encode(name);
  const authorBytes = enc.encode("Author");
  const numKeys = 50;
  const headerSize =
    24 + 4 + nameBytes.length + 4 + authorBytes.length + 40 + numKeys * 16;
  const jpeg = buildJpeg(320, 640);
  const out = new Uint8Array(headerSize + jpeg.length);
  const dv = new DataView(out.buffer);
  out.set(enc.encode("TiEmu v2.00"), 0);
  dv.setUint32(16, 0xfeedbabe, true);
  dv.setUint32(20, headerSize, true);
  let off = 24;
  dv.setUint32(off, nameBytes.length, true);
  out.set(nameBytes, (off += 4));
  off += nameBytes.length;
  dv.setUint32(off, authorBytes.length, true);
  out.set(authorBytes, (off += 4));
  off += authorBytes.length;
  dv.setUint32(off, 0, true);
  dv.setUint32((off += 4), 0xcfe0cc, true);
  dv.setUint32((off += 4), 0x222e31, true);
  out.set(enc.encode("TI-89TM"), (off += 4));
  off += 8;
  for (const v of [40, 60, 280, 210]) {
    dv.setUint32(off, v, true);
    off += 4;
  }
  dv.setUint32(off, numKeys, true);
  off += 4;
  [20, 240, 80, 280].forEach((v, i) => dv.setUint32(off + i * 4, v, true));
  [200, 520, 280, 580].forEach((v, i) =>
    dv.setUint32(off + 49 * 16 + i * 4, v, true),
  );
  out.set(jpeg, headerSize);
  return out;
}
