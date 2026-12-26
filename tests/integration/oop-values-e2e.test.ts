// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * E2E: object orientation that ran with a wrong value: a reference to the
 * value a PROPERTY gives, an interface or reference that outlives its
 * instance, PRIVATE members of a base, a subrange stored through a PROPERTY
 * and a derived instance given to a VAR_INPUT of its base. g++ and run.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { nodeDialectIO } from "../../src/node/dialect-io.js";
import { compile, compileStlib } from "../../src/index.js";
import type { DialectProfile } from "../../src/dialect.js";
import { loadStlibArchive } from "../../src/library/library-loader.js";
import type { StlibArchive } from "../../src/library/library-manifest.js";
import { hasGpp, createPCH, compileAndRunStandalone } from "./test-helpers.js";

const TWINCAT = JSON.parse(
  fs.readFileSync(
    new URL("../../dialects/twincat3.json", import.meta.url),
    "utf-8",
  ),
) as DialectProfile;

type Options = NonNullable<Parameters<typeof compile>[1]>;

const build = (source: string, options: Options = {}) =>
  compile(source, {
    headerFileName: "generated.hpp",
    dialectIO: nodeDialectIO,
    dialect: TWINCAT,
    ...options,
  });
const errorsOf = (source: string, options?: Options): string[] =>
  build(source, options).errors.map((e) => e.message);
const warningsOf = (source: string, options?: Options): string[] => {
  const result = build(source, options);
  expect(result.errors).toEqual([]);
  return result.warnings.map((w) => w.message);
};

/** A library of `source`, as a program loads it. */
const library = (source: string) => {
  const lib = compileStlib([{ source, fileName: "lib.st" }], {
    name: "oopvalues",
    version: "1.0.0",
    namespace: "oopvalues",
  });
  expect(lib.errors).toEqual([]);
  return loadStlibArchive(
    JSON.parse(JSON.stringify(lib.archive)) as StlibArchive,
  );
};

/** Block FA with PROPERTY X over its variable v. */
const BLOCK = `FUNCTION_BLOCK FA
VAR v : INT := 5; END_VAR
PROPERTY X : INT
GET
X := v;
END_GET
SET
v := X;
END_SET
END_PROPERTY
METHOD PUBLIC Own : INT
VAR q : REFERENCE TO INT; END_VAR
(*own*)
END_METHOD
END_FUNCTION_BLOCK
`;
const main = (vars: string, body: string): string =>
  `PROGRAM Main\nVAR ${vars} END_VAR\n${body}\nEND_PROGRAM\n`;

const noStorageOf = (property: string): string =>
  `needs a variable, not the value PROPERTY '${property}' gives: its getter returns a copy; assign it to a variable first`;

const INTERFACES = `INTERFACE I
METHOD G : INT
END_METHOD
END_INTERFACE
FUNCTION_BLOCK FX IMPLEMENTS I
VAR n : INT := 5; END_VAR
METHOD PUBLIC G : INT
G := n;
END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK FY EXTENDS FX
METHOD PUBLIC OVERRIDE G : INT
G := 6;
END_METHOD
END_FUNCTION_BLOCK
TYPE ST : STRUCT f : FX; i : I; END_STRUCT END_TYPE
`;

