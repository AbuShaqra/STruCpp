// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * E2E: constants that come from outside the sources (`-D`, a library's
 * constants), a library's globals and types beside the program's own, and
 * pointers given to standard functions that take a value. Built and run.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { TWINCAT_WITHOUT_LIBRARIES } from "../support/twincat-profile.js";
import { nodeDialectIO } from "../../src/node/dialect-io.js";
import { compile, compileStlib } from "../../src/index.js";
import type { StlibArchive } from "../../src/library/library-manifest.js";
import type { CompileOptions } from "../../src/types.js";
import { compileAndRunStandalone, createPCH, hasGpp } from "./test-helpers.js";

type Options = Partial<CompileOptions>;

const IEC3: Options = { dialect: "iec-3" };
const TWINCAT: Options = {
  dialectFiles: [path.resolve("dialects/twincat3.json")],
  dialectIO: nodeDialectIO,
};

const messages = (
  source: string,
  options: Options = {},
): { errors: string[]; warnings: string[] } => {
  const r = compile(source, options);
  return {
    errors: r.errors.map((e) => e.message),
    warnings: r.warnings.map((w) => w.message),
  };
};
const CLEAN = { errors: [], warnings: [] };

const library = (source: string, options: Options = {}): StlibArchive => {
  const r = compileStlib([{ source, fileName: "outer.st" }], {
    name: "outer",
    version: "1.0.0",
    namespace: "outer",
    ...options,
  });
  expect(r.errors).toEqual([]);
  return JSON.parse(JSON.stringify(r.archive)) as StlibArchive;
};

let tempDir = "";
let pchPath = "";
let count = 0;

beforeAll(() => {
  if (!hasGpp) return;
  tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-outside-"));
  pchPath = createPCH(tempDir);
}, 120_000);

afterAll(() => {
  if (tempDir) fs.rmSync(tempDir, { recursive: true, force: true });
});

/** The variables `names` of PROGRAM Main after one scan. */
const run = (
  source: string,
  names: string[],
  options: Options = {},
): string => {
  const r = compile(source, options);
  expect(r.errors).toEqual([]);
  const shown = names.map((n) => `<< " " << +p.${n}.get()`).join(" ");
  return compileAndRunStandalone({
    tempDir,
    pchPath,
    headerCode: r.headerCode,
    cppCode: r.cppCode,
    testName: `outside${count++}`,
    mainCode: `#include <iostream>
int main() {
  static strucpp::Program_MAIN p;
  p.run();
  std::cout ${shown};
}`,
  });
};

describe("an enumeration whose values name constants", () => {
  const ENUMS = `VAR_GLOBAL CONSTANT W : INT := 5; NG : INT := -3; BG : DINT := 100000; END_VAR
TYPE E : (A := W, B := 0); F : (C := NG, D); G : (H := BG, I); END_TYPE
PROGRAM Main VAR e1 : E := E#A; f1 : F := F#D; g1 : G := G#I; i, j : INT; k : DINT; END_VAR
`;

  it.skipIf(!hasGpp)("is stored as INT when the values fit", () => {
    const source = `${ENUMS}i := e1; j := f1; k := g1; END_PROGRAM`;
    expect(messages(source)).toEqual(CLEAN);
    expect(messages(source, TWINCAT)).toEqual(CLEAN);
    expect(run(source, ["I", "J", "K"])).toBe("5 -2 100001");
  });

  it("is a DINT when one does not", () => {
    expect(
      messages(`${ENUMS}i := g1; END_PROGRAM`, TWINCAT).errors,
    ).toHaveLength(1);
  });
});

