// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * E2E of STRUCT defaults that read other fields or take addresses, and of
 * conversions and divisions of unsigned integers, with the real TwinCAT profile.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile } from "../../src/index.js";
import { compileStlib } from "../../src/library/library-compiler.js";
import { compileAndRunStandalone, createPCH, hasGpp } from "./test-helpers.js";
import { TWINCAT_PROFILE } from "../support/twincat-profile.js";

type Options = NonNullable<Parameters<typeof compile>[1]>;
const DEFAULT: Options = {};
const IEC: Options = { dialect: "iec-3" };
const TWINCAT: Options = TWINCAT_PROFILE;

let tempDir: string;
let pchPath: string;
let runs = 0;

beforeAll(() => {
  if (!hasGpp) return;
  tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-defaults-"));
  pchPath = createPCH(tempDir);
});
afterAll(() => {
  if (tempDir) fs.rmSync(tempDir, { recursive: true, force: true });
});

const errors = (source: string, options: Options): string[] =>
  compile(source, options).errors.map((e) => e.message);

/** The values of R1 to R`count` of PROGRAM Main after one cycle. */
function run(source: string, count: number, options: Options): string {
  const result = compile(source, {
    ...options,
    headerFileName: "generated.hpp",
  });
  expect(result.errors).toEqual([]);
  const values = Array.from({ length: count }, (_, i) =>
    `(i ? " " : "") << +p.R${i + 1}.get()`.replace("i ?", `${i} ?`),
  ).join(" << ");
  return compileAndRunStandalone({
    tempDir,
    pchPath,
    headerCode: result.headerCode,
    cppCode: result.cppCode,
    testName: `defaults_${runs++}`,
    mainCode: `#include <iostream>
#include "generated.hpp"
int main() {
  static strucpp::Program_MAIN p;
  p.run();
  std::cout.precision(17);
  std::cout << ${values};
}`,
  }).trim();
}

describe("a STRUCT default that names another field", () => {
  const HIDDEN = (field: string): string =>
    `The default of STRUCT field '${field}' reads a member or element of the field 'CP'; write '.CP' for the global constant`;
  const program = (
    fields: string,
    globals: string,
    body = "r1 := s.o;",
  ): string => `TYPE T1 : STRUCT x : INT := 7; END_STRUCT;
E1 : (aa, bb, cc);
S : STRUCT ${fields} END_STRUCT; END_TYPE
${globals === "" ? "" : `VAR_GLOBAL CONSTANT ${globals} END_VAR`}
PROGRAM Main VAR s : S; r1, r2, r3 : INT; END_VAR ${body} END_PROGRAM`;

  it.each([
    ["o : INT := CP[1]; cp : INT;", "CP : ARRAY[0..1] OF INT := [4, 5];"],
    [
      "cp : INT; o : INT := CP[1] + 1;",
      "CP : ARRAY[0..1] OF INT := [4, 5];",
      1,
    ],
    ["o : INT := CP.x; cp : INT;", "CP : T1 := (x := 5);"],
    ["o : INT := CP.x; cp : ARRAY[0..1] OF INT;", "CP : T1 := (x := 5);"],
    ["o : INT := CP[0]; cp : T1;", "CP : ARRAY[0..1] OF INT := [4, 5];"],
  ])("is refused past the field's type: %s", (fields, globals) => {
    expect(errors(program(fields, globals), TWINCAT)).toEqual([HIDDEN("S.o")]);
    expect(errors(program(fields, globals), DEFAULT)).toEqual([]);
  });

  it("is refused where the types do not fit", () => {
    const text = program(
      "a : STRING := N; n : INT := 4;",
      "N : STRING := 'a';",
      "",
    );
    expect(errors(text, TWINCAT)).toEqual(["Cannot assign INT to STRING"]);
    expect(errors(text, DEFAULT)).toEqual([]);
    for (const options of [DEFAULT, TWINCAT]) {
      expect(
        errors(program("n : STRING := 'a'; a : INT := N;", "", ""), options),
      ).toEqual(["Cannot assign STRING to INT"]);
      expect(
        errors(
          program(
            "n : STRING := 'a'; a : ARRAY[0..1] OF INT := [1, N];",
            "",
            "",
          ),
          options,
        ),
      ).toEqual(["Cannot assign STRING to INT"]);
      expect(
        errors(program("n : INT := 1; a : INT := N.x;", "", ""), options),
      ).toEqual(["A value of type 'INT' has no member 'x'"]);
    }
  });

  it.skipIf(!hasGpp)("reads the field's element, member or bit", () => {
    const text = program(
      `o : INT := CP[1]; cp : ARRAY[0..1] OF INT := [8, 9];
       t : T1; m : INT := T.x; n : INT := 2; b : BOOL := N.1; c : BOOL := N.0;`,
      "CP : ARRAY[0..1] OF INT := [4, 5]; T : T1 := (x := 3);",
      "r1 := s.o; r2 := s.m; r3 := SEL(s.b, 0, 10) + SEL(s.c, 0, 1);",
    );
    expect(run(text, 3, TWINCAT)).toBe("9 7 10");
  });

  it.skipIf(!hasGpp)("goes before a library's constant of its name", () => {
    const library = compileStlib(
      [
        {
          fileName: "l.st",
          source:
            "VAR_GLOBAL CONSTANT N : INT := 3; CP : ARRAY[0..1] OF INT := [4, 5]; END_VAR",
        },
      ],
      { name: "Lib", version: "1.0.0", namespace: "Lib" },
    );
    expect(library.success).toBe(true);
    const libraries = [library.archive];
    const text = program("n : INT := 1; o : INT := N;", "");
    expect(run(text, 1, { ...TWINCAT, libraries })).toBe("1");
    expect(run(text, 1, { ...DEFAULT, libraries })).toBe("3");
    expect(
      errors(program("cp : INT; o : INT := CP[1];", ""), {
        ...TWINCAT,
        libraries,
      }),
    ).toEqual([HIDDEN("S.o").replace("'CP'", "'cp'")]);
  });

  it.skipIf(!hasGpp)(
    "reads an enumeration's value beside a field of its name",
    () => {
      const text = program(
        "e1 : INT := 1; o : INT := E1.cc; q : INT := E1 + 5; l : ARRAY[0..1] OF E1 := [E1.cc, E1.bb];",
        "",
        "r1 := s.o; r2 := s.q; r3 := SEL(s.l[0] = E1.cc, 0, 1);",
      );
      for (const options of [DEFAULT, TWINCAT]) {
        expect(run(text, 3, options)).toBe("2 6 1");
      }
    },
  );
});