describe("a reference to the value a PROPERTY gives", () => {
  it.each([
    ["q : REFERENCE TO INT;", "q REF= a.X;", "REF="],
    ["q : REF_TO INT;", "q REF= a.X;", "REF="],
    ["q : REF_TO INT;", "q := REF(a.X);", "REF()"],
    ["q : POINTER TO INT;", "q := ADR(a.X);", "ADR()"],
    ["q : REFERENCE TO INT REF= a.X;", "", "REFERENCE TO 'q'"],
  ])("refuses %s %s", (decl, body, what) => {
    expect(errorsOf(BLOCK + main(`a : FA; ${decl}`, body))).toEqual([
      expect.stringMatching(
        new RegExp(`^${what.replace(/[()]/g, "\\$&")}`, "i"),
      ),
    ]);
    expect(errorsOf(BLOCK + main(`a : FA; ${decl}`, body))[0]).toContain(
      noStorageOf("X"),
    );
  });

  it.each(["X", "THIS^.X"])("refuses REF= %s in the block itself", (name) => {
    const source = BLOCK.replace("(*own*)", `q REF= ${name};`);
    expect(errorsOf(source + main("a : FA;", "a.Own();"))).toEqual([
      `REF= ${noStorageOf("X")}`,
    ]);
  });

  it("refuses a library block's PROPERTY and a part of a STRUCT, ARRAY or block value", () => {
    expect(
      errorsOf(main("a : FA; q : REFERENCE TO INT;", "q REF= a.X;"), {
        libraries: [library(BLOCK)],
      }),
    ).toEqual([`REF= ${noStorageOf("X")}`]);
    const parts = `TYPE S : STRUCT i : INT; END_STRUCT; AR : ARRAY[0..2] OF INT; END_TYPE
FUNCTION_BLOCK FO VAR_OUTPUT o : INT; END_VAR END_FUNCTION_BLOCK
FUNCTION_BLOCK FA
VAR s : S; t : AR; f : FO; END_VAR
PROPERTY P : S GET P := s; END_GET END_PROPERTY
PROPERTY Q : AR GET Q := t; END_GET END_PROPERTY
PROPERTY R : FO GET R := f; END_GET END_PROPERTY
END_FUNCTION_BLOCK
`;
    for (const access of ["a.P.i", "a.Q[1]", "a.R.o"]) {
      expect(
        errorsOf(
          parts + main("a : FA; q : REFERENCE TO INT;", `q REF= ${access};`),
        ),
      ).toEqual([`REF= ${noStorageOf(access[2]!)}`]);
    }
  });
});

describe("an interface or reference that outlives its instance", () => {
  const outlives = (holder: string, name: string): string =>
    `'${holder}' outlives this call but now refers to '${name}', which ends with it: using '${holder}' after the call reaches a variable that no longer exists`;

  const refused = (holder: string, name: string): string =>
    `'${holder}' cannot refer to '${name}', which ends with this call: the caller would use an instance that no longer exists; return an instance that lives on (a VAR_IN_OUT, a global or a member of a FUNCTION_BLOCK)`;

  const keeps = (holder: string): string =>
    `'${holder}' keeps the address of 'x', which exists during this call only: read after it, it reaches freed memory`;

  it("warns for an in/out, a global and a reference, refuses a result and an output", () => {
    const source = `${INTERFACES}VAR_GLOBAL gi : I; gs : ST; gr : REFERENCE TO FX; gp : REF_TO FX; END_VAR
FUNCTION F1 : I
VAR x : FX; s : ST; a : ARRAY[0..1] OF FX; END_VAR
VAR_OUTPUT q : I; END_VAR
VAR_IN_OUT z : I; END_VAR
z := s.f; gi := a[1]; gs.i := x; gr REF= x; gp := REF(x);
END_FUNCTION
FUNCTION F2 : REFERENCE TO INT
VAR x : INT := 5; END_VAR
F2 REF= x;
END_FUNCTION
${main("r : INT; t : I;", "r := F2(); t := F1(z := t);")}`;
    expect(
      errorsOf(source.replace("z := s.f;", "F1 := x; q := x; z := s.f;")),
    ).toEqual([refused("F1", "x"), refused("q", "x")]);
    expect(warningsOf(source)).toEqual(
      expect.arrayContaining([
        outlives("z", "s.f"),
        outlives("gi", "a"),
        outlives("gs.i", "x"),
        keeps("gr"),
        keeps("gp"),
        keeps("F2"),
      ]),
    );
  });

  it("warns for a member set in a METHOD, refuses it for a PROPERTY", () => {
    const source = `${INTERFACES}FUNCTION_BLOCK FC
VAR m : I; END_VAR
METHOD PUBLIC S
VAR_INPUT x : FX; END_VAR
VAR_INST k : I; END_VAR
m := x; k := x;
END_METHOD
PROPERTY P : I
GET
VAR y : FX; END_VAR
P := y;
END_GET
END_PROPERTY
END_FUNCTION_BLOCK
${main("c : FC;", "c();")}`;
    expect(errorsOf(source)).toEqual([refused("P", "y")]);
    expect(warningsOf(source.replace("P := y;", ""))).toEqual(
      expect.arrayContaining([outlives("m", "x"), outlives("k", "x")]),
    );
  });

  it("says nothing where the instance or the holder is another", () => {
    const source = `${INTERFACES}VAR_GLOBAL gx : FX; END_VAR
FUNCTION F1 : I
VAR x : FX; li : I; lr : REFERENCE TO FX; lp : POINTER TO FX; ls : ST; END_VAR
VAR_INPUT r : REFERENCE TO FX; i : I; p : POINTER TO FX; END_VAR
VAR_IN_OUT io : FX; END_VAR
li := x; lr REF= x; ls.i := x;
F1 := r; F1 := i; F1 := p^; F1 := io; F1 := gx; F1 := ls.i; F1 := lp^; F1 := 0;
END_FUNCTION
FUNCTION_BLOCK FC
VAR m : I; f : FX; END_VAR
VAR_INPUT g : FX; END_VAR
METHOD PUBLIC S
VAR_INST k : FX; END_VAR
m := k; m := f; m := g;
END_METHOD
END_FUNCTION_BLOCK
${main("c : FC;", "c();")}`;
    expect(warningsOf(source).filter((w) => w.includes("outlives"))).toEqual(
      [],
    );
  });
});

