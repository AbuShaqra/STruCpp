// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * E2E: how the binary of `--build` shows, sets and forces STRINGs and
 * variables of alias, subrange and enumeration types.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { execSync } from "child_process";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile, compileStlib } from "../../src/index.js";
import { generateReplMain } from "../../src/backend/repl-main-gen.js";
import type { StlibArchive } from "../../src/library/library-manifest.js";
import {
  hasGpp,
  hasCc,
  createPCH,
  precompileIsocline,
  RUNTIME_INCLUDE_PATH,
  REPL_PATH,
  cxxEnv,
  CXX_STD,
  runProgram,
} from "./test-helpers.js";

describe.skipIf(!(hasGpp && hasCc))("the values of the REPL", () => {
  let tempDir: string;
  let pchPath: string;
  let isoclineObj: string;

  beforeAll(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-repl-values-"));
    pchPath = createPCH(tempDir);
    isoclineObj = precompileIsocline(tempDir);
  });
  afterAll(() => fs.rmSync(tempDir, { recursive: true, force: true }));

  const build = (
    name: string,
    source: string,
    libraries: StlibArchive[] = [],
  ): string => {
    const result = compile(source, {
      headerFileName: "generated.hpp",
      libraries,
    });
    expect(result.errors).toEqual([]);
    const dir = path.join(tempDir, name);
    fs.mkdirSync(dir);
    const file = (f: string): string => path.join(dir, f);
    fs.writeFileSync(file("generated.hpp"), result.headerCode);
    fs.writeFileSync(file("generated.cpp"), result.cppCode);
    fs.writeFileSync(
      file("main.cpp"),
      generateReplMain(result.ast!, result.projectModel!, {
        headerFileName: "generated.hpp",
        symbolTables: result.symbolTables!,
      }),
    );
    execSync(
      `g++ -std=${CXX_STD} -include "${pchPath}" -I"${RUNTIME_INCLUDE_PATH}" -I"${REPL_PATH}" -I"${dir}" "${file("main.cpp")}" "${file("generated.cpp")}" "${isoclineObj}" -o "${file("repl")}" 2>&1`,
      { encoding: "utf-8", env: cxxEnv },
    );
    return file("repl");
  };

  const run = (bin: string, ...commands: string[]): string =>
    runProgram(bin, {
      input: [...commands, "quit", ""].join("\n"),
      timeout: 10000,
    });

  it("forces a STRING, cut at its declared length", () => {
    const bin = build(
      "force-string",
      `PROGRAM Main
VAR s : STRING(5) := 'abc'; n : INT := 77; d : STRING; l : STRING(300); k : INT; END_VAR
k := LEN(s);
s := 'own';
d := 'own';
END_PROGRAM`,
    );
    const out = run(
      bin,
      "force main.s abcdefgh",
      "force main.d 'a longer text é'",
      "run 2",
      "vars",
      "set main.d lost",
      "unforce main.d",
      "run",
      "get main.d",
      "force main.s Ж",
      `force main.l ${"y".repeat(255)}`,
      `force main.l ${"x".repeat(256)}`,
    );
    expect(out).toContain("main.s FORCED = 'abcde'");
    expect(out).toContain("MAIN.S : STRING = 'abcde' [FORCED]");
    expect(out).toContain("MAIN.D : STRING = 'a longer text é' [FORCED]");
    expect(out).toContain("MAIN.N : INT = 77");
    expect(out).toContain("MAIN.K : INT = 5");
    expect(out).toContain("main.d = 'a longer text é'");
    expect(out).toContain("main.d : STRING = 'own'");
    expect(out).toContain("Invalid value for STRING: Ж");
    expect(out).toContain(`main.l FORCED = '${"y".repeat(255)}'`);
    expect(out).toContain(
      "The text is too long to force: at most 255 characters",
    );
  });

  it("names the forced STRINGs when no slot for one is left", () => {
    const names = Array.from({ length: 9 }, (_, i) => `s${i}`);
    const bin = build(
      "force-full",
      `PROGRAM Main VAR ${names.join(", ")} : STRING; END_VAR END_PROGRAM`,
    );
    const out = run(bin, ...names.map((n) => `force main.${n} a long text`));
    expect(out.split("FORCED = 'a long text'").length - 1).toBe(8);
    expect(out).toContain("Force table full (8 variables forced)");
  });

  it("shows and writes a variable of an alias or a subrange as its base type", () => {
    const bin = build(
      "aliases",
      `TYPE T : INT; T2 : T; S5 : STRING(5); W1 : WORD; TI : TIME; R : REAL;
  SR : INT(-5..10); SA : SR; U : ULINT(1..18446744073709551615); P : POINTER TO INT;
  A : ARRAY[0..1] OF INT; END_TYPE
PROGRAM Main
VAR a1 : T := 5; b : T2 := 6; s : S5 := 'abc'; w : W1 := 16#1F; t1 : TI := T#5s; r1 : R := 1.5;
  c : SR := 3; d : SA; e : INT(1..5) := 2; u1 : U := 7; l AT %MW2 : T; p1 : P; ar : A; x : INT; END_VAR
VAR CONSTANT k : T := 4; END_VAR
x := a1 + b + c + d + e;
END_PROGRAM`,
    );
    const out = run(
      bin,
      "vars",
      "set main.a1 9",
      "force main.b 1",
      "force main.s abcdefgh",
      "set main.w 16#FF",
      "set main.t1 7",
      "set main.r1 2.5",
      "set main.l 3",
      "set main.a1 70000",
      "set main.c 11",
      "force main.d -6",
      "set main.d -5",
      "set main.e 0",
      "set main.u1 0",
      "set main.u1 18446744073709551615",
      "set main.k 1",
      "set main.p1 1",
      "set main.ar 1",
      "run",
      "get main.x",
    );
    for (const shown of [
      "MAIN.A1 : INT = 5",
      "MAIN.B : INT = 6",
      "MAIN.S : STRING = 'abc'",
      "MAIN.W : WORD = 16#001F",
      "MAIN.T1 : TIME = T#5s",
      "MAIN.R1 : REAL = 1.5",
      "MAIN.C : INT = 3",
      "MAIN.D : INT = -5",
      "MAIN.E : INT = 2",
      "MAIN.U1 : ULINT = 7",
      "MAIN.K : INT = 4",
      "MAIN.P1 : OTHER = <?>",
      "MAIN.AR : OTHER = <?>",
      "main.a1 = 9",
      "main.b FORCED = 1",
      "main.s FORCED = 'abcde'",
      "main.w = 16#00FF",
      "main.t1 = T#7ms",
      "main.r1 = 2.5",
      "main.l = 3",
      "Invalid value for INT: 70000",
      "Invalid value for INT(-5..10): 11",
      "Invalid value for INT(-5..10): -6",
      "main.d = -5",
      "Invalid value for INT(1..5): 0",
      "Invalid value for ULINT(1..18446744073709551615): 0",
      "main.u1 = 18446744073709551615",
      "main.k cannot be written: it is a constant",
      "main.p1 cannot be written",
      "main.ar cannot be written",
      "main.x : INT = 10",
    ]) {
      expect(out).toContain(shown);
    }
  });

  it("shows and reads an enumeration by the names of its values", () => {
    const bin = build(
      "enumerations",
      `TYPE E : (Red, Green := 7, Blue); EA : E; B : USINT (P := 1, Q := 200);
  N : DINT (Low := -3, High := 70000); D : (Idle, Busy) := Busy; END_TYPE
PROGRAM Main
VAR a : E; b1 : EA := Blue; c : B; n1 : N := Low; d1 : D; i : (I1, I2, I3); x : INT; y : INT; END_VAR
VAR CONSTANT k : E := Green; END_VAR
IF a = Green THEN x := x + 1; END_IF;
CASE i OF I3: y := 3; END_CASE;
END_PROGRAM
CONFIGURATION Cfg RESOURCE Res ON PLC TASK t(INTERVAL := T#20ms, PRIORITY := 1);
PROGRAM m WITH t : Main; END_RESOURCE END_CONFIGURATION`,
    );
    const out = run(
      bin,
      "vars",
      "set m.a green",
      "force m.i I3",
      "force m.c q",
      "set m.n1 HIGH",
      "set m.b1 0",
      "run",
      "get m.x",
      "get m.y",
      "get m.i",
      "set m.a 55",
      "set m.a Purple",
      "set m.a 70000",
      "set m.k Red",
    );
    for (const shown of [
      "M.A : INT = RED (0)",
      "M.B1 : INT = BLUE (8)",
      "M.C : USINT = P (1)",
      "M.N1 : DINT = LOW (-3)",
      "M.D1 : INT = BUSY (1)",
      "M.I : INT = I1 (0)",
      "M.K : INT = GREEN (7)",
      "m.a = GREEN (7)",
      "m.i FORCED = I3 (2)",
      "m.c FORCED = Q (200)",
      "m.n1 = HIGH (70000)",
      "m.b1 = RED (0)",
      "m.x : INT = 1",
      "m.y : INT = 3",
      "m.i : INT = I3 (2) [FORCED]",
      "m.a = 55",
      "Invalid value for INT: Purple",
      "Invalid value for INT: 70000",
      "m.k cannot be written: it is a constant",
    ]) {
      expect(out).toContain(shown);
    }
  });

  it("does so for the types of a library", () => {
    const library = compileStlib(
      [
        {
          source: `TYPE LE : (Stop, Go := 4); LA : DINT; LS : INT(0..9); LT : STRING(4); END_TYPE
FUNCTION LF : INT VAR_INPUT i : INT; END_VAR LF := i; END_FUNCTION`,
          fileName: "lib.st",
        },
      ],
      { name: "lib", version: "1.0.0", namespace: "lib" },
    );
    expect(library.errors).toEqual([]);
    const bin = build(
      "library",
      `TYPE Own : LE; END_TYPE
PROGRAM Main VAR e : LE := Go; o : Own; a : LA := 5; s : LS := 2; t : LT := 'ab'; END_VAR
END_PROGRAM`,
      [library.archive],
    );
    const out = run(
      bin,
      "vars",
      "set main.o go",
      "force main.s 10",
      "force main.t abcdef",
    );
    for (const shown of [
      "MAIN.E : INT = GO (4)",
      "MAIN.O : INT = STOP (0)",
      "MAIN.A : DINT = 5",
      "MAIN.S : INT = 2",
      "MAIN.T : STRING = 'ab'",
      "main.o = GO (4)",
      "Invalid value for INT(0..9): 10",
      "main.t FORCED = 'abcd'",
    ]) {
      expect(out).toContain(shown);
    }
  });
});
