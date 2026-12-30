/**
 * Subprogram statement calls and synchronous `Func...EndFunc` expression
 * evaluation for the TI-89 BASIC virtual machine.
 */

import { createErrorResult } from "../backend.js";
import { evalExpression } from "./eval.js";
import { isUiCommand } from "./ui.js";

/**
 * @typedef {import("../backend.js").ErrorDetail} ErrorDetail
 * @typedef {import("../backend.js").ErrorResult} ErrorResult
 * @typedef {import("../backend.js").StepStatus} StepStatus
 * @typedef {import("../parser/expr.js").ExprNode} ExprNode
 * @typedef {import("./compiler.js").CompiledProgram} CompiledProgram
 * @typedef {import("./compiler.js").VmOp} VmOp
 * @typedef {import("./errors.js").CallFrame} CallFrame
 * @typedef {import("./eval.js").EvalContext} EvalContext
 * @typedef {import("./eval.js").EvalResult} EvalResult
 * @typedef {import("./memory.js").VirtualMemory} VirtualMemory
 * @typedef {import("./memory.js").VmValue} VmValue
 * @typedef {import("./shims.js").ShimRegistry} ShimRegistry
 */

/**
 * Runtime hooks provided by `BasicBackend` to execute calls and user `Func`s.
 *
 * @typedef {object} FuncEvalHooks
 * @property {VirtualMemory} mem
 * @property {ShimRegistry} shims
 * @property {CallFrame[]} callStack
 * @property {number} maxCallDepth
 * @property {{ steps: number, depth: number }} funcBudget
 * @property {(folder: string, name: string, source: string) => { ok: true, program: CompiledProgram } | ErrorResult} getCompiled
 * @property {(program: CompiledProgram, locals?: Map<string, VmValue | undefined>) => void} pushFrame
 * @property {(frame: CallFrame) => EvalContext} makeEvalCtx
 * @property {(inst: VmOp, frame: CallFrame, minTryDepth: number) => StepStatus | null} execOp
 * @property {(err: ErrorDetail, program: string, line?: number, command?: string, minTryDepth?: number) => StepStatus | null} failRuntime
 */

/** Maximum VM ops executed inside a single synchronous `Func` evaluation. */
export const MAX_FUNC_STEPS = 5000;

/**
 * Build a synthetic single-call {@link CompiledProgram} for launching a shimmed ASM entry.
 *
 * @param {string} name - ASM entry name.
 * @returns {CompiledProgram}
 */
export function buildAsmProgram(name) {
  return {
    name,
    kind: "prgm",
    params: [],
    ops: [
      {
        op: "expr",
        expr: { type: "call", callee: name, args: [] },
        line: 1,
      },
    ],
    labels: new Map(),
    labelTryDepth: new Map(),
  };
}

/**
 * Evaluate a list of call argument AST expressions in order.
 *
 * @param {ExprNode[]} args - Argument AST nodes.
 * @param {EvalContext} ctx - Active evaluation context.
 * @returns {{ ok: true, values: VmValue[] } | ErrorResult}
 */
export function evalCallArgs(args, ctx) {
  /** @type {VmValue[]} */
  const values = [];
  for (const arg of args) {
    const r = evalExpression(arg, ctx);
    if (!r.ok) return r;
    values.push(r.value);
  }
  return { ok: true, values };
}

/**
 * Execute a standalone call expression statement (`foo(a, b)`).
 *
 * @param {Extract<ExprNode, { type: "call" }>} expr - Call AST node.
 * @param {CallFrame} frame - Active caller frame.
 * @param {EvalContext} ctx - Active evaluation context.
 * @param {FuncEvalHooks} hooks - VM runtime hooks.
 * @returns {ErrorResult | null}
 */
export function execCallStmt(expr, frame, ctx, hooks) {
  const sep = expr.callee.indexOf("\\");
  const shimName = sep === -1 ? expr.callee : expr.callee.slice(sep + 1);
  const shim = hooks.shims.get(shimName);
  if (shim) {
    const argsRes = evalCallArgs(expr.args, ctx);
    if (!argsRes.ok) return argsRes;
    const res = shim(argsRes.values, ctx);
    return res.ok ? null : res;
  }
  const target = hooks.mem.getVar(expr.callee, frame.locals);
  if (target && (target.kind === "prgm" || target.kind === "func")) {
    if (hooks.callStack.length >= hooks.maxCallDepth) {
      return createErrorResult(
        "MAX_CALL_DEPTH",
        `Maximum call depth (${hooks.maxCallDepth}) exceeded`,
      );
    }
    const argsRes = evalCallArgs(expr.args, ctx);
    if (!argsRes.ok) return argsRes;
    const compiled = hooks.getCompiled(
      target.folder,
      target.name,
      target.source,
    );
    if (!compiled.ok) return compiled;
    const { params } = compiled.program;
    if (argsRes.values.length !== params.length) {
      return createErrorResult(
        "ARITY_ERROR",
        `${target.name}() expects ${params.length} argument(s), got ${argsRes.values.length}`,
      );
    }
    /** @type {Map<string, VmValue | undefined>} */
    const childLocals = new Map(params.map((p, i) => [p, argsRes.values[i]]));
    hooks.pushFrame(compiled.program, childLocals);
    return null;
  }
  if (target && target.kind === "asm") {
    return createErrorResult(
      "UNSHIMMED_ASM",
      `ASM program '${expr.callee}' has no registered JS shim`,
    );
  }
  const res = evalExpression(expr, ctx);
  return res.ok ? null : res;
}