describe("a pointer given to a standard function that takes a value", () => {
  const main = (type: string, statement: string, kind = "POINTER TO"): string =>
    `PROGRAM Main VAR x : ${type}; q : ${kind} ${type}; lt : LTIME; ld : LDATE; r : REAL; i : DINT; t : TIME; END_VAR
q := ${kind === "REF_TO" ? "REF" : "ADR"}(x); ${statement} END_PROGRAM`;

  it.each([
    ["TIME", "lt := TIME_TO_LTIME(q);", "'IN' of 'TIME_TO_LTIME' expects TIME"],
    ["INT", "lt := TIME_TO_LTIME(q);", "'IN' of 'TIME_TO_LTIME' expects TIME"],
    ["TIME", "i := TIME_TO_DINT(q);", "'IN' of 'TIME_TO_DINT' expects TIME"],
    ["DATE", "ld := DATE_TO_LDATE(q);", "'IN' of 'DATE_TO_LDATE' expects DATE"],
    ["REAL", "r := SQRT(q);", "'IN' of 'SQRT' expects ANY_REAL"],
    ["REAL", "i := TRUNC(q);", "'IN' of 'TRUNC' expects ANY_REAL"],
    ["STRING(9)", "i := LEN(q);", "'IN' of 'LEN' expects ANY_STRING"],
    ["TIME", "t := ADD_TIME(q, t);", "'IN1' of 'ADD_TIME' expects TIME"],
    ["TIME", "t := MUL_TIME(q, 2);", "'IN1' of 'MUL_TIME' expects TIME"],
  ])("%s: %s is refused once", (type, statement, message) => {
    for (const options of [{}, TWINCAT_WITHOUT_LIBRARIES, { strict: true }]) {
      const { errors } = messages(main(type, statement), options);
      expect(errors).toEqual([`Argument ${message}, got POINTER TO ${type}`]);
    }
  });

  it("a REF_TO is refused too, under iec-3 as well", () => {
    const source = main("TIME", "lt := TIME_TO_LTIME(q);", "REF_TO");
    for (const options of [{}, IEC3]) {
      expect(messages(source, options).errors).toEqual([
        "Argument 'IN' of 'TIME_TO_LTIME' expects TIME, got REF_TO TIME",
      ]);
    }
  });

  it("what it points to, and a REFERENCE TO, are values", () => {
    expect(messages(main("TIME", "lt := TIME_TO_LTIME(q^);"))).toEqual(CLEAN);
    expect(
      messages(`PROGRAM Main VAR x : TIME; q : REFERENCE TO TIME; lt : LTIME; END_VAR
q REF= x; lt := TIME_TO_LTIME(q); END_PROGRAM`),
    ).toEqual(CLEAN);
  });
});

describe("a FOR over a subrange or alias", () => {
  const loop = (control: string, bound: string): string =>
    `TYPE S1 : INT(1..5); S2 : S1; AI : INT; END_TYPE
PROGRAM Main VAR s : ${control}; a : ${bound} := 1; z : ${bound} := 3; n : INT; END_VAR
FOR s := a TO z DO n := n + s; END_FOR; END_PROGRAM`;

  it.each([
    ["S1", "INT"],
    ["S2", "INT"],
    ["AI", "INT"],
    ["INT", "S1"],
    ["S1", "S2"],
    ["S1", "SINT"],
  ])("%s takes %s bounds without a warning", (control, bound) => {
    for (const options of [{}, IEC3, TWINCAT]) {
      expect(messages(loop(control, bound), options)).toEqual(CLEAN);
    }
  });

  it("a wider type still warns", () => {
    expect(messages(loop("S1", "DINT")).warnings).toEqual([
      "FOR start value type DINT is not compatible with control variable type S1",
      "FOR end value type DINT is not compatible with control variable type S1",
    ]);
  });

  it.skipIf(!hasGpp)("counts", () => {
    expect(run(loop("S1", "INT"), ["N"])).toBe("6");
  });
});

