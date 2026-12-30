/**
 * Virtual folder memory, archiving, and storage persistence for TI-89 BASIC.
 *
 * Implements case-insensitive folder-scoped variable tables, `folder\var`
 * resolution, `Local` scope shadowing, deep-cloning for `CopyVar`, read-only
 * `Archive`/`UnArchiv` guards, static archive loading, and resilient JSON
 * persistence for mutable user save variables.
 */

import { createErrorResult } from "../backend.js";
import {
  FORBIDDEN_KEYS,
  createFolderOps,
  invalidVarError,
  normalizeName,
  parseVarRef,
} from "./folder_ops.js";
import {
  deserializeValue,
  isPersistableValue,
  readPersistedVars,
} from "./memory_persist.js";

/**
 * @typedef {import("../backend.js").ErrorResult} ErrorResult
 * @typedef {import("../files/index.js").DecodedEntry} DecodedEntry
 */

/**
 * Discriminated union of all runtime values stored in TI-89 virtual memory.
 *
 * @typedef {(
 *   | { kind: "num", value: number }
 *   | { kind: "str", value: string }
 *   | { kind: "bool", value: boolean }
 *   | { kind: "list", items: VmValue[] }
 *   | { kind: "mat", rows: number, cols: number, data: number[] }
 *   | { kind: "pic", width: number, height: number, pixels: Uint8Array }
 *   | { kind: "prgm", name: string, folder: string, source: string }
 *   | { kind: "func", name: string, folder: string, source: string }
 *   | { kind: "asm", name: string, folder: string, size: number, data: Uint8Array }
 * )} VmValue
 */

/** @typedef {"NUM" | "STR" | "EXPR" | "LIST" | "MAT" | "PIC" | "PRGM" | "FUNC" | "ASM" | "NONE"} TiTypeName */
/** @typedef {{ getItem: (key: string) => string | null, setItem: (key: string, value: string) => void, removeItem: (key: string) => void }} StorageLike */
/** @typedef {{ storage?: StorageLike | null, storagePrefix?: string }} MemoryOptions */
/** @typedef {{ ok: true } | ErrorResult} MemoryResult */
/** @typedef {{ value: VmValue, archived: boolean, isStatic: boolean, isStaticCode: boolean }} VarSlot */
/** @typedef {{ folder: string, varName: string, qualified: boolean }} VarRef */

/**
 * Public virtual memory API returned by {@link createMemory}.
 *
 * @typedef {object} VirtualMemory
 * @property {() => string} getFold - Return the active folder name.
 * @property {(folder: string) => string} setFold - Switch active folder and return the previous name.
 * @property {(name: string, localScope?: Map<string, VmValue | undefined>) => VmValue | undefined} getVar - Read a variable value.
 * @property {(name: string, value: VmValue, localScope?: Map<string, VmValue | undefined>) => MemoryResult} setVar - Write a variable value.
 * @property {(name: string, localScope?: Map<string, VmValue | undefined>) => MemoryResult} delVar - Delete a variable.
 * @property {(src: string, dst: string, localScope?: Map<string, VmValue | undefined>) => MemoryResult} copyVar - Deep-copy a variable.
 * @property {(src: string, dst: string, localScope?: Map<string, VmValue | undefined>) => MemoryResult} moveVar - Move a variable to a new name or folder.
 * @property {(oldName: string, newName: string) => MemoryResult} renameVar - Rename a variable within the active folder.
 * @property {(name: string) => MemoryResult} newFold - Create a folder if absent and switch to it.
 * @property {(name: string) => MemoryResult} delFold - Delete an empty non-`main` folder.
 * @property {(name: string) => MemoryResult} archiveVar - Mark a folder variable archived (read-only).
 * @property {(name: string) => MemoryResult} unarchiveVar - Clear the archived flag on a folder variable.
 * @property {(name: string, localScope?: Map<string, VmValue | undefined>) => TiTypeName} getType - Return the TI-89 type string.
 * @property {(entries: DecodedEntry[]) => void} loadArchiveEntries - Load static archive entries into folders.
 * @property {(folder?: string) => boolean} persistFolder - Serialize mutable user variables for a folder to storage.
 * @property {() => void} persistDirtyFolders - Serialize all folders mutated since last persist.
 * @property {(folder?: string) => boolean} restoreFolder - Restore persisted user variables without clobbering static code/PIC/ASM.
 * @property {(folder?: string) => void} resetSave - Clear persisted storage and user-created mutable variables for a folder.
 * @property {(folder?: string) => Array<{ name: string, value: VmValue, archived: boolean }>} listVars - List variables in the active or named folder.
 * @property {() => Array<{ folder: string, name: string, source: string }>} listPrograms - List all TI-BASIC programs and functions across folders.
 * @property {() => { currentFolder: string, folders: Map<string, Map<string, VarSlot>> }} exportState - Export cloned folder tables for VM snapshotting.
 * @property {(state: { currentFolder: string, folders: Map<string, Map<string, VarSlot>> }) => void} restoreState - Atomically replace folder tables from a validated snapshot.
 */

