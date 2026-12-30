/**
 * Step-based TI-89 BASIC virtual machine and `BasicBackend` implementation.
 *
 * Implements the {@link RuntimeBackend} contract with flat-bytecode execution,
 * budgeted cooperative stepping, `getKey()` idle-poll yielding, non-blocking
 * `Pause` / `Dialog` / `Toolbar` / `PopUp` wait states, ASM shim dispatch,
 * subprogram calls with a call-depth guard, and folder save persistence.
 */

import { createErrorResult } from "../backend.js";
import {
  createFramebuffer,
  LCD_HEIGHT,
  LCD_WIDTH,
} from "../display/framebuffer.js";
import { parseProgram } from "../parser/index.js";
import { createSeededRng } from "./builtins_extra.js";
import {
  executeCommand,
  executeForOp,
  executeStore,
  resolveTargetName,
} from "./commands.js";
import { compileProgram, createProgramCache } from "./compiler.js";
import { buildDebugState, formatMemorySource } from "./debug_view.js";
import {
  createCallFrame,
  errorCodeToNum,
  jumpToLabel,
  unwindToTryHandler,
} from "./errors.js";
import { evalExpression, isTruthy } from "./eval.js";
import { FORBIDDEN_KEYS, invalidVarError } from "./folder_ops.js";
import { buildAsmProgram, execCallStmt, runUserFunc } from "./func_eval.js";
import { createMemory } from "./memory.js";
import { getOpCost } from "./op_cost.js";
import { createShimRegistry } from "./shims.js";
import {
  MAX_KEY_QUEUE,
  createRuntimeState,
  exportVmSnapshot,
  importVmSnapshot,
  resetRuntimeState,
} from "./snapshot.js";
import {
  applyDialogResult,
  applyPopupSelection,
  executeUiOp,
  isUiCommand,
  resolveToolbarSelection,
  waitToStatus,
} from "./ui.js";
import { handleWaitKey } from "./ui_input.js";

/**
 * @typedef {import("../backend.js").DebugState} DebugState
 * @typedef {import("../backend.js").ErrorDetail} ErrorDetail
 * @typedef {import("../backend.js").ErrorResult} ErrorResult
 * @typedef {import("../backend.js").RuntimeBackend} RuntimeBackend
 * @typedef {import("../backend.js").RuntimeErrorDetail} RuntimeErrorDetail
 * @typedef {import("../backend.js").StepStatus} StepStatus
 * @typedef {import("../files/index.js").DecodedEntry} DecodedEntry
 * @typedef {import("../files/index.js").UnpackArchiveResult} UnpackArchiveResult
 * @typedef {import("./compiler.js").CompiledProgram} CompiledProgram
 * @typedef {import("./compiler.js").VmOp} VmOp
 * @typedef {import("./errors.js").CallFrame} CallFrame
 * @typedef {import("./eval.js").EvalContext} EvalContext
 * @typedef {import("./func_eval.js").FuncEvalHooks} FuncEvalHooks
 * @typedef {import("./memory.js").StorageLike} StorageLike
 * @typedef {import("./memory.js").VmValue} VmValue
 * @typedef {import("./shims.js").ShimRegistry} ShimRegistry
 * @typedef {RuntimeBackend & { exportSnapshot: () => Record<string, unknown>, importSnapshot: (data: unknown) => { ok: true } | ErrorResult, getDebugState: () => DebugState }} BasicBackend
 */

/**
 * Configuration options for {@link createBasicBackend}.
 *
 * @typedef {object} BasicBackendOptions
 * @property {StorageLike | null} [storage] - Optional persistence storage.
 * @property {() => number} [rng] - Optional deterministic PRNG returning `[0, 1)`.
 * @property {() => number} [clock] - Optional clock returning milliseconds (defaults to `Date.now`).
 * @property {ShimRegistry} [shims] - Optional custom ASM shim registry.
 */

/** Maximum nested TI-89 BASIC subprogram call depth. */
export const MAX_CALL_DEPTH = 64;

/** Consecutive empty `getKey()` reads before yielding `step()` early. */
export const IDLE_KEY_YIELD_THRESHOLD = 8;

/**
 * Create a new TI-89 BASIC step-based runtime backend.
 *
 * @param {BasicBackendOptions} [options] - Optional storage, RNG, and shims.
 * @returns {BasicBackend}
 */
