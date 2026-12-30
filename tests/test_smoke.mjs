/**
 * Smoke tests for the public entry point and backend error result contract.
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createErrorResult } from "../src/index.js";

describe("createErrorResult", () => {
  it("returns a structured error result with code and message", () => {
    const result = createErrorResult("BAD_MAGIC", "Unrecognized header");
    assert.deepEqual(result, {
      ok: false,
      error: {
        code: "BAD_MAGIC",
        message: "Unrecognized header",
      },
    });
  });
});
