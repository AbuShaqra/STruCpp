// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * E2E: what the binary of `--build` reads, writes, shows and schedules.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { execSync } from "child_process";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile } from "../../src/index.js";
import { generateReplMain } from "../../src/backend/repl-main-gen.js";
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

describe.skipIf(!(hasGpp && hasCc))("the binary of --build", () => {
  let tempDir: string;
  let pchPath: string;
  let isoclineObj: string;

  beforeAll(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-repl-build-"));
    pchPath = createPCH(tempDir);
    isoclineObj = precompileIsocline(tempDir);
  });
  afterAll(() => fs.rmSync(tempDir, { recursive: true, force: true }));

  /** Builds the sources as the CLI does; the first is the one `code` shows. */
  const build = (name: string, source: string, ...more: string[]): string => {
    const result = compile(source, {
      headerFileName: "generated.hpp",
      fileName: "a.st",
      additionalSources: more.map((text, i) => ({
        source: text,
        fileName: `b${i}.st`,
      })),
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
        stSource: source,
        cppCode: result.cppCode,
        headerCode: result.headerCode,
        lineMap: result.lineMap,
        headerLineMap: result.headerLineMap,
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

  it("does not write a pointer or a reference, and shows no part of it", () => {
    const bin = build(
      "pointers",
      `PROGRAM Main
VAR pp : POINTER TO STRING := ADR(st); st : STRING := 'abc'; x : INT;
  p : POINTER TO INT := ADR(x); r : REFERENCE TO INT REF= x; q : REF_TO INT := REF(x); END_VAR
IF pp <> 0 THEN x := LEN(pp^); END_IF;
END_PROGRAM`,
    );
    const out = run(
      bin,
      "set main.pp zz",
      "set main.p 5",
      "set main.r 5",
      "force main.q 5",
      "run",
      "get main.x",
      "vars",
    );
    for (const v of ["pp", "p", "r", "q"]) {
      expect(out).toContain(`main.${v} cannot be written`);
      expect(out).toContain(`MAIN.${v.toUpperCase()} : OTHER = <?>`);
    }
    expect(out).toContain("main.x : INT = 3");
  });

  it("shows the constants of a PROGRAM and refuses to write them", () => {
    const bin = build(
      "constants",
      `FUNCTION_BLOCK F VAR n : INT; END_VAR n := 1; END_FUNCTION_BLOCK
PROGRAM Main
VAR CONSTANT k : INT := 4; s : STRING(7) := 'hey'; a : ARRAY[0..1] OF INT := [1, 2]; f : F; END_VAR
VAR x : INT; END_VAR
x := x + k + a[1];
END_PROGRAM
CONFIGURATION C RESOURCE R ON PLC TASK t(INTERVAL := T#20ms, PRIORITY := 1);
PROGRAM i WITH t : Main; END_RESOURCE END_CONFIGURATION`,
    );
    const out = run(
      bin,
      "set i.k 9",
      "force i.k 9",
      "set i.s abc",
      "set i.a 1",
      "run",
      "vars",
    );
    expect(out.match(/i\.k cannot be written: it is a constant/g)).toHaveLength(
      2,
    );
    expect(out).toContain("i.s cannot be written: it is a constant");
    expect(out).toContain("i.a cannot be written: it is a constant");
    expect(out).toMatch(/\.K : INT = 4\s/);
    expect(out).toContain(".S : STRING = 'hey'");
    expect(out).toMatch(/\.X : INT = 6\s/);
  });

  it("cuts a text at the declared length of the STRING", () => {
    const bin = build(
      "strings",
      `PROGRAM Main
VAR s : STRING(5) := 'abc'; n : INT := 77; m : INT := 88; l : STRING(300); d : STRING; k : LINT; END_VAR
k := LEN(l);
END_PROGRAM`,
    );
    const long = "0123456789".repeat(31);
    const out = run(
      bin,
      "set main.s 0123456789",
      `set main.l ${long}`,
      `set main.d ${long}`,
      "run",
      "vars",
      "set main.s 'äö'",
    );
    expect(out).toContain("MAIN.S : STRING = '01234'");
    expect(out).toMatch(/MAIN\.N : INT = 77\s/);
    expect(out).toMatch(/MAIN\.M : INT = 88\s/);
    expect(out).toContain(`MAIN.L : STRING = '${long.slice(0, 300)}'`);
    expect(out).toContain(`MAIN.D : STRING = '${long.slice(0, 254)}'`);
    expect(out).toMatch(/MAIN\.K : LINT = 300\s/);
    expect(out).toContain("main.s = 'äö'");
  });

  it("reads a number whole and refuses one its type does not hold", () => {
    const bin = build(
      "numbers",
      `PROGRAM Main
VAR b : BYTE; w : WORD; lw : LWORD; s : SINT; i : INT; d : DINT; l : LINT; us : USINT; ud : UDINT; ul : ULINT;
  r : REAL; lr : LREAL; t : TIME; lt : LTIME; o : BOOL; END_VAR
END_PROGRAM`,
    );
    const taken: Array<[string, string, string]> = [
      ["b", "16#FF", "16#FF"],
      ["b", "2#101", "16#05"],
      ["b", "8#17", "16#0F"],
      ["b", "010", "16#0A"],
      ["b", "0x2A", "16#2A"],
      ["w", "16#AB_CD", "16#ABCD"],
      ["lw", "16#FFFFFFFFFFFFFFFF", "16#FFFFFFFFFFFFFFFF"],
      ["s", "-128", "-128"],
      ["i", "-32768", "-32768"],
      ["i", "+32_767", "32767"],
      ["i", "16#10", "16"],
      ["d", "-2147483648", "-2147483648"],
      ["l", "-9223372036854775808", "-9223372036854775808"],
      ["l", "9223372036854775807", "9223372036854775807"],
      ["ud", "4294967295", "4294967295"],
      ["ul", "18446744073709551615", "18446744073709551615"],
      ["r", "-1.5e3", "-1500"],
      ["lr", "3", "3"],
      ["t", "1500", "T#1s500ms"],
      ["lt", "1500", "T#1us500ns"],
      ["o", "TRUE", "TRUE"],
    ];
    const refused: Array<[string, string]> = [
      ["b", "256"],
      ["b", "-1"],
      ["b", "16#"],
      ["b", "2#102"],
      ["b", "16#-1"],
      ["w", "16#1_0000"],
      ["w", "16#_1"],
      ["w", "1_"],
      ["lw", "16#1FFFFFFFFFFFFFFFF"],
      ["s", "300"],
      ["s", "-129"],
      ["i", "70000"],
      ["i", "40000"],
      ["i", "12abc"],
      ["i", "3.7"],
      ["i", "-"],
      ["d", "5000000000"],
      ["l", "9223372036854775808"],
      ["l", "-9223372036854775809"],
      ["us", "256"],
      ["us", "-1"],
      ["ud", "4294967296"],
      ["ul", "18446744073709551616"],
      ["r", "1.5abc"],
      ["r", "1e39"],
      ["lr", "1e400"],
      ["t", "4294967296"],
      ["t", "-5"],
      ["lt", "5ms"],
      ["o", "2"],
    ];
    const out = run(
      bin,
      ...taken.map(([v, text]) => `set main.${v} ${text}`),
      ...refused.map(([v, text]) => `set main.${v} ${text}`),
      ...taken.flatMap(([v, text]) => [
        `force main.${v} ${text}`,
        `unforce main.${v}`,
      ]),
      ...refused.map(([v, text]) => `force main.${v} ${text}`),
      "force main.i 7",
      "set main.i 70001",
      "set main.i 8",
      "get main.i",
    ).split("\n");
    const count = (line: string): number =>
      out.filter((l) => l.trim() === line).length;
    for (const [v, text, value] of taken) {
      expect([v, text, count(`main.${v} = ${value}`)]).toEqual([v, text, 1]);
      expect([v, text, count(`main.${v} FORCED = ${value}`)]).toEqual([
        v,
        text,
        1,
      ]);
    }
    for (const [, text] of refused) {
      expect([
        text,
        out.filter(
          (l) => /^Invalid value for \w+: /.test(l) && l.endsWith(`: ${text}`),
        ).length,
      ]).toEqual([text, 2 * refused.filter((r) => r[1] === text).length]);
    }
    expect(count("Invalid value for INT: 70001")).toBe(1);
    expect(count("main.i : INT = 7 [FORCED]")).toBe(1);
  });

  it("shows brackets and backslashes in a value and in the code as they are", () => {
    const bin = build(
      "brackets",
      `PROGRAM Main
VAR u : STRING := '[b]x[/] [red]\\\\[y]'; a : ARRAY[0..1] OF INT; b : INT; END_VAR
b := a[1] + 1;
END_PROGRAM`,
    );
    const text = "'[b]x[/] [red]\\\\[y]'";
    const out = run(
      bin,
      "get main.u",
      "vars",
      "watch main.u",
      "watch list",
      "dashboard",
      "set main.u [i]z",
      "code 3 3",
      "[b]nope",
      "get main.[b]q",
    );
    expect(out).toContain(`main.u : STRING = ${text}`);
    expect(
      out.split(`MAIN.U : STRING = ${text}`).length - 1,
    ).toBeGreaterThanOrEqual(3);
    expect(out).toContain("main.u = '[i]z'");
    expect(out.split("b := a[1] + 1;").length - 1).toBe(2);
    expect(out).toContain("Unknown command: [b]nope");
    expect(out).toContain("Unknown variable: [b]q in main");
  });

  it("runs no cycle for a count that is none", () => {
    const bin = build(
      "counts",
      `PROGRAM Main
VAR n : INT; END_VAR
n := n + 1;
END_PROGRAM`,
    );
    const bad = ["0", "-3", "abc", "2x", "1.5", "2 3", "99999999999"];
    const out = run(
      bin,
      ...bad.map((n) => `run ${n}`),
      "get main.n",
      "run",
      "run 2",
      "step",
      "get main.n",
      "code abc",
      "code 3  3",
    );
    expect(out.split("Usage: run [N], where N is 1 or more").length - 1).toBe(
      bad.length,
    );
    expect(out).toMatch(/main\.n : INT = 0\s/);
    expect(out).toMatch(/main\.n : INT = 4\s/);
    expect(out).toContain("Usage: code [line] [end]");
    expect(out.split("n := n + 1;").length - 1).toBe(1);
  });

  it("does not start a TASK with an INTERVAL of zero, nor counts it in the tick", () => {
    const source = `PROGRAM P VAR n : INT; END_VAR n := n + 1; END_PROGRAM
CONFIGURATION C RESOURCE R ON PLC
TASK z(INTERVAL := T#0s, PRIORITY := 1);
TASK s(INTERVAL := T#50ms, PRIORITY := 1);
PROGRAM a WITH z : P; PROGRAM b WITH s : P; PROGRAM c : P;
END_RESOURCE END_CONFIGURATION`;
    expect(
      compile(source).warnings.filter((w) =>
        /INTERVAL of zero/.test(w.message),
      ),
    ).toMatchObject([{ line: 3 }]);
    const out = run(build("zero", source), "run 3", "vars");
    expect(out).toMatch(/A\.N : INT = 0\s/);
    expect(out).toMatch(/B\.N : INT = 3\s/);
    expect(out).toMatch(/C\.N : INT = 3\s/);
    expect(out).toContain("Cycle: 50ms");
  });

  it("runs the tasks that are due together by their PRIORITY", () => {
    const bin = build(
      "priority",
      `PROGRAM P1 g := g * 10 + 1; END_PROGRAM
PROGRAM P2 g := g * 10 + 2; END_PROGRAM
PROGRAM P3 g := g * 10 + 3; END_PROGRAM
PROGRAM P4 VAR n : DINT; END_VAR g := g * 10 + 4; n := g; END_PROGRAM
VAR_GLOBAL g : DINT; END_VAR
CONFIGURATION C RESOURCE R ON PLC
TASK slow(INTERVAL := T#10ms, PRIORITY := 5); TASK fast(INTERVAL := T#20ms, PRIORITY := 1);
TASK mid(INTERVAL := T#10ms, PRIORITY := 3); TASK last(INTERVAL := T#10ms, PRIORITY := 5);
PROGRAM a WITH slow : P1; PROGRAM b WITH fast : P2; PROGRAM c WITH mid : P3; PROGRAM d WITH last : P4;
END_RESOURCE END_CONFIGURATION`,
    );
    const out = run(bin, "run 1", "get d.n", "run 1", "get d.n");
    expect(out).toMatch(/d\.n : DINT = 2314\s/);
    expect(out).toMatch(/d\.n : DINT = 2314314\s/);
  });

  it("shows beside the first source only the C++ of its own lines", () => {
    const bin = build(
      "sources",
      `FUNCTION_BLOCK FA
VAR q : INT; END_VAR
q := q + 1111;
END_FUNCTION_BLOCK
PROGRAM Main
VAR x : INT; f : FA; END_VAR
IF x > 3 THEN
  x := 2222;
ELSE
  f();
END_IF;
END_PROGRAM`,
      `FUNCTION_BLOCK FB2
VAR w : INT; END_VAR
w := w + 3333;
END_FUNCTION_BLOCK
PROGRAM Second
VAR z : INT; g : FB2; END_VAR
FOR z := 1 TO 4444 DO
  g();
END_FOR;
z := 5555;
z := 6666;
z := 7777;
END_PROGRAM`,
    );
    const out = run(bin, "code");
    for (const own of [
      "class FA",
      "class Program_MAIN",
      "IEC_INT Q",
      "1111}",
      "X = 2222",
      "F();",
    ]) {
      expect([own, out.includes(own)]).toEqual([own, true]);
    }
    expect(out).not.toMatch(/FB2|Program_SECOND|3333|4444|5555|6666|7777/);
  });
});
