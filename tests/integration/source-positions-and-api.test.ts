/**
 * Positions and options of the public API: `#line` and line maps per source,
 * references and nodes for editors, POU-relative positions, compile options.
 */
import { execFileSync, spawnSync } from "child_process";
import { mkdtempSync, rmSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import { join, resolve } from "path";
import { describe, expect, it } from "vitest";
import {
  analyze,
  collectReferences,
  compile,
  findInnermostExpression,
  findNodeAtPosition,
  parse,
} from "../../src/index.js";
import type { NameReference } from "../../src/index.js";
import { byCode } from "../../src/literal-utils.js";
import { hasGpp, RUNTIME_INCLUDE_PATH } from "./test-helpers.js";

const F_SOURCE =
  "FUNCTION F : INT\nVAR_INPUT x : INT; END_VAR\nF := x;\nEND_FUNCTION\n";
const MAIN_SOURCE =
  "PROGRAM Main\nVAR x : INT; END_VAR\n\nx := F(1);\nEND_PROGRAM\n";

/** The `#line` before the first line of `code` that holds `text`. */
function directiveBefore(code: string, text: string): string | undefined {
  const lines = code.split("\n");
  const at = lines.findIndex((l) => l.includes(text));
  expect(at).toBeGreaterThan(-1);
  return lines
    .slice(0, at)
    .reverse()
    .find((l) => l.startsWith("#line"));
}

describe("several sources", () => {
  it.each([
    ["the FUNCTION first", "f.st", "m.st"],
    ["the PROGRAM first", "m.st", "f.st"],
  ])("names each body's own file in #line, %s", (_, first, second) => {
    const text: Record<string, string> = {
      "f.st": F_SOURCE,
      "m.st": MAIN_SOURCE,
    };
    const r = compile(text[first]!, {
      fileName: first,
      additionalSources: [{ source: text[second]!, fileName: second }],
      lineDirectives: true,
    });
    expect(r.errors).toEqual([]);
    expect(directiveBefore(r.cppCode, "X = F(")).toBe('#line 4 "m.st"');
    expect(directiveBefore(r.cppCode, "F_result = X")).toBe('#line 3 "f.st"');
    expect(directiveBefore(r.headerCode, "class Program_MAIN :")).toBe(
      '#line 1 "m.st"',
    );
  });

  it("keeps lineDirectiveFileName to the primary source", () => {
    const r = compile(F_SOURCE, {
      fileName: "f.st",
      lineDirectiveFileName: "/abs/f.st",
      additionalSources: [{ source: MAIN_SOURCE, fileName: "m.st" }],
      lineDirectives: true,
    });
    expect(directiveBefore(r.cppCode, "X = F(")).toBe('#line 4 "m.st"');
    expect(directiveBefore(r.cppCode, "F_result = X")).toBe(
      '#line 3 "/abs/f.st"',
    );
  });

  it("maps the lines of each source apart", () => {
    const r = compile(
      "PROGRAM A\nVAR q : INT; END_VAR\nq := 1;\nq := 101;\nEND_PROGRAM\n",
      {
        fileName: "a.st",
        additionalSources: [
          {
            source:
              "PROGRAM B\nVAR z : INT; END_VAR\nz := 1;\nz := 203;\nEND_PROGRAM\n",
            fileName: "b.st",
          },
        ],
      },
    );
    expect(r.errors).toEqual([]);
    const cpp = r.cppCode.split("\n");
    const mapped = (
      entry: { cppStartLine: number; cppEndLine: number } | undefined,
    ) =>
      cpp
        .slice(entry!.cppStartLine - 1, entry!.cppEndLine)
        .map((l) => l.trim());
    expect(mapped(r.lineMap.get(4))).toEqual(["Q = 101;"]);
    expect(mapped(r.lineMapsByFile?.get("a.st")?.lineMap.get(4))).toEqual([
      "Q = 101;",
    ]);
    expect(mapped(r.lineMapsByFile?.get("b.st")?.lineMap.get(4))).toEqual([
      "Z = 203;",
    ]);
    const header = r.headerCode.split("\n");
    const cls = r.lineMapsByFile?.get("b.st")?.headerLineMap.get(1);
    expect(header[cls!.cppStartLine - 1]).toContain("class Program_B");
  });
});

describe("compile options", () => {
  it("lineMapping: false gives no line maps", () => {
    const off = compile(MAIN_SOURCE + F_SOURCE, { lineMapping: false });
    expect(off.success).toBe(true);
    expect([off.lineMap.size, off.headerLineMap.size]).toEqual([0, 0]);
    expect(off.lineMapsByFile).toBeUndefined();
    expect(compile(MAIN_SOURCE + F_SOURCE).lineMap.size).toBeGreaterThan(0);
  });

  it("the CLI says which options have no effect", () => {
    const dir = mkdtempSync(join(tmpdir(), "strucpp-options-"));
    try {
      writeFileSync(join(dir, "s.st"), MAIN_SOURCE + F_SOURCE);
      const cli = (...args: string[]) => {
        const run = spawnSync(
          process.execPath,
          [resolve("dist/node/cli.js"), "s.st", "-o", "s.cpp", ...args],
          { cwd: dir, encoding: "utf8" },
        );
        expect(run.status).toBe(0);
        return run.stderr;
      };
      expect(cli("-O", "2")).toContain("-O has no effect");
      expect(cli("--source-comments")).toContain(
        "--source-comments has no effect",
      );
      expect(cli("-O", "0")).not.toContain("no effect");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 30_000);
});

describe.skipIf(!hasGpp)("gnu++14", () => {
  it("builds and runs a FUNCTION and a METHOD with a VAR_OUTPUT", () => {
    const r = compile(
      `FUNCTION F : INT
VAR_INPUT x : INT; END_VAR
VAR_OUTPUT o : INT; s : STRING[10]; END_VAR
o := x + 1; s := 'ab';
IF x > 5 THEN F := 9; RETURN; END_IF;
F := 2;
END_FUNCTION
FUNCTION G
VAR_OUTPUT o : ARRAY[0..1] OF INT; END_VAR
o[1] := 6;
END_FUNCTION
FUNCTION_BLOCK FB
METHOD PUBLIC M : BOOL
VAR_OUTPUT o : INT; END_VAR
o := 7; M := TRUE;
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main
VAR a, b, c, d : INT; t : STRING[10]; l : ARRAY[0..1] OF INT; f1 : FB; END_VAR
a := F(x := 1, o => b, s => t);
a := a + F(x := 6, o => c);
G(o => l);
f1.M(o => d);
END_PROGRAM
`,
      { headerFileName: "generated.hpp" },
    );
    expect(r.errors).toEqual([]);
    const dir = mkdtempSync(join(tmpdir(), "strucpp-cxx14-"));
    try {
      writeFileSync(join(dir, "generated.hpp"), r.headerCode);
      writeFileSync(join(dir, "generated.cpp"), r.cppCode);
      writeFileSync(
        join(dir, "main.cpp"),
        `#include "generated.hpp"
#include <iostream>
int main() {
  strucpp::Program_MAIN p;
  p.run();
  std::cout << (int)p.A << ' ' << (int)p.B << ' ' << (int)p.C << ' ' << (int)p.D
            << ' ' << (int)p.L[1] << ' ' << p.T.get().c_str();
}
`,
      );
      const bin = join(dir, "out");
      execFileSync(
        "g++",
        [
          "-std=gnu++14",
          "-w",
          `-I${RUNTIME_INCLUDE_PATH}`,
          `-I${dir}`,
          join(dir, "main.cpp"),
          join(dir, "generated.cpp"),
          "-o",
          bin,
        ],
        { stdio: "pipe" },
      );
      expect(execFileSync(bin, { encoding: "utf8" })).toBe("11 2 7 7 6 ab");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 60_000);
});

describe("names and nodes for editors", () => {
  const source = `VAR_GLOBAL CONSTANT N : INT := 3; END_VAR
TYPE S : STRUCT v : INT := N; w : ARRAY[0..N] OF INT; END_STRUCT; END_TYPE
INTERFACE IT1 METHOD M : INT END_METHOD END_INTERFACE
FUNCTION_BLOCK B0 VAR_INPUT k : INT; END_VAR END_FUNCTION_BLOCK
FUNCTION_BLOCK FB EXTENDS B0 IMPLEMENTS IT1
VAR j : INT; END_VAR
METHOD PUBLIC M : INT M := j; END_METHOD
PROPERTY P : INT GET P := j; END_GET END_PROPERTY
ACTION Ac: j := 1; END_ACTION
END_FUNCTION_BLOCK
PROGRAM Main
VAR a : ARRAY[0..N] OF INT; i, x, y : INT; s : STRING[N]; f : FB; t : S; END_VAR
FOR i := 0 TO 3 DO a[i] := i; END_FOR;
x := f.k; x := f.P; f.Ac(); f.M(); x := t.v;
f(k := 2);
IF x = 0 THEN y := 1; ELSIF x = 1 THEN y := 2; END_IF;
END_PROGRAM
`;
  const lines = source.split("\n");
  /** The 1-based place of `text`, `offset` columns in. */
  const place = (text: string, offset = 0): [number, number] => {
    const line = lines.findIndex((l) => l.includes(text));
    expect(line).toBeGreaterThan(-1);
    return [line + 1, lines[line]!.indexOf(text) + 1 + offset];
  };
  const other = "PROGRAM Other VAR q : INT; END_VAR\nq := 1;\nEND_PROGRAM\n";
  const result = analyze(other, {
    fileName: "other.st",
    additionalSources: [{ source, fileName: "s.st" }],
  });
  const ast = result.ast!;
  const found = (name: string, scope?: string): string[] =>
    collectReferences(ast, name, scope)
      .map((n) => {
        const { startLine, startCol } = n.sourceSpan;
        const role =
          n.kind === "NameReference" ? (n as NameReference).role : n.kind;
        return `${startLine}:${startCol} ${role}`;
      })
      .sort();
  const at = (text: string, offset = 0) => place(text, offset).join(":");

  it("analyses the program", () => {
    expect(result.errors).toEqual([]);
  });

  it("collects the variable of a FOR", () => {
    expect(found("i", "Main")).toEqual(
      [
        `${at("i, x, y")} VarDeclaration`,
        `${at("i := 0")} VariableExpression`,
        `${at("a[i]", 2)} VariableExpression`,
        `${at(":= i;", 3)} VariableExpression`,
      ].sort(),
    );
  });

  it("collects members, properties, actions, methods and arguments", () => {
    expect(found("k")).toEqual(
      [
        `${at("k : INT")} VarDeclaration`,
        `${at("f.k", 2)} member`,
        `${at("f(k", 2)} argument`,
      ].sort(),
    );
    expect(found("P")).toContain(`${at("f.P", 2)} member`);
    expect(found("P")).toContain(`${at("PROPERTY P")} PropertyDeclaration`);
    expect(found("Ac")).toEqual(
      [
        `${at("ACTION Ac")} MethodDeclaration`,
        `${at("f.Ac", 2)} member`,
      ].sort(),
    );
    expect(found("M")).toContain(`${at("f.M()", 2)} member`);
    expect(found("v")).toContain(`${at("t.v", 2)} member`);
    // A member of an instance is no symbol of the scope it is written in
    expect(found("k", "Main")).toEqual([]);
  });

  it("collects constants in bounds, lengths and field defaults", () => {
    expect(found("N")).toEqual(
      [
        `${at("N : INT := 3")} VarDeclaration`,
        `${at(":= N;", 3)} VariableExpression`,
        `${at("w : ARRAY[0..N]", 13)} VariableExpression`,
        `${at("a : ARRAY[0..N]", 13)} VariableExpression`,
        `${at("STRING[N]", 7)} VariableExpression`,
      ].sort(),
    );
  });

  it("collects EXTENDS, IMPLEMENTS and the declarations of types", () => {
    expect(found("B0")).toEqual(
      [
        `${at("FUNCTION_BLOCK B0")} FunctionBlockDeclaration`,
        `${at("B0 IMPL")} base`,
      ].sort(),
    );
    expect(found("IT1")).toEqual(
      [
        `${at("INTERFACE IT1")} InterfaceDeclaration`,
        `${at("IMPLEMENTS IT1", 11)} base`,
      ].sort(),
    );
    expect(found("S").some((r) => r.endsWith("TypeDeclaration"))).toBe(true);
  });

  it.each([
    ["ELSIF x = 1", 6, "X"],
    ["y := 2", 0, "Y"],
    ["i := 0 TO", 0, "I"],
    ["a : ARRAY[0..N]", 13, "N"],
  ])("finds the variable at %s", (text, offset, name) => {
    const [line, column] = place(text, offset);
    const expected = { kind: "VariableExpression", name };
    expect(findInnermostExpression(ast, "s.st", line, column)).toMatchObject(
      expected,
    );
    expect(findNodeAtPosition(ast, "s.st", line, column)).toMatchObject(
      expected,
    );
  });

  it("finds a base block, and no expression at a keyword", () => {
    const [line, column] = place("B0 IMPL");
    expect(findNodeAtPosition(ast, "s.st", line, column)).toMatchObject({
      kind: "NameReference",
      name: "B0",
      role: "base",
    });
    expect(findInnermostExpression(ast, "s.st", line, column)).toBeUndefined();
    const [forLine, forColumn] = place("FOR i");
    expect(
      findInnermostExpression(ast, "s.st", forLine, forColumn),
    ).toBeUndefined();
  });

  it("answers for the tree of parse(), with its ACTIONs", () => {
    const parsed = parse(source).ast!;
    expect(collectReferences(parsed, "Ac").map((n) => n.kind)).toEqual([
      "ActionDeclaration",
      "NameReference",
    ]);
    expect(collectReferences(parsed, "i", "Main")).toHaveLength(4);
  });
});

describe("messages", () => {
  const program = `TYPE S : STRUCT
 q : POINTER TO INT; END_STRUCT; END_TYPE
PROGRAM Main
VAR a, myPtr : POINTER TO INT;
 t : S;
END_VAR
END_PROGRAM
CONFIGURATION C
VAR_GLOBAL gp : POINTER TO INT; END_VAR
RESOURCE R ON PLC
TASK t1(INTERVAL := T#10ms, PRIORITY := 1);
PROGRAM i1 WITH t1 : Main;
END_RESOURCE
END_CONFIGURATION
`;

  it("places a variable that is not debuggable at its declaration", () => {
    const r = compile(program, {
      fileName: "m.st",
      additionalSources: [
        {
          source:
            "FUNCTION_BLOCK FB\nVAR\n r : REF_TO INT; END_VAR\nEND_FUNCTION_BLOCK\nPROGRAM P2 VAR f : FB; END_VAR END_PROGRAM\n",
          fileName: "fb.st",
        },
      ],
    });
    expect(r.errors).toEqual([]);
    const places = r.warnings
      .filter((w) => w.message.includes("is not debuggable"))
      .map(
        (w) =>
          `${w.file}:${w.line}:${w.column} ${w.message.split(" ")[0]} ${w.variableName ?? "-"}`,
      );
    expect(places.sort()).toEqual([
      "m.st:2:2 I1.T.Q -",
      "m.st:4:5 I1.A A",
      "m.st:4:8 I1.MYPTR MYPTR",
      "m.st:9:12 GP -",
    ]);
  });

  it("places a member of a block at its declaration in the block's file", () => {
    const r = compile(
      "PROGRAM Main VAR f : FB; END_VAR END_PROGRAM\nCONFIGURATION C RESOURCE R ON PLC\nTASK t1(INTERVAL := T#10ms, PRIORITY := 1); PROGRAM i1 WITH t1 : Main; END_RESOURCE END_CONFIGURATION\n",
      {
        fileName: "m.st",
        additionalSources: [
          {
            source:
              "FUNCTION_BLOCK FB\nVAR\n r : REF_TO INT; END_VAR\nEND_FUNCTION_BLOCK\n",
            fileName: "fb.st",
          },
        ],
      },
    );
    const found = r.warnings.find((w) =>
      w.message.includes("is not debuggable"),
    );
    expect(found).toMatchObject({
      file: "fb.st",
      line: 3,
      column: 2,
      pouName: "FB",
    });
  });

  it("spells a name nothing declares as it is written", () => {
    const messages = (source: string) =>
      compile(source).errors.map((e) => e.message);
    const wrong = messages(
      program.replace("WITH t1 : Main", "WITH uTask : NoProg"),
    );
    expect(wrong).toContain(
      "Unknown program type 'NoProg' in program instance 'i1'",
    );
    expect(wrong).toContain("Unknown task 'uTask' in program instance 'i1'");
    expect(
      messages(
        "FUNCTION F : INT\nVAR_INPUT k : INT; END_VAR\nF := k;\nEND_FUNCTION\nPROGRAM P VAR x : INT; END_VAR x := F(nOpe := 1); END_PROGRAM",
      ),
    ).toContain("Function 'F' has no parameter named 'nOpe'");
  });

  it("orders names by their codes", () => {
    expect(["f1", "F1", "a", "B"].sort(byCode)).toEqual(["B", "F1", "a", "f1"]);
  });
});
