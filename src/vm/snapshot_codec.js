/**
 * Value, memory, settings, and wait-state serialization/validation helpers
 * for TI-89 BASIC VM snapshots.
 */

import { MAX_PIC_HEIGHT, MAX_PIC_WIDTH } from "../files/pic.js";
import { validateMonoBuffer } from "../display/primitives.js";
import { FORBIDDEN_KEYS } from "./folder_ops.js";

export { deserializeWaitState, serializeWaitState } from "./snapshot_wait.js";

/**
 * @typedef {import("./memory.js").VarSlot} VarSlot
 * @typedef {import("./memory.js").VmValue} VmValue
 */

const MAX_JSON_DEPTH = 64;
const MAX_FOLDERS = 64;
const MAX_VARS_PER_FOLDER = 512;
const MAX_LIST_DEPTH = 32;
const MAX_COLLECTION_LEN = 16384;
const MAX_STRING_LEN = 65536;
const MAX_ASM_BYTES = 65536;
const MAX_SETTINGS = 128;

/** @param {unknown} v @returns {v is Record<string, unknown>} */
export function isPlainObj(v) {
  if (!v || typeof v !== "object" || Array.isArray(v)) return false;
  const proto = Object.getPrototypeOf(v);
  return proto === Object.prototype || proto === null;
}

/** @param {unknown} v @returns {v is number} */
export function isNonNegInt(v) {
  return typeof v === "number" && Number.isInteger(v) && v >= 0;
}

/** @param {unknown} v @param {number} [maxLen] @returns {v is string} */
export function isSafeStr(v, maxLen = MAX_STRING_LEN) {
  return typeof v === "string" && v.length <= maxLen;
}

/** @param {string} key @returns {boolean} */
export function isSafeKey(key) {
  return (
    key.length > 0 &&
    key.length <= 64 &&
    !key.includes("\\") &&
    !FORBIDDEN_KEYS.has(key)
  );
}

/**
 * Recursively reject prototype-pollution keys and excessive nesting depth.
 *
 * @param {unknown} val
 * @param {number} depth
 * @returns {boolean}
 */
export function hasUnsafeKeysOrDepth(val, depth) {
  if (depth > MAX_JSON_DEPTH) return true;
  if (Array.isArray(val)) {
    return val.some((item) => hasUnsafeKeysOrDepth(item, depth + 1));
  }
  if (val && typeof val === "object") {
    for (const key of Object.keys(val)) {
      if (FORBIDDEN_KEYS.has(key)) return true;
      if (
        hasUnsafeKeysOrDepth(
          /** @type {Record<string, unknown>} */ (val)[key],
          depth + 1,
        )
      ) {
        return true;
      }
    }
  }
  return false;
}

/** @param {number} n @returns {number | { __nonFinite: "Infinity" | "-Infinity" }} */
export function encodeNum(n) {
  if (n === Number.POSITIVE_INFINITY) return { __nonFinite: "Infinity" };
  if (n === Number.NEGATIVE_INFINITY) return { __nonFinite: "-Infinity" };
  return n;
}

/** @param {unknown} raw @returns {number | null} */
export function decodeNum(raw) {
  if (typeof raw === "number" && Number.isFinite(raw)) return raw;
  if (isPlainObj(raw) && Object.keys(raw).length === 1) {
    if (raw.__nonFinite === "Infinity") return Number.POSITIVE_INFINITY;
    if (raw.__nonFinite === "-Infinity") return Number.NEGATIVE_INFINITY;
  }
  return null;
}

/** @param {VmValue} value @returns {Record<string, unknown>} */
export function serializeVmValue(value) {
  if (value.kind === "num") {
    return { kind: "num", value: encodeNum(value.value) };
  }
  if (value.kind === "list") {
    return { kind: "list", items: value.items.map(serializeVmValue) };
  }
  if (value.kind === "mat") {
    return {
      kind: "mat",
      rows: value.rows,
      cols: value.cols,
      data: value.data.map(encodeNum),
    };
  }
  if (value.kind === "pic") {
    return {
      kind: "pic",
      width: value.width,
      height: value.height,
      pixels: Array.from(value.pixels),
    };
  }
  if (value.kind === "asm") {
    return {
      kind: "asm",
      name: value.name,
      folder: value.folder,
      size: value.size,
      data: Array.from(value.data),
    };
  }
  return { ...value };
}