describe("the feature sibling_field_defaults beside --dialect iec-3", () => {
  const text = `TYPE S : STRUCT K : INT := 1; a : INT := K; b : INT := L; L : INT := 4; END_STRUCT; END_TYPE
VAR_GLOBAL CONSTANT K : INT := 3; END_VAR
PROGRAM Main VAR s : S; r1, r2 : INT; END_VAR r1 := s.a; r2 := s.b; END_PROGRAM`;

  it("is off in iec-3 itself", () => {
    expect(errors(text, IEC)).toEqual([
      "The default of STRUCT field 'S.b' must be a constant expression: 'L' is a field of the STRUCT, not a constant",
    ]);
  });

  it.skipIf(!hasGpp)(
    "lets a default read another field when switched on",
    () => {
      const on: Options = { ...IEC, features: ["+sibling_field_defaults"] };
      expect(run(text, 2, on)).toBe("1 4");
      expect(run(text, 2, TWINCAT)).toBe("1 4");
      expect(run(text, 2, DEFAULT)).toBe("3 4");
    },
  );
});

describe("an address as a STRUCT default", () => {
  const program = (fields: string, body = ""): string =>
    `TYPE T1 : STRUCT x : INT; y : INT; END_STRUCT;
S : STRUCT ${fields} END_STRUCT; END_TYPE
VAR_GLOBAL g : T1; h : INT; gs : S; END_VAR
PROGRAM Main VAR s : S; l : ARRAY[0..1] OF S; r1, r2, r3 : BOOL; END_VAR ${body} END_PROGRAM`;
  const narrow = (op: string, type: string): string =>
    `${op} gives a 64-bit address, which ${type} cannot hold; use a POINTER TO or PVOID, or __XWORD, LWORD or ULINT`;

  it.each([
    ["f : INT := REF(h);", "INT"],
    ["f : BOOL := REF(h);", "BOOL"],
    ["f : ARRAY[0..1] OF INT := [1, REF(h)];", "INT"],
    ["f : T1 := (x := REF(h));", "INT"],
  ])("is refused in a type that cannot hold it: %s", (fields, type) => {
    for (const options of [DEFAULT, IEC, TWINCAT]) {
      expect(errors(program(fields), options)).toEqual([narrow("REF", type)]);
    }
  });

  it("is refused for ADR in a narrow integer, and for a field's beside a global's", () => {
    for (const options of [DEFAULT, TWINCAT]) {
      expect(errors(program("f : DINT := ADR(h) + 1;"), options)).toEqual([
        narrow("ADR", "DINT"),
      ]);
      expect(
        errors(
          program("n : INT; f : ULINT := SEL(TRUE, ADR(h), ADR(n));"),
          options,
        ),
      ).toEqual([
        "The default of STRUCT field 'S.f' takes the address of a field and of a global variable; assign 'S.f' in the body instead",
      ]);
    }
  });

  it.skipIf(!hasGpp)("is a global's own address in a wide integer", () => {
    const text = program(
      `n : INT := 2; a : ULINT := ADR(g.y); b : ULINT := ADR(g) + n;
       c : ARRAY[0..1] OF LWORD := [ADR(h), 0]; d : ULINT := ADR(g) + z; z : INT := 4;`,
      `r1 := s.a = ADR(g.y) AND s.b = ADR(g) + 2;
       r2 := s.c[0] = ADR(h) AND s.d = ADR(g) + 4;
       r3 := gs.a = ADR(g.y) AND l[1].a = ADR(g.y);`,
    );
    for (const options of [DEFAULT, TWINCAT]) {
      expect(run(text, 3, options)).toBe("1 1 1");
    }
  });
});

