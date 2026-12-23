// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * What the TwinCAT profile refuses beside NULL, FB_init lists, VAR_INST initial
 * values and ACTIONs over a library's METHODs.
 */
import { describe, expect, it } from "vitest";
import * as fs from "fs";
import { compile } from "../../src/index.js";
import { compileStlib } from "../../src/library/library-compiler.js";
import type { StlibArchive } from "../../src/library/library-manifest.js";

const FEATURES = (
  JSON.parse(
    fs.readFileSync(
      new URL("../../dialects/twincat3.json", import.meta.url),
      "utf8",
    ),
  ) as { features: string[] }
).features.map((f) => `+${f.replace(/^\+/, "")}`);

const errorsOf = (source: string, libraries: StlibArchive[] = []): string[] =>
  compile(source, {
    features: FEATURES,
    libraries,
    headerFileName: "generated.hpp",
  }).errors.map((e) => e.message);

const program = (variables: string, body: string): string =>
  `PROGRAM Main\nVAR ${variables} END_VAR\n${body}\nEND_PROGRAM\n`;

describe("NULL where no address stands", () => {
  it.each([
    ["INT", "x := NULL;", "Cannot assign NULL to INT"],
    ["DWORD", "x := NULL;", "Cannot assign NULL to DWORD"],
    ["STRING", "x := NULL;", "Cannot assign NULL to STRING"],
    ["E_Q", "x := NULL;", "Cannot assign NULL to E_Q"],
    ["ST_Q", "x := NULL;", "Cannot assign NULL to ST_Q"],
    ["BOOL", "b := x = NULL;", "Cannot compare BOOL with NULL"],
    ["STRING", "b := x = NULL;", "Cannot compare STRING with NULL"],
  ])("refuses it for %s: %s", (type, body, message) => {
    expect(
      errorsOf(
        "TYPE E_Q : (qa, qb); END_TYPE\nTYPE ST_Q : STRUCT k : INT; END_STRUCT END_TYPE\n" +
          program(`x : ${type}; b : BOOL;`, body),
      ),
    ).toEqual([message]);
  });

  it("reads the value of an enumeration that has one named Null", () => {
    expect(
      errorsOf(
        "TYPE E_N : (Null, One); END_TYPE\n" +
          program("p : POINTER TO INT; e : E_N;", "e := NULL; p := 0;"),
      ),
    ).toEqual([]);
    // The value is an integer, not the null reference
    const { cppCode } = compile(
      "TYPE E_N : (Null, One); END_TYPE\n" +
        program("p : POINTER TO INT;", "p := NULL;"),
      { features: FEATURES, headerFileName: "generated.hpp" },
    );
    expect(cppCode).toContain("strucpp::selected_address(E_N::NULL)");
  });

  it("takes it for 64-bit integers, REAL and pointers", () => {
    expect(
      errorsOf(
        program(
          "a : LWORD; c : ULINT; d : REAL; p : POINTER TO INT; v : PVOID;",
          "a := NULL; c := NULL; d := NULL; p := NULL; v := NULL;",
        ),
      ),
    ).toEqual([]);
  });
});

describe("FB_init lists of an array of instances", () => {
  const block = `FUNCTION_BLOCK FA
VAR n : INT; END_VAR
METHOD FB_init : BOOL
VAR_INPUT bInitRetains, bInCopyCode : BOOL; a : INT; END_VAR
n := a;
END_METHOD
END_FUNCTION_BLOCK
TYPE AF : ARRAY[0..2] OF FA; END_TYPE
`;
  it.each([
    ["ARRAY[0..1] OF ARRAY[0..1] OF FA[(1), (2)]", 4, 2],
    ["ARRAY[0..1] OF ARRAY[0..1] OF FA[(1), (2), (3), (4), (5)]", 4, 5],
    ["AF[(1), (2)]", 3, 2],
    ["ARRAY[0..1] OF AF[(1), (2)]", 6, 2],
  ])("counts the instances of %s", (type, instances, lists) => {
    expect(errorsOf(block + program(`u : ${type};`, ";"))).toEqual([
      `'u' has ${instances} instances but ${lists} lists of init arguments`,
    ]);
  });
});

describe("VAR_INST initial values", () => {
  it("refuses one that reads its own variable", () => {
    expect(
      errorsOf(
        `FUNCTION_BLOCK FB
VAR q : INT := 3; END_VAR
METHOD M : INT
VAR_INST q : INT := q + 1; END_VAR
M := q;
END_METHOD
END_FUNCTION_BLOCK
${program("f : FB; i : INT;", "i := f.M();")}`,
      ),
    ).toContain(
      "The initial value of VAR_INST variable 'q' reads the variable itself",
    );
  });
});

describe("ACTIONs and the members of a library base", () => {
  const library = compileStlib(
    [
      {
        fileName: "LA.st",
        source: `FUNCTION_BLOCK FB_B
VAR_OUTPUT n : INT; END_VAR
METHOD Go : INT
Go := 1;
END_METHOD
ACTION A1
n := 2;
END_ACTION
END_FUNCTION_BLOCK
`,
      },
    ],
    { name: "LA", version: "1.0.0", namespace: "la", features: FEATURES },
  ).archive;
  it.each([
    [
      "ACTION Go\n;\nEND_ACTION",
      "ACTION GO has the same name as a METHOD of FB_D",
    ],
    [
      "METHOD A1 : INT\nA1 := 1;\nEND_METHOD",
      "ACTION A1 of FB_B cannot be overridden by a METHOD of FB_D",
    ],
    [
      "ACTION n\n;\nEND_ACTION",
      "ACTION N has the same name as a variable of FB_D",
    ],
  ])("refuses %s", (member, message) => {
    expect(
      errorsOf(
        `FUNCTION_BLOCK FB_D EXTENDS FB_B\n${member}\nEND_FUNCTION_BLOCK\n${program("f : FB_D;", "f();")}`,
        [library],
      ),
    ).toEqual([message]);
  });
});