/**
 * Execute a user-defined `Func...EndFunc` synchronously inside an expression.
 *
 * @param {string} name - Raw function identifier.
 * @param {VmValue[]} args - Already-evaluated argument values.
 * @param {Map<string, VmValue | undefined>} callerLocals - Caller's local scope.
 * @param {FuncEvalHooks} hooks - VM runtime hooks.
 * @returns {EvalResult}
 */
export function runUserFunc(name, args, callerLocals, hooks) {
  const target = hooks.mem.getVar(name, callerLocals);
  if (!target || target.kind !== "func") {
    return createErrorResult("UNKNOWN_FUNCTION", `Unknown function: ${name}`);
  }
  if (hooks.callStack.length >= hooks.maxCallDepth) {
    return createErrorResult(
      "MAX_CALL_DEPTH",
      `Maximum call depth (${hooks.maxCallDepth}) exceeded`,
    );
  }
  const compiled = hooks.getCompiled(target.folder, target.name, target.source);
  if (!compiled.ok) return compiled;
  const { params } = compiled.program;
  if (args.length !== params.length) {
    return createErrorResult(
      "ARITY_ERROR",
      `${target.name}() expects ${params.length} argument(s), got ${args.length}`,
    );
  }
  /** @type {Map<string, VmValue | undefined>} */
  const childLocals = new Map(params.map((p, i) => [p, args[i]]));
  const baseDepth = hooks.callStack.length;
  hooks.pushFrame(compiled.program, childLocals);

  const budget = hooks.funcBudget;
  budget.depth += 1;
  try {
    while (true) {
      if (budget.steps >= MAX_FUNC_STEPS) {
        hooks.callStack.length = baseDepth;
        return createErrorResult(
          "RUNTIME_ERROR",
          `Function '${target.name}' exceeded step budget (${MAX_FUNC_STEPS})`,
        );
      }
      const frame = hooks.callStack[hooks.callStack.length - 1];
      if (frame.pc >= frame.program.ops.length) {
        hooks.callStack.pop();
        if (hooks.callStack.length === baseDepth) {
          return createErrorResult(
            "RUNTIME_ERROR",
            `Function '${target.name}' exited without returning a value`,
          );
        }
        continue;
      }
      const inst = frame.program.ops[frame.pc];
      frame.pc += 1;
      budget.steps += 1;

      if (
        inst.op === "stop" ||
        inst.op === "pause" ||
        inst.op === "dialog" ||
        inst.op === "toolbar" ||
        (inst.op === "command" && isUiCommand(inst.name))
      ) {
        hooks.callStack.length = baseDepth;
        return createErrorResult(
          "RUNTIME_ERROR",
          `Function '${target.name}' cannot execute '${inst.op === "command" ? inst.name : inst.op}'`,
        );
      }

      if (inst.op === "return" && hooks.callStack.length === baseDepth + 1) {
        if (inst.value === null) {
          hooks.callStack.length = baseDepth;
          return createErrorResult(
            "RUNTIME_ERROR",
            `Function '${target.name}' returned without a value`,
          );
        }
        const valRes = evalExpression(inst.value, hooks.makeEvalCtx(frame));
        if (valRes.ok) {
          hooks.callStack.length = baseDepth;
          return valRes;
        }
        const errStatus = hooks.failRuntime(
          valRes.error,
          frame.program.name,
          inst.line,
          "return",
          baseDepth,
        );
        if (errStatus) {
          hooks.callStack.length = baseDepth;
          return createErrorResult(valRes.error.code, valRes.error.message);
        }
        continue;
      }

      const res = hooks.execOp(inst, frame, baseDepth);
      if (res && res.state === "error") {
        hooks.callStack.length = baseDepth;
        return createErrorResult(res.error.code, res.error.message);
      }
    }
  } finally {
    budget.depth -= 1;
    if (budget.depth === 0) budget.steps = 0;
  }
}
