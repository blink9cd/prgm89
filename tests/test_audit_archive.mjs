/**
 * Security regression tests for `tools/audit_archive.mjs` bounded file reading.
 */

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { MAX_FILE_BYTES } from "../src/files/container.js";

const TOOL_PATH = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../tools/audit_archive.mjs",
);

describe("Stage 7 Security #6: audit_archive bounded file read", () => {
  it("rejects files exceeding MAX_FILE_BYTES and non-regular directory paths", () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "prgm89-audit-"));
    try {
      const hugeFile = path.join(tmpDir, "huge.89g");
      fs.writeFileSync(hugeFile, Buffer.alloc(MAX_FILE_BYTES + 1));

      const overRes = spawnSync(
        process.execPath,
        [TOOL_PATH, "--input", hugeFile],
        { encoding: "utf8", timeout: 10000 },
      );
      assert.equal(overRes.status, 1);
      assert.match(overRes.stderr, /exceeds maximum size/i);

      const dirRes = spawnSync(
        process.execPath,
        [TOOL_PATH, "--input", tmpDir],
        { encoding: "utf8", timeout: 10000 },
      );
      assert.equal(dirRes.status, 1);
      assert.match(dirRes.stderr, /Error reading input file:/i);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
