// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * What the compiler refuses in a CONFIGURATION, its RESOURCEs and what they
 * reach, instead of leaving it to g++.
 */
import { describe, it, expect } from "vitest";
import { compile } from "../../src/index.js";

const PROGRAMS = `PROGRAM PA
VAR n : INT; END_VAR
n := n + 1;
END_PROGRAM
PROGRAM PB
VAR n : INT; END_VAR
n := n + 1;
END_PROGRAM
`;

const TYPES = `TYPE E1 : (red, green); END_TYPE
TYPE S1 : STRUCT a : INT; END_STRUCT; END_TYPE
FUNCTION FX : INT
FX := 1;
END_FUNCTION
`;

const configuration = (
  globals: string,
  resourceGlobals = "",
  instances = "PROGRAM ia WITH T1 : PA;",
): string => `CONFIGURATION Cfg
${globals === "" ? "" : `VAR_GLOBAL ${globals} END_VAR`}
RESOURCE R ON PLC
${resourceGlobals === "" ? "" : `VAR_GLOBAL ${resourceGlobals} END_VAR`}
TASK T1(INTERVAL := T#10ms, PRIORITY := 1);
${instances}
END_RESOURCE
END_CONFIGURATION
`;

const errorsOf = (source: string): string[] =>
  compile(source).errors.map((e) => e.message);

describe("names and types of CONFIGURATION and RESOURCE globals", () => {
  it.each([
    ["c : INT := zz;", "Undeclared variable 'zz'"],
    ["c : INT := Nof(1);", "Undeclared function 'Nof'"],
    ["c : E1 := zork;", "Undeclared variable 'zork'"],
    ["c : ARRAY[0..1] OF INT := [zz, 1];", "Undeclared variable 'zz'"],
    ["c : S1 := (a := zz);", "Undeclared variable 'zz'"],
    ["c : INT := FX;", "'FX' names a function; call it with 'FX(...)'"],
    ["c : UNK;", "Undefined type 'UNK' in "],
    ["c : ARRAY[0..1] OF UNK;", "Undefined type 'UNK' in "],
    ["c : REF_TO UNK;", "Undefined type 'UNK' in "],
    ["c : FX;", "Undefined type 'FX' in "],
  ])("refuses %s", (global, message) => {
    for (const config of [configuration(global), configuration("", global)]) {
      const errors = errorsOf(TYPES + PROGRAMS + config);
      expect(errors).toHaveLength(1);
      expect(errors[0]).toContain(message);
    }
  });

  it("names the block that declares the type", () => {
    expect(errorsOf(PROGRAMS + configuration("c : UNK;"))).toEqual([
      "Undefined type 'UNK' in CONFIGURATION 'Cfg'",
    ]);
    expect(errorsOf(PROGRAMS + configuration("", "c : UNK;"))).toEqual([
      "Undefined type 'UNK' in RESOURCE 'R'",
    ]);
  });

  it("accepts every kind of name a global's value can have", () => {
    const source = `${TYPES}VAR_GLOBAL CONSTANT K : INT := 3; END_VAR
${PROGRAMS}${configuration(
      "a : INT := K; b : INT := a + FX(); e : E1 := green; f : E1 := E1#red; s : S1 := (a := K); z : UDINT := SIZEOF(S1); p : REF_TO INT := REF(a);",
      "r : INT := a;",
    )}`;
    expect(errorsOf(source)).toEqual([]);
  });

  it.each(["c : PB;", "c : ARRAY[0..1] OF PB;"])(
    "refuses a global of a PROGRAM type: %s",
    (global) => {
      const message =
        "VAR_GLOBAL 'c' cannot hold the PROGRAM 'PB'; a PROGRAM is instantiated in a RESOURCE";
      expect(errorsOf(PROGRAMS + configuration(global))).toContain(message);
      expect(errorsOf(PROGRAMS + configuration("", global))).toContain(message);
      expect(errorsOf(`VAR_GLOBAL ${global} END_VAR\n${PROGRAMS}`)).toContain(
        message,
      );
    },
  );

  it("accepts a reference to a PROGRAM", () => {
    expect(errorsOf(PROGRAMS + configuration("c : REF_TO PB;"))).toEqual([]);
  });
});

