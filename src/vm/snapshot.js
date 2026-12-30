/**
 * Full VM snapshot serialization, strict schema validation, and transactional
 * restore for `BasicBackend`.
 */

import { createErrorResult } from "../backend.js";
import { createFramebuffer } from "../display/framebuffer.js";
import { rebuildLoadedArchive, resolveActiveProgram } from "./debug_view.js";
import { buildAsmProgram } from "./func_eval.js";
import { createMemory } from "./memory.js";
import {
  decodeNum,
  deserializeVmValue,
  deserializeWaitState,
  encodeNum,
  hasUnsafeKeysOrDepth,
  isNonNegInt,
  isPlainObj,
  isSafeKey,
  isSafeStr,
  parseMemorySnapshot,
  parseSettingsMap,
  serializeVmValue,
  serializeWaitState,
} from "./snapshot_codec.js";

/**
 * @typedef {import("../backend.js").ErrorResult} ErrorResult
 * @typedef {import("../backend.js").RuntimeErrorDetail} RuntimeErrorDetail
 * @typedef {import("../display/framebuffer.js").Framebuffer} Framebuffer
 * @typedef {import("../files/index.js").DecodedEntry} DecodedEntry
 * @typedef {import("../files/index.js").UnpackArchiveResult} UnpackArchiveResult
 * @typedef {import("./compiler.js").CompiledProgram} CompiledProgram
 * @typedef {import("./errors.js").CallFrame} CallFrame
 * @typedef {import("./memory.js").StorageLike} StorageLike
 * @typedef {import("./memory.js").VarSlot} VarSlot
 * @typedef {import("./memory.js").VirtualMemory} VirtualMemory
 * @typedef {import("./memory.js").VmValue} VmValue
 * @typedef {import("./shims.js").ShimRegistry} ShimRegistry
 * @typedef {import("./ui.js").WaitState} WaitState
 */

/**
 * Mutable runtime state bag owned by `createBasicBackend`.
 *
 * @typedef {object} VmRuntimeState
 * @property {VirtualMemory} mem
 * @property {Framebuffer} fb
 * @property {UnpackArchiveResult | null} loadedArchive
 * @property {DecodedEntry | null} loadedEntry
 * @property {CallFrame[]} callStack
 * @property {Extract<VmValue, { kind: "pic" }>[]} cycleFrames
 * @property {number[]} keyQueue
 * @property {number} okFlag
 * @property {number} errornum
 * @property {number} emptyKeyReads
 * @property {Map<string, string>} graphSettings
 * @property {Map<string, string>} modeSettings
 * @property {WaitState | null} waitState
 * @property {"running" | "halted" | "error"} status
 * @property {RuntimeErrorDetail | null} lastError
 * @property {string | null | undefined} restoredProgram
 */

/** Current snapshot schema version. */
export const SNAPSHOT_VERSION = 1;

/** Maximum byte/character length accepted for a JSON snapshot string. */
export const MAX_SNAPSHOT_BYTES = 2 * 1024 * 1024;

/** Maximum pending keycodes retained in `keyQueue`. */
export const MAX_KEY_QUEUE = 256;
const MAX_CYCLE_FRAMES = 64;
const MAX_CALL_STACK = 64;
const MAX_FRAME_LOCALS = 256;
const MAX_FRAME_LOOPS = 64;

/** @param {string} msg @returns {ErrorResult} */
function fail(msg) {
  return createErrorResult("INVALID_SNAPSHOT", msg);
}

/**
 * Create a fresh idle {@link VmRuntimeState}.
 *
 * @param {StorageLike | null} storage - Optional persistence backing.
 * @returns {VmRuntimeState}
 */
export function createRuntimeState(storage) {
  return {
    mem: createMemory({ storage }),
    fb: createFramebuffer(),
    loadedArchive: null,
    loadedEntry: null,
    callStack: [],
    cycleFrames: [],
    keyQueue: [],
    okFlag: 1,
    errornum: 0,
    emptyKeyReads: 0,
    graphSettings: new Map(),
    modeSettings: new Map(),
    waitState: null,
    status: "halted",
    lastError: null,
    restoredProgram: undefined,
  };
}

/**
 * Reset transient execution buffers and wait state on `rt`.
 *
 * @param {VmRuntimeState} rt - Live VM runtime state.
 */
