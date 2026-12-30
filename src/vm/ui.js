/**
 * UI specification builders for `Dialog...EndDlog`, `Toolbar...EndTbar`, and `PopUp`.
 *
 * Evaluates AST UI blocks into the typed overlay specifications consumed by
 * `Framebuffer` and returned in `StepStatus` wait payloads.
 */

import { createErrorResult } from "../backend.js";
import { parseExpression } from "../parser/index.js";
import { resolveTargetName } from "./commands.js";
import { evalExpression, toDisplayString } from "./eval.js";
import { initDialogState } from "./ui_input.js";

/**
 * @typedef {import("../backend.js").ErrorResult} ErrorResult
 * @typedef {import("../backend.js").StepStatus} StepStatus
 * @typedef {import("../display/overlays.js").DialogSpec} DialogSpec
 * @typedef {import("../display/overlays.js").DialogState} DialogState
 * @typedef {import("../display/overlays.js").ToolbarMenu & { directTarget?: boolean }} ToolbarMenu
 * @typedef {{ menus: ToolbarMenu[], openMenuIndex?: number, selectedItemIndex?: number }} ToolbarSpec
 * @typedef {import("../parser/expr.js").ExprNode} ExprNode
 * @typedef {import("../parser/stmt.js").CommandStmt} CommandStmt
 * @typedef {import("./eval.js").EvalContext} EvalContext
 */

/**
 * Suspended UI wait state.
 *
 * @typedef {(
 *   | { kind: "pause", displayText?: string }
 *   | { kind: "dialog", spec: DialogSpec, state: DialogState }
 *   | { kind: "toolbar", spec: ToolbarSpec, openMenuIndex: number, selectedItemIndex: number }
 *   | { kind: "popup", spec: { items: string[], targetVar: string }, selectedIndex: number }
 * )} WaitState
 */

/**
 * Convert a {@link WaitState} into its public {@link StepStatus}.
 *
 * @param {WaitState} wait - Active wait state.
 * @returns {StepStatus}
 */
export function waitToStatus(wait) {
  if (wait.kind === "pause") {
    return wait.displayText !== undefined
      ? { state: "waiting_pause", displayText: wait.displayText }
      : { state: "waiting_pause" };
  }
  if (wait.kind === "dialog") {
    return {
      state: "waiting_dialog",
      spec: /** @type {Record<string, unknown>} */ (
        /** @type {unknown} */ (wait.spec)
      ),
    };
  }
  if (wait.kind === "toolbar") {
    return {
      state: "waiting_toolbar",
      spec: /** @type {Record<string, unknown>} */ (
        /** @type {unknown} */ ({
          menus: wait.spec.menus,
          openMenuIndex: wait.openMenuIndex,
          selectedItemIndex: wait.selectedItemIndex,
        })
      ),
    };
  }
  return {
    state: "waiting_popup",
    spec: {
      items: wait.spec.items,
      targetVar: wait.spec.targetVar,
      selectedIndex: wait.selectedIndex,
    },
  };
}

/**
 * Evaluate a `Dialog...EndDlog` AST block into a {@link DialogSpec}.
 *
 * @param {CommandStmt[]} items - Dialog item command statements.
 * @param {EvalContext} ctx - Active evaluation context.
 * @returns {{ ok: true, spec: DialogSpec } | ErrorResult}
 */
export function buildDialogSpec(items, ctx) {
  /** @type {DialogSpec} */
  const spec = { items: [] };
  for (const item of items) {
    if (item.name === "title" || item.name === "text") {
      if (item.args.length !== 1) {
        return createErrorResult("ARITY_ERROR", `${item.name} expects 1 arg`);
      }
      const r = evalExpression(item.args[0], ctx);
      if (!r.ok) return r;
      const text = toDisplayString(r.value);
      if (item.name === "title") spec.title = text;
      else spec.items.push({ type: "text", text });
    } else if (item.name === "request") {
      if (item.args.length !== 2) {
        return createErrorResult("ARITY_ERROR", "Request expects 2 arguments");
      }
      const promptRes = evalExpression(item.args[0], ctx);
      if (!promptRes.ok) return promptRes;
      const target = resolveTargetName(item.args[1], ctx);
      if (!target.ok) return target;
      spec.items.push({
        type: "request",
        prompt: toDisplayString(promptRes.value),
        variable: target.name,
      });
    } else {
      if (item.args.length !== 3) {
        return createErrorResult("ARITY_ERROR", "DropDown expects 3 arguments");
      }
      const promptRes = evalExpression(item.args[0], ctx);
      if (!promptRes.ok) return promptRes;
      const listRes = evalExpression(item.args[1], ctx);
      if (!listRes.ok) return listRes;
      if (listRes.value.kind !== "list") {
        return createErrorResult("TYPE_ERROR", "DropDown choices must be list");
      }
      const target = resolveTargetName(item.args[2], ctx);
      if (!target.ok) return target;
      spec.items.push({
        type: "dropdown",
        prompt: toDisplayString(promptRes.value),
        choices: listRes.value.items.map(toDisplayString),
        variable: target.name,
      });
    }
  }
  return { ok: true, spec };
}