describe("an IL body of a block with METHODs in ST", () => {
  it.skipIf(!hasGpp)("runs, with a jump too", () => {
    const text = `FUNCTION_BLOCK F1
VAR_OUTPUT x : INT; END_VAR
METHOD PUBLIC M : INT
VAR_INPUT a : INT; END_VAR
M := a;
END_METHOD
LD x
GT 3
JMPC done
LD x
ADD 2
ST x
done:
LD x
ST x
END_FUNCTION_BLOCK
PROGRAM Main VAR f : F1; r1, r2 : INT; END_VAR
f(); f(); f(); r1 := f.M(7); r2 := f.x;
END_PROGRAM`;
    for (const options of [DEFAULT, IEC, TWINCAT]) {
      expect(run(text, 2, options)).toBe("7 4");
    }
  });
});

describe("a conversion of an unsigned difference", () => {
  const VARS =
    "u : UINT := 100; v : UINT := 300; a : USINT := 1; b : USINT := 3; w : WORD := 1; x : WORD := 2;";
  const reals = `PROGRAM Main VAR ${VARS} r1 : REAL; r2, r3, r4, r5 : LREAL; r6 : LINT; END_VAR
r1 := UINT_TO_REAL(u - v); r2 := UINT_TO_LREAL(u - v); r3 := USINT_TO_LREAL(a - b);
r4 := WORD_TO_LREAL(w - x); r5 := TO_LREAL(u - v); r6 := UINT_TO_LINT(u - v);
END_PROGRAM`;
  const texts = `PROGRAM Main VAR ${VARS} r1, r2, r3, r4, r5 : DINT; END_VAR
r1 := STRING_TO_DINT(UINT_TO_STRING(u - v)); r2 := STRING_TO_DINT(USINT_TO_STRING(a - b));
r3 := STRING_TO_DINT(WORD_TO_STRING(w - x)); r4 := STRING_TO_DINT(TO_STRING(u - v));
r5 := STRING_TO_DINT(WSTRING_TO_STRING(UINT_TO_WSTRING(u - v)));
END_PROGRAM`;

  it.skipIf(!hasGpp)("has the bits of its own type in the TwinCAT set", () => {
    expect(run(reals, 6, TWINCAT)).toBe("65336 65336 254 65535 65336 65336");
    expect(run(texts, 5, TWINCAT)).toBe("65336 254 65535 65336 65336");
  });

  it.skipIf(!hasGpp)("goes by value to REAL and STRING elsewhere", () => {
    expect(run(reals, 6, DEFAULT)).toBe("-200 -200 -2 -1 -200 65336");
    expect(run(texts, 5, DEFAULT)).toBe("-200 -2 -1 -200 -200");
  });

  it.skipIf(!hasGpp)("leaves signed and plain arguments as they are", () => {
    expect(
      run(
        `PROGRAM Main VAR i : INT := 5; u : UINT := 65535; ud : UDINT := 70000; r1, r2, r3 : LREAL; END_VAR
r1 := INT_TO_LREAL(i - 7); r2 := UINT_TO_LREAL(u); r3 := UDINT_TO_LREAL(ud + 1);
END_PROGRAM`,
        3,
        TWINCAT,
      ),
    ).toBe("-2 65535 70001");
  });
});