export function createBasicBackend(options = {}) {
  const storage = options.storage ?? null;
  const defaultRng = options.rng ?? Math.random;
  const clock = options.clock ?? Date.now;
  let rng = defaultRng;
  const shims = options.shims ?? createShimRegistry();
  const compiledCache = createProgramCache();
  const funcBudget = { steps: 0, depth: 0 };

  const rt = createRuntimeState(storage);

  /** @returns {FuncEvalHooks} */
  function makeFuncHooks() {
    return {
      mem: rt.mem,
      shims,
      callStack: rt.callStack,
      maxCallDepth: MAX_CALL_DEPTH,
      funcBudget,
      getCompiled: compiledCache.get,
      pushFrame,
      makeEvalCtx,
      execOp,
      failRuntime,
    };
  }

  /** @param {CallFrame} frame @returns {EvalContext} */
  function makeEvalCtx(frame) {
    return {
      mem: rt.mem,
      fb: rt.fb,
      locals: frame.locals,
      keyQueue: rt.keyQueue,
      rng,
      clock,
      seedRng: (seed) => {
        rng = createSeededRng(seed);
      },
      startCyclePic: (frames) => {
        rt.cycleFrames = frames;
      },
      okFlag: rt.okFlag,
      get errornum() {
        return rt.errornum;
      },
      get emptyKeyReads() {
        return rt.emptyKeyReads;
      },
      set emptyKeyReads(n) {
        rt.emptyKeyReads = n;
      },
      graphSettings: rt.graphSettings,
      modeSettings: rt.modeSettings,
      callUserFunc: (name, args) =>
        runUserFunc(name, args, frame.locals, makeFuncHooks()),
    };
  }

  /** @param {ErrorDetail} err @param {string} program @param {number} [line] @param {string} [command] @param {number} [minTryDepth] @returns {StepStatus | null} */
  function failRuntime(err, program, line, command, minTryDepth = 0) {
    /** @type {RuntimeErrorDetail} */
    const detail = { code: err.code, message: err.message, program };
    if (line !== undefined) detail.line = line;
    if (command !== undefined) detail.command = command;
    if (unwindToTryHandler(rt.callStack, minTryDepth)) {
      rt.errornum = errorCodeToNum(err.code);
      rt.lastError = detail;
      return null;
    }
    if (minTryDepth > 0) return { state: "error", error: detail };
    rt.errornum = errorCodeToNum(err.code);
    rt.status = "error";
    rt.lastError = detail;
    return { state: "error", error: detail };
  }

  /** @param {CompiledProgram} program @param {Map<string, VmValue | undefined>} [locals] */
  function pushFrame(program, locals) {
    rt.callStack.push(createCallFrame(program, locals));
  }

  /** @param {VmOp} inst @param {CallFrame} frame @param {number} [minTryDepth] @returns {StepStatus | null} */
  function execOp(inst, frame, minTryDepth = 0) {
    const ctx = makeEvalCtx(frame);
    const progName = frame.program.name;
    /** @param {ErrorDetail} err @param {string} [cmd] */
    const fail = (err, cmd) =>
      failRuntime(err, progName, inst.line, cmd, minTryDepth);

    if (inst.op === "try_push") {
      frame.tryStack.push(inst.elsePc);
      return null;
    }
    if (inst.op === "try_pop") {
      frame.tryStack.pop();
      return null;
    }
    if (inst.op === "clr_err") {
      rt.errornum = 0;
      rt.lastError = null;
      return null;
    }
    if (inst.op === "pass_err") {
      if (rt.errornum === 0 || rt.lastError === null) return null;
      return failRuntime(
        rt.lastError,
        rt.lastError.program ?? progName,
        rt.lastError.line ?? inst.line,
        rt.lastError.command,
        minTryDepth,
      );
    }
    if (inst.op === "jump") {
      frame.pc = inst.target;
      return null;
    }
    if (inst.op === "jump_if_false") {
      const cond = evalExpression(inst.condition, ctx);
      if (!cond.ok) return fail(cond.error);
      if (!isTruthy(cond.value)) frame.pc = inst.target;
      return null;
    }
    if (inst.op === "for_init" || inst.op === "for_next") {
      const err = executeForOp(inst, frame, ctx);
      return err ? fail(err.error, "for") : null;
    }
    if (inst.op === "store") {
      const valRes = evalExpression(inst.value, ctx);
      if (!valRes.ok) return fail(valRes.error);
      const res = executeStore(inst.target, valRes.value, ctx);
      return res.ok ? null : fail(res.error);
    }
    if (inst.op === "expr") {
      if (inst.expr.type === "call") {
        const err = execCallStmt(inst.expr, frame, ctx, makeFuncHooks());
        return err ? fail(err.error, inst.expr.callee) : null;
      }
      const res = evalExpression(inst.expr, ctx);
      return res.ok ? null : fail(res.error);
    }
    if (inst.op === "goto") {
      const target = resolveTargetName(inst.target, ctx);
      if (!target.ok) return fail(target.error, "goto");
      const key = target.name.toLowerCase();
      const dest = frame.program.labels.get(key);
      if (dest === undefined) {
        return fail(
          {
            code: "UNDEFINED_LABEL",
            message: `Undefined label: ${target.name}`,
          },
          "goto",
        );
      }
      jumpToLabel(frame, key, dest);
      return null;
    }
    if (inst.op === "local") {
      for (const name of inst.names) {
        const key = name.toLowerCase();
        if (key.includes("\\") || FORBIDDEN_KEYS.has(key)) {
          return fail(invalidVarError(name).error, "local");
        }
        if (!frame.locals.has(key)) frame.locals.set(key, undefined);
      }
      return null;
    }
    if (inst.op === "return" || inst.op === "stop") {
      if (inst.op === "stop") rt.callStack = [];
      else rt.callStack.pop();
      if (rt.callStack.length === 0) {
        rt.status = "halted";
        rt.mem.persistDirtyFolders();
        return { state: "halted" };
      }
      return null;
    }
    if (
      inst.op === "pause" ||
      inst.op === "dialog" ||
      inst.op === "toolbar" ||
      (inst.op === "command" && isUiCommand(inst.name))
    ) {
      const uiRes = executeUiOp(inst, ctx);
      if (!uiRes.ok) return fail(uiRes.error, uiRes.command);
      rt.waitState = uiRes.wait;
      rt.mem.persistDirtyFolders();
      return waitToStatus(rt.waitState);
    }
    const cmdRes = executeCommand(inst.name, inst.args, ctx);
    return cmdRes.ok ? null : fail(cmdRes.error, inst.name);
  }

  /** @param {DecodedEntry} entry @returns {boolean} */
  function canRun(entry) {
    if (entry.kind === "prgm" || entry.kind === "func") return true;
    return entry.kind === "asm" && shims.has(entry.name);
  }

  /** Reset transient runtime buffers and wait states. */
  function clearRuntimeState() {
    rng = defaultRng;
    resetRuntimeState(rt);
  }

  /** @param {UnpackArchiveResult} archive @param {DecodedEntry} entry @returns {{ ok: true } | ErrorResult} */
  function load(archive, entry) {
    if (!canRun(entry)) {
      return createErrorResult(
        "UNSUPPORTED_ENTRY",
        `Entry '${entry.name}' (${entry.kind}) cannot be executed by BasicBackend`,
      );
    }
    /** @type {CompiledProgram} */
    let entryProgram;
    if (entry.kind === "prgm" || entry.kind === "func") {
      const parsed = parseProgram(entry.source);
      if (!parsed.ok) return parsed;
      const compiled = compileProgram(parsed.ast, entry.name);
      if (!compiled.ok) return compiled;
      entryProgram = compiled.program;
    } else {
      entryProgram = buildAsmProgram(entry.name);
    }

    rt.mem = createMemory({ storage });
    rt.fb = createFramebuffer();
    compiledCache.clear();
    clearRuntimeState();
    rt.graphSettings = new Map();
    rt.modeSettings = new Map();

    rt.mem.loadArchiveEntries(archive.entries);
    const folder = entry.folder || archive.defaultFolder || "main";
    rt.mem.setFold(folder);
    rt.mem.restoreFolder(rt.mem.getFold());
    rt.loadedArchive = archive;
    rt.loadedEntry = entry;
    rt.restoredProgram = undefined;

    pushFrame(entryProgram);
    rt.status = "running";
    return { ok: true };
  }

  /** @type {BasicBackend} */
  const backend = {
    name: "prgm89",
    canRun,
    load,

    step(budget) {
      if (rt.status === "error" && rt.lastError)
        return { state: "error", error: rt.lastError };
      if (rt.waitState) return waitToStatus(rt.waitState);
      if (rt.status === "halted" || rt.callStack.length === 0) {
        rt.status = "halted";
        return { state: "halted" };
      }

      rt.emptyKeyReads = 0;
      let steps = 0;
      while (steps < budget) {
        if (rt.cycleFrames.length > 0) {
          const nextPic = /** @type {Extract<VmValue, { kind: "pic" }>} */ (
            rt.cycleFrames.shift()
          );
          rt.fb.setScreenMode("graph");
          rt.fb.blitPic(nextPic, 0, 0, "replace");
          return { state: "running" };
        }
        if (rt.callStack.length === 0) {
          rt.status = "halted";
          rt.mem.persistDirtyFolders();
          return { state: "halted" };
        }
        const frame = rt.callStack[rt.callStack.length - 1];
        if (frame.pc >= frame.program.ops.length) {
          rt.callStack.pop();
          continue;
        }
        const inst = frame.program.ops[frame.pc];
        frame.pc += 1;
        steps += getOpCost(inst);
        const result = execOp(inst, frame);
        if (result) return result;
        if (
          rt.cycleFrames.length > 0 ||
          rt.emptyKeyReads >= IDLE_KEY_YIELD_THRESHOLD
        )
          return { state: "running" };
      }
      return { state: "running" };
    },

    sendKey(keycode) {
      const hooks = {
        fb: rt.fb,
        submitDialog: backend.submitDialog,
        selectToolbar: backend.selectToolbar,
        selectPopup: backend.selectPopup,
        dismissWait: () => {
          rt.waitState = null;
        },
      };
      if (!handleWaitKey(rt.waitState, keycode, hooks)) {
        if (rt.keyQueue.length >= MAX_KEY_QUEUE) rt.keyQueue.shift();
        rt.keyQueue.push(keycode);
      }
    },

    submitDialog(result) {
      if (rt.waitState?.kind !== "dialog") return;
      const frame = rt.callStack[rt.callStack.length - 1];
      const applied = applyDialogResult(
        result,
        rt.waitState.spec,
        rt.mem,
        frame.locals,
        rt.fb,
        makeEvalCtx(frame),
      );
      rt.waitState = null;
      if (!applied.ok)
        failRuntime(applied.error, frame.program.name, undefined, "dialog");
      else rt.okFlag = applied.okFlag;
    },

    selectToolbar(label) {
      if (rt.waitState?.kind !== "toolbar") return;
      rt.fb.renderToolbar(null);
      rt.waitState = null;
      const frame = rt.callStack[rt.callStack.length - 1];
      const res = resolveToolbarSelection(label, frame);
      if (!res.ok) failRuntime(res.error, frame.program.name);
      else if (res.key !== undefined && res.dest !== undefined)
        jumpToLabel(frame, res.key, res.dest);
    },

    selectPopup(index) {
      if (rt.waitState?.kind !== "popup") return;
      const { targetVar } = rt.waitState.spec;
      rt.fb.renderPopup(null);
      rt.waitState = null;
      const frame = rt.callStack[rt.callStack.length - 1];
      const applied = applyPopupSelection(
        targetVar,
        index,
        rt.mem,
        frame?.locals,
      );
      if (!applied.ok)
        failRuntime(applied.error, frame.program.name, undefined, "popup");
      else rt.okFlag = applied.okFlag;
    },

    getFramebuffer() {
      rt.fb.renderStatusBar({
        folder: rt.mem.getFold(),
        busy: rt.status === "running" && rt.waitState === null,
        paused: rt.waitState?.kind === "pause",
      });
      rt.fb.compose();
      return { width: LCD_WIDTH, height: LCD_HEIGHT, pixels: rt.fb.pixels };
    },

    reset() {
      if (rt.loadedArchive && rt.loadedEntry)
        load(rt.loadedArchive, rt.loadedEntry);
      else {
        clearRuntimeState();
        rt.status = "halted";
      }
    },

    resetSave(folder) {
      rt.mem.resetSave(folder);
    },

    exportSnapshot: () => exportVmSnapshot(rt),
    importSnapshot: (data) => importVmSnapshot(rt, data, compiledCache, shims),
    getDebugState: () => buildDebugState(rt),
    getSourceText: () => formatMemorySource(rt),

    dispose() {
      if (rt.loadedArchive !== null) rt.mem.persistDirtyFolders();
      compiledCache.clear();
      clearRuntimeState();
      rt.loadedArchive = null;
      rt.loadedEntry = null;
      rt.restoredProgram = undefined;
      rt.status = "halted";
    },
  };
  return backend;
}