describe("a derived instance for a VAR_INPUT of its base", () => {
  it("warns that the input is a copy of the base part", () => {
    const source = `${INTERFACES}FUNCTION FV : INT
VAR_INPUT x : FX; END_VAR
FV := x.G();
END_FUNCTION
FUNCTION FIO : INT
VAR_IN_OUT x : FX; END_VAR
FIO := x.G();
END_FUNCTION
FUNCTION FR : INT
VAR_INPUT x : REFERENCE TO FX; END_VAR
FR := x.G();
END_FUNCTION
FUNCTION_BLOCK FC
VAR_INPUT x : FX; END_VAR
METHOD PUBLIC M : INT
VAR_INPUT x : FX; END_VAR
M := x.G();
END_METHOD
END_FUNCTION_BLOCK
`;
    const warned = (body: string): number =>
      warningsOf(
        source + main("y : FY; x : FX; c : FC; r : INT;", body),
      ).filter((w) =>
        w.startsWith("Input 'x' is a copy of the FX part of this FY:"),
      ).length;
    expect(warned("r := FV(y);")).toBe(1);
    expect(warned("r := c.M(x := y); c(x := y);")).toBe(2);
    expect(warned("r := FV(x); r := FIO(y); r := FR(y); c(x := x);")).toBe(0);
  });
});

