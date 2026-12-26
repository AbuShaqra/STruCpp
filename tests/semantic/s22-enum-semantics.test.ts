// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * S22 item 4: TwinCAT/CODESYS enumeration conversions with integers and bit
 * strings, comparisons (also between enumerations), array indexes, and
 * unqualified members of inline enumerations in initializers and targets;
 * assigning one enumeration as another is refused in every dialect.
 */
import { describe, it, expect } from "vitest";
import { compile, compileStlib } from "../../src/index.js";

type Options = Parameters<typeof compile>[1];

const SOURCE = `TYPE E_INT : INT (A := 0, B := 1); END_TYPE
TYPE E_DINT : DINT (X := 0, Y := 2); END_TYPE
TYPE E_WORD : WORD (W0 := 0, W1 := 1); END_TYPE
TYPE S : STRUCT e : E_INT; END_STRUCT END_TYPE
FUNCTION TakeInt : INT
VAR_INPUT v : INT; END_VAR
TakeInt := v + 1;
END_FUNCTION
FUNCTION TakeEnum : INT
VAR_INPUT v : E_INT; END_VAR
TakeEnum := TO_INT(v);
END_FUNCTION
PROGRAM Main
VAR
  e : E_INT;
  r : E_DINT;
  w : E_WORD;
  i : INT;
  wd : WORD;
  ok : BOOL;
  arr : ARRAY[0..3] OF INT := [10, 20, 30, 40];
  initInt : E_INT := 2;
  initSame : E_INT := E_INT#B;
  initArr : ARRAY[0..1] OF E_INT := [1, E_INT#B];
  initStruct : S := (e := 2);
END_VAR
e := 1;
e := i;
e := wd;
w := 1;
wd := e;
i := e;
i := TakeInt(e);
i := TakeEnum(1);
ok := e = r;
ok := e = w;
ok := e = 1;
ok := wd = e;
arr[e] := 5;
arr[E_WORD#W1] := 6;
END_PROGRAM
`;