describe("NULL by the type it meets", () => {
  it("is refused as a number without its feature", () => {
    const messages = (body: string, features: string[]): string[] =>
      compile(program("x : LWORD; f : REAL; b : BOOL; p : REF_TO INT;", body), {
        dialect: "iec-3",
        features,
        headerFileName: "generated.hpp",
      }).errors.map((e) => e.message);
    expect(messages("x := NULL;", [])).toEqual(["Cannot assign NULL to LWORD"]);
    expect(messages("b := f = NULL;", [])).toEqual([
      "Cannot compare REAL with NULL",
    ]);
    expect(messages("p := NULL; b := p = NULL;", [])).toEqual([]);
    expect(messages("x := NULL; b := f = NULL;", ["+null_as_number"])).toEqual(
      [],
    );
  });

  it("is taken by a result that is a pointer, in every dialect", () => {
    const source =
      "FUNCTION GP : REF_TO INT\nGP := NULL;\nEND_FUNCTION\n" +
      program("b : BOOL;", "b := GP() = NULL;");
    expect(errorsOf(source)).toEqual([]);
    expect(
      compile(source, { dialect: "iec-3", headerFileName: "g.hpp" }).errors,
    ).toEqual([]);
    expect(
      errorsOf(
        "FUNCTION GI : INT\nGI := NULL;\nEND_FUNCTION\n" +
          program("n : INT;", "n := GI();"),
      ),
    ).toEqual(["Cannot assign NULL to INT"]);
  });

  it.each([
    ["i := NULL;", "Cannot assign E_N to I_X"],
    ["i := e;", "Cannot assign E_N to I_X"],
    ["b := i = e;", "Cannot compare I_X with E_N"],
    ["FI(e);", "Cannot assign E_N to I_X"],
  ])("refuses an enumeration for an interface: %s", (body, message) => {
    expect(
      errorsOf(
        "TYPE E_N : (Aa, Null); END_TYPE\nINTERFACE I_X\nMETHOD M : INT\nEND_METHOD\nEND_INTERFACE\n" +
          "FUNCTION FI : INT\nVAR_INPUT i : I_X; END_VAR\nFI := 1;\nEND_FUNCTION\n" +
          program("i : I_X; e : E_N; b : BOOL;", body),
      ),
    ).toEqual([message]);
  });

  it("refuses a variable of a 32-bit enumeration in a pointer, not a value of it", () => {
    const at = (body: string, features = FEATURES): string[] =>
      compile(
        "TYPE E_W : (wa, wb := 5) DINT; END_TYPE\n" +
          "FUNCTION FP : INT\nVAR_INPUT p : POINTER TO INT; END_VAR\nFP := 1;\nEND_FUNCTION\n" +
          program(
            "p : POINTER TO INT; e : E_W; END_VAR VAR CONSTANT KE : E_W := E_W.wb;",
            body,
          ),
        { features, headerFileName: "generated.hpp" },
      ).errors.map((e) => e.message);
    const refused =
      "An enumeration (E_W) is not an address; a POINTER TO takes ADR(...), another pointer or 0";
    expect(at("p := e;")).toEqual([refused]);
    expect(at("FP(e);")).toEqual([refused]);
    expect(at("p := E_W.wb;")).toEqual([]);
    expect(at("p := wb;")).toEqual([]);
    expect(at("p := KE;")).toEqual([]);
    expect(at("p := MOVE(E_W.wb);")).toEqual([]);
    expect(at("p := MAX(E_W.wa, E_W.wb);")).toEqual([]);
    expect(at("p := E_W.wb + 1;")).toEqual([]);
    expect(at("p := MOVE(e);")).not.toEqual([]);
    expect(at("p := e + 1;")).not.toEqual([]);
    expect(
      at(
        "p := E_W.wb;",
        FEATURES.filter((f) => f !== "+integer_into_pointer"),
      ),
    ).toEqual([refused]);
  });

  it("warns of an enumeration stored in a pointer", () => {
    const { errors, warnings } = compile(
      "TYPE E_N : (Aa, Bb); END_TYPE\n" +
        program("p : POINTER TO INT; e : E_N;", "p := e;"),
      { features: FEATURES, headerFileName: "generated.hpp" },
    );
    expect(errors).toEqual([]);
    expect(warnings.map((w) => w.message)).toContain(
      "An enumeration (E_N) is stored as an address in a POINTER TO; take ADR(...) of a variable, or 0",
    );
  });
});

describe("a member a library STRUCT does not have", () => {
  const library = compileStlib(
    [
      {
        source:
          "TYPE ST_B : STRUCT y : INT; END_STRUCT END_TYPE\nTYPE ST_L EXTENDS ST_B : STRUCT z : INT; END_STRUCT END_TYPE\n",
        fileName: "la.st",
      },
    ],
    { name: "LA", version: "1.0.0", namespace: "la", features: FEATURES },
  ).archive;
  it("is refused, an inherited one is not", () => {
    const at = (field: string): string[] =>
      errorsOf(program("s : ST_L; n : INT;", `n := s.${field};`), [library]);
    expect(at("y")).toEqual([]);
    expect(at("z")).toEqual([]);
    expect(at("nope")).toEqual(["STRUCT 'ST_L' has no member 'nope'"]);
  });
});
