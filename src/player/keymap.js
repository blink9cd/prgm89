/**
 * TI-89 keycode definitions and physical keyboard event mapping.
 *
 * Maps browser `KeyboardEvent`-like inputs into authentic TI-89 `getKey()`
 * integer codes while preserving browser shortcuts and tab navigation.
 */

/**
 * Mapped TI-89 key event payload.
 *
 * @typedef {object} MappedKey
 * @property {number} keycode - Authentic TI-89 `getKey()` integer code.
 * @property {string} action - Semantic action name (e.g. `"enter"`, `"f1"`, `"digit"`).
 */

/**
 * Minimal keyboard event interface accepted by {@link mapKeyboardEvent}.
 *
 * @typedef {object} KeyboardEventLike
 * @property {string} key - DOM `KeyboardEvent.key` string.
 * @property {boolean} [ctrlKey] - Whether Control is held.
 * @property {boolean} [metaKey] - Whether Meta/Command is held.
 * @property {boolean} [altKey] - Whether Alt/Option is held.
 */

/**
 * Authentic TI-89 `getKey()` integer keycode constants.
 */
export const TI89_KEYS = Object.freeze({
  ENTER: 13,
  SPACE: 32,
  MULTIPLY: 42,
  PLUS: 43,
  MINUS: 45,
  DOT: 46,
  DIVIDE: 47,
  DIGIT_0: 48,
  DIGIT_1: 49,
  DIGIT_2: 50,
  DIGIT_3: 51,
  DIGIT_4: 52,
  DIGIT_5: 53,
  DIGIT_6: 54,
  DIGIT_7: 55,
  DIGIT_8: 56,
  DIGIT_9: 57,
  NEGATE: 173,
  BACKSPACE: 257,
  CLEAR: 263,
  ESC: 264,
  APPS: 265,
  MODE: 266,
  F1: 268,
  F2: 269,
  F3: 270,
  F4: 271,
  F5: 272,
  F6: 273,
  F7: 274,
  HOME: 277,
  CATALOG: 278,
  LEFT: 337,
  UP: 338,
  RIGHT: 340,
  DOWN: 344,
  SECOND: 4096,
  QUIT: 4360,
  DIAMOND: 8192,
  SHIFT: 16384,
  ALPHA: 32768,
});

/**
 * Ordered TI-89 function keycodes (`F1` through `F7`).
 *
 * @type {readonly number[]}
 */
export const FKEY_CODES = Object.freeze([
  TI89_KEYS.F1,
  TI89_KEYS.F2,
  TI89_KEYS.F3,
  TI89_KEYS.F4,
  TI89_KEYS.F5,
  TI89_KEYS.F6,
  TI89_KEYS.F7,
]);

/** @type {Readonly<Record<string, MappedKey>>} */
const NAMED_KEY_MAP = Object.freeze({
  ArrowLeft: Object.freeze({ keycode: TI89_KEYS.LEFT, action: "left" }),
  ArrowUp: Object.freeze({ keycode: TI89_KEYS.UP, action: "up" }),
  ArrowRight: Object.freeze({ keycode: TI89_KEYS.RIGHT, action: "right" }),
  ArrowDown: Object.freeze({ keycode: TI89_KEYS.DOWN, action: "down" }),
  Enter: Object.freeze({ keycode: TI89_KEYS.ENTER, action: "enter" }),
  Escape: Object.freeze({ keycode: TI89_KEYS.ESC, action: "esc" }),
  Backspace: Object.freeze({
    keycode: TI89_KEYS.BACKSPACE,
    action: "backspace",
  }),
  Delete: Object.freeze({ keycode: TI89_KEYS.CLEAR, action: "clear" }),
  F1: Object.freeze({ keycode: TI89_KEYS.F1, action: "f1" }),
  F2: Object.freeze({ keycode: TI89_KEYS.F2, action: "f2" }),
  F3: Object.freeze({ keycode: TI89_KEYS.F3, action: "f3" }),
  F4: Object.freeze({ keycode: TI89_KEYS.F4, action: "f4" }),
  F5: Object.freeze({ keycode: TI89_KEYS.F5, action: "f5" }),
  F6: Object.freeze({ keycode: TI89_KEYS.F6, action: "f6" }),
  F7: Object.freeze({ keycode: TI89_KEYS.F7, action: "f7" }),
  " ": Object.freeze({ keycode: TI89_KEYS.SPACE, action: "space" }),
  ".": Object.freeze({ keycode: TI89_KEYS.DOT, action: "dot" }),
  _: Object.freeze({ keycode: TI89_KEYS.NEGATE, action: "negate" }),
  "~": Object.freeze({ keycode: TI89_KEYS.NEGATE, action: "negate" }),
  "+": Object.freeze({ keycode: TI89_KEYS.PLUS, action: "plus" }),
  "-": Object.freeze({ keycode: TI89_KEYS.MINUS, action: "minus" }),
  "*": Object.freeze({ keycode: TI89_KEYS.MULTIPLY, action: "multiply" }),
  "/": Object.freeze({ keycode: TI89_KEYS.DIVIDE, action: "divide" }),
});