export function resetRuntimeState(rt) {
  Object.assign(rt, {
    callStack: [],
    keyQueue: [],
    cycleFrames: [],
    waitState: null,
    lastError: null,
    okFlag: 1,
    errornum: 0,
    emptyKeyReads: 0,
  });
}

/**
 * Find the folder owning `programName` in `folders`, preferring `preferredFolder`.
 *
 * @param {Map<string, Map<string, VarSlot>>} folders
 * @param {string} programName
 * @param {string} preferredFolder
 * @returns {Extract<VmValue, { kind: "prgm" | "func" }> | null}
 */
function findProgramSlot(folders, programName, preferredFolder) {
  const key = programName.toLowerCase();
  const direct = folders.get(preferredFolder)?.get(key)?.value;
  if (direct && (direct.kind === "prgm" || direct.kind === "func")) {
    return direct;
  }
  for (const table of folders.values()) {
    const slot = table.get(key)?.value;
    if (slot && (slot.kind === "prgm" || slot.kind === "func")) return slot;
  }
  return null;
}

/**
 * Export a JSON-serializable full VM snapshot from `rt`.
 *
 * @param {VmRuntimeState} rt - Live VM runtime state.
 * @returns {Record<string, unknown>}
 */
export function exportVmSnapshot(rt) {
  const memState = rt.mem.exportState();
  /** @type {Record<string, Record<string, unknown>>} */
  const folders = {};
  for (const [folderName, table] of memState.folders.entries()) {
    /** @type {Record<string, unknown>} */
    const entries = {};
    for (const [varName, slot] of table.entries()) {
      entries[varName] = {
        value: serializeVmValue(slot.value),
        archived: slot.archived,
        isStatic: slot.isStatic,
        isStaticCode: slot.isStaticCode,
      };
    }
    folders[folderName] = entries;
  }

  const callStack = rt.callStack.map((frame) => {
    const slot = findProgramSlot(
      memState.folders,
      frame.program.name,
      memState.currentFolder,
    );
    /** @type {Record<string, unknown>} */
    const locals = {};
    for (const [k, v] of frame.locals.entries()) {
      locals[k] = v === undefined ? null : serializeVmValue(v);
    }
    return {
      program: frame.program.name,
      folder: slot ? slot.folder : null,
      pc: frame.pc,
      locals,
      forStates: [...frame.forStates.entries()].map(([id, st]) => [
        id,
        { stop: encodeNum(st.stop), step: encodeNum(st.step) },
      ]),
      tryStack: [...frame.tryStack],
    };
  });

  return {
    version: SNAPSHOT_VERSION,
    status: rt.status,
    program: resolveActiveProgram(rt),
    okFlag: rt.okFlag,
    errornum: rt.errornum,
    emptyKeyReads: rt.emptyKeyReads,
    lastError: rt.lastError ? { ...rt.lastError } : null,
    keyQueue: [...rt.keyQueue],
    cycleFrames: rt.cycleFrames.map(serializeVmValue),
    graphSettings: [...rt.graphSettings.entries()],
    modeSettings: [...rt.modeSettings.entries()],
    memory: { currentFolder: memState.currentFolder, folders },
    callStack,
    waitState: serializeWaitState(rt.waitState),
    framebuffer: rt.fb.exportBuffers(),
  };
}

/**
 * Validate and reconstruct `callStack` frames against restored `folders`.
 *
 * @param {unknown} rawStack
 * @param {{ currentFolder: string, folders: Map<string, Map<string, VarSlot>> }} nextMem
 * @param {{ get: (folder: string, name: string, source: string) => { ok: true, program: CompiledProgram } | ErrorResult }} compiledCache
 * @param {ShimRegistry} shims
 * @returns {{ ok: true, callStack: CallFrame[] } | ErrorResult}
 */
