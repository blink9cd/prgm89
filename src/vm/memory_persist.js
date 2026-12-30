/**
 * JSON serialization and resilient validation helpers for TI-89 virtual memory.
 */

import { MAX_MAT_DIM } from "./builtins_extra.js";

/**
 * @typedef {import("./memory.js").StorageLike} StorageLike
 * @typedef {import("./memory.js").VmValue} VmValue
 */

const MAX_LIST_DEPTH = 32;

/**
 * Return whether a {@link VmValue} is JSON-persistable as a user save value.
 *
 * @param {VmValue} value - Candidate value.
 * @returns {boolean} True when the value and any nested list items are persistable.
 */
export function isPersistableValue(value) {
  if (value.kind === "list") {
    return value.items.every(isPersistableValue);
  }
  return (
    value.kind === "num" ||
    value.kind === "str" ||
    value.kind === "bool" ||
    value.kind === "mat"
  );
}

/** @param {unknown} n @returns {n is number} */
function isNonNegInt(n) {
  return typeof n === "number" && Number.isInteger(n) && n >= 0;
}

/**
 * Validate and deserialize a persisted JSON value back into a {@link VmValue}.
 *
 * @param {unknown} raw - Untrusted parsed JSON object.
 * @param {number} [depth] - Current list recursion depth.
 * @returns {VmValue | null} Validated `VmValue`, or `null` if malformed.
 */
export function deserializeValue(raw, depth = 0) {
  if (depth > MAX_LIST_DEPTH || !raw || typeof raw !== "object") return null;
  const obj = /** @type {Record<string, unknown>} */ (raw);

  if (obj.kind === "num") {
    return typeof obj.value === "number" && Number.isFinite(obj.value)
      ? { kind: "num", value: obj.value }
      : null;
  }
  if (obj.kind === "str") {
    return typeof obj.value === "string"
      ? { kind: "str", value: obj.value }
      : null;
  }
  if (obj.kind === "bool") {
    return typeof obj.value === "boolean"
      ? { kind: "bool", value: obj.value }
      : null;
  }
  if (obj.kind === "list") {
    if (!Array.isArray(obj.items)) return null;
    /** @type {VmValue[]} */
    const items = [];
    for (const item of obj.items) {
      const parsed = deserializeValue(item, depth + 1);
      if (!parsed) return null;
      items.push(parsed);
    }
    return { kind: "list", items };
  }
  if (obj.kind === "mat") {
    const { rows, cols, data } = obj;
    if (
      isNonNegInt(rows) &&
      isNonNegInt(cols) &&
      rows <= MAX_MAT_DIM &&
      cols <= MAX_MAT_DIM &&
      Array.isArray(data) &&
      data.length === rows * cols &&
      data.every((n) => typeof n === "number" && Number.isFinite(n))
    ) {
      return { kind: "mat", rows, cols, data: [...data] };
    }
  }
  return null;
}

/**
 * Read and parse a persisted folder payload from storage.
 *
 * @param {StorageLike} storage - Backing storage interface.
 * @param {string} key - Storage key to read.
 * @returns {Record<string, unknown> | null} Parsed `vars` map, or `null` on failure.
 */
export function readPersistedVars(storage, key) {
  let raw;
  try {
    raw = storage.getItem(key);
  } catch {
    return null;
  }
  if (typeof raw !== "string") return null;

  /** @type {unknown} */
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (
    !parsed ||
    typeof parsed !== "object" ||
    !("vars" in parsed) ||
    !parsed.vars ||
    typeof parsed.vars !== "object" ||
    Array.isArray(parsed.vars)
  ) {
    return null;
  }
  return /** @type {Record<string, unknown>} */ (parsed.vars);
}