describe("VAR_EXTERNAL of a library's global", () => {
  const DECLARED = `g : STRING; k : ARRAY[0..1] OF STRING; ws : WSTRING; s9 : STRING(9);
  h : ARRAY[0..1] OF ARRAY[0..2] OF DINT; w : ARRAY[0..1] OF ARRAY[0..2] OF STRING;
  p : ARRAY[0..1] OF ARRAY[0..2] OF POINTER TO INT;`;
  const LIB = `VAR_GLOBAL ${DECLARED} END_VAR`;
  const main = (declared: string, body = ""): string =>
    `PROGRAM Main VAR_EXTERNAL ${declared} END_VAR VAR r1, r2, r3 : DINT; END_VAR ${body} END_PROGRAM`;

  it("matches the same declaration, whatever the default STRING length of either", () => {
    for (const own of [{}, TWINCAT]) {
      for (const other of [{}, TWINCAT]) {
        const libraries = [library(LIB, own)];
        expect(messages(main(DECLARED), { ...other, libraries })).toEqual(
          CLEAN,
        );
      }
    }
  });

  it.skipIf(!hasGpp)("is that global", () => {
    for (const options of [{}, TWINCAT]) {
      expect(
        run(
          main(
            DECLARED,
            "g := 'abc'; k[1] := 'de'; h[1][2] := 7; w[1][0] := 'fghi'; r1 := LEN(g) * 10 + LEN(k[1]); r2 := h[1][2]; r3 := LEN(w[1][0]);",
          ),
          ["R1", "R2", "R3"],
          { ...options, libraries: [library(LIB, options)] },
        ),
      ).toBe("32 7 4");
    }
  });

  it.each([
    ["h : ARRAY[0..1] OF ARRAY[0..3] OF DINT;", "ARRAY[0..2] OF DINT"],
    ["h : ARRAY[0..1] OF ARRAY[0..2] OF INT;", "ARRAY[0..2] OF DINT"],
    ["g : STRING(9);", "STRING"],
    ["s9 : STRING;", "STRING(9)"],
    ["p : ARRAY[0..1] OF ARRAY[0..2] OF INT;", "POINTER TO INT"],
  ])("%s is another type", (declared, expected) => {
    for (const options of [{}, TWINCAT]) {
      const { errors } = messages(main(declared), {
        ...options,
        libraries: [library(LIB, options)],
      });
      expect(errors).toHaveLength(1);
      expect(errors[0]).toMatch(/^Type mismatch for VAR_EXTERNAL/);
      expect(errors[0]).toContain(expected);
    }
  });

  it("a written length is compared with the library's default", () => {
    const libraries = [library(LIB, TWINCAT)];
    expect(messages(main("g : STRING(80);"), { libraries })).toEqual(CLEAN);
    expect(
      messages(main("g : STRING(254);"), { libraries }).errors,
    ).toHaveLength(1);
  });
});