function parseCallStack(rawStack, nextMem, compiledCache, shims) {
  if (!Array.isArray(rawStack) || rawStack.length > MAX_CALL_STACK) {
    return fail("Invalid snapshot callStack");
  }
  /** @type {CallFrame[]} */
  const callStack = [];
  for (const rawFrame of rawStack) {
    if (
      !isPlainObj(rawFrame) ||
      !isSafeStr(rawFrame.program, 64) ||
      (rawFrame.folder !== null && !isSafeStr(rawFrame.folder, 64)) ||
      !isNonNegInt(rawFrame.pc) ||
      !isPlainObj(rawFrame.locals) ||
      !Array.isArray(rawFrame.forStates) ||
      !Array.isArray(rawFrame.tryStack)
    ) {
      return fail("Invalid snapshot call frame");
    }
    const slot = findProgramSlot(
      nextMem.folders,
      rawFrame.program,
      rawFrame.folder ?? nextMem.currentFolder,
    );
    /** @type {CompiledProgram} */
    let compiled;
    if (slot) {
      const res = compiledCache.get(slot.folder, slot.name, slot.source);
      if (!res.ok) return fail(`Failed to compile program: ${slot.name}`);
      compiled = res.program;
    } else if (shims.has(rawFrame.program)) {
      compiled = buildAsmProgram(rawFrame.program);
    } else {
      return fail(`Unknown program in call stack: ${rawFrame.program}`);
    }
    if (rawFrame.pc > compiled.ops.length) {
      return fail("Call frame PC out of range");
    }
    /** @type {Map<string, VmValue | undefined>} */
    const locals = new Map();
    const localEntries = Object.entries(rawFrame.locals);
    if (localEntries.length > MAX_FRAME_LOCALS) {
      return fail("Call frame locals exceed maximum count");
    }
    for (const [k, v] of localEntries) {
      if (!isSafeKey(k)) return fail("Invalid local variable name");
      if (v === null) {
        locals.set(k, undefined);
      } else {
        const parsedVal = deserializeVmValue(v);
        if (!parsedVal) return fail("Invalid local variable value");
        locals.set(k, parsedVal);
      }
    }
    if (
      rawFrame.forStates.length > MAX_FRAME_LOOPS ||
      rawFrame.tryStack.length > MAX_FRAME_LOOPS
    ) {
      return fail("Call frame loop/try stack exceeds maximum depth");
    }
    /** @type {Map<number, { stop: number, step: number }>} */
    const forStates = new Map();
    for (const entry of rawFrame.forStates) {
      if (
        !Array.isArray(entry) ||
        entry.length !== 2 ||
        !isNonNegInt(entry[0]) ||
        !isPlainObj(entry[1])
      ) {
        return fail("Invalid call frame forStates");
      }
      const stop = decodeNum(entry[1].stop);
      const step = decodeNum(entry[1].step);
      if (stop === null || step === null) {
        return fail("Invalid call frame forStates");
      }
      forStates.set(entry[0], { stop, step });
    }
    /** @type {number[]} */
    const tryStack = [];
    for (const elsePc of rawFrame.tryStack) {
      if (!isNonNegInt(elsePc) || elsePc > compiled.ops.length) {
        return fail("Invalid call frame tryStack");
      }
      tryStack.push(elsePc);
    }
    callStack.push({
      program: compiled,
      pc: rawFrame.pc,
      locals,
      forStates,
      tryStack,
    });
  }
  return { ok: true, callStack };
}

/**
 * Validate and atomically restore a VM snapshot into `rt`.
 *
 * @param {VmRuntimeState} rt - Live VM runtime state.
 * @param {unknown} data - Parsed snapshot object or JSON string.
 * @param {{ get: (folder: string, name: string, source: string) => { ok: true, program: CompiledProgram } | ErrorResult }} compiledCache
 * @param {ShimRegistry} shims
 * @returns {{ ok: true } | ErrorResult}
 */
