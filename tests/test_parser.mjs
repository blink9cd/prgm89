/**
 * Unit and property-based tests for the TI-89 BASIC lexer and AST parser.
 */

import assert from "node:assert/strict";
import test from "node:test";
import fc from "fast-check";
import {
  MAX_PARSE_DEPTH,
  parseExpression,
  parseProgram,
  tokenize,
} from "../src/parser/index.js";

test("parseProgram parses Prgm header, assignments, control flow, and UI blocks", () => {
  const src = [
    "hello(x)",
    ":Prgm",
    ":Local a",
    ":rand(5000)→a",
    ":If a>10 Then",
    ':  PxlText "HI",10,20',
    ":Else",
    ":  Goto #tt",
    ":EndIf",
    ":EndPrgm",
  ].join("\n");
  const res = parseProgram(src);
  assert.equal(res.ok, true);
  if (res.ok) {
    assert.equal(res.ast.kind, "prgm");
    assert.equal(res.ast.name, "hello");
    assert.deepEqual(res.ast.params, ["x"]);
    assert.equal(res.ast.body.length, 3);
    assert.equal(res.ast.body[0].type, "local");
    assert.equal(res.ast.body[1].type, "store");
    assert.equal(res.ast.body[2].type, "if");
    assert.equal(res.ast.body[2].line, 5);
  }
});

test("parseExpression handles # indirection, &, 1-based indexing, and precedence", () => {
  const res = parseExpression('#("card"&string(x))');
  assert.equal(res.ok, true);
  if (res.ok) {
    assert.equal(res.expr.type, "indirect");
  }

  const idxRes = parseExpression("m[r,c+1]+v[1]*2^3^2");
  assert.equal(idxRes.ok, true);
  if (idxRes.ok) {
    assert.equal(idxRes.expr.type, "binary");
    if (idxRes.expr.type === "binary") {
      assert.equal(idxRes.expr.op, "+");
      assert.equal(idxRes.expr.left.type, "index");
      assert.equal(idxRes.expr.right.type, "binary");
    }
  }
});

test("tokenize handles numbers, strings, comments, folder names, and operators", () => {
  const src = [
    '© comment "ignored"',
    ':1.5e-3 + .25 + 2ᴇ+4 + "a""b"',
    ":main\\pic1 → x",
    ":a≠b and c≤d or e≥f xor not g",
    ":a.+b.-c.*d./e.^f",
    ":a!=b <= c >= d <> e /= f -> g",
    ":−5! + 50%",
  ].join("\n");
  const res = tokenize(src);
  assert.equal(res.ok, true);
  if (res.ok) {
    const strings = res.tokens.filter((t) => t.type === "string");
    assert.equal(strings.length, 1);
    assert.equal(strings[0].value, 'a"b');
    const idents = res.tokens.filter((t) => t.type === "ident");
    assert.ok(idents.some((t) => t.value === "main\\pic1"));
    const numbers = res.tokens.filter((t) => t.type === "number");
    assert.deepEqual(
      numbers.map((t) => t.value),
      ["1.5e-3", ".25", "2ᴇ+4", "5", "50"],
    );
  }
  const crlf = tokenize("1\r\n2\r3");
  assert.equal(crlf.ok, true);
  if (crlf.ok) {
    const nls = crlf.tokens.filter((t) => t.type === "newline");
    assert.equal(nls.length, 2);
  }
});

test("tokenize rejects non-string input, unterminated strings, and unknown chars", () => {
  // @ts-expect-error testing invalid runtime input
  assert.equal(tokenize(123).ok, false);
  const unterm = tokenize('"hello');
  assert.equal(unterm.ok, false);
  if (!unterm.ok) {
    assert.equal(unterm.error.code, "UNTERMINATED_STRING");
  }
  const untermNl = tokenize('"hello\nworld"');
  assert.equal(untermNl.ok, false);
  const badChar = tokenize("1 @ 2");
  assert.equal(badChar.ok, false);
  if (!badChar.ok) {
    assert.equal(badChar.error.code, "UNEXPECTED_CHAR");
  }
  const badDot = tokenize("1 . x");
  assert.equal(badDot.ok, false);
  const badSlash = tokenize("main\\123");
  assert.equal(badSlash.ok, false);
});