describe("a constant given beside the sources", () => {
  const main = (declared: string, body: string): string =>
    `PROGRAM Main VAR ${declared} END_VAR ${body} END_PROGRAM`;
  const VALUES = main(
    "i : INT := -10; r, h : LREAL; b : BOOL; n, a, d, m, l, u, s1, c, f : DINT; big : LINT; s : STRING;",
    `r := K * 1.5; b := K < 0; s := TO_STRING(K); s1 := LEN(s); n := -K; a := ABS(K); d := DIV(K, 2);
m := MAX(i, K); l := LIMIT(i, 0, K); u := ADD(K, 2, K); h := K / 2.0; big := K; f := 0;
CASE a OF -K: c := 1; K: c := 2; END_CASE; FOR i := K TO 3 DO f := f + 1; END_FOR;`,
  );
  const NAMES = "R B S1 N A D M L U H BIG C F".split(" ");

  it.skipIf(!hasGpp).each([-2, -5, 3, 0, -2147483648, 2147483646])(
    "%d has the values of a VAR_GLOBAL CONSTANT",
    (value) => {
      const declared = `VAR_GLOBAL CONSTANT K : DINT := ${value}; END_VAR\n${VALUES}`;
      for (const options of [{}, TWINCAT]) {
        const given = { ...options, globalConstants: { K: value } };
        expect(messages(VALUES, given)).toEqual(messages(declared, options));
        // INT holds no loop of 2^31 steps
        if (Math.abs(value) > 100) continue;
        expect(run(VALUES, NAMES, given)).toBe(run(declared, NAMES, options));
      }
    },
  );

  it.skipIf(!hasGpp)(
    "reads by any spelling, past DINT, and beside hiding names",
    () => {
      const source = `FUNCTION_BLOCK FB VAR_INPUT k : INT; END_VAR VAR_OUTPUT o : INT; END_VAR
METHOD PUBLIC MAX_LEN : INT MAX_LEN := 1; END_METHOD
o := k + MAX_ITEMS; END_FUNCTION_BLOCK
${main("i, j, m : INT; l : LINT; f : FB; lo : INT;", "i := K; f(k := K); j := f.o; l := -Wide; m := OUTER2;")}`;
      expect(
        run(source, ["I", "J", "L", "M"], {
          globalConstants: {
            k: 3,
            Max_Items: 40,
            WIDE: 9007199254740991,
            Outer2: 6,
          },
        }),
      ).toBe("3 43 -9007199254740991 6");
    },
  );

  it.skipIf(!hasGpp)(
    "is no clash with a C++ keyword, macro or runtime name",
    () => {
      const names = ["class", "default", "errno", "INT_MAX", "MAX", "TAG_INT"];
      const source = main(
        "a, b, c, d, e, f : DINT;",
        "a := class; b := default; c := errno; d := INT_MAX; e := MAX; f := MAX(1, TAG_INT);",
      );
      const globalConstants = Object.fromEntries(
        names.map((n, i) => [n, i + 1]),
      );
      expect(run(source, [..."ABCDEF"], { globalConstants })).toBe(
        "1 2 3 4 5 6",
      );
    },
  );

  it.skipIf(!hasGpp)(
    "is an enumeration value, a bound, a length and a default",
    () => {
      const source = `TYPE E : (A := K, B); S : INT(-K..K); T : STRUCT x : INT := K; END_STRUCT; END_TYPE
VAR_GLOBAL g : INT := -K; END_VAR
${main(
  "ev : E := E#B; i, j, u, n : DINT; sv : S := K; t1 : T; ar : ARRAY[0..K] OF INT := [-K, K]; st : STRING(K);",
  "i := ev; j := t1.x + sv + g; u := UPPER_BOUND(ar, 1) + ar[0] + ar[1]; st := 'abcdef'; n := LEN(st);",
)}`;
      const options = { globalConstants: { K: 3 } };
      expect(messages(source, options).errors).toEqual([]);
      expect(run(source, ["I", "J", "U", "N"], options)).toBe("4 3 3 3");
    },
  );

  it("is no array, block or variable", () => {
    const options = { globalConstants: { K: 3 } };
    const errors = (body: string): string[] =>
      messages(main("x : LINT;", body), options).errors;
    expect(errors("x := K[1];")).toEqual([
      "Cannot index 'K': a value of type 'DINT' is not an ARRAY",
    ]);
    expect(errors("x := K();")).toHaveLength(1);
    expect(errors("K();")).toHaveLength(1);
    expect(errors("K := 4;")).toHaveLength(1);
  });

  it("is a STRING length of at least 1", () => {
    for (const K of [0, -2]) {
      expect(
        messages(main("s : STRING(K);", ""), { globalConstants: { K } }).errors,
      ).toEqual([`The length of STRING(K) must be at least 1, not ${K}`]);
    }
  });

  it.skipIf(!hasGpp)("keeps the spelling inline C++ uses", () => {
    const source = main("i : INT;", "{external I = maxItems + 1; }");
    const options = { globalConstants: { maxItems: 5 } };
    expect(run(source, ["I"], options)).toBe("6");
  });

  it.each([
    [{ "a b": 1 }, `"a b" is not an identifier`],
    [{ "1x": 3 }, `"1x" is not an identifier`],
    [{ A: Number.NaN }, "the value of 'A' must be an integer, got NaN"],
    [{ A: 1.5 }, "the value of 'A' must be an integer, got 1.5"],
    [{ A: 2 ** 53 }, "past 9007199254740991"],
    [{ A: 1, a: 2 }, "'a' is given twice, as 1 and 2"],
  ])("%o is refused", (globalConstants, message) => {
    expect(() => compile(main("", ""), { globalConstants })).toThrow(message);
  });

  it("the caller's object is not written", () => {
    const LIB = "FUNCTION L1 : INT L1 := LEN_C; END_FUNCTION";
    const five = library(LIB, { globalConstants: { LEN_C: 5 } });
    const nine = library(LIB, { globalConstants: { LEN_C: 9 } });
    const source = main("i : INT;", "i := LEN_C;");
    const globalConstants = Object.freeze({});
    const value = (libraries: StlibArchive[]): string | undefined =>
      /LEN_C = (\d+)/.exec(
        compile(source, { globalConstants, libraries }).headerCode,
      )?.[1];
    expect(value([five])).toBe("5");
    expect(value([nine])).toBe("9");
    expect(messages(source, { globalConstants }).errors).toEqual([
      "Undeclared variable 'LEN_C'",
    ]);
  });

  it.skipIf(!hasGpp)(
    "a library's is signed too, and the caller's wins by any case",
    () => {
      const libraries = [
        library("FUNCTION L1 : LREAL L1 := KL * 1.5; END_FUNCTION", {
          globalConstants: { KL: -3 },
        }),
      ];
      const source = main("r : LREAL; i : DINT;", "r := L1(); i := -KL;");
      expect(run(source, ["R", "I"], { libraries })).toBe("-4.5 3");
      expect(
        run(source, ["R", "I"], { libraries, globalConstants: { kl: 4 } }),
      ).toBe("6 -4");
    },
  );
});