export function importVmSnapshot(rt, data, compiledCache, shims) {
  /** @type {unknown} */
  let raw = data;
  if (typeof raw === "string") {
    if (raw.length > MAX_SNAPSHOT_BYTES) {
      return fail("Snapshot exceeds maximum allowed size");
    }
    try {
      raw = JSON.parse(raw);
    } catch {
      return fail("Snapshot JSON is malformed");
    }
  }
  if (!isPlainObj(raw) || hasUnsafeKeysOrDepth(raw, 0)) {
    return fail("Snapshot must be a safe plain object");
  }
  if (raw.version !== SNAPSHOT_VERSION) {
    return fail(`Unsupported snapshot version: ${String(raw.version)}`);
  }
  if (
    raw.status !== "running" &&
    raw.status !== "halted" &&
    raw.status !== "error"
  ) {
    return fail("Invalid snapshot status");
  }
  if (raw.program !== null && !isSafeStr(raw.program, 64)) {
    return fail("Invalid snapshot program");
  }
  const nextProgram = raw.program;
  if (
    (raw.okFlag !== 0 && raw.okFlag !== 1) ||
    !isNonNegInt(raw.errornum) ||
    !isNonNegInt(raw.emptyKeyReads)
  ) {
    return fail("Invalid snapshot flags");
  }
  /** @type {RuntimeErrorDetail | null} */
  let nextLastError = null;
  if (raw.lastError !== null) {
    if (
      !isPlainObj(raw.lastError) ||
      !isSafeStr(raw.lastError.code, 64) ||
      !isSafeStr(raw.lastError.message, 512)
    ) {
      return fail("Invalid snapshot lastError");
    }
    nextLastError = {
      code: raw.lastError.code,
      message: raw.lastError.message,
      ...(isSafeStr(raw.lastError.program, 64)
        ? { program: raw.lastError.program }
        : {}),
      ...(isNonNegInt(raw.lastError.line) ? { line: raw.lastError.line } : {}),
      ...(isSafeStr(raw.lastError.command, 64)
        ? { command: raw.lastError.command }
        : {}),
    };
  }
  if (
    !Array.isArray(raw.keyQueue) ||
    raw.keyQueue.length > MAX_KEY_QUEUE ||
    !raw.keyQueue.every((k) => typeof k === "number" && Number.isInteger(k))
  ) {
    return fail("Invalid snapshot keyQueue");
  }
  if (
    !Array.isArray(raw.cycleFrames) ||
    raw.cycleFrames.length > MAX_CYCLE_FRAMES
  ) {
    return fail("Invalid snapshot cycleFrames");
  }
  /** @type {Extract<VmValue, { kind: "pic" }>[]} */
  const nextCycleFrames = [];
  for (const rawPic of raw.cycleFrames) {
    const pic = deserializeVmValue(rawPic);
    if (!pic || pic.kind !== "pic") return fail("Invalid snapshot cycleFrame");
    nextCycleFrames.push(pic);
  }
  const nextGraphSettings = parseSettingsMap(raw.graphSettings);
  const nextModeSettings = parseSettingsMap(raw.modeSettings);
  if (!nextGraphSettings || !nextModeSettings) {
    return fail("Invalid snapshot settings");
  }
  const nextMem = parseMemorySnapshot(raw.memory);
  if (!nextMem) return fail("Invalid snapshot memory");

  const stackRes = parseCallStack(raw.callStack, nextMem, compiledCache, shims);
  if (!stackRes.ok) return stackRes;

  if (raw.status === "error" && nextLastError === null) {
    return fail("Error snapshot requires lastError");
  }
  const nextWaitState = deserializeWaitState(raw.waitState);
  if (nextWaitState === undefined) return fail("Invalid snapshot waitState");
  if (
    nextWaitState !== null &&
    (stackRes.callStack.length === 0 || raw.status !== "running")
  ) {
    return fail("Wait state requires running status and active callStack");
  }

  const fbRes = rt.fb.importBuffers(raw.framebuffer);
  if (!fbRes.ok) return fbRes;

  rt.mem.restoreState(nextMem);
  const rebuilt = rebuildLoadedArchive(nextMem, nextProgram);
  rt.loadedArchive = rebuilt.loadedArchive;
  rt.loadedEntry = rebuilt.loadedEntry;
  rt.callStack = stackRes.callStack;
  rt.cycleFrames = nextCycleFrames;
  rt.keyQueue = [...raw.keyQueue];
  rt.okFlag = raw.okFlag;
  rt.errornum = raw.errornum;
  rt.emptyKeyReads = raw.emptyKeyReads;
  rt.graphSettings = nextGraphSettings;
  rt.modeSettings = nextModeSettings;
  rt.waitState = nextWaitState;
  rt.status = raw.status;
  rt.lastError = nextLastError;
  rt.restoredProgram = nextProgram;

  rt.fb.renderToolbar(
    nextWaitState?.kind === "toolbar" ? nextWaitState.spec : null,
    nextWaitState?.kind === "toolbar" ? nextWaitState.openMenuIndex : -1,
    nextWaitState?.kind === "toolbar"
      ? nextWaitState.selectedItemIndex
      : undefined,
  );
  rt.fb.renderDialog(
    nextWaitState?.kind === "dialog" ? nextWaitState.spec : null,
    nextWaitState?.kind === "dialog" ? nextWaitState.state : undefined,
  );
  rt.fb.renderPopup(
    nextWaitState?.kind === "popup"
      ? { items: nextWaitState.spec.items }
      : null,
    nextWaitState?.kind === "popup" ? nextWaitState.selectedIndex : 0,
  );

  return { ok: true };
}
