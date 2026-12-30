#!/usr/bin/env node
/**
 * TI-89 / TI-68k link archive auditor CLI.
 *
 * Unpacks a `.89p`, `.89g`, or other TI-68k link container, extracts distinct
 * TI-89 BASIC command and function identifiers from detokenized programs, and
 * reports unknown EStack tags, 68k ASM entries, and PIC sprite dimensions.
 */

import fs from "node:fs";
import path from "node:path";
import { MAX_FILE_BYTES } from "../src/files/container.js";
import { unpackArchive } from "../src/files/index.js";

const EXIT_OK = 0;
const EXIT_UNPACK_ERROR = 1;
const EXIT_CLI_ERROR = 2;

const DEFAULT_OUT_DIR = null;
const DEFAULT_JSON = false;

/**
 * Format CLI usage text derived from the invoked script name.
 *
 * @param {string} scriptName - Basename of the invoked script.
 * @returns {string} Help message text.
 */
function formatUsage(scriptName) {
  return [
    `Usage: node ${scriptName} --input <path> [--out-dir <dir>] [--json] [--help]`,
    "",
    "Audit a TI-89 / TI-68k link archive (.89p, .89g, .89e, .89i, .89s, .89f, .89l, .89m, .89z).",
    "",
    "Options:",
    "  --input <path>    Path to the TI-68k link archive file (required)",
    `  --out-dir <dir>   Directory to write detokenized .txt sources and inventory.json (default: ${DEFAULT_OUT_DIR ?? "none"})`,
    `  --json            Print the audit summary as JSON to stdout (default: ${DEFAULT_JSON})`,
    "  --help            Show this help message and exit",
    "",
    "Exit codes:",
    "  0  Success",
    "  1  File read or archive unpack error",
    "  2  CLI argument error",
    "",
    "Prerequisites:",
    "  - Node.js ^22.22.2 || ^24.15.0 || >=26.0.0 (zero external runtime dependencies)",
    "  - A valid TI-89 or TI-92+ link container file passed via --input",
  ].join("\n");
}

/**
 * Parse named CLI arguments without accepting positional arguments.
 *
 * @param {string[]} argv - Raw argument list (`process.argv.slice(2)`).
 * @returns {{
 *   ok: true,
 *   help: boolean,
 *   input: string | null,
 *   outDir: string | null,
 *   json: boolean,
 * } | { ok: false, message: string }} Parsed options or error message.
 */
function parseArgs(argv) {
  /** @type {string | null} */
  let input = null;
  /** @type {string | null} */
  let outDir = DEFAULT_OUT_DIR;
  let json = DEFAULT_JSON;
  let help = false;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--help") {
      help = true;
    } else if (arg === "--json") {
      json = true;
    } else if (arg === "--input") {
      if (i + 1 >= argv.length || argv[i + 1].startsWith("--")) {
        return { ok: false, message: "Missing value for --input" };
      }
      input = argv[i + 1];
      i += 1;
    } else if (arg === "--out-dir") {
      if (i + 1 >= argv.length || argv[i + 1].startsWith("--")) {
        return { ok: false, message: "Missing value for --out-dir" };
      }
      outDir = argv[i + 1];
      i += 1;
    } else if (arg.startsWith("-")) {
      return { ok: false, message: `Unknown option: ${arg}` };
    } else {
      return {
        ok: false,
        message: `Unexpected positional argument: ${arg} (use --input <path>)`,
      };
    }
  }

  if (!help && input === null) {
    return { ok: false, message: "Missing required option: --input <path>" };
  }

  return { ok: true, help, input, outDir, json };
}

/**
 * Strip string literals and TI-89 comments (`©...`) from a single source line.
 *
 * @param {string} line - Single line of detokenized TI-89 BASIC source.
 * @returns {string} Line with string contents and trailing comments removed.
 */
