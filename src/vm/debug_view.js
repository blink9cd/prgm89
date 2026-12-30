/**
 * Live source-line and variable inspector view builder for `BasicBackend`.
 *
 * Produces a deterministic, bounded `{ program, line, folder, state, vars }`
 * summary suitable for the Source & Variables drawer without mutating VM state.
 */

import { waitToStatus } from "./ui.js";

/**
 * @typedef {import("../backend.js").DebugState} DebugState
 * @typedef {import("../backend.js").DebugVarEntry} DebugVarEntry
 * @typedef {import("../files/index.js").DecodedEntry} DecodedEntry
 * @typedef {import("../files/index.js").UnpackArchiveResult} UnpackArchiveResult
 * @typedef {import("./memory.js").VarSlot} VarSlot
 * @typedef {import("./memory.js").VmValue} VmValue
 * @typedef {import("./snapshot.js").VmRuntimeState} VmRuntimeState
 */

/**
 * Resolve the active program name from `rt` (call stack, restored snapshot, or loaded entry).
 *
 * @param {VmRuntimeState} rt - Live VM runtime state.
 * @returns {string | null}
 */
export function resolveActiveProgram(rt) {
  if (rt.callStack.length > 0) {
    return rt.callStack[rt.callStack.length - 1].program.name;
  }
  if (rt.restoredProgram !== undefined) return rt.restoredProgram;
  return rt.loadedEntry ? rt.loadedEntry.name : null;
}

/**
 * Rebuild `loadedArchive` and `loadedEntry` from restored snapshot memory so
 * `reset()` reloads the restored snapshot's program rather than a prior file.
 *
 * @param {{ currentFolder: string, folders: Map<string, Map<string, VarSlot>> }} nextMem
 * @param {string | null} programName
 * @returns {{ loadedArchive: UnpackArchiveResult | null, loadedEntry: DecodedEntry | null }}
 */
export function rebuildLoadedArchive(nextMem, programName) {
  /** @type {DecodedEntry[]} */
  const entries = [];
  for (const [folderName, table] of nextMem.folders.entries()) {
    for (const [varName, slot] of table.entries()) {
      if (!slot.isStatic || slot.value.kind === "bool") continue;
      entries.push(
        /** @type {DecodedEntry} */ ({
          typeId: 0,
          attributes: 0,
          ...slot.value,
          folder: folderName,
          name: varName,
          unknownTags: [],
        }),
      );
    }
  }
  const target = programName?.toLowerCase();
  const runnable = entries.filter(
    (e) => e.kind === "prgm" || e.kind === "func" || e.kind === "asm",
  );
  const matchedEntry = target
    ? (runnable.find(
        (e) => e.folder === nextMem.currentFolder && e.name === target,
      ) ??
      runnable.find((e) => e.name === target) ??
      null)
    : null;
  const loadedArchive = matchedEntry
    ? /** @type {UnpackArchiveResult} */ ({
        ok: true,
        magic: "**TI89**",
        defaultFolder: nextMem.currentFolder,
        comment: "",
        entries,
      })
    : null;
  return { loadedArchive, loadedEntry: matchedEntry };
}

/** Maximum character length of a formatted variable preview string. */
export const MAX_PREVIEW_LEN = 40;

/** @type {Record<VmValue["kind"], string>} */
const KIND_LABELS = {
  num: "NUM",
  str: "STR",
  bool: "EXPR",
  list: "LIST",
  mat: "MAT",
  pic: "PIC",
  prgm: "PRGM",
  func: "FUNC",
  asm: "ASM",
};

/**
 * Truncate `text` cleanly to at most `maxLen` characters with an ellipsis suffix.
 *
 * @param {string} text - Input string.
 * @param {number} maxLen - Maximum allowed length.
 * @param {string} [suffix] - Ellipsis suffix (defaults to `"..."`).
 * @returns {string}
 */
function truncate(text, maxLen, suffix = "...") {
  if (text.length <= maxLen) return text;
  return text.slice(0, Math.max(0, maxLen - suffix.length)) + suffix;
}

