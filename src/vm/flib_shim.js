/**
 * Core `flib` ASM helper shim for TI-89 BASIC programs.
 *
 * Implements the most common ticalc.org `flib("cmd:arg1,arg2,...")` screen,
 * sprite, input, and RNG subcommands in pure JavaScript so BASIC programs that
 * depend on `flib` run without a 68k CPU emulator.
 */

import { createErrorResult } from "../backend.js";
import { GRAPH_HEIGHT, LCD_WIDTH } from "../display/framebuffer.js";

/**
 * @typedef {import("../backend.js").ErrorResult} ErrorResult
 * @typedef {import("../display/framebuffer.js").BlitMode} BlitMode
 * @typedef {import("./eval.js").EvalContext} EvalContext
 * @typedef {import("./memory.js").VmValue} VmValue
 * @typedef {import("./shims.js").ShimResult} ShimResult
 */

/** @type {ReadonlySet<string>} */
const BLIT_MODES = new Set(["replace", "or", "xor", "and"]);

/** @param {string} message @returns {ErrorResult} */
function shimError(message) {
  return createErrorResult("SHIM_ERROR", message);
}

/**
 * Parse a finite number from a trimmed argument string.
 *
 * @param {string} raw
 * @returns {number | null}
 */
function parseNum(raw) {
  if (raw.length === 0) return null;
  const n = Number(raw);
  return Number.isFinite(n) ? n : null;
}

/**
 * Parse `min..max` numeric arguments for an `flib` subcommand.
 *
 * @param {string} cmd
 * @param {string[]} rawArgs
 * @param {number} min
 * @param {number} [max]
 * @returns {{ ok: true, nums: number[] } | ErrorResult}
 */
function parseNums(cmd, rawArgs, min, max = min) {
  if (rawArgs.length < min || rawArgs.length > max) {
    const expected = min === max ? String(min) : `${min}..${max}`;
    return shimError(`flib "${cmd}" expects ${expected} argument(s)`);
  }
  /** @type {number[]} */
  const nums = [];
  for (const raw of rawArgs) {
    const n = parseNum(raw);
    if (n === null) {
      return shimError(`flib "${cmd}" expects numeric arguments`);
    }
    nums.push(n);
  }
  return { ok: true, nums };
}

/**
 * Store a numeric value into a TI-89 variable name via `ctx.mem`.
 *
 * @param {EvalContext} ctx
 * @param {string} varName
 * @param {number} value
 * @returns {ShimResult}
 */
function storeNum(ctx, varName, value) {
  return ctx.mem.setVar(
    varName,
    { kind: "num", value },
    ctx.locals ?? undefined,
  );
}

/** @param {string[]} rawArgs @param {EvalContext} ctx @returns {ShimResult} */
function execBox(rawArgs, ctx) {
  const parsed = parseNums("box", rawArgs, 4, 5);
  if (!parsed.ok) return parsed;
  const [r1, c1, r2, c2, mode] = parsed.nums;
  const top = Math.min(Math.trunc(r1), Math.trunc(r2));
  const bottom = Math.max(Math.trunc(r1), Math.trunc(r2));
  const left = Math.min(Math.trunc(c1), Math.trunc(c2));
  const right = Math.max(Math.trunc(c1), Math.trunc(c2));
  ctx.fb.setScreenMode("graph");
  ctx.fb.pxlLine(top, left, top, right, mode);
  if (bottom > top) {
    ctx.fb.pxlLine(bottom, left, bottom, right, mode);
  }
  if (bottom > top + 1) {
    ctx.fb.pxlLine(top + 1, left, bottom - 1, left, mode);
    if (right > left) {
      ctx.fb.pxlLine(top + 1, right, bottom - 1, right, mode);
    }
  }
  return { ok: true };
}