/** @param {unknown} raw @param {number} [depth] @returns {VmValue | null} */
export function deserializeVmValue(raw, depth = 0) {
  if (depth > MAX_LIST_DEPTH || !isPlainObj(raw)) return null;
  if (raw.kind === "num") {
    const n = decodeNum(raw.value);
    return n !== null ? { kind: "num", value: n } : null;
  }
  if (raw.kind === "str") {
    return isSafeStr(raw.value) ? { kind: "str", value: raw.value } : null;
  }
  if (raw.kind === "bool") {
    return typeof raw.value === "boolean"
      ? { kind: "bool", value: raw.value }
      : null;
  }
  if (raw.kind === "list") {
    if (!Array.isArray(raw.items) || raw.items.length > MAX_COLLECTION_LEN)
      return null;
    /** @type {VmValue[]} */
    const items = [];
    for (const item of raw.items) {
      const parsed = deserializeVmValue(item, depth + 1);
      if (!parsed) return null;
      items.push(parsed);
    }
    return { kind: "list", items };
  }
  if (raw.kind === "mat") {
    const { rows, cols, data } = raw;
    if (
      !isNonNegInt(rows) ||
      !isNonNegInt(cols) ||
      rows > MAX_COLLECTION_LEN ||
      cols > MAX_COLLECTION_LEN ||
      !Array.isArray(data) ||
      rows * cols > MAX_COLLECTION_LEN ||
      data.length !== rows * cols
    ) {
      return null;
    }
    /** @type {number[]} */
    const nums = [];
    for (const cell of data) {
      const n = decodeNum(cell);
      if (n === null) return null;
      nums.push(n);
    }
    return { kind: "mat", rows, cols, data: nums };
  }
  if (raw.kind === "pic") {
    const { width, height, pixels } = raw;
    if (
      !isNonNegInt(width) ||
      !isNonNegInt(height) ||
      width > MAX_PIC_WIDTH ||
      height > MAX_PIC_HEIGHT
    ) {
      return null;
    }
    const validPixels = validateMonoBuffer(pixels, width * height);
    return validPixels
      ? { kind: "pic", width, height, pixels: validPixels }
      : null;
  }
  if (raw.kind === "prgm" || raw.kind === "func") {
    if (
      !isSafeStr(raw.name, 64) ||
      !isSafeKey(raw.name) ||
      !isSafeStr(raw.folder, 64) ||
      !isSafeKey(raw.folder) ||
      !isSafeStr(raw.source)
    ) {
      return null;
    }
    return {
      kind: raw.kind,
      name: raw.name,
      folder: raw.folder,
      source: raw.source,
    };
  }
  if (raw.kind === "asm") {
    const { name, folder, size, data } = raw;
    if (
      !isSafeStr(name, 64) ||
      !isSafeKey(name) ||
      !isSafeStr(folder, 64) ||
      !isSafeKey(folder) ||
      !isNonNegInt(size) ||
      !Array.isArray(data) ||
      data.length > MAX_ASM_BYTES ||
      data.length !== size ||
      !data.every((b) => isNonNegInt(b) && b <= 255)
    ) {
      return null;
    }
    return { kind: "asm", name, folder, size, data: Uint8Array.from(data) };
  }
  return null;
}

/** @param {unknown} raw @returns {Map<string, string> | null} */
export function parseSettingsMap(raw) {
  if (!Array.isArray(raw) || raw.length > MAX_SETTINGS) return null;
  /** @type {Map<string, string>} */
  const map = new Map();
  for (const pair of raw) {
    if (
      !Array.isArray(pair) ||
      pair.length !== 2 ||
      !isSafeStr(pair[0], 64) ||
      !isSafeStr(pair[1], 128)
    ) {
      return null;
    }
    map.set(pair[0], pair[1]);
  }
  return map;
}

/** @param {unknown} raw @returns {{ currentFolder: string, folders: Map<string, Map<string, VarSlot>> } | null} */
export function parseMemorySnapshot(raw) {
  if (!isPlainObj(raw) || !isSafeStr(raw.currentFolder, 64)) return null;
  if (!isSafeKey(raw.currentFolder) || !isPlainObj(raw.folders)) return null;
  const folderNames = Object.keys(raw.folders);
  if (folderNames.length > MAX_FOLDERS) return null;
  /** @type {Map<string, Map<string, VarSlot>>} */
  const folders = new Map();
  for (const folderName of folderNames) {
    const rawVars = raw.folders[folderName];
    if (!isSafeKey(folderName) || !isPlainObj(rawVars)) return null;
    const varNames = Object.keys(rawVars);
    if (varNames.length > MAX_VARS_PER_FOLDER) return null;
    /** @type {Map<string, VarSlot>} */
    const table = new Map();
    for (const varName of varNames) {
      const rawSlot = rawVars[varName];
      if (!isSafeKey(varName) || !isPlainObj(rawSlot)) return null;
      const value = deserializeVmValue(rawSlot.value);
      if (
        !value ||
        typeof rawSlot.archived !== "boolean" ||
        typeof rawSlot.isStatic !== "boolean" ||
        typeof rawSlot.isStaticCode !== "boolean"
      ) {
        return null;
      }
      table.set(varName, {
        value,
        archived: rawSlot.archived,
        isStatic: rawSlot.isStatic,
        isStaticCode: rawSlot.isStaticCode,
      });
    }
    folders.set(folderName, table);
  }
  return { currentFolder: raw.currentFolder, folders };
}