describe("a METHOD's VAR_EXTERNAL", () => {
  const withExternal = (external: string): string => `FUNCTION_BLOCK FB
METHOD PUBLIC M : INT
VAR_EXTERNAL ${external} END_VAR
M := 1;
END_METHOD
END_FUNCTION_BLOCK
${PROGRAMS}${configuration("c : INT := 4;")}`;

  it("needs a global of its name and type", () => {
    expect(errorsOf(withExternal("zz : INT;"))).toEqual([
      "VAR_EXTERNAL 'zz' in method 'FB.M' has no matching VAR_GLOBAL declaration",
    ]);
    expect(errorsOf(withExternal("c : DINT;"))).toEqual([
      "Type mismatch for VAR_EXTERNAL 'c' in method 'FB.M': expected 'INT' but found 'DINT'",
    ]);
    expect(errorsOf(withExternal("c : INT;"))).toEqual([]);
  });

  it("does not reach another RESOURCE's global from a PROGRAM's method", () => {
    const source = `PROGRAM PA
METHOD M : INT
VAR_EXTERNAL q : INT; END_VAR
M := q;
END_METHOD
VAR n : INT; END_VAR
n := M();
END_PROGRAM
CONFIGURATION Cfg
RESOURCE R1 ON PLC
VAR_GLOBAL q : INT; END_VAR
END_RESOURCE
RESOURCE R2 ON PLC
PROGRAM ia : PA;
END_RESOURCE
END_CONFIGURATION
`;
    const { errors } = compile(source, { features: ["+program_methods"] });
    expect(errors.map((e) => e.message)).toContain(
      "Program instance 'ia' of RESOURCE 'R2' reaches 'q', a global of RESOURCE 'R1'",
    );
  });
});

describe("program instances and CONFIGURATIONs", () => {
  it.each(["ia", "IA"])("refuses a second instance named %s", (name) => {
    const errors = errorsOf(
      PROGRAMS +
        configuration(
          "",
          "",
          `PROGRAM ia WITH T1 : PA; PROGRAM ${name} WITH T1 : PB;`,
        ),
    );
    expect(errors).toEqual([
      `Duplicate program instance '${name}' in RESOURCE 'R'`,
    ]);
  });

  it("refuses two CONFIGURATIONs of one name", () => {
    expect(errorsOf(PROGRAMS + configuration("") + configuration(""))).toEqual([
      "Duplicate CONFIGURATION 'Cfg'",
    ]);
  });

  it("says that a second CONFIGURATION is not debugged or built", () => {
    const second = configuration("").replace("Cfg", "C2");
    const result = compile(PROGRAMS + configuration("") + second);
    expect(result.errors).toEqual([]);
    expect(result.warnings.map((w) => w.message)).toEqual([
      "CONFIGURATION 'C2' is compiled, but its program instances are not in the debug table nor in the program --build makes: these take the first CONFIGURATION, 'Cfg'",
    ]);
  });
});

describe("located variables", () => {
  const program = (declaration: string): string =>
    `PROGRAM PA\nVAR ${declaration} END_VAR\nVAR n : INT; END_VAR\nn := 1;\nEND_PROGRAM\n`;

  it.each([
    [
      "a AT %MW65536 : INT;",
      "Located variable 'a' at %MW65536 is past the last index of the process image, 65535",
    ],
    [
      "a AT %MW65535 : ARRAY[0..1] OF INT;",
      "Located variable 'a' at %MW65535 ends at index 65536 past the last index of the process image, 65535",
    ],
    [
      "a AT %MX65535.7 : ARRAY[0..1] OF BOOL;",
      "Located variable 'a' at %MX65535.7 ends at index 65536 past the last index of the process image, 65535",
    ],
    [
      "a AT %MW1 : REF_TO INT;",
      "Located variable 'a' at %MW1 cannot be placed: a pointer or reference holds an address of this program, which has no place in the process image.",
    ],
    [
      "a AT %MW1 : ARRAY[0..1] OF REF_TO INT;",
      "Located variable 'a' at %MW1 cannot be placed: a pointer or reference holds an address of this program, which has no place in the process image.",
    ],
  ])("refuses %s", (declaration, message) => {
    expect(errorsOf(program(declaration))).toEqual([message]);
    expect(errorsOf(PROGRAMS + configuration(declaration))).toEqual([message]);
  });

  it("accepts the last address of each kind", () => {
    expect(
      errorsOf(
        program(
          "a AT %MW65535 : INT; b AT %MX65535.7 : BOOL; c AT %QW65534 : ARRAY[0..1] OF INT;",
        ),
      ),
    ).toEqual([]);
  });
});
