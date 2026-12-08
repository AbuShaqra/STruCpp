// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * S20 item 79: item 25's rule (a bare name that is a variable and an
 * enumerator is the variable in a statement and the enumerator in an initial
 * value of a variable of that enumeration; either warns, an error under
 * --strict) for a value of two enumerations, a library enumeration's value, a
 * CONFIGURATION global, an inherited member, and a CASE label, which on an
 * enumeration selector is the enumerator.
 */
import { describe, it, expect } from "vitest";
import { compile, compileStlib } from "../../src/index.js";
import { loadStlibArchive } from "../../src/library/library-loader.js";
import type { StlibArchive } from "../../src/library/library-manifest.js";

const LIB = `TYPE LS : (S0, S1, LK); END_TYPE
FUNCTION_BLOCK LBase
VAR_OUTPUT q2 : INT := 7; END_VAR
END_FUNCTION_BLOCK`;

let archive: StlibArchive | undefined;
const library = (): StlibArchive => {
  if (archive === undefined) {
    const lib = compileStlib([{ source: LIB, fileName: "lib.st" }], {
      name: "s20-79-lib",
      version: "1.0.0",
      namespace: "strucpp",
    });
    expect(lib.errors).toEqual([]);
    archive = loadStlibArchive(JSON.parse(JSON.stringify(lib.archive)));
  }
  return archive;
};

const run = (
  source: string,
  strict = false,
): { errors: string[]; warnings: string[] } => {
  const r = compile(source, {
    libraries: [library()],
    ...(strict ? { strict: true } : {}),
  });
  const fmt = (e: { line: number; column: number; message: string }) =>
    `${e.line}:${e.column}: ${e.message}`;
  return { errors: r.errors.map(fmt), warnings: r.warnings.map(fmt) };
};

/** The diagnostics of `source` by default, and the same ones as errors under --strict. */
const expectClashes = (source: string, expected: string[]): void => {
  expect(run(source)).toEqual({ errors: [], warnings: expected });
  expect(run(source, true)).toEqual({ errors: expected, warnings: [] });
};

const variable = (name: string, enumerators: string[]): string =>
  `'${name}' names both the variable '${name.toLowerCase()}' and ${
    enumerators.length === 1
      ? `the enumerator ${enumerators[0]}`
      : `the enumerators ${enumerators.join(" and ")}`
  }; it means the variable here — write ${enumerators.join(" or ")} for the enumerator, or rename the variable`;
const enumerator = (name: string, literal: string, where: string): string =>
  `'${name}' names both the variable '${name.toLowerCase()}' and the enumerator ${literal}; in ${where} it means the enumerator — write ${literal} to say so, or rename the variable`;

const TE = "TYPE TE : (E0, E1, E2); END_TYPE\n";

