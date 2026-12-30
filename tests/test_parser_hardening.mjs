/**
 * Unit tests for parser and lexer hardening: single-expression `.89f` headers,
 * command-name shadowing, store expressions in `parseExpression`, and Greek /
 * extended TI-89 operators in `tokenize`.
 */

import assert from "node:assert/strict";
import test from "node:test";
import { createFramebuffer } from "../src/display/framebuffer.js";
import {
  parseExpression,
  parseProgram,
  tokenize,
} from "../src/parser/index.js";
import { evalExpression } from "../src/vm/eval.js";
import { createMemory } from "../src/vm/memory.js";

test("parseProgram recognizes single-expression .89f headers", () => {
  const cases = [
    { src: ":f(x)\n:x^2+1", name: "f", params: ["x"], line: 2 },
    { src: "g(a,b)\na+b", name: "g", params: ["a", "b"], line: 2 },
    { src: ":h()\n:42", name: "h", params: [], line: 2 },
    { src: ":sq(n):n*n", name: "sq", params: ["n"], line: 1 },
  ];
  for (const c of cases) {
    const res = parseProgram(c.src);
    assert.equal(res.ok, true, `failed for ${c.src}`);
    if (res.ok) {
      assert.equal(res.ast.kind, "func");
      assert.equal(res.ast.name, c.name);
      assert.deepEqual(res.ast.params, c.params);
      assert.equal(res.ast.body.length, 1);
      assert.equal(res.ast.body[0].type, "return");
      if (res.ast.body[0].type === "return") {
        assert.notEqual(res.ast.body[0].value, null);
        assert.equal(res.ast.body[0].line, c.line);
      }
    }
  }
});

test("parseProgram does not misclassify bare calls or multi-stmt programs as .89f headers", () => {
  const bareCall = parseProgram(":setFold(main)");
  assert.equal(bareCall.ok, true);
  if (bareCall.ok) {
    assert.equal(bareCall.ast.kind, "prgm");
    assert.equal(bareCall.ast.name, null);
    assert.equal(bareCall.ast.body.length, 1);
    assert.equal(bareCall.ast.body[0].type, "expr");
  }

  const bareCallWithNl = parseProgram(":setFold(main)\n");
  assert.equal(bareCallWithNl.ok, true);
  if (bareCallWithNl.ok) {
    assert.equal(bareCallWithNl.ast.kind, "prgm");
    assert.equal(bareCallWithNl.ast.body.length, 1);
  }

  const twoStmts = parseProgram(':setFold(main)\n:Disp "hi"');
  assert.equal(twoStmts.ok, true);
  if (twoStmts.ok) {
    assert.equal(twoStmts.ast.kind, "prgm");
    assert.equal(twoStmts.ast.name, null);
    assert.equal(twoStmts.ast.body.length, 2);
  }

  const nonIdentArg = parseProgram(":f(1)\n:2");
  assert.equal(nonIdentArg.ok, true);
  if (nonIdentArg.ok) {
    assert.equal(nonIdentArg.ast.kind, "prgm");
    assert.equal(nonIdentArg.ast.body.length, 2);
  }

  const trailingOp = parseProgram(":f(x)+1\n:2");
  assert.equal(trailingOp.ok, true);
  if (trailingOp.ok) {
    assert.equal(trailingOp.ast.kind, "prgm");
    assert.equal(trailingOp.ast.body.length, 2);
  }

  const threeLines = parseProgram(":f(x)\n:x+1\n:x+2");
  assert.equal(threeLines.ok, true);
  if (threeLines.ok) {
    assert.equal(threeLines.ast.kind, "prgm");
    assert.equal(threeLines.ast.body.length, 3);
  }
});

