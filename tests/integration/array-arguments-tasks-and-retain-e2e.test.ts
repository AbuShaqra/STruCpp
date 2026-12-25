/**
 * E2E: values given to ARRAY[*] and STRUCT parameters, library blocks two
 * tasks run, the qualifiers of a file-level VAR_GLOBAL, forcing from a
 * source-level debugger, the retain table in flash, and the messages of a few
 * conversions.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import * as fs from "fs";
import * as path from "path";
import * as os from "os";
import { compile } from "../../src/index.js";
import { execFileSync } from "child_process";
import {
  hasGpp,
  createPCH,
  compileAndRunStandalone,
  runProgram,
  RUNTIME_INCLUDE_PATH,
} from "./test-helpers.js";

const describeIfGpp = hasGpp ? describe : describe.skip;

type Options = Parameters<typeof compile>[1];

const errorsOf = (source: string, options: Options = {}): string[] =>
  compile(source, options).errors.map((e) => e.message);
const warningsOf = (source: string, options: Options = {}): string[] =>
  compile(source, options).warnings.map((e) => e.message);

const ARRAY_PARAMETERS = `TYPE
  S1 : STRUCT m : INT; END_STRUCT;
  Open : ARRAY[*] OF INT;
END_TYPE
FUNCTION FV : INT
VAR_INPUT a : ARRAY[*] OF INT; END_VAR
FV := a[LOWER_BOUND(a, 1)];
END_FUNCTION
FUNCTION FN : INT
VAR_INPUT a : Open; END_VAR
FN := a[UPPER_BOUND(a, 1)];
END_FUNCTION
FUNCTION FF : INT
VAR_INPUT a : ARRAY[0..1] OF INT; END_VAR
FF := a[1];
END_FUNCTION
FUNCTION FIO : INT
VAR_IN_OUT a : ARRAY[*] OF INT; END_VAR
FIO := a[LOWER_BOUND(a, 1)];
END_FUNCTION
FUNCTION FC : INT
VAR_IN_OUT CONSTANT a : ARRAY[*] OF INT; END_VAR
FC := a[LOWER_BOUND(a, 1)];
END_FUNCTION
FUNCTION FCF : INT
VAR_IN_OUT CONSTANT a : ARRAY[0..1] OF INT; END_VAR
FCF := a[0];
END_FUNCTION
FUNCTION FST : INT
VAR_IN_OUT CONSTANT a : S1; END_VAR
FST := a.m;
END_FUNCTION
FUNCTION_BLOCK FB
METHOD PUBLIC M : INT
VAR_INPUT a : ARRAY[*] OF INT; END_VAR
M := a[LOWER_BOUND(a, 1)];
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main
VAR
  x : INT := 6; h : FB; fa : ARRAY[0..1] OF FB; s : S1 := (m := 9);
  ar : ARRAY[0..1] OF INT := [3, 4]; r : REF_TO INT; ra : REF_TO ARRAY[0..1] OF INT;
  o : ARRAY[0..9] OF INT;
END_VAR
`;

describe("a value that is no array given to an array parameter", () => {
  const refused: Array<[string, string]> = [
    [
      "FV(5)",
      "Cannot pass a value of type INT to input 'a', which takes an ARRAY",
    ],
    [
      "FV(a := x + 1)",
      "Cannot pass a value of type INT to input 'a', which takes an ARRAY",
    ],
    [
      "FV(-x)",
      "Cannot pass a value of type INT to input 'a', which takes an ARRAY",
    ],
    [
      "FV('abc')",
      "Cannot pass a value of type STRING to input 'a', which takes an ARRAY",
    ],
    [
      "FV(x.0)",
      "VAR_INPUT 'a' of type ARRAY[*] OF INT cannot be bound to a variable of type BOOL",
    ],
    ["FV(REF(x))", "Cannot pass an address to input 'a', which takes an ARRAY"],
    ["FV(NULL)", "Cannot pass NULL to input 'a', which takes an ARRAY"],
    [
      "FV(r^)",
      "VAR_INPUT 'a' of type ARRAY[*] OF INT cannot be bound to a variable of type INT",
    ],
    [
      "FN(5)",
      "Cannot pass a value of type INT to input 'a', which takes an ARRAY",
    ],
    ["FF(NULL)", "Cannot pass NULL to input 'a', which takes an ARRAY"],
    [
      "h.M(5)",
      "Cannot pass a value of type INT to input 'a', which takes an ARRAY",
    ],
    [
      "fa[0].M(a := x + 1)",
      "Cannot pass a value of type INT to input 'a', which takes an ARRAY",
    ],
    [
      "FIO(r^)",
      "VAR_IN_OUT 'a' of type ARRAY[*] OF INT cannot be bound to a variable of type INT",
    ],
    [
      "FIO(s)",
      "VAR_IN_OUT 'a' of type ARRAY[*] OF INT cannot be bound to a variable of type S1",
    ],
    [
      "FC(5)",
      "Cannot pass a value of type INT to VAR_IN_OUT 'a', which takes an ARRAY",
    ],
    [
      "FC(ABS(x))",
      "Cannot pass a value of type INT to VAR_IN_OUT 'a', which takes an ARRAY",
    ],
    [
      "FC(s)",
      "VAR_IN_OUT 'a' of type ARRAY[*] OF INT cannot be bound to a variable of type S1",
    ],
    [
      "FCF(x + 1)",
      "Cannot pass a value of type INT to VAR_IN_OUT 'a', which takes an ARRAY",
    ],
    [
      "FST(x)",
      "VAR_IN_OUT 'a' of type S1 cannot be bound to a variable of type INT",
    ],
    [
      "FST(ar)",
      "VAR_IN_OUT 'a' of type S1 cannot be bound to a variable of type ARRAY[0..1] OF INT",
    ],
  ];
  it.each(refused)("refuses %s", (call, message) => {
    expect(errorsOf(`${ARRAY_PARAMETERS}x := ${call};\nEND_PROGRAM\n`)).toEqual(
      [message],
    );
  });

  it("refuses a pointer given to an ARRAY[*] in-out", () => {
    const errors = errorsOf(`${ARRAY_PARAMETERS}x := FIO(r);\nEND_PROGRAM\n`);
    expect(errors).toHaveLength(1);
    expect(errors[0]).toContain(
      "cannot be bound to a variable of type REF_TO INT",
    );
  });
});

describeIfGpp("array arguments at run time", () => {
  let tempDir: string;
  let pchPath: string;
  beforeAll(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-arrayargs-"));
    pchPath = createPCH(tempDir);
  });
  afterAll(() => {
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  it("passes arrays, lists and arrays behind a pointer", () => {
    const result = compile(
      `${ARRAY_PARAMETERS}ra := REF(ar);
o[0] := FV(ar); o[1] := FV([7, 8]); o[2] := FV(ra^); o[3] := FN((ar));
o[4] := FIO(ra^); o[5] := FC([5, 6]); o[6] := FCF(ar); o[7] := FST(s);
o[8] := fa[0].M(ar); o[9] := FC(ra^);
END_PROGRAM
`,
      { headerFileName: "generated.hpp" },
    );
    expect(result.errors).toEqual([]);
    const out = compileAndRunStandalone({
      tempDir,
      pchPath,
      headerCode: result.headerCode,
      cppCode: result.cppCode,
      testName: "array_arguments",
      mainCode: `#include <iostream>
int main() {
  strucpp::Program_MAIN p;
  p.run();
  for (int i = 0; i < 10; ++i) std::cout << static_cast<int>(p.O[i]) << '|';
}
`,
    });
    expect(out.trim()).toBe("3|7|3|4|3|5|3|9|3|3|");
  });
});

const taskSource = (first: string, second: string): string => `TYPE
  SB : STRUCT b : TON; END_STRUCT;
  MyT : TON;
END_TYPE
FUNCTION_BLOCK Own
VAR k : TON; END_VAR
k(IN := TRUE, PT := T#1s);
END_FUNCTION_BLOCK
FUNCTION_BLOCK Der EXTENDS TON
END_FUNCTION_BLOCK
VAR_GLOBAL
  t : TON; u : TON; ta : ARRAY[0..2] OF TON; s : SB; m : MyT; o : Own; d : Der;
END_VAR
PROGRAM P1
VAR b : BOOL; l : TON; END_VAR
${first}
END_PROGRAM
PROGRAM P2
VAR b : BOOL; l : TON; END_VAR
${second}
END_PROGRAM
CONFIGURATION C
RESOURCE R ON PLC
TASK t1(INTERVAL := T#10ms, PRIORITY := 1);
TASK t2(INTERVAL := T#20ms, PRIORITY := 2);
PROGRAM p1 WITH t1 : P1;
PROGRAM p2 WITH t2 : P2;
END_RESOURCE
END_CONFIGURATION
`;

describe("a library block two tasks run in a threaded build", () => {
  const libraries = [
    JSON.parse(
      fs.readFileSync(
        path.resolve(__dirname, "../../libs/iec-standard-fb.stlib"),
        "utf-8",
      ),
    ) as NonNullable<NonNullable<Options>["libraries"]>[number],
  ];
  const races = (first: string, second: string, threaded = true): string[] => {
    const result = compile(taskSource(first, second), { libraries, threaded });
    expect(result.errors).toEqual([]);
    return result.warnings
      .map((w) => w.message)
      .filter((m) => m.includes("STRUCPP_THREADED"));
  };
  const instance = (name: string): string =>
    `The tasks 't1' and 't2' both run the function block instance '${name}': in a build with STRUCPP_THREADED no lock serializes them; run it in one task`;
  const held = (name: string): string =>
    `The tasks 't1' and 't2' both run a function block instance held in '${name}': in a build with STRUCPP_THREADED no lock serializes them; run it in one task`;

  it.each([
    ["an instance", "t(IN := TRUE, PT := T#1s);", "t();", instance("t")],
    ["one of an alias type", "m();", "m();", instance("m")],
    ["one a block extends", "d();", "d();", instance("d")],
    ["one a block holds", "o();", "o();", instance("o")],
    ["an ARRAY element", "ta[1]();", "ta[1]();", held("ta")],
    ["a STRUCT member", "s.b();", "s.b();", held("s")],
  ])("warns about %s", (_what, first, second, message) => {
    expect(races(first, second)).toEqual([message]);
    expect(races(first, second, false)).toEqual([]);
  });

  it.each([
    ["two instances", "t();", "u();"],
    ["two ARRAY elements", "ta[0]();", "ta[1]();"],
    ["local instances", "l();", "l();"],
    ["one task only reading an output", "t();", "b := t.Q;"],
  ])("does not warn about %s", (_what, first, second) => {
    expect(races(first, second)).toEqual([]);
  });
});

describe("the qualifiers of a file-level VAR_GLOBAL", () => {
  const listWith = (qualifiers: string): string =>
    `VAR_GLOBAL ${qualifiers} g : INT := 1; END_VAR\nPROGRAM Main END_PROGRAM\n`;
  it.each([
    ["NON_RETAIN PERSISTENT", "PERSISTENT and NON_RETAIN"],
    ["RETAIN NON_RETAIN", "RETAIN and NON_RETAIN"],
    ["CONSTANT RETAIN", "RETAIN and CONSTANT"],
    ["CONSTANT NON_RETAIN", "CONSTANT and NON_RETAIN"],
  ])("refuses %s", (qualifiers, both) => {
    expect(errorsOf(listWith(qualifiers))).toEqual([
      `Variable cannot be both ${both}`,
    ]);
  });
  it.each([
    "",
    "CONSTANT",
    "RETAIN",
    "NON_RETAIN",
    "PERSISTENT",
    "RETAIN PERSISTENT",
  ])("accepts '%s'", (qualifiers) => {
    const result = compile(listWith(qualifiers));
    expect(result.errors).toEqual([]);
    expect(result.warnings).toEqual([]);
  });
  it("warns once of a constant without a value", () => {
    expect(
      warningsOf(
        "VAR_GLOBAL CONSTANT k : INT; END_VAR\nPROGRAM Main END_PROGRAM\n",
      ),
    ).toEqual([
      "CONSTANT variable 'k' has no initializer; it gets the default value of its type",
    ]);
  });
});

describe("TO_<date or time> of an address", () => {
  const program = (
    statement: string,
  ): string => `TYPE Ptr : POINTER TO TIME; END_TYPE
PROGRAM Main
VAR
  t : TIME; q : POINTER TO TIME; q2 : Ptr; r : REF_TO TIME; l : LTIME; d : DATE;
  tod1 : TOD; dt1 : DT; ld : LDATE; lt : LTOD; ldt1 : LDT; lw : LWORD; u : ULINT;
END_VAR
${statement}
END_PROGRAM
`;
  it.each([
    ["l := TO_LTIME(q);", "TO_LTIME", "POINTER TO TIME"],
    ["l := TO_LTIME(q2);", "TO_LTIME", "POINTER TO TIME"],
    ["l := TO_LTIME(r);", "TO_LTIME", "REF_TO TIME"],
    ["t := TO_TIME(q);", "TO_TIME", "POINTER TO TIME"],
    ["d := TO_DATE(q);", "TO_DATE", "POINTER TO TIME"],
    ["tod1 := TO_TOD(q);", "TO_TOD", "POINTER TO TIME"],
    ["dt1 := TO_DT(q);", "TO_DT", "POINTER TO TIME"],
    ["ld := TO_LDATE(q);", "TO_LDATE", "POINTER TO TIME"],
    ["lt := TO_LTOD(q);", "TO_LTOD", "POINTER TO TIME"],
    ["ldt1 := TO_LDT(q);", "TO_LDT", "POINTER TO TIME"],
  ])("refuses %s", (statement, name, type) => {
    expect(errorsOf(program(statement))).toEqual([
      `'${name}' cannot convert an address, got ${type}: write '^' after the pointer to convert what it points to`,
    ]);
  });
  it.each([
    "l := TO_LTIME(q^);",
    "l := TO_LTIME(r^);",
    "l := TO_LTIME(t);",
    "lw := TO_LWORD(q);",
    "u := TO_ULINT(q);",
  ])("accepts %s", (statement) => {
    const result = compile(program(statement));
    expect(result.errors).toEqual([]);
    expect(result.warnings).toEqual([]);
  });
});

describe("a constant of a CONFIGURATION in a TYPE", () => {
  const program = (
    types: string,
    body: string,
    locals = "",
  ): string => `${types}
PROGRAM Main
VAR i : INT; n : DINT; ${locals} END_VAR
${body}
END_PROGRAM
CONFIGURATION C
VAR_GLOBAL CONSTANT W : DINT := 3; END_VAR
RESOURCE R ON PLC
TASK t(INTERVAL := T#10ms, PRIORITY := 1);
PROGRAM p WITH t : Main;
END_RESOURCE
END_CONFIGURATION
`;
  const inType =
    "'W' is a constant of CONFIGURATION 'C', which a TYPE or file-level VAR_GLOBAL cannot name";
  const all = (source: string): string[] => [
    ...errorsOf(source),
    ...warningsOf(source),
  ];

  it("gives one message for an enumeration used as a number", () => {
    expect(
      all(
        program(
          "TYPE E : (A := W, B); END_TYPE",
          "i := e1; i := E.B; i := A; e1 := n;",
          "e1 : E;",
        ),
      ),
    ).toEqual([
      `The value of 'A' in enumeration 'E' must be a constant expression: ${inType}`,
    ]);
  });

  it("names no base type for any refused value", () => {
    expect(
      all(
        program(
          "TYPE E : (A := 3000000000, B); END_TYPE",
          "i := e1;",
          "e1 : E;",
        ),
      ),
    ).toEqual([
      "The value 3000000000 of 'A' in enumeration 'E' is outside DINT",
    ]);
  });

  it("keeps the warning for an enumeration whose values are known", () => {
    expect(
      all(program("TYPE E : (A := 70000, B); END_TYPE", "i := e1;", "e1 : E;")),
    ).toEqual(["Implicit narrowing conversion from E (DINT) to INT"]);
  });

  it("says the same of the bounds of an ARRAY and a subrange", () => {
    expect(all(program("TYPE T : ARRAY[0..W] OF INT; END_TYPE", ""))).toEqual([
      `The bounds of an ARRAY must be integer constants: ${inType}`,
    ]);
    expect(all(program("TYPE T : INT(0..W); END_TYPE", ""))).toEqual([
      `The bounds of a subrange must be integer constants: ${inType}`,
    ]);
  });

  it("asks for a VAR_EXTERNAL CONSTANT in a POU, which works", () => {
    expect(all(program("", "", "a : ARRAY[0..W] OF INT;"))).toEqual([
      "The bounds of an ARRAY must be integer constants: 'W' is a constant of CONFIGURATION 'C', which a POU names only through VAR_EXTERNAL CONSTANT",
    ]);
    expect(
      all(
        program(
          "",
          "a[W] := 1;",
          "END_VAR VAR_EXTERNAL CONSTANT W : DINT; END_VAR VAR a : ARRAY[0..W] OF INT;",
        ),
      ),
    ).toEqual([]);
  });

  it("says nothing of the CONFIGURATION for a variable of the POU", () => {
    expect(
      errorsOf(program("", "", "W : INT; a : ARRAY[0..W] OF INT;")),
    ).toEqual([
      "The bounds of an ARRAY must be integer constants: 'W' is not a constant",
    ]);
  });
});

describe("a selection wider than its target", () => {
  const program = (statement: string): string => `PROGRAM Main
VAR
  x : DINT; l : LINT; i : INT; b : BOOL; r : REAL; lr : LREAL; s : SINT;
  w : WORD; dw : DWORD;
END_VAR
${statement}
END_PROGRAM
`;
  it.each([
    ["x := x + l;", "LINT", "DINT"],
    ["x := MAX(x, l);", "LINT", "DINT"],
    ["x := MAX(l, x);", "LINT", "DINT"],
    ["x := MIN(x, l);", "LINT", "DINT"],
    ["x := LIMIT(x, l, x);", "LINT", "DINT"],
    ["x := SEL(b, x, l);", "LINT", "DINT"],
    ["x := MUX(i, x, l);", "LINT", "DINT"],
    ["x := ADD(x, l);", "LINT", "DINT"],
    ["x := (1 + MAX(x, l));", "LINT", "DINT"],
    ["w := SEL(b, w, dw);", "DWORD", "WORD"],
    ["r := MAX(r, lr);", "LREAL", "REAL"],
    ["r := SEL(b, r, lr);", "LREAL", "REAL"],
    ["r := LIMIT(r, lr, r);", "LREAL", "REAL"],
  ])("is an error under strict: %s", (statement, from, to) => {
    expect(errorsOf(program(statement), { strict: true })).toEqual([
      `Implicit conversion from ${from} to ${to} is not allowed; use ${from}_TO_${to}`,
    ]);
    expect(errorsOf(program(statement))).toEqual([]);
    expect(warningsOf(program(statement))).toEqual([
      `Implicit narrowing conversion from ${from} to ${to}`,
    ]);
  });
  it.each([
    "l := MAX(x, l);",
    "s := MAX(s, s + 1);",
    "i := MAX(i, s + 1);",
    "i := LIMIT(0, i, 100);",
    "x := MUX(i, s, i, x);",
    "lr := MAX(r, lr);",
    "r := MAX(r, 1.5);",
    "r := MAX(r, i);",
  ])("accepts %s", (statement) => {
    const result = compile(program(statement), { strict: true });
    expect(result.errors).toEqual([]);
    expect(result.warnings).toEqual([]);
  });
});

/** Builds `files` (name to text) with g++ in a new folder of `root` and gives the program's output. */
function buildAndRun(
  root: string,
  files: Readonly<Record<string, string>>,
  flags: readonly string[],
): string {
  const dir = fs.mkdtempSync(path.join(root, "run-"));
  for (const [name, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
    fs.writeFileSync(path.join(dir, name), text);
  }
  const bin = path.join(dir, "prog");
  execFileSync("g++", [
    ...flags,
    `-I${RUNTIME_INCLUDE_PATH}`,
    `-I${dir}`,
    ...Object.keys(files)
      .filter((name) => name.endsWith(".cpp"))
      .map((name) => path.join(dir, name)),
    "-o",
    bin,
    "-lpthread",
  ]);
  return runProgram(bin).trim();
}

describeIfGpp("forcing and the retain table", () => {
  let tempDir: string;
  beforeAll(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-force-retain-"));
  });
  afterAll(() => fs.rmSync(tempDir, { recursive: true, force: true }));

  const FORCED = `FUNCTION_BLOCK FB
VAR_STAT st : INT; END_VAR
VAR_OUTPUT seen : INT; END_VAR
seen := st;
st := st + 1;
END_FUNCTION_BLOCK
VAR_GLOBAL g : INT; s : STRING(20); END_VAR
PROGRAM Main
VAR_EXTERNAL c : INT; END_VAR
VAR f : FB; seen, seenC, own : INT; END_VAR
seen := g; seenC := c;
g := g + 1; c := c + 1; own := own + 1; s := 'program';
f();
END_PROGRAM
PROGRAM Other
VAR own : INT; END_VAR
own := own + 1;
END_PROGRAM
CONFIGURATION C0
VAR_GLOBAL c : INT; END_VAR
RESOURCE R ON PLC
TASK t0(INTERVAL := T#20ms, PRIORITY := 0);
TASK t1(INTERVAL := T#20ms, PRIORITY := 1);
PROGRAM I WITH t0 : Main;
PROGRAM J WITH t1 : Other;
END_RESOURCE
END_CONFIGURATION
`;

  it.each([true, false])(
    "holds a global and a VAR_STAT a debugger forces (threaded: %s)",
    (threaded) => {
      const result = compile(FORCED, {
        headerFileName: "generated.hpp",
        features: ["var_stat"],
        threaded,
      });
      expect(result.errors).toEqual([]);
      const leaves = result.debugMap!.leaves;
      const at = (end: string): string => {
        const leaf = leaves.find((l) => l.path.toUpperCase().endsWith(end));
        expect(leaf, end).toBeDefined();
        return `debug::read_entry(${leaf!.arrayIdx}, ${leaf!.elemIdx}).ptr`;
      };
      const out = buildAndRun(
        tempDir,
        {
          "generated.hpp": result.headerCode,
          "generated.cpp": result.cppCode,
          "generated_debug.cpp": result.debugTableCpp!,
          "main.cpp": `#include "generated.hpp"
#include "debug_dispatch.hpp"
#include <cstdio>
#include <cstring>
strucpp::Configuration_C0 g_config;
using namespace strucpp;
static int value(const void* p) { int16_t v; std::memcpy(&v, p, 2); return v; }
static int capture(void* p, int16_t v) { std::memcpy(p, &v, 2); return strucpp_force_capture(p, 2); }
int main() {
  void* g = ${at("G")}; void* c = ${at("C")}; void* st = ${at("ST")};
  void* own = ${at("I.OWN")}; void* other = ${at("J.OWN")}; char* s = (char*)${at("S")};
  std::strcpy(s, "forced");
  std::printf("%d%d%d%d%d%d|", capture(g, 100), capture(c, 200), capture(st, 300), capture(own, 400), capture(other, 500), strucpp_force_capture(s, 21));
  for (int i = 0; i < 2; ++i) {
    g_config.I.run();
    std::printf("%d %d %d %d %s|", value(g), value(c), value(st), value(own), s);
  }
  std::printf("%d %d %d|", (int)g_config.I.SEEN, (int)g_config.I.SEENC, (int)g_config.I.F.SEEN);
  g_config.J.run();
  std::memset(other, 0, 2);
  g_config.I.run();
  std::printf("%d|", value(other));
  g_config.J.run();
  std::printf("%d|", value(other));
  std::printf("%d%d|", strucpp_unforce(g), strucpp_unforce(st));
  g_config.I.run();
  std::printf("%d %d", value(g), value(st));
}
`,
        },
        ["-std=c++17", ...(threaded ? ["-DSTRUCPP_THREADED"] : [])],
      );
      expect(out).toBe(
        "000000|100 200 300 400 forced|100 200 300 400 forced|100 200 300|" +
          // Only a threaded build tells the instances apart
          `${threaded ? 0 : 500}|500|00|101 301`,
      );
    },
  );

  it("keeps the lock of a CONFIGURATION global forced before", () => {
    const out = buildAndRun(
      tempDir,
      {
        "main.cpp": `#include "iec_force.hpp"
#include <cstdio>
using namespace strucpp;
int main() {
  std::recursive_mutex m;
  int16_t v = 0, seven = 7;
  force::set(&v, &seven, 2, force::FLAG_GLOBAL, nullptr, &m);
  v = 8;
  int status = strucpp_force_capture(&v, 2);
  const auto& slot = force::detail::table().scalars[0];
  v = 0;
  force::apply_owned(nullptr, 0);
  std::printf("%d %d %d %d", status, (int)v, slot.lock == &m, (int)slot.flags);
}
`,
      },
      ["-std=c++14", "-DSTRUCPP_THREADED"],
    );
    expect(out).toBe("0 8 1 1");
  });

  // Flash holds each byte inverted, so that a read past the macros shows
  const FLASH = `#pragma once
#include <cstdint>
#include <cstring>
inline uint8_t pgm_read_byte(const void* p) { return static_cast<uint8_t>(~*static_cast<const uint8_t*>(p)); }
inline uint16_t pgm_read_word(const void* p) { uint16_t v; std::memcpy(&v, p, 2); return static_cast<uint16_t>(~v); }
inline const uint8_t*& flash_base() { static const uint8_t* b; return b; }
inline uint32_t far_of(const void* p) { flash_base() = static_cast<const uint8_t*>(p) - 0x12000; return 0x12000; }
#define pgm_get_far_address(x) far_of(&(x))
#ifdef RAMPZ
inline uint8_t pgm_read_byte_far(uint32_t a) { return pgm_read_byte(flash_base() + a); }
inline uint16_t pgm_read_word_far(uint32_t a) { return pgm_read_word(flash_base() + a); }
#endif
`;

  it.each([
    ["near", []],
    ["far", ["-DRAMPZ=1"]],
  ])("reads the retain table from flash on an AVR, %s", (_name, flags) => {
    const out = buildAndRun(
      tempDir,
      {
        "avr/pgmspace.h": FLASH,
        "main.cpp": `#include "iec_retain.hpp"
#include <cstdio>
using namespace strucpp;
static uint8_t values[2][300];
namespace strucpp { namespace debug {
#define IN_FLASH(a, e) { static_cast<uint8_t>(~a), static_cast<uint16_t>(~e) }
extern const RetainVar retain_vars[] = { IN_FLASH(0, 5), IN_FLASH(1, 258), IN_FLASH(1, 0) };
extern const uint32_t retain_var_count = 3;
extern const uint32_t retain_layout_hash = 0x1234;
RetainString debug_retain_string(uint32_t) noexcept { return RetainString{nullptr, 0, 0}; }
} }
static uint16_t size_of(uint8_t arr, uint16_t elem) { return arr < 2 && elem < 300 ? 1 : 0; }
static uint16_t read_leaf(uint8_t arr, uint16_t elem, uint8_t* d) { *d = values[arr][elem]; return 1; }
static uint8_t write_leaf(uint8_t arr, uint16_t elem, const uint8_t* b, uint16_t) { values[arr][elem] = *b; return 0; }
int main() {
  values[0][5] = 11; values[1][258] = 22; values[1][0] = 33;
  uint8_t blob[64];
  const size_t n = retain::pack(blob, sizeof blob, read_leaf, size_of);
  std::printf("%d %d|", (int)n, (int)retain::blob_size(size_of));
  std::memset(values, 0, sizeof values);
  const int r = (int)retain::unpack(blob, n, write_leaf, size_of);
  std::printf("%d %d %d %d", r, values[0][5], values[1][258], values[1][0]);
}
`,
      },
      ["-std=c++14", "-D__AVR__", "-Wno-attributes", ...flags],
    );
    expect(out).toBe("19 19|0 11 22 33");
  });
});