function stripStringsAndComments(line) {
  let out = "";
  let inString = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (inString) {
      if (ch === '"') {
        if (i + 1 < line.length && line[i + 1] === '"') {
          i += 1;
        } else {
          inString = false;
        }
      }
      continue;
    }
    if (ch === '"') {
      inString = true;
      out += " ";
      continue;
    }
    if (ch === "©") {
      break;
    }
    out += ch;
  }
  return out;
}

/**
 * Extract distinct TI-89 BASIC command and function identifiers from source.
 *
 * @param {string} source - Detokenized TI-89 BASIC program or function source.
 * @param {Set<string>} target - Accumulator set for discovered identifiers.
 */
function collectIdentifiers(source, target) {
  const lines = source.split("\n");
  // Skip line 0 (`:progName(...)`) so the program's own name is not counted.
  for (let i = 1; i < lines.length; i += 1) {
    const clean = stripStringsAndComments(lines[i]).trim();
    if (!clean.startsWith(":")) {
      continue;
    }
    const stmtMatch = clean.match(/^:([A-Za-z][A-Za-z0-9_]*)(?=$|\s)/);
    if (stmtMatch) {
      target.add(stmtMatch[1]);
    }
    const callRegex = /\b([A-Za-z][A-Za-z0-9_]*)\s*\(/g;
    let callMatch = callRegex.exec(clean);
    while (callMatch !== null) {
      target.add(callMatch[1]);
      callMatch = callRegex.exec(clean);
    }
  }
}

/**
 * Sanitize a variable or folder identifier for safe output file naming.
 *
 * @param {string} segment - Raw folder or variable name.
 * @returns {string} Filesystem-safe segment.
 */
function sanitizeSegment(segment) {
  const cleaned = segment.replace(/[^A-Za-z0-9_-]/g, "_");
  return cleaned.length > 0 ? cleaned : "unnamed";
}

/**
 * Structured audit summary produced from an unpacked TI-89 archive.
 *
 * @typedef {object} AuditSummary
 * @property {string} magic - Header magic string.
 * @property {string} defaultFolder - Header default folder name.
 * @property {string} comment - Header comment string.
 * @property {number} entryCount - Total number of entries.
 * @property {string[]} commands - Sorted distinct TI-89 BASIC commands/functions.
 * @property {number[]} unknownTags - Sorted deduplicated unknown EStack tag codes.
 * @property {Array<{ folder: string, name: string, size: number }>} asmEntries - ASM entries.
 * @property {Array<{ folder: string, name: string, width: number, height: number }>} picEntries - PIC entries.
 * @property {Array<{ folder: string, name: string, kind: string } & Record<string, unknown>>} entries - Per-entry summary records.
 */

/**
 * Build a JSON-serializable audit summary from an unpacked archive.
 *
 * @param {Extract<ReturnType<typeof unpackArchive>, { ok: true }>} unpacked - Unpacked archive.
 * @returns {AuditSummary} Structured audit summary.
 */
function buildAuditSummary(unpacked) {
  /** @type {Set<string>} */
  const commands = new Set();
  /** @type {Set<number>} */
  const unknownTagSet = new Set();
  /** @type {Array<{ folder: string, name: string, size: number }>} */
  const asmEntries = [];
  /** @type {Array<{ folder: string, name: string, width: number, height: number }>} */
  const picEntries = [];
  /** @type {Array<{ folder: string, name: string, kind: string } & Record<string, unknown>>} */
  const entries = [];

  for (const entry of unpacked.entries) {
    if (entry.kind === "prgm" || entry.kind === "func") {
      collectIdentifiers(entry.source, commands);
      for (const tag of entry.unknownTags) {
        unknownTagSet.add(tag);
      }
      entries.push({
        folder: entry.folder,
        name: entry.name,
        kind: entry.kind,
        lines: entry.source.split("\n").length,
        unknownTags: entry.unknownTags,
      });
    } else if (entry.kind === "asm") {
      asmEntries.push({
        folder: entry.folder,
        name: entry.name,
        size: entry.size,
      });
      entries.push({
        folder: entry.folder,
        name: entry.name,
        kind: "asm",
        size: entry.size,
      });
    } else if (entry.kind === "pic") {
      picEntries.push({
        folder: entry.folder,
        name: entry.name,
        width: entry.width,
        height: entry.height,
      });
      entries.push({
        folder: entry.folder,
        name: entry.name,
        kind: "pic",
        width: entry.width,
        height: entry.height,
      });
    } else if (entry.kind === "str") {
      entries.push({
        folder: entry.folder,
        name: entry.name,
        kind: "str",
        length: entry.value.length,
      });
    } else if (entry.kind === "raw") {
      entries.push({
        folder: entry.folder,
        name: entry.name,
        kind: "raw",
        size: entry.data.length,
        ...(entry.error ? { error: entry.error } : {}),
      });
    } else {
      entries.push({
        folder: entry.folder,
        name: entry.name,
        kind: entry.kind,
      });
    }
  }

  return {
    magic: unpacked.magic,
    defaultFolder: unpacked.defaultFolder,
    comment: unpacked.comment,
    entryCount: unpacked.entries.length,
    commands: Array.from(commands).sort(),
    unknownTags: Array.from(unknownTagSet).sort((a, b) => a - b),
    asmEntries,
    picEntries,
    entries,
  };
}

/**
 * Choose a unique `.txt` output filename, avoiding case-insensitive collisions.
 *
 * @param {string} baseStem - Sanitized `<folder>__<name>` stem.
 * @param {Set<string>} usedLower - Lowercased filenames already claimed in this run.
 * @returns {string} Unique filename ending in `.txt`.
 */
function uniqueOutputFileName(baseStem, usedLower) {
  let candidate = `${baseStem}.txt`;
  let suffix = 2;
  while (usedLower.has(candidate.toLowerCase())) {
    candidate = `${baseStem}_${suffix}.txt`;
    suffix += 1;
  }
  usedLower.add(candidate.toLowerCase());
  return candidate;
}

/**
 * Write detokenized `.txt` sources and `inventory.json` to an output directory.
 *
 * @param {string} outDir - Destination directory path.
 * @param {Extract<ReturnType<typeof unpackArchive>, { ok: true }>} unpacked - Unpacked archive.
 * @param {AuditSummary} summary - Structured audit summary.
 */
function writeOutputs(outDir, unpacked, summary) {
  fs.mkdirSync(outDir, { recursive: true });
  /** @type {Set<string>} */
  const usedLower = new Set();
  for (const entry of unpacked.entries) {
    if (entry.kind === "prgm" || entry.kind === "func") {
      const baseStem = `${sanitizeSegment(entry.folder)}__${sanitizeSegment(entry.name)}`;
      const fileName = uniqueOutputFileName(baseStem, usedLower);
      fs.writeFileSync(
        path.join(outDir, fileName),
        `${entry.source}\n`,
        "utf8",
      );
    }
  }
  fs.writeFileSync(
    path.join(outDir, "inventory.json"),
    `${JSON.stringify(summary, null, 2)}\n`,
    "utf8",
  );
}

/**
 * Format a human-readable audit summary for terminal output.
 *
 * @param {AuditSummary} summary - Structured audit summary.
 * @returns {string} Multi-line human-readable report.
 */
function formatHumanReport(summary) {
  const lines = [
    `Archive: ${summary.magic} | defaultFolder=${summary.defaultFolder} | entries=${summary.entryCount}`,
  ];
  if (summary.comment.length > 0) {
    lines.push(`Comment: ${summary.comment}`);
  }
  lines.push("Entries:");
  for (const entry of summary.entries) {
    lines.push(`  - ${entry.folder}\\${entry.name} (${entry.kind})`);
  }
  lines.push(
    `Commands (${summary.commands.length}): ${summary.commands.length > 0 ? summary.commands.join(", ") : "none"}`,
  );
  lines.push(
    `Unknown tags (${summary.unknownTags.length}): ${
      summary.unknownTags.length > 0
        ? summary.unknownTags
            .map((tag) => `0x${tag.toString(16).toUpperCase()}`)
            .join(", ")
        : "none"
    }`,
  );
  if (summary.asmEntries.length > 0) {
    const asmList = summary.asmEntries
      .map((e) => `${e.folder}\\${e.name} (${e.size}B)`)
      .join(", ");
    lines.push(`ASM entries (${summary.asmEntries.length}): ${asmList}`);
  }
  if (summary.picEntries.length > 0) {
    const picList = summary.picEntries
      .map((e) => `${e.folder}\\${e.name} (${e.width}x${e.height})`)
      .join(", ");
    lines.push(`PIC entries (${summary.picEntries.length}): ${picList}`);
  }
  return lines.join("\n");
}

/**
 * Read a regular archive file up to `MAX_FILE_BYTES`, rejecting directories,
 * special files, or inputs exceeding the size limit without loading them whole.
 *
 * @param {string} filePath - Path to the input archive file.
 * @returns {Uint8Array} Bounded file contents.
 */
function readBoundedArchiveFile(filePath) {
  const fd = fs.openSync(filePath, "r");
  try {
    const st = fs.fstatSync(fd);
    if (!st.isFile()) {
      throw new Error("Input path is not a regular file");
    }
    if (st.size > MAX_FILE_BYTES) {
      throw new Error(
        `Input file exceeds maximum size (${MAX_FILE_BYTES} bytes)`,
      );
    }
    const buf = new Uint8Array(MAX_FILE_BYTES + 1);
    let total = 0;
    while (total < buf.length) {
      const n = fs.readSync(fd, buf, total, buf.length - total, null);
      if (n === 0) break;
      total += n;
    }
    if (total > MAX_FILE_BYTES) {
      throw new Error(
        `Input file exceeds maximum size (${MAX_FILE_BYTES} bytes)`,
      );
    }
    return buf.subarray(0, total);
  } finally {
    fs.closeSync(fd);
  }
}

/**
 * Run the audit CLI entrypoint.
 *
 * @returns {number} Process exit code.
 */
function main() {
  const scriptName = path.basename(process.argv[1] || "audit_archive.mjs");
  const parsedArgs = parseArgs(process.argv.slice(2));
  if (!parsedArgs.ok) {
    process.stderr.write(`Error: ${parsedArgs.message}\n\n`);
    process.stderr.write(`${formatUsage(scriptName)}\n`);
    return EXIT_CLI_ERROR;
  }

  if (parsedArgs.help) {
    process.stdout.write(`${formatUsage(scriptName)}\n`);
    return EXIT_OK;
  }

  let bytes;
  try {
    bytes = readBoundedArchiveFile(/** @type {string} */ (parsedArgs.input));
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    process.stderr.write(`Error reading input file: ${msg}\n`);
    return EXIT_UNPACK_ERROR;
  }

  const unpacked = unpackArchive(bytes);
  if (!unpacked.ok) {
    process.stderr.write(
      `Unpack error [${unpacked.error.code}]: ${unpacked.error.message}\n`,
    );
    return EXIT_UNPACK_ERROR;
  }

  const summary = buildAuditSummary(unpacked);
  if (parsedArgs.outDir !== null) {
    try {
      writeOutputs(parsedArgs.outDir, unpacked, summary);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      process.stderr.write(`Error writing output files: ${msg}\n`);
      return EXIT_UNPACK_ERROR;
    }
  }

  if (parsedArgs.json) {
    process.stdout.write(`${JSON.stringify(summary, null, 2)}\n`);
  } else {
    process.stdout.write(`${formatHumanReport(summary)}\n`);
  }

  return EXIT_OK;
}

process.exitCode = main();
