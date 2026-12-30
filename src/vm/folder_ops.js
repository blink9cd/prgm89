/**
 * Folder and variable storage management helpers for TI-89 BASIC.
 *
 * Provides shared identifier normalization and parsing, `MoveVar`/`Rename`/
 * `NewFold`/`DelFold` virtual memory operations, and statement-level storage
 * command execution (`Archive`, `UnArchiv`, `CopyVar`, `DelVar`, `MoveVar`,
 * `Rename`, `NewFold`, `DelFold`).
 */

import { createErrorResult } from "../backend.js";

/**
 * @typedef {import("../backend.js").ErrorResult} ErrorResult
 * @typedef {import("../parser/expr.js").ExprNode} ExprNode
 * @typedef {import("./commands.js").CmdResult} CmdResult
 * @typedef {import("./commands.js").NameResult} NameResult
 * @typedef {import("./eval.js").EvalContext} EvalContext
 * @typedef {import("./memory.js").MemoryResult} MemoryResult
 * @typedef {import("./memory.js").VarRef} VarRef
 * @typedef {import("./memory.js").VarSlot} VarSlot
 * @typedef {import("./memory.js").VmValue} VmValue
 */

/**
 * Internal memory state hooks shared with {@link createFolderOps}.
 *
 * @typedef {object} FolderOpsState
 * @property {string} defaultFolder
 * @property {Map<string, Map<string, VarSlot>>} folders
 * @property {() => string} getCurrentFolder
 * @property {(folder: string) => void} setCurrentFolder
 * @property {(folder: string) => Map<string, VarSlot>} ensureFolder
 * @property {(folder: string) => void} autoRestoreFolder
 * @property {(folder: string) => void} markDirty
 * @property {(name: string, localScope?: Map<string, VmValue | undefined>) => VmValue | undefined} getVar
 * @property {(name: string, value: VmValue, localScope?: Map<string, VmValue | undefined>) => MemoryResult} setVar
 * @property {(name: string, localScope?: Map<string, VmValue | undefined>) => MemoryResult} delVar
 * @property {(value: VmValue) => VmValue} cloneVmValue
 */

/** Command names handled by {@link executeStorageCommand}. */
export const STORAGE_COMMAND_NAMES = new Set([
  "archive",
  "unarchiv",
  "delvar",
  "copyvar",
  "movevar",
  "rename",
  "newfold",
  "delfold",
]);

/**
 * Normalize a TI-89 folder or variable identifier to lowercase.
 *
 * @param {string} raw - Raw identifier string.
 * @returns {string} Trimmed lowercase identifier.
 */
export function normalizeName(raw) {
  return raw.trim().toLowerCase();
}

/** Prototype-pollution keys forbidden as folder or variable identifiers. */
export const FORBIDDEN_KEYS = new Set([
  "__proto__",
  "constructor",
  "prototype",
]);

/**
 * Parse a possibly folder-qualified variable reference (`name` or `folder\name`).
 *
 * @param {string} rawName - Raw variable reference.
 * @param {string} activeFolder - Current active folder name.
 * @returns {VarRef | null} Parsed reference, or `null` if malformed.
 */
export function parseVarRef(rawName, activeFolder) {
  const normalized = normalizeName(rawName);
  if (normalized.length === 0) return null;
  const sep = normalized.indexOf("\\");
  if (sep === -1) {
    if (FORBIDDEN_KEYS.has(normalized)) return null;
    return { folder: activeFolder, varName: normalized, qualified: false };
  }
  const folder = normalized.slice(0, sep).trim();
  const varName = normalized.slice(sep + 1).trim();
  if (
    folder.length === 0 ||
    varName.length === 0 ||
    varName.includes("\\") ||
    FORBIDDEN_KEYS.has(folder) ||
    FORBIDDEN_KEYS.has(varName)
  ) {
    return null;
  }
  return { folder, varName, qualified: true };
}

/** @param {string} raw @returns {string | null} */
function parseSimpleName(raw) {
  const norm = normalizeName(raw);
  return norm.length === 0 || norm.includes("\\") || FORBIDDEN_KEYS.has(norm)
    ? null
    : norm;
}