describe("S20 item 79: a name that is a variable and an enumerator, beyond one POU's own", () => {
  it("warns on a value of two enumerations: the variable's enumeration in an initial value", () => {
    expectClashes(
      `TYPE TA : (A0, E2); END_TYPE
TYPE TB : (E2, B1); END_TYPE
PROGRAM Main
VAR e2 : TA := TA#A0; v : TA := TA#E2; b : BOOL; i : TA := E2; END_VAR
b := v = E2;
END_PROGRAM`,
      [
        `4:60: ${enumerator("E2", "TA#E2", "an initial value")}`,
        `5:10: ${variable("E2", ["TA#E2", "TB#E2"])}`,
      ],
    );
  });

  it("takes the enumeration a position of an initial value expects, of two that have the value", () => {
    const src = `TYPE TA : (A0, E2); END_TYPE
TYPE TB : (E2, B1); END_TYPE
PROGRAM Main
VAR e2 : TA := TA#A0; a : ARRAY[0..1] OF TB := [E2, TB#B1]; f : TB := E2; END_VAR
END_PROGRAM`;
    expectClashes(src, [
      `4:49: ${enumerator("E2", "TB#E2", "an initial value")}`,
      `4:71: ${enumerator("E2", "TB#E2", "an initial value")}`,
    ]);
    const r = compile(src, { libraries: [library()] });
    expect(r.cppCode).toMatch(/A\(\{TB::E2, TB::B1\}\)/);
    expect(r.cppCode).toMatch(/F\(TB::E2\)/);
  });

  it("warns on a library enumeration's value", () => {
    expectClashes(
      `PROGRAM Main
VAR lk : LS := LS#S0; v : LS := LS#LK; b : BOOL; i : LS := LK; END_VAR
b := v = LK;
END_PROGRAM`,
      // A library's value is spelled as the sources declare the name
      [
        `2:60: ${enumerator("lk", "LS#LK", "an initial value")}`,
        `3:10: ${variable("lk", ["LS#LK"])}`,
      ],
    );
  });

  it("warns on a CONFIGURATION global: its use through VAR_EXTERNAL and another global's initial value", () => {
    expectClashes(
      `${TE}CONFIGURATION C
VAR_GLOBAL e2 : TE := TE#E0; x : TE := E2; END_VAR
RESOURCE R ON PLC
TASK t(INTERVAL := T#10ms, PRIORITY := 1);
PROGRAM inst WITH t : Main;
END_RESOURCE
END_CONFIGURATION
PROGRAM Main
VAR_EXTERNAL e2 : TE; END_VAR
VAR v : TE := TE#E2; b : BOOL; END_VAR
b := v = E2;
END_PROGRAM
PROGRAM P2
VAR v : TE := TE#E2; b : BOOL; END_VAR
b := v = E2;
END_PROGRAM`,
      [
        `12:10: ${variable("E2", ["TE#E2"])}`,
        `3:40: ${enumerator("E2", "TE#E2", "an initial value")}`,
      ],
    );
  });

  it("keeps refusing a file-level VAR_GLOBAL named like an enumerator", () => {
    expect(
      run(`${TE}VAR_GLOBAL e2 : TE; END_VAR
PROGRAM Main
VAR b : BOOL; END_VAR
b := E2 = TE#E0;
END_PROGRAM`).errors,
    ).toEqual(["2:12: Symbol 'E2' already defined in scope 'global'"]);
  });

  it("warns on an inherited member: the variable in a body and a method, the enumerator in an initial value", () => {
    expectClashes(
      `${TE}FUNCTION_BLOCK Base
VAR e2 : TE := TE#E0; e1 : INT := 5; END_VAR
END_FUNCTION_BLOCK
FUNCTION_BLOCK D EXTENDS Base
VAR v : TE := E2; m : INT := E1 + 1; END_VAR
VAR_OUTPUT b : BOOL; END_VAR
b := v = E2;
END_FUNCTION_BLOCK
FUNCTION_BLOCK D2 EXTENDS D
METHOD Mt : BOOL
Mt := E2 = TE#E0;
END_METHOD
END_FUNCTION_BLOCK`,
      [
        `6:15: ${enumerator("E2", "TE#E2", "an initial value")}`,
        `6:30: ${variable("E1", ["TE#E1"])}`,
        `8:10: ${variable("E2", ["TE#E2"])}`,
        `12:7: ${variable("E2", ["TE#E2"])}`,
      ],
    );
  });

  it("warns on a member of a library base", () => {
    expectClashes(
      `TYPE TQ : (Q0, Q2); END_TYPE
FUNCTION_BLOCK D EXTENDS LBase
VAR_OUTPUT r : INT; END_VAR
r := Q2;
END_FUNCTION_BLOCK`,
      [`4:6: ${variable("Q2", ["TQ#Q2"])}`],
    );
  });

  it("reads a CASE label of an enumeration selector as the enumerator", () => {
    expectClashes(
      `${TE}PROGRAM Main
VAR e2 : TE := TE#E0; e1 : TE := TE#E2; x : TE := TE#E2; r : INT; END_VAR
CASE x OF
E0..E1: r := 1;
E2: r := 2;
END_CASE;
END_PROGRAM`,
      [
        `5:5: ${enumerator("E1", "TE#E1", "a CASE label")}`,
        `6:1: ${enumerator("E2", "TE#E2", "a CASE label")}`,
      ],
    );
  });

  it("reads a CASE label of another selector as the variable", () => {
    expect(
      run(`${TE}PROGRAM Main
VAR e2 : INT := 2; i : INT; r : INT; END_VAR
CASE i OF
E2: r := 2;
END_CASE;
END_PROGRAM`).warnings,
    ).toEqual([`5:1: ${variable("E2", ["TE#E2"])}`]);
  });

  it("says nothing where no variable has the enumerator's name", () => {
    expectClashes(
      `${TE}TYPE TB : (E2, B1); END_TYPE
FUNCTION_BLOCK Base
VAR k : TE := TE#E1; END_VAR
END_FUNCTION_BLOCK
FUNCTION_BLOCK D EXTENDS Base
VAR v : TE := E1; w : LS := LK; END_VAR
VAR_OUTPUT b : BOOL; r : INT; END_VAR
b := v = E1 AND w = LK AND k = TE#E2;
CASE v OF
E0..E1: r := 1;
TE#E2: r := 2;
END_CASE;
END_FUNCTION_BLOCK
FUNCTION_BLOCK D3 EXTENDS LBase
VAR_OUTPUT r : INT; END_VAR
r := q2;
END_FUNCTION_BLOCK`,
      [],
    );
  });
});
