/**
 * Archive unpacking, backend selection, and network/file loading helpers
 * for `<prgm89-player>`.
 */

import { unpackArchive } from "../files/index.js";

/**
 * @typedef {import("../backend.js").RuntimeBackend} RuntimeBackend
 * @typedef {import("../files/index.js").DecodedEntry} DecodedEntry
 * @typedef {import("../files/index.js").UnpackArchiveResult} UnpackArchiveResult
 */

/**
 * Game catalog entry accepted by `player.games` or `data-catalog` JSON.
 *
 * @typedef {object} GameCatalogItem
 * @property {string} name - Display name shown in the game selector.
 * @property {string} [url] - Archive URL to fetch when selected.
 * @property {Uint8Array} [bytes] - Inline archive bytes (alternative to `url`).
 * @property {string} [entry] - Optional preferred entry program name.
 * @property {string} [controls] - Optional one-line controls hint shown below the LCD.
 */

/** Maximum accepted archive file size (512 KiB). */
export const MAX_FILE_BYTES = 512 * 1024;
/** Maximum accepted catalog JSON size (512 KiB). */
export const MAX_CATALOG_BYTES = 512 * 1024;
/** Weighted op units per second in Authentic 12 MHz TI-89 speed mode. */
export const AUTHENTIC_OPS_PER_SEC = 140;
/** Weighted op units per second in Fast speed mode. */
export const FAST_OPS_PER_SEC = 480;
/** Maximum frame delta-time in milliseconds to prevent background-tab spirals. */
export const MAX_FRAME_DT_MS = 50;
/** Weighted op units per frame cap in Turbo speed mode. */
export const TURBO_BUDGET = 800;
/** Operations per chunk inside a Turbo frame. */
const TURBO_CHUNK = 100;
/** Wall-clock millisecond cap per Turbo frame. */
export const TURBO_MAX_MS = 12;

/**
 * Mutable frame-rate-independent timing accumulator for {@link stepWithBudget}.
 *
 * @typedef {object} FrameTimingState
 * @property {number | null} lastFrameMs - Previous rAF timestamp in milliseconds.
 * @property {number} opAccumulator - Fractional weighted ops carried across frames.
 * @property {boolean} didStep - Whether the most recent `stepWithBudget` call stepped the VM.
 */

/**
 * Create a fresh {@link FrameTimingState}.
 *
 * @returns {FrameTimingState}
 */
export function createFrameTiming() {
  return { lastFrameMs: null, opAccumulator: 0, didStep: false };
}

/**
 * Reset a {@link FrameTimingState} back to its initial baseline.
 *
 * @param {FrameTimingState} timing - Timing state to reset in place.
 */
export function resetFrameTiming(timing) {
  timing.lastFrameMs = null;
  timing.opAccumulator = 0;
  timing.didStep = false;
}

/**
 * Step a backend for one animation frame under Authentic, Fast, or Turbo budget.
 *
 * Authentic and Fast modes accumulate weighted ops from clamped `deltaTime`
 * (`<= 50 ms`) so execution pace is identical across 60 Hz, 120 Hz, and 144 Hz.
 *
 * @param {RuntimeBackend} backend - Active execution backend.
 * @param {import("./prefs.js").SpeedMode} speed - Active speed mode.
 * @param {() => number} now - Monotonic clock function in milliseconds.
 * @param {FrameTimingState} timing - Mutable frame accumulator state.
 * @returns {import("../backend.js").StepStatus}
 */
export function stepWithBudget(backend, speed, now, timing) {
  if (speed !== "turbo") {
    const nowMs = now();
    if (timing.lastFrameMs === null) {
      timing.lastFrameMs = nowMs;
      timing.didStep = false;
      return { state: "running" };
    }
    const dtMs = Math.max(
      0,
      Math.min(MAX_FRAME_DT_MS, nowMs - timing.lastFrameMs),
    );
    timing.lastFrameMs = nowMs;
    const opsPerSec =
      speed === "fast" ? FAST_OPS_PER_SEC : AUTHENTIC_OPS_PER_SEC;
    timing.opAccumulator += (dtMs * opsPerSec) / 1000;
    const budget = Math.floor(timing.opAccumulator);
    if (budget < 1) {
      timing.didStep = false;
      return { state: "running" };
    }
    timing.opAccumulator -= budget;
    timing.didStep = true;
    return backend.step(budget);
  }
  const start = now();
  timing.lastFrameMs = start;
  timing.opAccumulator = 0;
  let spent = 0;
  /** @type {import("../backend.js").StepStatus} */
  let status = { state: "running" };
  while (
    spent < TURBO_BUDGET &&
    status.state === "running" &&
    now() - start < TURBO_MAX_MS
  ) {
    status = backend.step(TURBO_CHUNK);
    spent += TURBO_CHUNK;
  }
  timing.didStep = spent > 0;
  return status;
}