/** @param {string} name @returns {ErrorResult} */
export function invalidVarError(name) {
  return createErrorResult(
    "INVALID_VAR_NAME",
    `Invalid variable name: ${name}`,
  );
}

/**
 * Build `moveVar`, `renameVar`, `newFold`, and `delFold` operations bound to `state`.
 *
 * @param {FolderOpsState} state - Internal virtual memory state hooks.
 */
export function createFolderOps(state) {
  return {
    /**
     * Move `src` to `dst`, rejecting missing/archived `src` or archived `dst`.
     *
     * @param {string} src - Source variable name.
     * @param {string} dst - Destination variable name.
     * @param {Map<string, VmValue | undefined>} [localScope] - Optional local scope.
     * @returns {MemoryResult}
     */
    moveVar(src, dst, localScope) {
      const active = state.getCurrentFolder();
      const srcRef = parseVarRef(src, active);
      if (!srcRef) return invalidVarError(src);
      const dstRef = parseVarRef(dst, active);
      if (!dstRef) return invalidVarError(dst);

      const srcValue = state.getVar(src, localScope);
      if (srcValue === undefined) {
        return createErrorResult("UNDEFINED_VAR", `Undefined variable: ${src}`);
      }
      const srcIsLocal =
        !srcRef.qualified && Boolean(localScope?.has(srcRef.varName));
      const srcSlot = srcIsLocal
        ? undefined
        : state.folders.get(srcRef.folder)?.get(srcRef.varName);
      if (srcSlot?.archived) {
        return createErrorResult(
          "ARCHIVED_VAR",
          `Cannot move archived variable: ${srcRef.folder}\\${srcRef.varName}`,
        );
      }

      const dstIsLocal =
        !dstRef.qualified && Boolean(localScope?.has(dstRef.varName));
      if (
        srcIsLocal === dstIsLocal &&
        srcRef.folder === dstRef.folder &&
        srcRef.varName === dstRef.varName
      ) {
        return { ok: true };
      }

      const setRes = state.setVar(
        dst,
        state.cloneVmValue(srcValue),
        localScope,
      );
      if (!setRes.ok) return setRes;
      return state.delVar(src, localScope);
    },

    /**
     * Rename a variable within the active folder, rejecting archived or colliding names.
     *
     * @param {string} oldName - Existing variable name in the active folder.
     * @param {string} newName - Target variable name in the active folder.
     * @returns {MemoryResult}
     */
    renameVar(oldName, newName) {
      const oldNorm = parseSimpleName(oldName);
      if (!oldNorm) return invalidVarError(oldName);
      const newNorm = parseSimpleName(newName);
      if (!newNorm) return invalidVarError(newName);

      const active = state.getCurrentFolder();
      state.autoRestoreFolder(active);
      const table = state.ensureFolder(active);
      const oldSlot = table.get(oldNorm);
      if (!oldSlot) {
        return createErrorResult(
          "UNDEFINED_VAR",
          `Undefined variable: ${oldName}`,
        );
      }
      if (oldSlot.archived) {
        return createErrorResult(
          "ARCHIVED_VAR",
          `Cannot rename archived variable: ${active}\\${oldNorm}`,
        );
      }
      const existingNew = table.get(newNorm);
      if (existingNew) {
        return existingNew.archived
          ? createErrorResult(
              "ARCHIVED_VAR",
              `Cannot overwrite archived variable: ${active}\\${newNorm}`,
            )
          : createErrorResult(
              "DOMAIN_ERROR",
              `Variable already exists: ${active}\\${newNorm}`,
            );
      }
      table.set(newNorm, {
        value: oldSlot.value,
        archived: false,
        isStatic: false,
        isStaticCode: false,
      });
      table.delete(oldNorm);
      state.markDirty(active);
      return { ok: true };
    },

    /**
     * Create a folder if it does not already exist and switch to it.
     *
     * @param {string} name - Folder name.
     * @returns {MemoryResult}
     */
    newFold(name) {
      const norm = parseSimpleName(name);
      if (!norm) {
        return createErrorResult(
          "INVALID_VAR_NAME",
          `Invalid folder name: ${name}`,
        );
      }
      state.autoRestoreFolder(norm);
      state.ensureFolder(norm);
      state.setCurrentFolder(norm);
      return { ok: true };
    },

    /**
     * Delete an empty non-`main` folder; switch back to `main` if active.
     *
     * @param {string} name - Folder name to delete.
     * @returns {MemoryResult}
     */
    delFold(name) {
      const norm = parseSimpleName(name);
      if (!norm) {
        return createErrorResult(
          "INVALID_VAR_NAME",
          `Invalid folder name: ${name}`,
        );
      }
      if (norm === state.defaultFolder) {
        return createErrorResult("DOMAIN_ERROR", "Cannot delete main folder");
      }
      state.autoRestoreFolder(norm);
      const table = state.folders.get(norm);
      if (!table) {
        return createErrorResult("DOMAIN_ERROR", `Undefined folder: ${name}`);
      }
      if (table.size > 0) {
        for (const slot of table.values()) {
          if (slot.archived) {
            return createErrorResult(
              "ARCHIVED_VAR",
              `Cannot delete folder with archived variables: ${norm}`,
            );
          }
        }
        return createErrorResult(
          "DOMAIN_ERROR",
          `Folder is not empty: ${norm}`,
        );
      }
      state.folders.delete(norm);
      if (state.getCurrentFolder() === norm) {
        state.setCurrentFolder(state.defaultFolder);
      }
      return { ok: true };
    },
  };
}