const DEFAULT_FOLDER = "main";
const DEFAULT_STORAGE_PREFIX = "prgm89_save_";

/** @type {Record<VmValue["kind"], Exclude<TiTypeName, "NONE">>} */
const KIND_TO_TYPE = {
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
 * Deep-clone a {@link VmValue} so mutations on copies never alias the source.
 *
 * @param {VmValue} value - Value to clone.
 * @returns {VmValue} Deep-cloned copy.
 */
function cloneVmValue(value) {
  if (value.kind === "list") {
    return { kind: "list", items: value.items.map(cloneVmValue) };
  }
  if (value.kind === "mat") {
    return {
      kind: "mat",
      rows: value.rows,
      cols: value.cols,
      data: [...value.data],
    };
  }
  if (value.kind === "pic") {
    return {
      kind: "pic",
      width: value.width,
      height: value.height,
      pixels: new Uint8Array(value.pixels),
    };
  }
  if (value.kind === "asm") {
    return { ...value, data: new Uint8Array(value.data) };
  }
  return { ...value };
}

/**
 * Convert a decoded archive entry into a {@link VmValue}, or `null` for raw entries.
 *
 * @param {DecodedEntry} entry - Decoded archive entry.
 * @param {string} folder - Normalized folder name.
 * @param {string} name - Normalized variable name.
 * @returns {VmValue | null} Runtime value for supported entry kinds.
 */
function archiveEntryToVmValue(entry, folder, name) {
  if (entry.kind === "prgm" || entry.kind === "func") {
    return { kind: entry.kind, name, folder, source: entry.source };
  }
  if (entry.kind === "pic") {
    return {
      kind: "pic",
      width: entry.width,
      height: entry.height,
      pixels: new Uint8Array(entry.pixels),
    };
  }
  if (entry.kind === "asm") {
    return {
      kind: "asm",
      name,
      folder,
      size: entry.size,
      data: new Uint8Array(entry.data),
    };
  }
  if (entry.kind === "str") return { kind: "str", value: entry.value };
  if (entry.kind === "num") return { kind: "num", value: entry.value };
  if (entry.kind === "list") {
    return cloneVmValue({ kind: "list", items: entry.items });
  }
  if (entry.kind === "mat") {
    return {
      kind: "mat",
      rows: entry.rows,
      cols: entry.cols,
      data: [...entry.data],
    };
  }
  return null;
}

/**
 * Create a TI-89 virtual folder memory instance.
 *
 * @param {MemoryOptions} [options] - Optional storage backing and key prefix.
 * @returns {VirtualMemory} Virtual memory interface.
 */
export function createMemory(options = {}) {
  const storage = options.storage ?? null;
  const storagePrefix = options.storagePrefix ?? DEFAULT_STORAGE_PREFIX;
  let currentFolder = DEFAULT_FOLDER;
  /** @type {Map<string, Map<string, VarSlot>>} */
  const folders = new Map([[DEFAULT_FOLDER, new Map()]]);
  /** @type {Set<string>} */
  const dirtyFolders = new Set();
  /** @type {Set<string>} */
  const restoredFolders = new Set();

  /** @param {string} folder */
  function ensureFolder(folder) {
    let table = folders.get(folder);
    if (!table) {
      table = new Map();
      folders.set(folder, table);
    }
    return table;
  }

  /** @param {string} folder */
  function autoRestoreFolder(folder) {
    if (!storage || restoredFolders.has(folder)) return;
    memory.restoreFolder(folder);
  }

  /** @param {string | undefined} folder */
  function resolveTargetFolder(folder) {
    if (folder === undefined) return currentFolder;
    const normalized = normalizeName(folder);
    return normalized.length > 0 ? normalized : currentFolder;
  }

  /** @param {string} name @param {boolean} archived @returns {MemoryResult} */
  function setArchivedFlag(name, archived) {
    const ref = parseVarRef(name, currentFolder);
    if (!ref) return invalidVarError(name);
    autoRestoreFolder(ref.folder);
    const slot = folders.get(ref.folder)?.get(ref.varName);
    if (!slot) {
      return createErrorResult("UNDEFINED_VAR", `Undefined variable: ${name}`);
    }
    slot.archived = archived;
    dirtyFolders.add(ref.folder);
    return { ok: true };
  }

  /** @param {string} s */
  const isBadKey = (s) =>
    s.length === 0 || s.includes("\\") || FORBIDDEN_KEYS.has(s);

  /** @type {VirtualMemory} */
  const memory = {
    getFold() {
      return currentFolder;
    },

    setFold(folder) {
      const prev = currentFolder;
      const next = normalizeName(folder);
      if (!isBadKey(next)) {
        ensureFolder(next);
        currentFolder = next;
        autoRestoreFolder(next);
      }
      return prev;
    },

    getVar(name, localScope) {
      const ref = parseVarRef(name, currentFolder);
      if (!ref) return undefined;
      if (!ref.qualified && localScope?.has(ref.varName)) {
        return localScope.get(ref.varName);
      }
      autoRestoreFolder(ref.folder);
      return folders.get(ref.folder)?.get(ref.varName)?.value;
    },

    setVar(name, value, localScope) {
      const ref = parseVarRef(name, currentFolder);
      if (!ref) return invalidVarError(name);
      if (!ref.qualified && localScope?.has(ref.varName)) {
        localScope.set(ref.varName, value);
        return { ok: true };
      }
      autoRestoreFolder(ref.folder);
      const table = ensureFolder(ref.folder);
      if (table.get(ref.varName)?.archived) {
        return createErrorResult(
          "ARCHIVED_VAR",
          `Cannot modify archived variable: ${ref.folder}\\${ref.varName}`,
        );
      }
      table.set(ref.varName, {
        value,
        archived: false,
        isStatic: false,
        isStaticCode: false,
      });
      dirtyFolders.add(ref.folder);
      return { ok: true };
    },

    delVar(name, localScope) {
      const ref = parseVarRef(name, currentFolder);
      if (!ref) return invalidVarError(name);
      if (!ref.qualified && localScope?.has(ref.varName)) {
        localScope.delete(ref.varName);
        return { ok: true };
      }
      autoRestoreFolder(ref.folder);
      const table = folders.get(ref.folder);
      if (table?.get(ref.varName)?.archived) {
        return createErrorResult(
          "ARCHIVED_VAR",
          `Cannot delete archived variable: ${ref.folder}\\${ref.varName}`,
        );
      }
      if (table?.delete(ref.varName)) {
        dirtyFolders.add(ref.folder);
      }
      return { ok: true };
    },

    copyVar(src, dst, localScope) {
      const srcValue = memory.getVar(src, localScope);
      if (srcValue === undefined) {
        return createErrorResult("UNDEFINED_VAR", `Undefined variable: ${src}`);
      }
      return memory.setVar(dst, cloneVmValue(srcValue), localScope);
    },
    ...createFolderOps({
      defaultFolder: DEFAULT_FOLDER,
      folders,
      getCurrentFolder: () => currentFolder,
      setCurrentFolder: (folder) => {
        currentFolder = folder;
      },
      ensureFolder,
      autoRestoreFolder,
      markDirty: (folder) => {
        dirtyFolders.add(folder);
      },
      getVar: (name, localScope) => memory.getVar(name, localScope),
      setVar: (name, value, localScope) =>
        memory.setVar(name, value, localScope),
      delVar: (name, localScope) => memory.delVar(name, localScope),
      cloneVmValue,
    }),
    archiveVar(name) {
      return setArchivedFlag(name, true);
    },
    unarchiveVar(name) {
      return setArchivedFlag(name, false);
    },
    getType(name, localScope) {
      const value = memory.getVar(name, localScope);
      return value ? KIND_TO_TYPE[value.kind] : "NONE";
    },

    loadArchiveEntries(entries) {
      for (const entry of entries) {
        const name = normalizeName(entry.name);
        const folder = normalizeName(entry.folder) || DEFAULT_FOLDER;
        if (isBadKey(name) || isBadKey(folder)) continue;
        const value = archiveEntryToVmValue(entry, folder, name);
        if (!value) continue;
        const isStaticCode =
          entry.kind === "prgm" ||
          entry.kind === "func" ||
          entry.kind === "pic" ||
          entry.kind === "asm";
        ensureFolder(folder).set(name, {
          value,
          archived: false,
          isStatic: true,
          isStaticCode,
        });
      }
    },

    persistFolder(folder) {
      if (!storage) return false;
      const target = resolveTargetFolder(folder);
      if (isBadKey(target)) return false;
      const table = folders.get(target);
      /** @type {Record<string, { value: VmValue, archived: boolean }>} */
      const vars = {};
      if (table) {
        for (const [varName, slot] of table.entries()) {
          if (!slot.isStatic && isPersistableValue(slot.value)) {
            vars[varName] = { value: slot.value, archived: slot.archived };
          }
        }
      }
      try {
        storage.setItem(
          storagePrefix + target,
          JSON.stringify({ version: 1, vars }),
        );
        dirtyFolders.delete(target);
        return true;
      } catch {
        return false;
      }
    },

    persistDirtyFolders() {
      for (const folder of [...dirtyFolders]) {
        memory.persistFolder(folder);
      }
    },

    restoreFolder(folder) {
      if (!storage) return false;
      const target = resolveTargetFolder(folder);
      if (isBadKey(target)) return false;
      restoredFolders.add(target);
      const vars = readPersistedVars(storage, storagePrefix + target);
      if (!vars) return false;

      const table = ensureFolder(target);
      for (const [rawName, entry] of Object.entries(vars)) {
        const varName = normalizeName(rawName);
        if (isBadKey(varName) || table.get(varName)?.isStaticCode) continue;
        if (!entry || typeof entry !== "object") continue;
        const rec = /** @type {Record<string, unknown>} */ (entry);
        const value = deserializeValue(rec.value);
        if (!value) continue;
        table.set(varName, {
          value,
          archived: Boolean(rec.archived),
          isStatic: false,
          isStaticCode: false,
        });
      }
      return true;
    },

    resetSave(folder) {
      const target = resolveTargetFolder(folder);
      if (isBadKey(target)) return;
      dirtyFolders.delete(target);
      restoredFolders.delete(target);
      if (storage) {
        try {
          storage.removeItem(storagePrefix + target);
        } catch {
          // Ignore unavailable/restricted storage failures.
        }
      }
      const table = folders.get(target);
      if (!table) return;
      for (const [varName, slot] of table.entries()) {
        if (!slot.isStatic) table.delete(varName);
      }
    },

    listVars(folder) {
      const target = resolveTargetFolder(folder);
      const table = folders.get(target);
      if (!table) return [];
      /** @type {Array<{ name: string, value: VmValue, archived: boolean }>} */
      const out = [];
      for (const [name, slot] of table.entries()) {
        out.push({ name, value: slot.value, archived: slot.archived });
      }
      return out;
    },

    listPrograms() {
      /** @type {Array<{ folder: string, name: string, source: string }>} */
      const out = [];
      for (const [folderName, table] of folders.entries()) {
        for (const [name, slot] of table.entries()) {
          if (slot.value.kind === "prgm" || slot.value.kind === "func") {
            out.push({ folder: folderName, name, source: slot.value.source });
          }
        }
      }
      return out;
    },

    exportState() {
      /** @type {Map<string, Map<string, VarSlot>>} */
      const out = new Map();
      for (const [folderName, table] of folders.entries()) {
        /** @type {Map<string, VarSlot>} */
        const copy = new Map();
        for (const [varName, slot] of table.entries()) {
          copy.set(varName, { ...slot, value: cloneVmValue(slot.value) });
        }
        out.set(folderName, copy);
      }
      return { currentFolder, folders: out };
    },

    restoreState(next) {
      folders.clear();
      dirtyFolders.clear();
      restoredFolders.clear();
      for (const [folderName, table] of next.folders.entries()) {
        /** @type {Map<string, VarSlot>} */
        const copy = new Map();
        let hasMutable = false;
        for (const [varName, slot] of table.entries()) {
          copy.set(varName, { ...slot, value: cloneVmValue(slot.value) });
          if (!slot.isStatic) hasMutable = true;
        }
        folders.set(folderName, copy);
        restoredFolders.add(folderName);
        if (storage && hasMutable) dirtyFolders.add(folderName);
      }
      ensureFolder(DEFAULT_FOLDER);
      ensureFolder(next.currentFolder);
      currentFolder = next.currentFolder;
    },
  };

  return memory;
}