describe("S22 item 4: enumeration semantics", () => {
  it("accepts integer and bit-string enum assignments, comparisons and array indexes in the default flavour", () => {
    const r = compile(SOURCE, { headerFileName: "generated.hpp" });
    expect(r.errors.map((e) => e.message)).toEqual([]);
    expect(r.cppCode).toContain("static_cast<");
  });

  it("refuses cross-enumeration initializers, assignments and call arguments in every dialect", () => {
    const types = `TYPE E_INT : INT (A := 0, B := 1); END_TYPE
TYPE E_DINT : DINT (X := 0, Y := 2); END_TYPE
TYPE E_WORD : WORD (W0 := 0, W1 := 1); END_TYPE
FUNCTION TakeEnum : INT
VAR_INPUT v : E_INT; END_VAR
TakeEnum := TO_INT(v);
END_FUNCTION
FUNCTION_BLOCK FB
VAR_INPUT v : E_INT; END_VAR
END_FUNCTION_BLOCK
PROGRAM Main
`;
    const initSource = `${types}VAR
  initOther : E_DINT := E_INT#B;
  initArr : ARRAY[0..1] OF E_INT := [E_INT#A, E_DINT#Y];
END_VAR
END_PROGRAM
`;
    const bodySource = `${types}VAR e : E_INT; r : E_DINT; w : E_WORD; i : INT; END_VAR
e := r;
w := e;
i := TakeEnum(E_DINT#Y);
END_PROGRAM
`;
    for (const options of [
      {},
      { dialect: "iec-3" as const },
      { strict: true },
    ]) {
      const messages = (source: string): string[] =>
        compile(source, {
          headerFileName: "generated.hpp",
          ...options,
        }).errors.map((e) => e.message);
      expect(messages(initSource), JSON.stringify(options)).toEqual([
        "Cannot assign E_INT to E_DINT",
        "Cannot assign E_DINT to E_INT",
      ]);
      expect(messages(bodySource), JSON.stringify(options)).toEqual([
        "Cannot assign E_DINT to E_INT",
        "Cannot assign E_INT to E_WORD",
        "Cannot assign E_DINT to parameter 'v' of type E_INT",
      ]);
    }
  });

  it("refuses a different enumeration as a VAR_IN_OUT or VAR_IN_OUT CONSTANT argument", () => {
    const source = `TYPE E1 : INT (A := 0, B := 1); END_TYPE
TYPE E2 : INT (X := 0, Y := 1); END_TYPE
FUNCTION FI : INT
VAR_IN_OUT v : E1; END_VAR
FI := TO_INT(v);
END_FUNCTION
FUNCTION FC : INT
VAR_IN_OUT CONSTANT v : E1; END_VAR
FC := TO_INT(v);
END_FUNCTION
PROGRAM Main
VAR x2 : E2; i : INT; END_VAR
i := FI(x2);
i := FC(x2);
END_PROGRAM
`;
    for (const options of [
      { features: ["+var_in_out_constant"] },
      { strict: true, features: ["+var_in_out_constant"] },
      { dialect: "iec-3" as const, features: ["+var_in_out_constant"] },
    ]) {
      expect(
        compile(source, {
          headerFileName: "generated.hpp",
          ...options,
        }).errors.map((e) => e.message),
        JSON.stringify(options),
      ).toEqual([
        "Cannot assign E2 to parameter 'v' of type E1",
        "Cannot assign E2 to E1",
      ]);
    }
  });

  it("refuses enumeration literals and enumerators as writable VAR_IN_OUT arguments", () => {
    const source = `TYPE E1 : INT (A := 0, B := 1); END_TYPE
TYPE E2 : INT (X := 0, Y := 1); END_TYPE
FUNCTION FI : INT
VAR_IN_OUT v : E1; END_VAR
FI := TO_INT(v);
END_FUNCTION
FUNCTION_BLOCK FB
VAR_IN_OUT v : E1; END_VAR
END_FUNCTION_BLOCK
PROGRAM Main
VAR i : INT; e1 : E1; fb : FB; END_VAR
i := FI(E2#Y);
i := FI(E2.Y);
i := FI(Y);
i := FI(E1#B);
i := FI(e1);
fb(v := E2#Y);
END_PROGRAM
`;
    const enumValue =
      "VAR_IN_OUT 'v' must be bound to a variable, not an enumeration value";
    for (const options of [
      { features: ["+enum_dot_qualify"] },
      { strict: true, features: ["+enum_dot_qualify"] },
      {
        dialect: "iec-3" as const,
        features: ["+enum_dot_qualify"],
      },
    ]) {
      expect(
        compile(source, {
          headerFileName: "generated.hpp",
          ...options,
        }).errors.map((e) => e.message),
        JSON.stringify(options),
      ).toEqual(Array.from({ length: 5 }, () => enumValue));
    }
  });

  it("refuses whole-array assignment between arrays of distinct enumerations", () => {
    const source = `TYPE E1 : INT (A := 0, B := 1); END_TYPE
TYPE E2 : INT (X := 0, Y := 1); END_TYPE
PROGRAM Main
VAR arr1 : ARRAY[0..1] OF E1; arr2 : ARRAY[0..1] OF E2; END_VAR
arr1 := arr2;
END_PROGRAM
`;
    for (const options of [
      {},
      { dialect: "iec-3" as const },
      { strict: true },
    ]) {
      expect(
        compile(source, {
          headerFileName: "generated.hpp",
          ...options,
        }).errors.map((e) => e.message),
        JSON.stringify(options),
      ).toEqual([
        "Cannot store ARRAY[0..1] OF E2 in a variable of type ARRAY[0..1] OF E1",
      ]);
    }
  });

  it("refuses whole-array variable initializers between arrays of distinct enumerations", () => {
    const source = `TYPE E1 : INT (A := 0, B := 1); END_TYPE
TYPE E2 : INT (X := 0, Y := 1); END_TYPE
TYPE A1 : ARRAY[0..1] OF E1; END_TYPE
TYPE A2 : ARRAY[0..1] OF E2; END_TYPE
TYPE S : STRUCT a : A1; END_STRUCT END_TYPE
FUNCTION FE : A2
FE[0] := E2#X;
FE[1] := E2#Y;
END_FUNCTION
PROGRAM Main
VAR
  arr2 : A2;
  arr1 : A1 := arr2;
  s : S := (a := arr2);
  r : A1 := FE();
END_VAR
END_PROGRAM
`;
    for (const options of [
      {},
      { dialect: "iec-3" as const },
      { strict: true },
    ]) {
      expect(
        compile(source, {
          headerFileName: "generated.hpp",
          ...options,
        }).errors.map((e) => e.message),
        JSON.stringify(options),
      ).toEqual(
        Array.from(
          { length: 3 },
          () =>
            "Cannot store ARRAY[0..1] OF E2 in a variable of type ARRAY[0..1] OF E1",
        ),
      );
    }
  });

  it("checks named-array type-alias defaults and nested row literals", () => {
    const types = `TYPE E1 : INT (A := 0, B := 1); END_TYPE
TYPE E2 : INT (X := 0, Y := 1); END_TYPE
`;
    const named = (defaultValue: string): string =>
      `${types}TYPE AA : ARRAY[0..1] OF E1; END_TYPE
TYPE EA : AA := ${defaultValue}; END_TYPE
PROGRAM Main END_PROGRAM
`;
    const rows = (defaultValue: string): string =>
      `${types}TYPE EA : ARRAY[0..1, 0..1] OF E1 := ${defaultValue}; END_TYPE
PROGRAM Main END_PROGRAM
`;
    const struct = (defaultValue: string): string =>
      `${types}TYPE S : STRUCT a : E1; END_STRUCT END_TYPE
TYPE SA : ARRAY[0..1] OF S := ${defaultValue}; END_TYPE
PROGRAM Main END_PROGRAM
`;
    for (const options of [
      {},
      { dialect: "iec-3" as const },
      { strict: true },
    ]) {
      expect(
        compile(named("[E2#Y]"), {
          headerFileName: "generated.hpp",
          ...options,
        }).errors.map((e) => e.message),
        JSON.stringify(options),
      ).toEqual(["Cannot assign E2 to E1"]);
      expect(
        compile(named("[E1#B]"), {
          headerFileName: "generated.hpp",
          ...options,
        }).errors,
        JSON.stringify(options),
      ).toEqual([]);
      expect(
        compile(rows("[[E2#Y]]"), {
          headerFileName: "generated.hpp",
          ...options,
        }).errors.map((e) => e.message),
        JSON.stringify(options),
      ).toEqual(["Cannot assign E2 to E1"]);
      expect(
        compile(struct("[(a := E2#Y)]"), {
          headerFileName: "generated.hpp",
          ...options,
        }).errors.map((e) => e.message),
        JSON.stringify(options),
      ).toEqual(["Cannot assign E2 to E1"]);
      expect(
        compile(struct("[(a := E1#B)]"), {
          headerFileName: "generated.hpp",
          ...options,
        }).errors,
        JSON.stringify(options),
      ).toEqual([]);
    }
    const built = compileStlib(
      [
        {
          fileName: "L.st",
          source: `${types}TYPE AA : ARRAY[0..1] OF E1; END_TYPE
TYPE EA : AA := [E2#Y]; END_TYPE
TYPE S : STRUCT a : E1; END_STRUCT END_TYPE
TYPE SA : ARRAY[0..1] OF S := [(a := E2#Y)]; END_TYPE`,
        },
      ],
      { name: "L", version: "1.0.0", namespace: "l" },
    );
    expect(built.errors.map((e) => e.message)).toEqual([
      "Cannot assign E2 to E1",
      "Cannot assign E2 to E1",
    ]);
  });

  it("checks array type-alias defaults element by element", () => {
    const types = `TYPE E1 : INT (A := 0, B := 1); END_TYPE
TYPE E2 : INT (X := 0, Y := 1); END_TYPE
`;
    const source = (defaultValue: string): string =>
      `${types}TYPE EA : ARRAY[0..1] OF E1 := ${defaultValue}; END_TYPE
PROGRAM Main END_PROGRAM
`;
    for (const options of [
      {},
      { dialect: "iec-3" as const },
      { strict: true },
    ]) {
      expect(
        compile(source("[E2#Y]"), {
          headerFileName: "generated.hpp",
          ...options,
        }).errors.map((e) => e.message),
        JSON.stringify(options),
      ).toEqual(["Cannot assign E2 to E1"]);
      expect(
        compile(source("[E1#B]"), {
          headerFileName: "generated.hpp",
          ...options,
        }).errors,
        JSON.stringify(options),
      ).toEqual([]);
    }
    expect(
      compile(source("[2]"), { headerFileName: "generated.hpp" }).errors,
    ).toEqual([]);
    for (const options of [{ dialect: "iec-3" as const }, { strict: true }]) {
      expect(
        compile(source("[2]"), {
          headerFileName: "generated.hpp",
          ...options,
        }).errors.map((e) => e.message),
        JSON.stringify(options),
      ).toEqual(["Cannot assign INT to E1"]);
    }
    const built = compileStlib(
      [
        {
          fileName: "L.st",
          source: `${types}TYPE EA : ARRAY[0..1] OF E1 := [E2#Y]; END_TYPE`,
        },
      ],
      { name: "L", version: "1.0.0", namespace: "l" },
    );
    expect(built.errors.map((e) => e.message)).toEqual([
      "Cannot assign E2 to E1",
    ]);
  });

  it("checks enumeration type defaults through aliases", () => {
    const types = `TYPE E1 : INT (A := 0, B := 1); END_TYPE
TYPE E2 : INT (X := 0, Y := 1); END_TYPE
`;
    const source = (aliasDecl: string): string =>
      `${types}TYPE E1A : ${aliasDecl}; END_TYPE
PROGRAM Main VAR a : E1A; END_VAR END_PROGRAM
`;
    for (const options of [
      {},
      { dialect: "iec-3" as const },
      { strict: true },
    ]) {
      expect(
        compile(source("E1 := E2#Y"), {
          headerFileName: "generated.hpp",
          ...options,
        }).errors.map((e) => e.message),
        JSON.stringify(options),
      ).toEqual(["Cannot assign E2 to E1"]);
      expect(
        compile(source("E1 := E1#B"), {
          headerFileName: "generated.hpp",
          ...options,
        }).errors,
        JSON.stringify(options),
      ).toEqual([]);
    }
    expect(
      compile(source("E1 := 2"), { headerFileName: "generated.hpp" }).errors,
    ).toEqual([]);
    for (const options of [{ dialect: "iec-3" as const }, { strict: true }]) {
      expect(
        compile(source("E1 := 2"), {
          headerFileName: "generated.hpp",
          ...options,
        }).errors.map((e) => e.message),
        JSON.stringify(options),
      ).toEqual(["Cannot assign INT to E1"]);
    }
    const built = compileStlib(
      [
        {
          fileName: "L.st",
          source: `${types}TYPE E1A : E1 := E2#Y; END_TYPE`,
        },
      ],
      { name: "L", version: "1.0.0", namespace: "l" },
    );
    expect(built.errors.map((e) => e.message)).toEqual([
      "Cannot assign E2 to E1",
    ]);
  });

  it("checks library FUNCTION enumeration inputs and in-outs", () => {
    const built = compileStlib(
      [
        {
          fileName: "L.st",
          source: `TYPE EL : INT (X := 0, Y := 1); END_TYPE
FUNCTION FL : INT
VAR_INPUT v : EL; END_VAR
FL := TO_INT(v);
END_FUNCTION
FUNCTION FI : INT
VAR_IN_OUT v : EL; END_VAR
FI := TO_INT(v);
END_FUNCTION
FUNCTION FC : INT
VAR_IN_OUT CONSTANT v : EL; END_VAR
FC := TO_INT(v);
END_FUNCTION`,
        },
      ],
      { name: "L", version: "1.0.0", namespace: "l" },
    );
    expect(built.errors).toEqual([]);
    const source = `TYPE EL2 : INT (Z := 0); END_TYPE
PROGRAM Main
VAR x2 : EL2; i : INT; END_VAR
i := FL(x2);
i := FL(EL2#Z);
i := FI(x2);
i := FC(x2);
END_PROGRAM
`;
    for (const options of [
      { features: ["+var_in_out_constant"] },
      { strict: true, features: ["+var_in_out_constant"] },
      { dialect: "iec-3" as const, features: ["+var_in_out_constant"] },
    ]) {
      expect(
        compile(source, {
          headerFileName: "generated.hpp",
          libraries: [built.archive!],
          ...options,
        }).errors.map((e) => e.message),
        JSON.stringify(options),
      ).toEqual([
        "Argument 'v' of 'FL' expects EL, got EL2",
        "Argument 'v' of 'FL' expects EL, got EL2",
        "Argument 'v' of 'FI' expects EL, got EL2",
        "Argument 'v' of 'FC' expects EL, got EL2",
      ]);
      expect(
        compile(
          `PROGRAM Main VAR e : EL; i : INT; END_VAR
i := FL(e);
i := FI(e);
i := FC(e);
END_PROGRAM`,
          {
            headerFileName: "generated.hpp",
            libraries: [built.archive!],
            ...options,
          },
        ).errors,
        JSON.stringify(options),
      ).toEqual([]);
    }
    const literals = `TYPE EL2 : INT (Z := 0); END_TYPE
PROGRAM Main VAR i : INT; END_VAR
i := FI(EL2#Z);
i := FI(EL#X);
END_PROGRAM`;
    expect(
      compile(literals, {
        headerFileName: "generated.hpp",
        libraries: [built.archive!],
      }).errors.map((e) => e.message),
    ).toEqual(["Argument 'v' of 'FI' expects EL, got EL2"]);
    for (const options of [{ strict: true }, { dialect: "iec-3" as const }]) {
      expect(
        compile(literals, {
          headerFileName: "generated.hpp",
          libraries: [built.archive!],
          ...options,
        }).errors.map((e) => e.message),
        JSON.stringify(options),
      ).toEqual([
        "VAR_IN_OUT 'v' must be bound to a variable, not an enumeration value",
        "VAR_IN_OUT 'v' must be bound to a variable, not an enumeration value",
      ]);
    }
  });

  it.each([
    ["iec-3", { dialect: "iec-3" }],
    ["strict", { strict: true }],
  ])("still refuses them under %s", (_, options: Options) => {
    const messages = compile(SOURCE, {
      headerFileName: "generated.hpp",
      ...options,
    }).errors.map((e) => e.message);
    expect(messages).toContain("Cannot assign INT to E_INT");
    expect(messages).toContain("Cannot assign E_INT to WORD");
    expect(messages).toContain(
      "Cannot compare E_INT with E_DINT; an enumeration compares only with a value of its own enumeration",
    );
    expect(messages).toContain("Array index must be an integer, got E_INT");
  });

  it("still refuses values that are neither integer, bit string nor enumeration", () => {
    const r = compile(
      `TYPE E : (A, B); END_TYPE
PROGRAM Main
VAR e : E; ok : BOOL; real : REAL; str : STRING; END_VAR
e := TRUE;
e := 'x';
real := e;
str := e;
END_PROGRAM`,
      { headerFileName: "generated.hpp" },
    );
    expect(r.errors.map((e) => e.message).sort()).toEqual(
      [
        "Cannot assign BOOL to E",
        "Cannot assign STRING to E",
        "Cannot assign E to REAL",
        "Cannot assign E to STRING",
      ].sort(),
    );
  });

  it("qualifies inline enumeration members in variable initializers", () => {
    const r = compile(
      `TYPE E_A : (idle, run); END_TYPE
FUNCTION_BLOCK FB
VAR
  x : (idle := 1, run := 2) := idle;
  y : E_A := idle;
END_VAR
END_FUNCTION_BLOCK
PROGRAM Main
VAR
  f : FB;
  z : (idle := 3, stop := 4) := idle;
END_VAR
IF z = idle THEN z := stop; END_IF;
END_PROGRAM`,
      { headerFileName: "generated.hpp" },
    );
    expect(r.errors.map((e) => e.message)).toEqual([]);
    expect(r.cppCode).toContain("__INLINE_ENUM_FB_X::IDLE");
    expect(r.cppCode).toContain("__INLINE_ENUM_MAIN_Z::IDLE");
  });

  it("does not report a declared enum's shared default or target as ambiguous beside an inline enum", () => {
    const r = compile(
      `TYPE E_A : (idle, run) := idle; END_TYPE
TYPE E_B : (idle, stop) := idle; END_TYPE
PROGRAM Main
VAR
  e : E_A;
  y : E_A := idle;
  x : (idle := 1, run := 2) := idle;
END_VAR
e := idle;
y := run;
END_PROGRAM`,
      { headerFileName: "generated.hpp" },
    );
    expect(r.errors.map((e) => e.message)).toEqual([]);
  });

  it("qualifies inline members passed to calls and CASE labels beside declared enums", () => {
    const r = compile(
      `TYPE E_A : (idle, run); END_TYPE
FUNCTION Take : INT VAR_INPUT a : E_A; END_VAR Take := 1; END_FUNCTION
PROGRAM Main
VAR
  x : (idle := 1, run := 2);
  i : INT;
END_VAR
i := Take(idle);
CASE x OF idle: i := 1; run: i := 2; END_CASE;
END_PROGRAM`,
      { headerFileName: "generated.hpp" },
    );
    expect(r.errors.map((e) => e.message)).toEqual([]);
  });
  it("resolves composite initializers, subscripted targets, function results, FB calls and method calls beside declared enums", () => {
    const r = compile(
      `TYPE E_A : (idle, run); END_TYPE
TYPE S : STRUCT e : E_A; END_STRUCT END_TYPE
FUNCTION Fn : E_A
VAR x : (idle := 1, stop := 2); END_VAR
Fn := idle;
END_FUNCTION
FUNCTION_BLOCK FB
VAR_INPUT v : E_A; END_VAR
METHOD M VAR_INPUT v : E_A; END_VAR END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main
VAR
  arr : ARRAY[0..1] OF E_A := [idle, run];
  s : S := (e := idle);
  z : E_A := (idle);
  x : (idle := 1, stop := 2);
  f : FB;
  a : ARRAY[0..1] OF E_A;
  ok : BOOL;
END_VAR
a[0] := idle;
ok := a[0] = idle;
f(idle);
f.M(v := idle);
f.M(idle);
z := Fn();
END_PROGRAM`,
      { headerFileName: "generated.hpp" },
    );
    expect(r.errors.map((e) => e.message)).toEqual([]);
  });

  it("converts subrange integers and enum values with casts in initializers and assignments", () => {
    const r = compile(
      `TYPE E : INT (A := 0, B := 1); END_TYPE
TYPE Range : INT (0..10); END_TYPE
TYPE SD : STRUCT
  a : E := 2;
  b : E := E#B;
END_STRUCT END_TYPE
PROGRAM Main
VAR
  r : Range;
  x : E := r;
  e : E;
  sd : SD;
END_VAR
e := r;
r := e;
x := r;
END_PROGRAM`,
      { headerFileName: "generated.hpp" },
    );
    expect(r.errors.map((e) => e.message)).toEqual([]);
    expect(r.headerCode).toMatch(/static_cast<(::strucpp::)?E>/);
    expect(r.cppCode).toMatch(/static_cast<(::strucpp::)?E>/);
  });
  it("binds named-then-positional, inherited and alias-receiver FB inputs", () => {
    const r = compile(
      `TYPE E_A : (idle, run); END_TYPE
TYPE FBA : FB; END_TYPE
FUNCTION_BLOCK FB
VAR_INPUT v : (idle := 1, stop := 2); n : INT; END_VAR
METHOD M VAR_INPUT n : INT; v : (idle := 1, stop := 2); END_VAR END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK Base VAR_INPUT v : E_A; END_VAR END_FUNCTION_BLOCK
FUNCTION_BLOCK Derived EXTENDS Base VAR_INPUT n : INT; END_VAR END_FUNCTION_BLOCK
FUNCTION Fn : INT
VAR_INPUT n : INT; v : (idle := 1, stop := 2); END_VAR
Fn := 1;
END_FUNCTION
PROGRAM Main
VAR
  x : (idle := 1, stop := 2);
  f : FB;
  fa : FBA;
  d : Derived;
  arr : ARRAY[0..0] OF Derived;
  i : INT;
END_VAR
f(n := 5, idle);
f.M(n := 5, idle);
fa(idle);
fa.M(v := idle);
d(idle, 5);
arr[0](idle, 5);
i := Fn(n := 2, idle);
END_PROGRAM`,
      { headerFileName: "generated.hpp" },
    );
    expect(r.errors.map((e) => e.message)).toEqual([]);
  });
});