test("parseExpression handles implicit multiplication without breaking calls", () => {
  const implicit1 = parseExpression("2x+3(a+1)+(a+1)(b+1)+(a+1)x");
  assert.equal(implicit1.ok, true);
  if (implicit1.ok) {
    assert.equal(implicit1.expr.type, "binary");
  }

  const callRes = parseExpression("f(x,y)");
  assert.equal(callRes.ok, true);
  if (callRes.ok) {
    assert.equal(callRes.expr.type, "call");
    if (callRes.expr.type === "call") {
      assert.equal(callRes.expr.callee, "f");
      assert.equal(callRes.expr.args.length, 2);
    }
  }

  const zeroArgCall = parseExpression("getKey()");
  assert.equal(zeroArgCall.ok, true);
  if (zeroArgCall.ok) {
    assert.equal(zeroArgCall.expr.type, "call");
  }

  const implicitIndirect = parseExpression("2#v + 2e");
  assert.equal(implicitIndirect.ok, true);
  if (implicitIndirect.ok) {
    assert.equal(implicitIndirect.expr.type, "binary");
    if (implicitIndirect.expr.type === "binary") {
      assert.equal(implicitIndirect.expr.op, "+");
      assert.equal(implicitIndirect.expr.left.type, "binary");
      assert.equal(implicitIndirect.expr.right.type, "binary");
    }
  }

  const negPow = parseExpression("-2^3 + 2^-3 + +4");
  assert.equal(negPow.ok, true);
});

test("parseExpression handles lists, matrices, booleans, postfix, and logical ops", () => {
  const listRes = parseExpression("{1,2,3}");
  assert.equal(listRes.ok, true);
  if (listRes.ok) {
    assert.equal(listRes.expr.type, "list");
    if (listRes.expr.type === "list") {
      assert.equal(listRes.expr.elements.length, 3);
    }
  }

  const emptyList = parseExpression("{}");
  assert.equal(emptyList.ok, true);
  if (emptyList.ok) {
    assert.equal(emptyList.expr.type, "list");
  }

  const matBracket = parseExpression("[[1,2][3,4]]");
  assert.equal(matBracket.ok, true);
  if (matBracket.ok) {
    assert.equal(matBracket.expr.type, "matrix");
    if (matBracket.expr.type === "matrix") {
      assert.equal(matBracket.expr.rows.length, 2);
      assert.equal(matBracket.expr.rows[0].length, 2);
    }
  }

  const matSemi = parseExpression("[1,2;3,4]");
  assert.equal(matSemi.ok, true);
  if (matSemi.ok) {
    assert.equal(matSemi.expr.type, "matrix");
    if (matSemi.expr.type === "matrix") {
      assert.equal(matSemi.expr.rows.length, 2);
    }
  }

  const matNestedSemi = parseExpression("[[1,2;3,4]]");
  assert.equal(matNestedSemi.ok, true);
  if (matNestedSemi.ok) {
    assert.equal(matNestedSemi.expr.type, "matrix");
    if (matNestedSemi.expr.type === "matrix") {
      assert.equal(matNestedSemi.expr.rows.length, 2);
    }
  }

  const boolLogic = parseExpression("not a=b and true or false xor c!%");
  assert.equal(boolLogic.ok, true);
});

test("parseProgram handles Func, bare body, If/ElseIf/Else, single-line If, and loops", () => {
  const funcSrc = ["add2(a,b)", ":Func", ":Return a+b", ":EndFunc"].join("\n");
  const funcRes = parseProgram(funcSrc);
  assert.equal(funcRes.ok, true);
  if (funcRes.ok) {
    assert.equal(funcRes.ast.kind, "func");
    assert.deepEqual(funcRes.ast.params, ["a", "b"]);
    assert.equal(funcRes.ast.body.length, 1);
    assert.equal(funcRes.ast.body[0].type, "return");
  }

  const ctrlSrc = [
    ":If x=1 Then",
    ":  1→y",
    ":ElseIf x=2 Then",
    ":  2→y",
    ":Else",
    ":  3→y",
    ":EndIf",
    ":If x=0:Stop",
    ":If x=9 Return",
    ":If x=8",
    ":  Pause x",
    ":For i,1,10,2",
    ":  If i=5:Cycle",
    ":  If i=7:Exit",
    ":EndFor",
    ":For j,1,3",
    ":  j→v[j]",
    ":EndFor",
    ":While k>0",
    ":  k-1→k",
    ":EndWhile",
    ":Loop",
    ":  Exit",
    ":EndLoop",
    ":Lbl start",
    ":Goto start",
    ":Pause",
    ":If 1 Then 1→z EndIf",
  ].join("\n");
  const ctrlRes = parseProgram(ctrlSrc);
  assert.equal(ctrlRes.ok, true);
  if (ctrlRes.ok) {
    assert.equal(ctrlRes.ast.kind, "prgm");
    assert.equal(ctrlRes.ast.name, null);
    assert.equal(ctrlRes.ast.body.length, 12);
  }
});