/**
 * Evaluate a `Toolbar...EndTbar` AST block into a {@link ToolbarSpec}.
 *
 * @param {CommandStmt[]} items - Toolbar `Title` and `Item` statements.
 * @param {EvalContext} ctx - Active evaluation context.
 * @returns {{ ok: true, spec: ToolbarSpec } | ErrorResult}
 */
export function buildToolbarSpec(items, ctx) {
  /** @type {ToolbarMenu[]} */
  const menus = [];
  for (const item of items) {
    if (item.name === "title") {
      if (item.args.length < 1 || item.args.length > 2) {
        return createErrorResult("ARITY_ERROR", "Title expects 1 or 2 args");
      }
      const labelRes = evalExpression(item.args[0], ctx);
      if (!labelRes.ok) return labelRes;
      const label = toDisplayString(labelRes.value);
      if (item.args.length === 2) {
        const target = resolveTargetName(item.args[1], ctx);
        if (!target.ok) return target;
        menus.push({
          label,
          directTarget: true,
          items: [{ label, target: target.name }],
        });
      } else {
        menus.push({ label, items: [] });
      }
    } else {
      if (item.args.length !== 2) {
        return createErrorResult("ARITY_ERROR", "Item expects 2 arguments");
      }
      if (menus.length === 0) {
        return createErrorResult(
          "SYNTAX_ERROR",
          "Item before Title in Toolbar",
        );
      }
      const labelRes = evalExpression(item.args[0], ctx);
      if (!labelRes.ok) return labelRes;
      const target = resolveTargetName(item.args[1], ctx);
      if (!target.ok) return target;
      const current = menus[menus.length - 1];
      /** @type {NonNullable<ToolbarMenu["items"]>} */ (current.items).push({
        label: toDisplayString(labelRes.value),
        target: target.name,
      });
    }
  }
  return { ok: true, spec: { menus } };
}

/**
 * Evaluate a `PopUp listExpr, targetVar` command into a PopUp specification.
 *
 * @param {ExprNode[]} args - PopUp argument AST nodes.
 * @param {EvalContext} ctx - Active evaluation context.
 * @returns {{ ok: true, spec: { items: string[], targetVar: string } } | ErrorResult}
 */
export function buildPopupSpec(args, ctx) {
  if (args.length !== 2) {
    return createErrorResult("ARITY_ERROR", "PopUp expects 2 arguments");
  }
  const listRes = evalExpression(args[0], ctx);
  if (!listRes.ok) return listRes;
  if (listRes.value.kind !== "list") {
    return createErrorResult("TYPE_ERROR", "PopUp expects a list");
  }
  const target = resolveTargetName(args[1], ctx);
  if (!target.ok) return target;
  return {
    ok: true,
    spec: {
      items: listRes.value.items.map(toDisplayString),
      targetVar: target.name,
    },
  };
}

/**
 * Return `true` when `name` is a blocking interactive UI command.
 *
 * @param {string} name - Lowercase command name.
 * @returns {boolean}
 */
export function isUiCommand(name) {
  return (
    name === "popup" ||
    name === "input" ||
    name === "inputstr" ||
    name === "prompt"
  );
}

/**
 * Evaluate `Input`, `InputStr`, or `Prompt` into a native `DialogSpec`.
 *
 * @param {string} name - Lowercase command name (`input`, `inputstr`, or `prompt`).
 * @param {ExprNode[]} args - Command argument AST nodes.
 * @param {EvalContext} ctx - Active evaluation context.
 * @returns {{ ok: true, spec: DialogSpec } | ErrorResult}
 */
