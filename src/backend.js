/**
 * Runtime backend contract and shared structured result helpers.
 *
 * Defines the JSDoc interface implemented by TI-89 BASIC execution backends
 * and the common error result shape returned across parser and runtime seams.
 */

/**
 * @typedef {import("./files/index.js").DecodedEntry} DecodedEntry
 * @typedef {import("./files/index.js").UnpackArchiveResult} UnpackArchiveResult
 */

/**
 * Structured error payload describing a failure condition.
 *
 * @typedef {object} ErrorDetail
 * @property {string} code - Stable machine-readable error code.
 * @property {string} message - Human-readable diagnostic message.
 */

/**
 * Runtime diagnostic detail extending {@link ErrorDetail} with source context.
 *
 * @typedef {ErrorDetail & {
 *   program?: string,
 *   line?: number,
 *   command?: string,
 * }} RuntimeErrorDetail
 */

/**
 * Standard failure envelope returned by fallible backend operations.
 *
 * @typedef {object} ErrorResult
 * @property {false} ok - Discriminant indicating failure.
 * @property {ErrorDetail} error - Structured error detail.
 */

/**
 * User response submitted to close an active `Dialog...EndDlog` prompt.
 *
 * @typedef {object} DialogResult
 * @property {boolean} ok - Whether the user confirmed (`true`) or canceled (`false`).
 * @property {Map<string, string | number>} values - Target variable values collected by the dialog.
 */

/**
 * Monochrome 160x100 framebuffer view returned by an execution backend.
 *
 * @typedef {object} FramebufferLike
 * @property {number} width - Framebuffer width in pixels (160).
 * @property {number} height - Framebuffer height in pixels (100).
 * @property {Uint8Array} pixels - Row-major monochrome pixel buffer.
 */

/**
 * Typed VM execution status returned by `RuntimeBackend.step`.
 *
 * @typedef {(
 *   | { state: "running" }
 *   | { state: "waiting_pause", displayText?: string }
 *   | { state: "waiting_dialog", spec: Record<string, unknown> }
 *   | { state: "waiting_toolbar", spec: Record<string, unknown> }
 *   | { state: "waiting_popup", spec: Record<string, unknown> }
 *   | { state: "halted" }
 *   | { state: "error", error: RuntimeErrorDetail }
 * )} StepStatus
 */

/**
 * Single variable summary returned by `RuntimeBackend.getDebugState`.
 *
 * @typedef {object} DebugVarEntry
 * @property {string} name - Variable name.
 * @property {string} type - TI-89 type label (e.g. `"NUM"`, `"STR"`, `"LIST"`).
 * @property {string} preview - Compact bounded human-readable value preview.
 */

/**
 * Live source-line and variable snapshot returned by `RuntimeBackend.getDebugState`.
 *
 * @typedef {object} DebugState
 * @property {string | null} program - Active program name, or `null` when idle.
 * @property {number | null} line - Current 1-based source line, or `null` if halted.
 * @property {string} folder - Active TI-89 folder name.
 * @property {StepStatus["state"]} state - Current execution or wait state.
 * @property {DebugVarEntry[]} vars - Sorted active folder/local variable summaries.
 */

/**
 * Contract implemented by an execution backend for TI-89 BASIC/ASM programs.
 *
 * @typedef {object} RuntimeBackend
 * @property {string} name - Identifier for the backend implementation.
 * @property {(entry: DecodedEntry) => boolean} canRun - Return whether this backend can run an archive entry.
 * @property {(archive: UnpackArchiveResult, entry: DecodedEntry) => { ok: true } | ErrorResult} load - Initialize backend state for the loaded archive and entry point.
 * @property {(budget: number) => StepStatus} step - Advance execution up to `budget` operations and return the VM status.
 * @property {(keycode: number) => void} sendKey - Deliver a TI-89 keycode to the backend.
 * @property {(result: DialogResult) => void} submitDialog - Deliver a completed dialog result to resume execution.
 * @property {(label: string) => void} selectToolbar - Deliver a chosen toolbar item label to resume execution.
 * @property {(index: number) => void} selectPopup - Deliver a 1-based popup selection index to resume execution.
 * @property {() => FramebufferLike} getFramebuffer - Return the 160x100 monochrome framebuffer to blit onto the canvas.
 * @property {() => void} reset - Reset backend execution state.
 * @property {(folder?: string) => void} resetSave - Clear persisted save data for the active or named folder.
 * @property {() => void} dispose - Release any resources held by the backend.
 * @property {() => Record<string, unknown>} [exportSnapshot] - Export a JSON-serializable VM snapshot.
 * @property {(data: unknown) => { ok: true } | ErrorResult} [importSnapshot] - Restore VM state atomically from a snapshot.
 * @property {() => DebugState} [getDebugState] - Return live source-line and variable inspector state.
 * @property {() => string} [getSourceText] - Return formatted TI-BASIC source for all loaded programs.
 */

/**
 * Construct a standardized failure result object.
 *
 * @param {string} code - Stable machine-readable error code.
 * @param {string} message - Human-readable diagnostic message.
 * @returns {ErrorResult} Failure result wrapping the error detail.
 */
export function createErrorResult(code, message) {
  return {
    ok: false,
    error: {
      code,
      message,
    },
  };
}