/**
 * Map a physical keyboard event into a TI-89 keycode and semantic action.
 *
 * Returns `null` when modifier keys (`Ctrl`, `Meta`, `Alt`) are pressed or when
 * the key is not mapped (such as `Tab`, `Shift`, or media keys) so browser
 * shortcuts and keyboard focus traversal continue to work normally.
 *
 * @param {KeyboardEventLike} event - DOM keyboard event or compatible object.
 * @returns {MappedKey | null} Mapped TI-89 key payload, or `null` if unhandled.
 */
export function mapKeyboardEvent(event) {
  if (event.ctrlKey || event.metaKey || event.altKey) {
    return null;
  }

  const key = event.key;
  if (Object.hasOwn(NAMED_KEY_MAP, key)) {
    const named = NAMED_KEY_MAP[key];
    return { keycode: named.keycode, action: named.action };
  }

  if (key.length === 1) {
    const code = key.charCodeAt(0);
    if (code >= 48 && code <= 57) {
      return { keycode: code, action: "digit" };
    }
    if ((code >= 65 && code <= 90) || (code >= 97 && code <= 122)) {
      return { keycode: code, action: "char" };
    }
  }

  return null;
}

/**
 * Active latching modifier state (`"2nd"`, `"alpha"`, `"diamond"`, or `null`).
 *
 * @typedef {"2nd" | "alpha" | "diamond" | null} LatchModifier
 */

/** @type {Readonly<Record<number, number>>} */
const SECOND_KEY_MAP = Object.freeze({
  [TI89_KEYS.F1]: TI89_KEYS.F6,
  [TI89_KEYS.F2]: TI89_KEYS.F7,
  [TI89_KEYS.ESC]: TI89_KEYS.QUIT,
  [TI89_KEYS.LEFT]: TI89_KEYS.SECOND + TI89_KEYS.LEFT,
  [TI89_KEYS.UP]: TI89_KEYS.SECOND + TI89_KEYS.UP,
  [TI89_KEYS.RIGHT]: TI89_KEYS.SECOND + TI89_KEYS.RIGHT,
  [TI89_KEYS.DOWN]: TI89_KEYS.SECOND + TI89_KEYS.DOWN,
});

/**
 * Authentic TI-89 ALPHA faceplate letter mapping for keypad/skin keys.
 *
 * @type {Readonly<Record<number, number>>}
 */
const ALPHA_KEY_MAP = Object.freeze({
  61: 97, // = -> a
  40: 98, // ( -> b
  41: 99, // ) -> c
  44: 100, // , -> d
  [TI89_KEYS.DIVIDE]: 101, // / -> e
  124: 102, // | -> f
  [TI89_KEYS.DIGIT_7]: 103, // 7 -> g
  [TI89_KEYS.DIGIT_8]: 104, // 8 -> h
  [TI89_KEYS.DIGIT_9]: 105, // 9 -> i
  [TI89_KEYS.MULTIPLY]: 106, // * -> j
  149: 107, // EE -> k
  [TI89_KEYS.DIGIT_4]: 108, // 4 -> l
  [TI89_KEYS.DIGIT_5]: 109, // 5 -> m
  [TI89_KEYS.DIGIT_6]: 110, // 6 -> n
  [TI89_KEYS.MINUS]: 111, // - -> o
  258: 112, // STO> -> p
  [TI89_KEYS.DIGIT_1]: 113, // 1 -> q
  [TI89_KEYS.DIGIT_2]: 114, // 2 -> r
  [TI89_KEYS.DIGIT_3]: 115, // 3 -> s
  [TI89_KEYS.PLUS]: 117, // + -> u
  [TI89_KEYS.DIGIT_0]: 118, // 0 -> v
  [TI89_KEYS.DOT]: 119, // . -> w
  [TI89_KEYS.NEGATE]: TI89_KEYS.SPACE, // (-) -> space
});

/**
 * Map a TI-89 modifier keycode (`SECOND`, `ALPHA`, or `DIAMOND`) to its latch name, or `null`.
 *
 * @param {number} keycode - Raw TI-89 keycode.
 * @returns {LatchModifier}
 */
export function keycodeToLatchModifier(keycode) {
  if (keycode === TI89_KEYS.SECOND) return "2nd";
  if (keycode === TI89_KEYS.ALPHA) return "alpha";
  if (keycode === TI89_KEYS.DIAMOND) return "diamond";
  return null;
}

/**
 * Apply an active latching modifier (`"2nd"` or `"alpha"`) to a TI-89 keycode.
 *
 * @param {number} keycode - Raw TI-89 keycode.
 * @param {LatchModifier} modifier - Active latched modifier, or `null`.
 * @returns {number} Modified TI-89 keycode, or `keycode` unchanged if unmapped.
 */
export function applyLatchedModifier(keycode, modifier) {
  if (modifier === "2nd") {
    return SECOND_KEY_MAP[keycode] ?? keycode;
  }
  if (modifier === "alpha") {
    return ALPHA_KEY_MAP[keycode] ?? keycode;
  }
  return keycode;
}

/**
 * Return `true` when `keycode` should recover from a halted runtime error.
 *
 * @param {number} keycode - Incoming TI-89 keycode.
 * @returns {boolean}
 */
export function isErrorRecoveryKey(keycode) {
  return (
    keycode === TI89_KEYS.ENTER ||
    keycode === TI89_KEYS.ESC ||
    keycode === TI89_KEYS.QUIT
  );
}