export function buildInputDialogSpec(name, args, ctx) {
  if (name === "prompt") {
    if (args.length < 1) {
      return createErrorResult("ARITY_ERROR", "Prompt expects >= 1 argument");
    }
    /** @type {DialogSpec["items"]} */
    const items = [];
    for (const arg of args) {
      const target = resolveTargetName(arg, ctx);
      if (!target.ok) return target;
      items.push({
        type: "request",
        prompt: `${target.name}?`,
        variable: target.name,
        parseExpr: true,
      });
    }
    return { ok: true, spec: { title: "Prompt", items } };
  }
  if (args.length < 1 || args.length > 2) {
    return createErrorResult("ARITY_ERROR", `${name} expects 1 or 2 arguments`);
  }
  /** @type {string} */
  let prompt;
  const targetArg = args.length === 2 ? args[1] : args[0];
  if (args.length === 2) {
    const promptRes = evalExpression(args[0], ctx);
    if (!promptRes.ok) return promptRes;
    prompt = toDisplayString(promptRes.value);
  } else {
    prompt = "";
  }
  const target = resolveTargetName(targetArg, ctx);
  if (!target.ok) return target;
  if (args.length === 1) {
    prompt = `${target.name}?`;
  }
  return {
    ok: true,
    spec: {
      title: name === "inputstr" ? "InputStr" : "Input",
      items: [
        {
          type: "request",
          prompt,
          variable: target.name,
          parseExpr: name === "input",
        },
      ],
    },
  };
}

/**
 * Execute a blocking UI instruction (`pause`, `dialog`, `toolbar`, `popup`, `input`, `inputstr`, or `prompt`).
 *
 * @param {Extract<import("./compiler.js").VmOp, { op: "pause" | "dialog" | "toolbar" | "command" }>} inst - UI instruction.
 * @param {EvalContext} ctx - Active evaluation context.
 * @returns {{ ok: true, wait: WaitState } | { ok: false, error: import("../backend.js").ErrorDetail, command: string }}
 */
export function executeUiOp(inst, ctx) {
  if (inst.op === "pause") {
    /** @type {string | undefined} */
    let displayText;
    if (inst.value) {
      const res = evalExpression(inst.value, ctx);
      if (!res.ok) return { ok: false, error: res.error, command: "pause" };
      displayText = toDisplayString(res.value);
      ctx.fb.setScreenMode("io");
      ctx.fb.disp(displayText);
    }
    return { ok: true, wait: { kind: "pause", displayText } };
  }
  if (inst.op === "dialog") {
    const built = buildDialogSpec(inst.items, ctx);
    if (!built.ok) return { ok: false, error: built.error, command: "dialog" };
    const locals =
      /** @type {Map<string, import("./memory.js").VmValue | undefined>} */ (
        ctx.locals
      );
    const state = initDialogState(built.spec, ctx.mem, locals);
    ctx.fb.renderDialog(built.spec, state);
    return { ok: true, wait: { kind: "dialog", spec: built.spec, state } };
  }
  if (inst.op === "toolbar") {
    const built = buildToolbarSpec(inst.items, ctx);
    if (!built.ok) return { ok: false, error: built.error, command: "toolbar" };
    ctx.fb.renderToolbar(built.spec, -1, 0);
    return {
      ok: true,
      wait: {
        kind: "toolbar",
        spec: built.spec,
        openMenuIndex: -1,
        selectedItemIndex: 0,
      },
    };
  }
  if (inst.name === "popup") {
    const built = buildPopupSpec(inst.args, ctx);
    if (!built.ok) return { ok: false, error: built.error, command: "popup" };
    ctx.fb.renderPopup({ items: built.spec.items }, 0);
    return {
      ok: true,
      wait: { kind: "popup", spec: built.spec, selectedIndex: 0 },
    };
  }
  const built = buildInputDialogSpec(inst.name, inst.args, ctx);
  if (!built.ok) return { ok: false, error: built.error, command: inst.name };
  const locals =
    /** @type {Map<string, import("./memory.js").VmValue | undefined>} */ (
      ctx.locals
    );
  const state = initDialogState(built.spec, ctx.mem, locals);
  ctx.fb.renderDialog(built.spec, state);
  return { ok: true, wait: { kind: "dialog", spec: built.spec, state } };
}

/**
 * Parse and evaluate a string entry for `Input`/`Prompt`, falling back to string.
 *
 * @param {string} raw - Raw text entered by the user.
 * @param {EvalContext} ctx - Active evaluation context.
 * @returns {import("./memory.js").VmValue}
 */