test("parseProgram handles Dialog, Toolbar, PopUp, commands, and store targets", () => {
  const src = [
    "Prgm",
    ":Dialog",
    ':  Title "Setup"',
    ':  Text "Enter name"',
    ':  Request "Name",n',
    ':  DropDown "Mode",{"A","B"},m',
    ":EndDlog",
    ":Toolbar",
    ':  Title "File"',
    ':  Item "New",new_lbl',
    ":EndTbar",
    ':PopUp {"One","Two"},choice',
    ":ClrDraw:ClrGraph:ClrIO:DispHome",
    ':Disp "Hi",x',
    ":Output 1,1,x",
    ":PxlLine 0,0,10,10,1",
    ':RplcPic #("card"&string(x)),6,7',
    ":RclPic pic1,0,0",
    ":XorPic pic1,0,0",
    ":StoPic pic2,0,0,10,10",
    ":Archive a,b",
    ":UnArchiv a,b",
    ":CopyVar a,b",
    ":DelVar a,b",
    ":SortA list1",
    ":setFold(main)",
    ':setGraph("Axes","OFF")',
    ":1→a:2→v[1]:3→m[1,2]:4→#ref:5→main\\g",
    "EndPrgm",
  ].join("\n");
  const res = parseProgram(src);
  assert.equal(res.ok, true);
  if (res.ok) {
    assert.equal(res.ast.body[0].type, "dialog");
    assert.equal(res.ast.body[1].type, "toolbar");
    assert.equal(res.ast.body[2].type, "command");
  }
});

test("parseProgram parses commands with parenthesized first arguments", () => {
  const src = [
    ":PxlLine (x+1),y,x2,y2",
    ':Output (r+1),1,"HI"',
    ":Disp (a+b),c",
    ":Disp (a+b)",
  ].join("\n");
  const res = parseProgram(src);
  assert.equal(res.ok, true);
  if (res.ok) {
    assert.equal(res.ast.body.length, 4);
    for (const stmt of res.ast.body) {
      assert.equal(stmt.type, "command");
    }
    if (res.ast.body[0].type === "command") {
      assert.equal(res.ast.body[0].name, "pxlline");
      assert.equal(res.ast.body[0].args.length, 4);
    }
    if (res.ast.body[2].type === "command") {
      assert.equal(res.ast.body[2].name, "disp");
      assert.equal(res.ast.body[2].args.length, 2);
    }
    if (res.ast.body[3].type === "command") {
      assert.equal(res.ast.body[3].name, "disp");
      assert.equal(res.ast.body[3].args.length, 1);
    }
  }
});

test("parseProgram and parseExpression return structured errors on invalid syntax", () => {
  const badExprs = [
    "",
    "1+",
    "(1+2",
    "1 2",
    "f(1,)",
    "v[]",
    "v[1",
    "{1,}",
    "[1,2",
    "[1,]",
    "[[1,2]",
    "[[1,]]",
    "not ",
    "-",
    "#",
    "2^",
    "1→2",
    "@",
  ];
  for (const s of badExprs) {
    const r = parseExpression(s);
    assert.equal(
      r.ok,
      false,
      `Expected parseExpression(${JSON.stringify(s)}) to fail`,
    );
  }

  const badPrograms = [
    "Prgm\n1→a",
    "Func\nReturn 1",
    "foo(1)\nPrgm\nEndPrgm",
    "foo(a\nPrgm\nEndPrgm",
    "foo(a b)\nPrgm\nEndPrgm",
    "If a>1 Then\n1→x",
    "If 1 Then\n1→2\nEndIf",
    "If 1+\n1→x",
    "If 1 Then\nElseIf 1\nEndIf",
    "If 1 Then\nElseIf 2 Then\n1→2\nEndIf",
    "If 1 Then\nElse\n1→2\nEndIf",
    "For 1,2,3\nEndFor",
    "For i,1\nEndFor",
    "For i,1,1+\nEndFor",
    "For i,1,2,1+\nEndFor",
    "For i,1,2\n1→x",
    "While 1+\nEndWhile",
    "While a>0\n1→x",
    "Loop\n1→x",
    'Dialog\nText "a"',
    "Dialog\nTitle 1+\nEndDlog",
    "Dialog\n1→x\nEndDlog",
    'Toolbar\nTitle "a"',
    "Toolbar\n1→x\nEndTbar",
    "Disp 1+",
    "Goto 1+",
    "Return 1+",
    "Lbl 123",
    "Local 123",
    "1→2",
    "1→1+",
    "1→a 2→b",
    "If a>1\nEndIf",
    "EndIf",
    "1 @ 2",
    "foo(a,b)\nPrgm\nEndPrgm\n1→x",
  ];
  for (const s of badPrograms) {
    const r = parseProgram(s);
    assert.equal(
      r.ok,
      false,
      `Expected parseProgram(${JSON.stringify(s)}) to fail`,
    );
  }

  // @ts-expect-error testing invalid runtime input
  assert.equal(parseExpression(null).ok, false);
  // @ts-expect-error testing invalid runtime input
  assert.equal(parseProgram(null).ok, false);
});