describe("PRIVATE members of a base", () => {
  const privateMethod = `FUNCTION_BLOCK FA
METHOD PRIVATE M : INT
M := 1;
END_METHOD
END_FUNCTION_BLOCK
`;

  it("refuses OVERRIDE of a PRIVATE METHOD", () => {
    const derived = `FUNCTION_BLOCK FD EXTENDS FA
METHOD PUBLIC OVERRIDE M : INT
M := 2;
END_METHOD
END_FUNCTION_BLOCK
${main("d : FD;", "d();")}`;
    const message =
      "Method 'M' of FUNCTION_BLOCK 'FD' cannot override the one of 'FA', which is PRIVATE to it";
    expect(errorsOf(privateMethod + derived)).toEqual([message]);
    expect(errorsOf(derived, { libraries: [library(privateMethod)] })).toEqual([
      message,
    ]);
  });

  it("does not lend a PRIVATE accessor to a derived block's PROPERTY", () => {
    const base = BLOCK.replace("PROPERTY X", "PROPERTY PRIVATE X").replace(
      /METHOD[^]*END_METHOD\n/,
      "",
    );
    const derived = (accessor: string): string =>
      `${base}FUNCTION_BLOCK FD EXTENDS FA\nPROPERTY PUBLIC X : INT\n${accessor}\nEND_PROPERTY\nEND_FUNCTION_BLOCK\n`;
    expect(
      errorsOf(derived("GET\nX := 9;\nEND_GET") + main("d : FD;", "d.X := 3;")),
    ).toEqual(["Property 'X' of 'FD' is read-only (no SET accessor)."]);
    expect(
      errorsOf(derived("SET\nEND_SET") + main("d : FD; r : INT;", "r := d.X;")),
    ).toEqual(["Property 'X' of 'FD' has no GET accessor"]);
  });

  const hidden = (use: string, type = "INT := 4"): string =>
    `VAR_GLOBAL v : ${type}; END_VAR
FUNCTION_BLOCK FI VAR_INPUT i : INT; END_VAR END_FUNCTION_BLOCK
FUNCTION_BLOCK FA
VAR PRIVATE v : ${type}; END_VAR
END_FUNCTION_BLOCK
FUNCTION_BLOCK FD EXTENDS FA
METHOD PUBLIC G : INT
${use}
END_METHOD
END_FUNCTION_BLOCK
${main("d : FD; r : INT;", "r := d.G();")}`;
  it.each([
    ["G := v;", undefined],
    ["v := 3;", undefined],
    ["v(i := 1);", "FI"],
  ])(
    "takes the global in %s, and refuses it where only the PRIVATE variable has the name",
    (use, type) => {
      const message =
        "'v' is a PRIVATE variable of FUNCTION_BLOCK 'FA'; only 'FA' itself can access it";
      const source = hidden(use, type);
      const alone = source.replace(/^VAR_GLOBAL.*\n/, "");
      // The library form of PRIVATE sections needs no TwinCAT feature
      expect(errorsOf(source, { dialect: "iec-3" })).toEqual([]);
      expect(errorsOf(alone, { dialect: "iec-3" })).toEqual([message]);
    },
  );
});