function parseInputValue(raw, ctx) {
  const trimmed = raw.trim();
  if (trimmed.length === 0) {
    return { kind: "str", value: "" };
  }
  const parsed = parseExpression(trimmed);
  if (!parsed.ok) {
    return { kind: "str", value: raw };
  }
  const evaluated = evalExpression(parsed.expr, ctx);
  return evaluated.ok ? evaluated.value : { kind: "str", value: raw };
}

/**
 * Write confirmed dialog values into virtual memory.
 *
 * @param {Map<string, string | number>} values - Submitted dialog field values.
 * @param {DialogSpec} spec - Active dialog specification.
 * @param {import("./memory.js").VirtualMemory} mem - Virtual memory instance.
 * @param {Map<string, import("./memory.js").VmValue | undefined> | undefined} locals - Active local scope.
 * @param {EvalContext} ctx - Active evaluation context for `parseExpr` fields.
 * @returns {{ ok: true } | ErrorResult}
 */
export function applyDialogValues(values, spec, mem, locals, ctx) {
  /** @type {Set<string>} */
  const parseVars = new Set();
  for (const item of spec.items) {
    if (item.type === "request" && item.parseExpr) {
      parseVars.add(item.variable);
    }
  }
  for (const [varName, val] of values.entries()) {
    /** @type {import("./memory.js").VmValue} */
    const vmVal =
      typeof val === "number"
        ? { kind: "num", value: val }
        : parseVars.has(varName)
          ? parseInputValue(String(val), ctx)
          : { kind: "str", value: String(val) };
    const setRes = mem.setVar(varName, vmVal, locals);
    if (!setRes.ok) return setRes;
  }
  return { ok: true };
}

/**
 * Apply a submitted `Dialog` result, clearing the overlay and returning `ok`.
 *
 * @param {import("../backend.js").DialogResult} result - Dialog submission payload.
 * @param {DialogSpec} spec - Active dialog specification.
 * @param {import("./memory.js").VirtualMemory} mem - Virtual memory instance.
 * @param {Map<string, import("./memory.js").VmValue | undefined> | undefined} locals - Active local scope.
 * @param {import("../display/framebuffer.js").Framebuffer} fb - Display framebuffer.
 * @param {EvalContext} ctx - Active evaluation context for `parseExpr` fields.
 * @returns {{ ok: true, okFlag: number } | ErrorResult} Updated `ok` flag or storage error.
 */
export function applyDialogResult(result, spec, mem, locals, fb, ctx) {
  fb.renderDialog(null);
  if (!result.ok) return { ok: true, okFlag: 0 };
  const applied = applyDialogValues(result.values, spec, mem, locals, ctx);
  if (!applied.ok) return applied;
  return { ok: true, okFlag: 1 };
}

/**
 * Apply a `PopUp` selection result into virtual memory and return the new `ok` flag.
 *
 * @param {string} targetVar - Target variable receiving the 1-based selection index.
 * @param {number} index - Selected 1-based item index, or `0` on cancel.
 * @param {import("./memory.js").VirtualMemory} mem - Virtual memory instance.
 * @param {Map<string, import("./memory.js").VmValue | undefined> | undefined} locals - Active local scope.
 * @returns {{ ok: true, okFlag: number } | ErrorResult} Updated `ok` flag or storage error.
 */
export function applyPopupSelection(targetVar, index, mem, locals) {
  if (index <= 0) return { ok: true, okFlag: 0 };
  const setRes = mem.setVar(targetVar, { kind: "num", value: index }, locals);
  if (!setRes.ok) return setRes;
  return { ok: true, okFlag: 1 };
}

/**
 * Resolve a toolbar label selection into a jump destination or error.
 *
 * @param {string} label - Chosen toolbar label (empty string on dismiss).
 * @param {import("./errors.js").CallFrame} frame - Active VM call frame.
 * @returns {{ ok: true, key?: string, dest?: number } | ErrorResult}
 */
export function resolveToolbarSelection(label, frame) {
  if (typeof label !== "string" || label === "") return { ok: true };
  const key = label.toLowerCase();
  const dest = frame.program.labels.get(key);
  if (dest === undefined) {
    return createErrorResult(
      "UNDEFINED_LABEL",
      `Undefined toolbar label: ${label}`,
    );
  }
  return { ok: true, key, dest };
}