/**
 * Build a combined detokenized source string for all TI-BASIC entries.
 *
 * @param {DecodedEntry[]} entries - Unpacked archive entries.
 * @returns {string}
 */
export function formatArchiveSource(entries) {
  const parts = [];
  for (const entry of entries) {
    if (entry.kind === "prgm" || entry.kind === "func") {
      parts.push(`// ${entry.folder}\\${entry.name}\n${entry.source}`);
    }
  }
  return parts.join("\n\n");
}

/**
 * Select the first matching archive entry and registered backend that can run it.
 *
 * @param {UnpackArchiveResult} unpacked - Unpacked TI-89 archive.
 * @param {RuntimeBackend[]} backends - Registered backends in priority order.
 * @param {string} [entryName] - Optional preferred entry name.
 * @returns {{ backend: RuntimeBackend, entry: DecodedEntry } | null}
 */
export function selectEntryAndBackend(unpacked, backends, entryName) {
  const candidates =
    typeof entryName === "string" && entryName.length > 0
      ? unpacked.entries.filter(
          (e) => e.name.toLowerCase() === entryName.toLowerCase(),
        )
      : unpacked.entries;

  for (const entry of candidates) {
    for (const backend of backends) {
      if (backend.canRun(entry)) {
        return { backend, entry };
      }
    }
  }
  return null;
}

/**
 * Validate, unpack, and match a TI-89 archive buffer against registered backends.
 *
 * @param {Uint8Array} bytes - Raw `.89g`/`.89p` archive bytes.
 * @param {RuntimeBackend[]} backends - Registered backends in priority order.
 * @param {string} [entryName] - Optional preferred entry name.
 * @returns {(
 *   | { ok: true, unpacked: UnpackArchiveResult, backend: RuntimeBackend, entry: DecodedEntry, sourceText: string }
 *   | { ok: false, message: string, level: "warn" | "error", sourceText?: string }
 * )}
 */
export function unpackAndResolveArchive(bytes, backends, entryName) {
  if (bytes.byteLength > MAX_FILE_BYTES) {
    return {
      ok: false,
      message: "File exceeds the 512 KB maximum archive size.",
      level: "error",
    };
  }

  const unpacked = unpackArchive(bytes);
  if (!unpacked.ok) {
    return {
      ok: false,
      message: `Unable to read archive: ${unpacked.error.message}`,
      level: "error",
    };
  }

  const sourceText =
    formatArchiveSource(unpacked.entries) ||
    "// No TI-BASIC source in archive.";

  const match = selectEntryAndBackend(unpacked, backends, entryName);
  if (!match) {
    const asmEntry = unpacked.entries.find((e) => e.kind === "asm");
    return {
      ok: false,
      sourceText,
      level: "warn",
      message: asmEntry
        ? `This file contains a 68k Assembly program (${asmEntry.name}), which requires a 68k ASM backend; TI-BASIC programs run natively.`
        : "No runnable TI-BASIC program found in this archive; load a .89g or .89p TI-BASIC file.",
    };
  }

  return {
    ok: true,
    unpacked,
    backend: match.backend,
    entry: match.entry,
    sourceText,
  };
}

/**
 * Format a backend runtime error into a clear, user-friendly status message.
 *
 * @param {{ code: string, message: string }} error - Runtime error descriptor.
 * @returns {string}
 */
export function formatRuntimeError(error) {
  if (error.code === "UNSHIMMED_ASM") {
    const m = /ASM program '([^']+)'/.exec(error.message);
    const name = m ? m[1] : "unknown";
    return `This program calls a 68k Assembly helper (${name}), which requires a 68k ASM backend; TI-BASIC programs run natively.`;
  }
  return `Runtime error (${error.code}): ${error.message}`;
}

/**
 * Find the first catalog index matching a `?game=` query (case-insensitive substring).
 *
 * @param {Array<{ name: string }>} games - Catalog entries.
 * @param {string | null | undefined} query - Raw query string value.
 * @returns {number} Matching index, or `-1` if empty or not found.
 */
export function findCatalogGameByQuery(games, query) {
  const needle = typeof query === "string" ? query.trim().toLowerCase() : "";
  if (!needle) {
    return -1;
  }
  return games.findIndex((g) => g.name.toLowerCase().includes(needle));
}

/**
 * Convert an unknown thrown value into a diagnostic string.
 *
 * @param {unknown} err - Caught error value.
 * @returns {string}
 */
function formatError(err) {
  return err instanceof Error ? err.message : String(err);
}