describe("a ULINT divided by a named signed constant", () => {
  const text = (
    value: number,
  ): string => `VAR_GLOBAL CONSTANT KI : INT := ${value}; END_VAR
PROGRAM Main VAR CONSTANT KD : DINT := 10; END_VAR
VAR c : ULINT := ULINT#10000000000000000003; w : LWORD := 16#FFFFFFFFFFFFFFFF; r1, r2, r3, r4 : ULINT; r5 : LWORD; END_VAR
r1 := c / KI; r2 := c MOD KI; r3 := c / KD; r4 := DIV(c, KI); r5 := w / KI;
END_PROGRAM`;

  it.skipIf(!hasGpp)("goes by value without a message", () => {
    for (const options of [DEFAULT, IEC]) {
      expect(compile(text(10), options).warnings).toEqual([]);
      expect(run(text(10), 5, options)).toBe(
        "1000000000000000000 3 1000000000000000000 1000000000000000000 1844674407370955161",
      );
    }
  });

  // TwinCAT 4026.29, Probe153: C0195 and C0196 name LINT for `ul / kt`, not for `ul / 10`
  it("goes as LINT in the TwinCAT set, with a warning", () => {
    for (const value of [10, -10]) {
      expect(
        compile(text(value), TWINCAT).warnings.map((w) => w.message),
      ).toContain(
        "'/' mixes unsigned ULINT and signed INT: divided as LINT, not by value; convert one of them",
      );
    }
  });
});

describe("an unsigned difference that wraps below 0", () => {
  const LOOP =
    "The end value of the FOR loop is an unsigned difference: below 0 it wraps to a large number, and the loop does not end there; test for that before the loop or count with a signed type";
  const OFFSET =
    "The offset of the address is an unsigned 32-bit difference: below 0 it wraps to a large number, not back; write 'p + a - b' without the parentheses";
  const program = (body: string): string =>
    `VAR_GLOBAL CONSTANT KC : UINT := 5; KE : UINT := 2; END_VAR
PROGRAM Main VAR CONSTANT LC : UDINT := 4; END_VAR
VAR u : UINT := 4; v : UINT := 2; b : BYTE; ud : UDINT; ul : ULINT; i, n : INT; k : UINT; kd : UDINT; l : LINT;
a : ARRAY[0..9] OF BYTE; p, q : POINTER TO BYTE; END_VAR
${body}
END_PROGRAM`;
  const told = (body: string, options: Options): string[] => {
    const result = compile(program(body), options);
    expect(result.errors).toEqual([]);
    return result.warnings
      .map((w) => w.message)
      .filter((m) => m === LOOP || m === OFFSET);
  };
  const loop = (header: string, inner = ""): string =>
    `FOR ${header} DO n := n + 1; ${inner} END_FOR`;

  it.each([
    "k := 0 TO u - 1",
    "k := 1 TO (b - 1)",
    "k := 0 TO u - v + 1",
    "k := 0 TO u - KC",
    "kd := 0 TO ud - 1",
    "kd := 0 TO ul - 1",
    "l := 0 TO u - 1",
  ])("warns of the end of FOR %s", (header) => {
    expect(told(loop(header), TWINCAT)).toEqual([LOOP]);
    // Without unsigned_arithmetic a difference of UINTs is a DINT below 0
    expect(told(loop(header), DEFAULT)).toEqual(
      header.startsWith("kd") ? [LOOP] : [],
    );
  });

  it.each([
    "k := 0 TO 5 - 1",
    "k := 0 TO KC - 1",
    "k := 0 TO KC - KE",
    "kd := 0 TO LC - 1",
    "k := 0 TO UINT#5 - 1",
    "k := 1 TO u",
    "k := 0 TO u + 1",
    "k := 0 TO MAX(u, 1) - 1",
    "i := 0 TO u - 1",
    "k := 0 TO u - i",
    "k := 5 TO u - 1 BY -1",
  ])("does not warn of the end of FOR %s", (header) => {
    expect(told(loop(header), TWINCAT)).toEqual([]);
  });

  it("does not warn of a loop that is left by EXIT", () => {
    expect(
      told(loop("k := 0 TO u - 1", "IF n > 9 THEN EXIT; END_IF"), TWINCAT),
    ).toEqual([]);
  });

  it.each([
    "q := p + (u - v);",
    "q := (u - v) + p;",
    "q := p - (ud - 1);",
    "q := ADR(a) + (u - 1);",
  ])("warns of the offset in %s", (body) => {
    expect(told(body, TWINCAT)).toEqual([OFFSET]);
    expect(told(body, DEFAULT)).toEqual([]);
  });

  it.each([
    "q := p + u - v;",
    "q := p + (KC - KE);",
    "q := p + (u + v);",
    "q := p + (u - i);",
    "q := p + (ul - 1);",
  ])("does not warn of the offset in %s", (body) => {
    expect(told(body, TWINCAT)).toEqual([]);
  });
});