test("parseProgram resolves command-name shadowing while preserving command calls", () => {
  const shadowed = [
    ":line+1→x",
    ":line-1→x",
    ":line→x",
    ":line*2→z",
    ":fill[1]→y",
    ":fill(a)",
    ":line=5",
    ":line.^2→w",
  ].join("\n");
  const res = parseProgram(shadowed);
  assert.equal(res.ok, true);
  if (res.ok) {
    assert.equal(res.ast.body.length, 8);
    assert.equal(res.ast.body[0].type, "store");
    assert.equal(res.ast.body[1].type, "store");
    assert.equal(res.ast.body[2].type, "store");
    assert.equal(res.ast.body[3].type, "store");
    assert.equal(res.ast.body[4].type, "store");
    assert.equal(res.ast.body[5].type, "expr");
    if (res.ast.body[5].type === "expr") {
      assert.equal(res.ast.body[5].expr.type, "call");
    }
    assert.equal(res.ast.body[6].type, "expr");
    assert.equal(res.ast.body[7].type, "store");
  }

  const commands = [
    ":PxlLine (x+1),y,x2,y2",
    ":Disp (a+b)",
    ":Line -10,0,10,0",
    ":Disp [1,2;3,4]",
    ':RplcPic #("card"),6,7',
  ].join("\n");
  const cmdRes = parseProgram(commands);
  assert.equal(cmdRes.ok, true);
  if (cmdRes.ok) {
    assert.equal(cmdRes.ast.body.length, 5);
    for (const stmt of cmdRes.ast.body) {
      assert.equal(stmt.type, "command");
    }
  }
});

test("parseExpression supports → store expressions and rejects invalid targets", () => {
  const simple = parseExpression("5→x");
  assert.equal(simple.ok, true);
  if (simple.ok) {
    assert.equal(simple.expr.type, "store");
    if (simple.expr.type === "store") {
      assert.deepEqual(simple.expr.value, { type: "number", value: 5 });
      assert.deepEqual(simple.expr.target, { type: "ident", name: "x" });
    }
    const ctx = {
      mem: createMemory(),
      fb: createFramebuffer(),
      locals: null,
      keyQueue: [],
    };
    const evalRes = evalExpression(simple.expr, ctx);
    assert.deepEqual(evalRes, { ok: true, value: { kind: "num", value: 5 } });
    assert.deepEqual(ctx.mem.getVar("x"), { kind: "num", value: 5 });
  }

  const indexed = parseExpression("a+1→m[1,2]");
  assert.equal(indexed.ok, true);
  if (indexed.ok) {
    assert.equal(indexed.expr.type, "store");
  }

  const badTarget = parseExpression("5→123");
  assert.equal(badTarget.ok, false);
  if (!badTarget.ok) {
    assert.equal(badTarget.error.code, "SYNTAX_ERROR");
  }

  const missingTarget = parseExpression("5→");
  assert.equal(missingTarget.ok, false);
});

test("tokenize lexes ⇒, °, ʳ, ᵀ, and Greek identifiers cleanly", () => {
  const src =
    "θ + α + β + γ + Δ + δ + λ + μ + σ + φ + ω + Ω + Δx + xθ1 ⇒ 90° + 1ʳ + mᵀ";
  const tokRes = tokenize(src);
  assert.equal(tokRes.ok, true);
  if (tokRes.ok) {
    const ops = tokRes.tokens
      .filter((t) => t.type === "op")
      .map((t) => t.value);
    assert.ok(ops.includes("⇒"));
    assert.ok(ops.includes("°"));
    assert.ok(ops.includes("ʳ"));
    assert.ok(ops.includes("ᵀ"));

    const idents = tokRes.tokens
      .filter((t) => t.type === "ident")
      .map((t) => t.value);
    for (const id of [
      "θ",
      "α",
      "β",
      "γ",
      "Δ",
      "δ",
      "λ",
      "μ",
      "σ",
      "φ",
      "ω",
      "Ω",
      "Δx",
      "xθ1",
    ]) {
      assert.ok(idents.includes(id), `missing Greek ident ${id}`);
    }
  }

  const parsed = parseExpression("2θ + Δx");
  assert.equal(parsed.ok, true);
});