/**
 * Resolve a bound `fetch` function from a browser `Window`-like view.
 *
 * @param {{ fetch?: typeof fetch }} view - Host window view.
 * @returns {typeof fetch}
 */
export function resolveFetch(view) {
  return /** @type {typeof fetch} */ (
    typeof view.fetch === "function" ? view.fetch.bind(view) : globalThis.fetch
  );
}

/**
 * Read a Fetch `Response` body into a `Uint8Array` while enforcing `maxBytes`.
 *
 * Pre-checks `Content-Length` when present, streams chunks through
 * `response.body.getReader()` when available, and falls back to `arrayBuffer()`.
 *
 * @param {Response} res - Fetch response object.
 * @param {number} maxBytes - Maximum allowed byte count.
 * @param {string} limitMessage - Error message returned when `maxBytes` is exceeded.
 * @returns {Promise<{ ok: true, bytes: Uint8Array } | { ok: false, message: string }>}
 */
export async function readResponseBytesWithLimit(res, maxBytes, limitMessage) {
  const lenHeader = res.headers?.get?.("content-length");
  if (lenHeader) {
    const declared = Number(lenHeader);
    if (Number.isFinite(declared) && declared > maxBytes) {
      return { ok: false, message: limitMessage };
    }
  }
  if (typeof res.body?.getReader === "function") {
    const reader = res.body.getReader();
    /** @type {Uint8Array[]} */
    const chunks = [];
    let total = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) {
        break;
      }
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel();
        return { ok: false, message: limitMessage };
      }
      chunks.push(value);
    }
    const merged = new Uint8Array(total);
    let offset = 0;
    for (const chunk of chunks) {
      merged.set(chunk, offset);
      offset += chunk.byteLength;
    }
    return { ok: true, bytes: merged };
  }
  const buf = await res.arrayBuffer();
  if (buf.byteLength > maxBytes) {
    return { ok: false, message: limitMessage };
  }
  return { ok: true, bytes: new Uint8Array(buf) };
}

/**
 * Fetch an archive URL into a `Uint8Array` with a strict {@link MAX_FILE_BYTES} cap.
 *
 * @param {typeof fetch} fetchFn - Fetch implementation.
 * @param {string} url - Archive URL.
 * @returns {Promise<{ ok: true, bytes: Uint8Array } | { ok: false, message: string }>}
 */
export async function fetchArchiveBytes(fetchFn, url) {
  try {
    const res = await fetchFn(url);
    if (!res.ok) {
      return {
        ok: false,
        message: `Failed to fetch archive (HTTP ${res.status}).`,
      };
    }
    return await readResponseBytesWithLimit(
      res,
      MAX_FILE_BYTES,
      "File exceeds the 512 KB maximum archive size.",
    );
  } catch (err) {
    return {
      ok: false,
      message: `Network error loading archive: ${formatError(err)}`,
    };
  }
}

/**
 * Validate a single parsed JSON catalog entry.
 *
 * @param {unknown} item - Raw JSON array element.
 * @returns {item is GameCatalogItem}
 */
function isValidCatalogItem(item) {
  if (!item || typeof item !== "object" || Array.isArray(item)) {
    return false;
  }
  const rec = /** @type {Record<string, unknown>} */ (item);
  return (
    typeof rec.name === "string" &&
    rec.name.trim().length > 0 &&
    typeof rec.url === "string" &&
    rec.url.trim().length > 0 &&
    (rec.entry === undefined || typeof rec.entry === "string") &&
    (rec.controls === undefined || typeof rec.controls === "string")
  );
}

/**
 * Fetch a JSON game catalog URL into an array of {@link GameCatalogItem}.
 *
 * @param {typeof fetch} fetchFn - Fetch implementation.
 * @param {string} url - Catalog JSON URL.
 * @returns {Promise<{ ok: true, games: GameCatalogItem[] } | { ok: false, message: string }>}
 */
export async function fetchCatalogItems(fetchFn, url) {
  try {
    const res = await fetchFn(url);
    if (!res.ok) {
      return {
        ok: false,
        message: `Failed to load catalog (HTTP ${res.status}).`,
      };
    }
    const body = await readResponseBytesWithLimit(
      res,
      MAX_CATALOG_BYTES,
      "Catalog exceeds maximum allowed size.",
    );
    if (!body.ok) {
      return body;
    }
    const data = JSON.parse(new TextDecoder().decode(body.bytes));
    const games = Array.isArray(data) ? data.filter(isValidCatalogItem) : [];
    return { ok: true, games };
  } catch (err) {
    return { ok: false, message: `Catalog load error: ${formatError(err)}` };
  }
}