/** @param {string[]} rawArgs @param {EvalContext} ctx @returns {ShimResult} */
function execInvertRect(rawArgs, ctx) {
  const parsed = parseNums("invert_rect", rawArgs, 4);
  if (!parsed.ok) return parsed;
  const [r1, c1, r2, c2] = parsed.nums;
  const top = Math.max(0, Math.min(Math.trunc(r1), Math.trunc(r2)));
  const bottom = Math.min(
    GRAPH_HEIGHT - 1,
    Math.max(Math.trunc(r1), Math.trunc(r2)),
  );
  const left = Math.max(0, Math.min(Math.trunc(c1), Math.trunc(c2)));
  const right = Math.min(
    LCD_WIDTH - 1,
    Math.max(Math.trunc(c1), Math.trunc(c2)),
  );
  ctx.fb.setScreenMode("graph");
  for (let r = top; r <= bottom; r += 1) {
    for (let c = left; c <= right; c += 1) {
      ctx.fb.pxlChg(r, c);
    }
  }
  return { ok: true };
}

/** @param {string[]} rawArgs @param {EvalContext} ctx @returns {ShimResult} */
function execShowPic(rawArgs, ctx) {
  if (rawArgs.length !== 1 && rawArgs.length !== 3 && rawArgs.length !== 4) {
    return shimError('flib "show_pic" expects 1, 3, or 4 arguments');
  }
  const picName = rawArgs[0];
  if (picName.length === 0) {
    return shimError('flib "show_pic" requires a PIC variable name');
  }
  const picVal = ctx.mem.getVar(picName, ctx.locals ?? undefined);
  if (!picVal || picVal.kind !== "pic") {
    return shimError(`flib "show_pic" expected PIC variable: ${picName}`);
  }
  let row = 0;
  let col = 0;
  if (rawArgs.length >= 3) {
    const coords = parseNums("show_pic", rawArgs.slice(1, 3), 2);
    if (!coords.ok) return coords;
    [row, col] = coords.nums;
  }
  /** @type {BlitMode} */
  let mode = "replace";
  if (rawArgs.length === 4) {
    const rawMode = rawArgs[3].toLowerCase();
    if (!BLIT_MODES.has(rawMode)) {
      return shimError(`flib "show_pic" invalid blit mode: ${rawArgs[3]}`);
    }
    mode = /** @type {BlitMode} */ (rawMode);
  }
  ctx.fb.setScreenMode("graph");
  ctx.fb.blitPic(picVal, row, col, mode);
  return { ok: true };
}

/** @param {string[]} rawArgs @param {EvalContext} ctx @returns {ShimResult} */
function execPixelTest(rawArgs, ctx) {
  if (rawArgs.length !== 2 && rawArgs.length !== 3) {
    return shimError('flib "pixel_test" expects 2 or 3 arguments');
  }
  const coords = parseNums("pixel_test", rawArgs.slice(0, 2), 2);
  if (!coords.ok) return coords;
  const varName = rawArgs.length === 3 ? rawArgs[2] : "flib_res";
  if (varName.length === 0) {
    return shimError('flib "pixel_test" target variable name cannot be empty');
  }
  const isLit = ctx.fb.pxlTest(coords.nums[0], coords.nums[1]) ? 1 : 0;
  return storeNum(ctx, varName, isLit);
}

/** @param {string[]} rawArgs @param {EvalContext} ctx @returns {ShimResult} */
function execGetKey(rawArgs, ctx) {
  if (rawArgs.length > 1) {
    return shimError('flib "get_key" expects 0 or 1 argument');
  }
  const varName = rawArgs.length === 1 ? rawArgs[0] : "flib_key";
  if (varName.length === 0) {
    return shimError('flib "get_key" target variable name cannot be empty');
  }
  const key =
    ctx.keyQueue.length > 0 ? /** @type {number} */ (ctx.keyQueue.shift()) : 0;
  ctx.emptyKeyReads = key === 0 ? (ctx.emptyKeyReads ?? 0) + 1 : 0;
  return storeNum(ctx, varName, key);
}