/**
 * Execute a storage or folder command (`Archive`, `UnArchiv`, `DelVar`,
 * `CopyVar`, `MoveVar`, `Rename`, `NewFold`, `DelFold`).
 *
 * @param {string} name - Lowercase command name in {@link STORAGE_COMMAND_NAMES}.
 * @param {ExprNode[]} args - Command argument AST nodes.
 * @param {EvalContext} ctx - Active evaluation context.
 * @param {{ resolveTargetName: (node: ExprNode, ctx: EvalContext) => NameResult, getLocals: (ctx: EvalContext) => Map<string, VmValue | undefined> | undefined }} helpers
 * @returns {CmdResult}
 */
export function executeStorageCommand(name, args, ctx, helpers) {
  const locals = helpers.getLocals(ctx);
  if (name === "movevar") {
    if (args.length !== 2 && args.length !== 3) {
      return createErrorResult(
        "ARITY_ERROR",
        "movevar expects 2 or 3 arguments",
      );
    }
    const a = helpers.resolveTargetName(args[0], ctx);
    if (!a.ok) return a;
    const b = helpers.resolveTargetName(args[1], ctx);
    if (!b.ok) return b;
    if (args.length === 2) return ctx.mem.moveVar(a.name, b.name, locals);
    const c = helpers.resolveTargetName(args[2], ctx);
    if (!c.ok) return c;
    return ctx.mem.moveVar(
      `${b.name}\\${a.name}`,
      `${c.name}\\${a.name}`,
      locals,
    );
  }
  if (name === "copyvar" || name === "rename") {
    if (args.length !== 2) {
      return createErrorResult("ARITY_ERROR", `${name} expects 2 arguments`);
    }
    const a = helpers.resolveTargetName(args[0], ctx);
    if (!a.ok) return a;
    const b = helpers.resolveTargetName(args[1], ctx);
    if (!b.ok) return b;
    if (name === "copyvar") return ctx.mem.copyVar(a.name, b.name, locals);
    return ctx.mem.renameVar(a.name, b.name);
  }
  if (name === "newfold" || name === "delfold") {
    if (args.length !== 1) {
      return createErrorResult("ARITY_ERROR", `${name} expects 1 argument`);
    }
    const target = helpers.resolveTargetName(args[0], ctx);
    if (!target.ok) return target;
    return name === "newfold"
      ? ctx.mem.newFold(target.name)
      : ctx.mem.delFold(target.name);
  }
  if (args.length < 1) {
    return createErrorResult("ARITY_ERROR", `${name} expects >= 1 argument`);
  }
  for (const arg of args) {
    const target = helpers.resolveTargetName(arg, ctx);
    if (!target.ok) return target;
    const res =
      name === "archive"
        ? ctx.mem.archiveVar(target.name)
        : name === "unarchiv"
          ? ctx.mem.unarchiveVar(target.name)
          : ctx.mem.delVar(target.name, locals);
    if (!res.ok) return res;
  }
  return { ok: true };
}