test("parseExpression and parseProgram enforce MAX_PARSE_DEPTH", () => {
  const deepCases = [
    "(".repeat(MAX_PARSE_DEPTH + 5) + "1" + ")".repeat(MAX_PARSE_DEPTH + 5),
    "not ".repeat(MAX_PARSE_DEPTH + 2) + "1",
    "-".repeat(MAX_PARSE_DEPTH + 2) + "1",
    "#".repeat(MAX_PARSE_DEPTH + 2) + "a",
    "2^".repeat(MAX_PARSE_DEPTH + 2) + "2",
  ];
  for (const deep of deepCases) {
    const exprRes = parseExpression(deep);
    assert.equal(exprRes.ok, false);
    if (!exprRes.ok) {
      assert.equal(exprRes.error.code, "MAX_DEPTH_EXCEEDED");
    }
  }

  const deepLoop =
    "Loop\n".repeat(MAX_PARSE_DEPTH + 2) +
    "Exit\n" +
    "EndLoop\n".repeat(MAX_PARSE_DEPTH + 2);
  const progRes = parseProgram(deepLoop);
  assert.equal(progRes.ok, false);
  if (!progRes.ok) {
    assert.equal(progRes.error.code, "MAX_DEPTH_EXCEEDED");
  }
});

test("parseProgram parses Try...Else...EndTry, ClrErr, PassErr, and Func Return", () => {
  const src = [
    "safe(x)",
    ":Func",
    ":Try",
    ":  Return 1/x",
    ":Else",
    ":  If errornum=210 Then",
    ":    ClrErr",
    ":    Return 0",
    ":  Else",
    ":    PassErr",
    ":  EndIf",
    ":EndTry",
    ":EndFunc",
  ].join("\n");
  const res = parseProgram(src);
  assert.equal(res.ok, true);
  if (res.ok) {
    assert.equal(res.ast.kind, "func");
    assert.equal(res.ast.name, "safe");
    assert.deepEqual(res.ast.params, ["x"]);
    assert.equal(res.ast.body.length, 1);
    const tryNode = res.ast.body[0];
    assert.equal(tryNode.type, "try");
    if (tryNode.type === "try") {
      assert.equal(tryNode.line, 3);
      assert.equal(tryNode.tryBody.length, 1);
      assert.equal(tryNode.tryBody[0].type, "return");
      assert.equal(tryNode.elseBody.length, 1);
      const ifNode = tryNode.elseBody[0];
      assert.equal(ifNode.type, "if");
      if (ifNode.type === "if") {
        assert.equal(ifNode.thenBranch[0].type, "clrerr");
        assert.equal(ifNode.elseBranch[0].type, "passerr");
      }
    }
  }

  for (const bad of [
    "Try\n1→a\nEndTry",
    "Try\n1→a\nElse\n2→a",
    "Try\n1→2\nElse\nEndTry",
    "Try\nElse\n1→2\nEndTry",
    "EndTry",
  ]) {
    const r = parseProgram(bad);
    assert.equal(
      r.ok,
      false,
      `Expected parseProgram(${JSON.stringify(bad)}) to fail`,
    );
    if (!r.ok) assert.equal(r.error.code, "SYNTAX_ERROR");
  }
});

test("parseProgram and parseExpression never throw on arbitrary strings (fast-check)", () => {
  fc.assert(
    fc.property(fc.string({ maxLength: 200 }), (s) => {
      assert.equal(typeof parseProgram(s).ok, "boolean");
      assert.equal(typeof parseExpression(s).ok, "boolean");
    }),
    { numRuns: 300 },
  );
});