/** @param {string[]} rawArgs @param {EvalContext} ctx @returns {ShimResult} */
function execRandom(rawArgs, ctx) {
  if (rawArgs.length !== 1 && rawArgs.length !== 2) {
    return shimError('flib "random" expects 1 or 2 arguments');
  }
  const maxVal = parseNum(rawArgs[0]);
  if (maxVal === null || !Number.isInteger(maxVal) || maxVal < 1) {
    return shimError('flib "random" expects an integer max >= 1');
  }
  const varName = rawArgs.length === 2 ? rawArgs[1] : "flib_rnd";
  if (varName.length === 0) {
    return shimError('flib "random" target variable name cannot be empty');
  }
  const rng = ctx.rng ?? Math.random;
  const result = Math.floor(rng() * maxVal) + 1;
  return storeNum(ctx, varName, result);
}

/**
 * Execute a single `flib` command segment (`cmd` or `cmd:arg1,arg2,...`).
 *
 * @param {string} segment
 * @param {EvalContext} ctx
 * @returns {ShimResult}
 */
function execFlibSegment(segment, ctx) {
  const colon = segment.indexOf(":");
  const cmd = (colon === -1 ? segment : segment.slice(0, colon))
    .trim()
    .toLowerCase();
  const rawArgs =
    colon === -1
      ? []
      : segment
          .slice(colon + 1)
          .split(",")
          .map((part) => part.trim());

  if (cmd === "clrscr" || cmd === "zap_screen") {
    if (rawArgs.length !== 0) {
      return shimError(`flib "${cmd}" expects 0 arguments`);
    }
    ctx.fb.setScreenMode("graph");
    ctx.fb.clrDraw();
    return { ok: true };
  }
  if (cmd === "pixel_on" || cmd === "pixel_off" || cmd === "pixel_chg") {
    const parsed = parseNums(cmd, rawArgs, 2);
    if (!parsed.ok) return parsed;
    const [row, col] = parsed.nums;
    ctx.fb.setScreenMode("graph");
    if (cmd === "pixel_on") ctx.fb.pxlOn(row, col);
    else if (cmd === "pixel_off") ctx.fb.pxlOff(row, col);
    else ctx.fb.pxlChg(row, col);
    return { ok: true };
  }
  if (cmd === "pixel_test") return execPixelTest(rawArgs, ctx);
  if (cmd === "line") {
    const parsed = parseNums("line", rawArgs, 4, 5);
    if (!parsed.ok) return parsed;
    const [r1, c1, r2, c2, mode] = parsed.nums;
    ctx.fb.setScreenMode("graph");
    ctx.fb.pxlLine(r1, c1, r2, c2, mode);
    return { ok: true };
  }
  if (cmd === "box") return execBox(rawArgs, ctx);
  if (cmd === "invert_rect") return execInvertRect(rawArgs, ctx);
  if (cmd === "show_pic") return execShowPic(rawArgs, ctx);
  if (cmd === "get_key") return execGetKey(rawArgs, ctx);
  if (cmd === "random") return execRandom(rawArgs, ctx);
  return shimError(`Unknown flib command: ${cmd}`);
}

/**
 * Built-in `flib("cmd:args")` shim supporting `;`-chained commands.
 *
 * @param {VmValue[]} args - Evaluated call arguments (`[commandString]`).
 * @param {EvalContext} ctx - Active VM evaluation context.
 * @returns {ShimResult}
 */
export function flibShim(args, ctx) {
  if (args.length !== 1) {
    return shimError(`flib() expects 1 argument, got ${args.length}`);
  }
  const commandArg = args[0];
  if (commandArg.kind !== "str") {
    return shimError("flib() expects a command string argument");
  }
  const segments = commandArg.value
    .split(";")
    .map((part) => part.trim())
    .filter((part) => part.length > 0);
  if (segments.length === 0) {
    return shimError("flib() expects a non-empty command string");
  }
  for (const segment of segments) {
    const res = execFlibSegment(segment, ctx);
    if (!res.ok) return res;
  }
  return { ok: true };
}