describe("SEL and MUX of pointers with a library's alias", () => {
  const TYPES = `TYPE TD : DWORD; T2 : TD; TI : INT; TS : STRING(20); SR : INT(1..5); END_TYPE`;

  it.skipIf(!hasGpp)("take the alias as its base", () => {
    const source = `PROGRAM Main
VAR x : DWORD := 1; a : TD := 2; b : T2 := 3; p, o1, o2 : POINTER TO DWORD; r1, r2, r3, r4 : DWORD;
  s : STRING(20) := 'a'; t : TS := 'bcd'; ps, os : POINTER TO STRING(20);
  i : INT := 1; q : SR := 4; pi, oi : POINTER TO INT; END_VAR
p := ADR(x); ps := ADR(s); pi := ADR(i);
o1 := SEL(FALSE, ADR(a), p); o2 := MUX(1, p, ADR(b)); os := SEL(TRUE, ps, ADR(t)); oi := SEL(FALSE, ADR(q), pi);
r1 := o1^; r2 := o2^; r3 := LEN(os^); r4 := oi^;
END_PROGRAM`;
    expect(
      run(source, ["R1", "R2", "R3", "R4"], { libraries: [library(TYPES)] }),
    ).toBe("2 3 3 4");
  });

  it("another base is refused", () => {
    expect(
      messages(
        `PROGRAM Main VAR x : DWORD; a : TI; p, o : POINTER TO DWORD; END_VAR
p := ADR(x); o := SEL(FALSE, ADR(a), p); END_PROGRAM`,
        { libraries: [library(TYPES)] },
      ).errors,
    ).toEqual([
      "'SEL' mixes POINTER TO INT and POINTER TO DWORD; a selection takes one type",
    ]);
  });
});

describe("a global named like a constant of the debug runtime", () => {
  const NAMES =
    "LEAF_FLAG_RETAIN LEAF_FLAG_READONLY LEAF_BIT_SHIFT DEBUG_ARRAY_GLOBAL DEBUG_ARRAY_PROGRAM TAG_INT TAG_BOOL TAG__COUNT OTHER".split(
      " ",
    );
  const DECLARED = `VAR_GLOBAL RETAIN ${NAMES.map((n, i) => `${n} : INT := ${i + 20};`).join(" ")} END_VAR`;
  const program = (external: string): string =>
    `PROGRAM Main ${external} VAR x : INT; END_VAR x := LEAF_FLAG_RETAIN; END_PROGRAM`;
  const configuration = (globals: string): string =>
    `CONFIGURATION C ${globals} RESOURCE R ON P TASK t(INTERVAL := T#10ms, PRIORITY := 1); PROGRAM p1 WITH t : Main; END_RESOURCE END_CONFIGURATION`;
  const FILE_LEVEL = `${DECLARED} ${program("")} ${configuration("")}`;
  const CONFIGURED = `${program("VAR_EXTERNAL LEAF_FLAG_RETAIN : INT; END_VAR")} ${configuration(DECLARED)}`;

  it.skipIf(!hasGpp).each([
    ["file-level", FILE_LEVEL, false],
    ["file-level, threaded", FILE_LEVEL, true],
    ["of a CONFIGURATION", CONFIGURED, false],
    ["of a CONFIGURATION, threaded", CONFIGURED, true],
  ])(
    "%s: is read and written at its own address",
    (_name, source, threaded) => {
      const r = compile(source, { headerFileName: "generated.hpp" });
      expect(r.errors).toEqual([]);
      const leaves = r.debugMap!.leaves.slice(0, NAMES.length);
      expect(leaves.map((l) => l.path)).toEqual(NAMES);
      expect(
        compileAndRunStandalone({
          tempDir,
          pchPath,
          headerCode: r.headerCode,
          cppCode: r.cppCode,
          testName: `outside${count++}`,
          ...(threaded
            ? { extraFlags: ["-DSTRUCPP_THREADED", "-pthread"] }
            : {}),
          mainCode: `${r.debugTableCpp!.replace('#include "generated.hpp"', "")}
#include "debug_dispatch.hpp"
#include <iostream>
strucpp::Configuration_C g_config;
int main() {
  using namespace strucpp;
  int bad = 0;
  for (uint16_t e = 0; e < ${NAMES.length}; ++e) {
    uint8_t buf[2] = {0, 0};
    debug::handle_read(0, e, buf);
    if (buf[0] != 20 + e) ++bad;
    const uint8_t next[2] = {static_cast<uint8_t>(60 + e), 0};
    debug::handle_write(0, e, next, 2);
    debug::handle_read(0, e, buf);
    if (buf[0] != 60 + e) ++bad;
  }
  std::cout << "bad " << bad;
}`,
        }),
      ).toBe("bad 0");
    },
    60_000,
  );
});