/**
 * Format a {@link VmValue} (or unassigned local `undefined`) into a compact preview.
 *
 * @param {VmValue | undefined} value - Runtime value.
 * @param {number} [maxLen] - Maximum preview length.
 * @returns {string}
 */
export function formatValuePreview(value, maxLen = MAX_PREVIEW_LEN) {
  if (value === undefined) return "undef";
  if (value.kind === "num") return String(value.value);
  if (value.kind === "bool") return value.value ? "true" : "false";
  if (value.kind === "str") {
    const quoted = `"${value.value}"`;
    return truncate(quoted, maxLen, '..."');
  }
  if (value.kind === "list") {
    let out = "{";
    for (let i = 0; i < value.items.length; i += 1) {
      if (i > 0) out += ",";
      if (out.length >= maxLen) {
        return truncate(`${out}x`, maxLen, "...}");
      }
      out += formatValuePreview(value.items[i], maxLen);
    }
    return truncate(`${out}}`, maxLen, "...}");
  }
  if (value.kind === "mat") {
    const rows = [];
    for (let r = 0; r < value.rows; r += 1) {
      const start = r * value.cols;
      rows.push(`[${value.data.slice(start, start + value.cols).join(",")}]`);
    }
    return truncate(`[${rows.join(";")}]`, maxLen, "...]");
  }
  if (value.kind === "pic") {
    return `<pic ${value.width}x${value.height}>`;
  }
  return `<${value.kind}>`;
}

/**
 * Resolve the current 1-based source line number for `rt`, or `null` when idle/halted.
 *
 * @param {VmRuntimeState} rt - Live VM runtime state.
 * @returns {number | null}
 */
function resolveCurrentLine(rt) {
  if (rt.status === "halted" || rt.callStack.length === 0) return null;
  if (rt.status === "error" && rt.lastError?.line !== undefined) {
    return rt.lastError.line;
  }
  const frame = rt.callStack[rt.callStack.length - 1];
  const ops = frame.program.ops;
  if (ops.length === 0) return null;
  const idx =
    rt.waitState !== null || rt.status === "error"
      ? Math.max(0, frame.pc - 1)
      : Math.min(frame.pc, ops.length - 1);
  return ops[idx].line;
}

/**
 * Build a deterministic {@link DebugState} snapshot from live VM state.
 *
 * @param {VmRuntimeState} rt - Live VM runtime state.
 * @returns {DebugState}
 */
export function buildDebugState(rt) {
  const state =
    rt.status === "error"
      ? "error"
      : rt.waitState !== null
        ? waitToStatus(rt.waitState).state
        : rt.status === "halted" || rt.callStack.length === 0
          ? "halted"
          : "running";

  const program = resolveActiveProgram(rt);

  /** @type {Map<string, VmValue | undefined>} */
  const visible = new Map();
  for (const entry of rt.mem.listVars()) {
    const k = entry.value.kind;
    if (k === "prgm" || k === "func" || k === "asm") continue;
    visible.set(entry.name, entry.value);
  }
  if (rt.callStack.length > 0) {
    const locals = rt.callStack[rt.callStack.length - 1].locals;
    for (const [name, val] of locals.entries()) {
      visible.set(name, val);
    }
  }

  /** @type {DebugVarEntry[]} */
  const vars = [...visible.keys()].sort().map((name) => {
    const value = visible.get(name);
    return {
      name,
      type: value === undefined ? "NONE" : KIND_LABELS[value.kind],
      preview: formatValuePreview(value),
    };
  });

  return {
    program,
    line: resolveCurrentLine(rt),
    folder: rt.mem.getFold(),
    state,
    vars,
  };
}

/**
 * Format all TI-BASIC programs/functions currently in VM memory into combined
 * inspector source text matching `formatArchiveSource`.
 *
 * @param {VmRuntimeState} rt - Live VM runtime state.
 * @returns {string}
 */
export function formatMemorySource(rt) {
  const parts = [];
  for (const entry of rt.mem.listPrograms()) {
    parts.push(`// ${entry.folder}\\${entry.name}\n${entry.source}`);
  }
  return parts.join("\n\n");
}