describe.skipIf(!hasGpp)("object orientation values — g++ e2e", () => {
  let tempDir: string;
  let pchPath: string;
  let count = 0;
  beforeAll(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-oopvalues-"));
    pchPath = createPCH(tempDir);
  });
  afterAll(() => fs.rmSync(tempDir, { recursive: true, force: true }));

  /** The INT variables `names` of Main after one run, or the fault it ends with. */
  const run = (source: string, names: string, options?: Options): string => {
    const result = build(source, options);
    expect(result.errors).toEqual([]);
    const shown = names
      .split(" ")
      .map((n) => `(int)p.${n.toUpperCase()}`)
      .join(` << " " << `);
    return compileAndRunStandalone({
      tempDir,
      pchPath,
      headerCode: result.headerCode,
      cppCode: result.cppCode,
      testName: `oop_values_${count++}`,
      mainCode: `#include <iostream>
int main() {
  strucpp::Program_MAIN p;
  try { p.run(); } catch (const std::exception& e) { std::cout << e.what(); return 0; }
  std::cout << ${shown};
}
`,
    });
  };

  it("binds what a REFERENCE TO property and a pointer in a value refer to", () => {
    const source = `TYPE S : STRUCT p : POINTER TO INT; r : REFERENCE TO INT; END_STRUCT END_TYPE
FUNCTION_BLOCK FH
VAR n : INT := 4; f : S; END_VAR
PROPERTY P : S
GET
f.p := ADR(n); f.r REF= n; P := f;
END_GET
END_PROPERTY
PROPERTY Q : REFERENCE TO INT
GET
Q REF= n;
END_GET
END_PROPERTY
END_FUNCTION_BLOCK
${main("h : FH; q : REFERENCE TO INT; r1, r2, r3 : INT;", "q REF= h.P.p^; r1 := q; q REF= h.P.r; r2 := q; q REF= h.Q; q := 8; r3 := h.Q;")}`;
    expect(run(source, "r1 r2 r3")).toBe("4 4 8");
  });

  const chain = `FUNCTION_BLOCK FA
METHOD PRIVATE M : INT
VAR_INPUT i : INT; END_VAR
M := i + 1;
END_METHOD
METHOD PUBLIC CallA : INT
CallA := M(10) + THIS^.M(i := 20);
END_METHOD
PROPERTY PRIVATE P : INT
GET
VAR z : INT := 3; END_VAR
P := z;
END_GET
END_PROPERTY
METHOD PUBLIC PA : INT
PA := P + THIS^.P;
END_METHOD
END_FUNCTION_BLOCK
`;
  const derived = `FUNCTION_BLOCK FD EXTENDS FA
METHOD PUBLIC M : INT
VAR_INPUT i : INT; END_VAR
M := i * 100;
END_METHOD
PROPERTY PUBLIC P : INT
GET
VAR z : INT := 7; END_VAR
P := z;
END_GET
END_PROPERTY
END_FUNCTION_BLOCK
FUNCTION_BLOCK FE EXTENDS FD
METHOD PUBLIC M : INT
VAR_INPUT i : INT; END_VAR
M := -1;
END_METHOD
END_FUNCTION_BLOCK
FUNCTION V : INT
VAR_INPUT b : REFERENCE TO FD; END_VAR
V := b.M(1);
END_FUNCTION
${main("d : FD; e : FE; r1, r2, r3, r4, r5 : INT;", "r1 := d.CallA(); r2 := d.PA(); r3 := d.M(1); r4 := d.P; r5 := V(e);")}`;

  it("calls a base's own PRIVATE METHOD and PROPERTY, and a PUBLIC one through a reference", () => {
    expect(run(chain + derived, "r1 r2 r3 r4 r5")).toBe("32 6 100 7 -1");
  });

  it("does so in a library's block", () => {
    expect(
      run(derived, "r1 r2 r3 r4 r5", {
        libraries: [library(chain.replaceAll("THIS^", "THIS"))],
      }),
    ).toBe("32 6 100 7 -1");
  });

  it("takes a derived METHOD of another result type than the PRIVATE one", () => {
    const source = `FUNCTION_BLOCK FA
METHOD PRIVATE M : INT
M := 5;
END_METHOD
METHOD PUBLIC C : INT
C := M();
END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK FD EXTENDS FA
METHOD PUBLIC M : BOOL
M := TRUE;
END_METHOD
END_FUNCTION_BLOCK
${main("d : FD; b : BOOL; r1 : INT;", "b := d.M(); r1 := d.C();")}`;
    expect(run(source, "b r1", { dialect: "iec-3" })).toBe("1 5");
  });

  it("reaches the global through VAR_EXTERNAL beside a base's PRIVATE variable", () => {
    const source = `VAR_GLOBAL v : INT := 4; END_VAR
FUNCTION_BLOCK FA
VAR PRIVATE v : INT := 9; END_VAR
METHOD PUBLIC A : INT
A := v;
END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK FD EXTENDS FA
VAR_EXTERNAL v : INT; END_VAR
METHOD PUBLIC G : INT
v := v + 1; G := v;
END_METHOD
END_FUNCTION_BLOCK
${main("d : FD; r1, r2 : INT;", "r1 := d.G(); r2 := d.A();")}`;
    expect(run(source, "r1 r2", { dialect: "iec-3" })).toBe("5 9");
  });

  it.each([
    ["SR", "", "v := X;"],
    ["AL", "", "v := X;"],
    ["INT(0..5)", "", "v := X;"],
    ["SR", "VAR z : INT; END_VAR", "z := X; v := z;"],
  ])(
    "checks the range of a value SET into a PROPERTY of %s %s",
    (type, vars, set) => {
      const source = (
        value: string,
      ): string => `TYPE SR : INT(0..5); AL : SR; END_TYPE
FUNCTION_BLOCK FA
VAR v : INT; END_VAR
PROPERTY X : ${type}
GET
X := 1;
END_GET
SET
${vars}
${set}
END_SET
END_PROPERTY
METHOD PUBLIC G : INT
G := v;
END_METHOD
END_FUNCTION_BLOCK
${main("a : FA; r1 : INT;", `r1 := ${value}; a.X := r1; r1 := a.G();`)}`;
      expect(run(source("4"), "r1")).toBe("4");
      expect(run(source("9"), "r1")).toMatch(
        /^Value 9 outside 0\.\.5 stored in/,
      );
    },
  );
});
