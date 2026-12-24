// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * Object-oriented forms the checker refuses instead of leaving them to g++:
 * the address of a PROPERTY's value, operators on interfaces, a block holding
 * itself, interface prototypes that differ, an inherited METHOD that is not
 * PUBLIC, and an interface given an instance returned by value.
 */
import { describe, expect, it } from "vitest";
import * as fs from "fs";
import { compile } from "../../src/index.js";

const TWINCAT = (
  JSON.parse(
    fs.readFileSync(
      new URL("../../dialects/twincat3.json", import.meta.url),
      "utf8",
    ),
  ) as { features: string[] }
).features.map((f) => `+${f.replace(/^\+/, "")}`);

type Options = Parameters<typeof compile>[1];
const IN_TWINCAT: Options = { features: TWINCAT };
const SETS: Array<[string, Options]> = [
  ["default", {}],
  ["TwinCAT", IN_TWINCAT],
  ["iec-3", { dialect: "iec-3" }],
];

const errorsOf = (source: string, options: Options = {}): string[] =>
  compile(source, { headerFileName: "g.hpp", ...options }).errors.map(
    (e) => e.message,
  );

const PROPERTY_BLOCKS = `TYPE S : STRUCT a : INT; b : ARRAY[0..2] OF INT; END_STRUCT END_TYPE
INTERFACE I
PROPERTY Q : INT
GET END_GET
END_PROPERTY
PROPERTY QR : REFERENCE TO INT
GET END_GET
END_PROPERTY
END_INTERFACE
FUNCTION_BLOCK FX
VAR_OUTPUT o : INT; END_VAR
END_FUNCTION_BLOCK
FUNCTION_BLOCK FA IMPLEMENTS I
VAR_INPUT v : INT := 7; s1 : S; x1 : FX; me : I; END_VAR
PROPERTY PUBLIC Q : INT
GET
Q := v;
END_GET
END_PROPERTY
PROPERTY PUBLIC QR : REFERENCE TO INT
GET
QR REF= v;
END_GET
END_PROPERTY
PROPERTY PUBLIC PS : S
GET
PS := s1;
END_GET
END_PROPERTY
PROPERTY PUBLIC PP : POINTER TO INT
GET
PP := ADR(v);
END_GET
END_PROPERTY
PROPERTY PUBLIC PX : FX
GET
PX := x1;
END_GET
END_PROPERTY
PROPERTY PUBLIC PI : I
GET
PI := me;
END_GET
END_PROPERTY
END_FUNCTION_BLOCK
PROGRAM Main
VAR y : FA; p : POINTER TO INT; r : REF_TO INT; it : I; pp : POINTER TO POINTER TO INT; ps : POINTER TO S; k : INT; pi : POINTER TO I; END_VAR
`;

describe("the address of a PROPERTY's value", () => {
  const refused = (what: string, property: string): string =>
    `${what}() needs a variable, not the value PROPERTY '${property}' gives: its getter returns a copy; assign it to a variable first`;
  it.each([
    ["p := ADR(y.Q);", "ADR", "Q"],
    ["p := ADR((y.Q));", "ADR", "Q"],
    ["r := REF(y.Q);", "REF", "Q"],
    ["p := ADR(it.Q);", "ADR", "Q"],
    ["p := ADR(y.PI.Q);", "ADR", "Q"],
    ["p := ADR(y.PS.a);", "ADR", "PS"],
    ["p := ADR(y.PS.b[1]);", "ADR", "PS"],
    ["ps := ADR(y.PS);", "ADR", "PS"],
    ["pp := ADR(y.PP);", "ADR", "PP"],
    ["p := ADR(y.PX.o);", "ADR", "PX"],
    ["pi := ADR(y.PI);", "ADR", "PI"],
    ["k := MEMCPY(ADR(k), ADR(y.Q), 2);", "ADR", "Q"],
  ])("refuses %s", (statement, what, property) => {
    expect(
      errorsOf(`${PROPERTY_BLOCKS}${statement}\nEND_PROGRAM\n`, IN_TWINCAT),
    ).toEqual([refused(what, property)]);
  });

  it("refuses the own one, bare and through THIS^, also over a global", () => {
    expect(
      errorsOf(
        `VAR_GLOBAL P : INT := 3; END_VAR
FUNCTION_BLOCK FA
VAR q : POINTER TO INT := ADR(THIS^.P); END_VAR
PROPERTY PUBLIC P : INT
GET
P := 4;
END_GET
END_PROPERTY
METHOD PUBLIC M : INT
q := ADR(P);
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main
VAR y : FA; k : INT; END_VAR
k := y.M();
END_PROGRAM
`,
        IN_TWINCAT,
      ),
    ).toEqual([refused("ADR", "P"), refused("ADR", "P")]);
  });
});

const INTERFACES = `INTERFACE I
METHOD M : INT
END_METHOD
END_INTERFACE
INTERFACE J EXTENDS I
END_INTERFACE
INTERFACE K
END_INTERFACE
FUNCTION_BLOCK FX IMPLEMENTS J
METHOD PUBLIC M : INT
M := 1;
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main
VAR q : I; j1 : J; k1 : K; b : BOOL; f : FX; a : ARRAY[0..1] OF I; END_VAR
`;

describe("operators on interface variables", () => {
  const program = (statement: string): string =>
    `${INTERFACES}${statement}\nEND_PROGRAM\n`;
  const operator = (op: string): string =>
    `Operator '${op}' does not apply to interface I; an interface is only compared with = and <>`;
  const instance =
    "Cannot compare I with an instance of FX; store the instance in a variable of interface I and compare that";
  for (const [set, options] of SETS) {
    it.each([
      ["b := q > q;", operator(">")],
      ["b := a[0] >= a[1];", operator(">=")],
      ["b := q < NULL;", operator("<")],
      ["b := q AND b;", operator("AND")],
      ["b := (q) XOR q;", operator("XOR")],
      ["b := NOT q;", operator("NOT")],
      ["q := -q;", operator("-")],
      ["q := q + 1;", operator("+")],
      ["b := q = f;", instance],
      ["b := f <> q;", instance],
      [
        "b := q = k1;",
        "Cannot compare I with K: neither interface extends the other",
      ],
    ])(`refuses %s (${set})`, (statement, message) => {
      expect(errorsOf(program(statement), options)).toEqual([message]);
    });

    it(`compares related interfaces, NULL and 0 (${set})`, () => {
      expect(
        errorsOf(
          program(
            "b := q = j1; b := j1 <> a[0]; b := q = NULL; b := q <> 0; b := k1 = k1;",
          ),
          options,
        ),
      ).toEqual([]);
    });
  }
});

describe("a FUNCTION_BLOCK that holds itself", () => {
  const holds = (block: string, path: string): string =>
    `FUNCTION_BLOCK '${block}' holds an instance of itself (${path}); a block may refer to its own type only through REF_TO, POINTER TO, REFERENCE TO or an interface`;
  const block = (name: string, vars: string, base = ""): string =>
    `FUNCTION_BLOCK ${name}${base === "" ? "" : ` EXTENDS ${base}`}\n${vars}\nEND_FUNCTION_BLOCK\n`;
  const MAIN = "PROGRAM Main\nVAR m : FA; END_VAR\nEND_PROGRAM\n";
  for (const [set, options] of SETS) {
    it.each([
      [block("FA", "VAR x : FA; END_VAR"), holds("FA", "FA.X -> FA")],
      [block("FA", "VAR_INPUT x : FA; END_VAR"), holds("FA", "FA.X -> FA")],
      [
        block("FA", "VAR_OUTPUT x : ARRAY[0..1] OF FA; END_VAR"),
        holds("FA", "FA.X -> FA"),
      ],
      [
        block("FA", "VAR x : FB; END_VAR") + block("FB", "", "FA"),
        holds("FA", "FA.X -> FB EXTENDS FA"),
      ],
      [
        block("FA", "VAR x : FB; END_VAR") + block("FB", "VAR y : FA; END_VAR"),
        holds("FA", "FA.X -> FB.Y -> FA"),
      ],
      [
        `TYPE S : STRUCT f : FA; END_STRUCT END_TYPE\n${block("FA", "VAR x : S; END_VAR")}`,
        "TYPE 'S' holds itself (S.F -> FA.X -> S); a STRUCT or alias may refer to itself only through POINTER TO or REFERENCE TO",
      ],
    ])(`refuses %s (${set})`, (blocks, message) => {
      expect(errorsOf(blocks + MAIN, options)).toEqual([message]);
    });
  }

  it("refuses a VAR_INST of its own type, and leaves an EXTENDS cycle to its own error", () => {
    const vars = "METHOD PUBLIC M : INT\nVAR_INST t : FA; END_VAR\nEND_METHOD";
    expect(errorsOf(block("FA", vars) + MAIN)).toEqual([
      holds("FA", "FA.M.T -> FA"),
    ]);
    expect(
      errorsOf(block("FA", "", "FB") + block("FB", "", "FA") + MAIN).filter(
        (m) => !m.startsWith("Circular EXTENDS"),
      ),
    ).toEqual([]);
  });

  it("takes references to its own type and a METHOD's local", () => {
    expect(
      errorsOf(
        block(
          "FA",
          "VAR p : REF_TO FA; END_VAR\nVAR_IN_OUT io : FA; END_VAR\nMETHOD PUBLIC M : INT\nVAR t : FA; END_VAR\nEND_METHOD",
        ) + "PROGRAM Main\nEND_PROGRAM\n",
      ),
    ).toEqual([]);
  });
});

describe("prototypes an interface and its bases declare twice", () => {
  const itf = (name: string, method: string, bases = ""): string =>
    `INTERFACE ${name}${bases === "" ? "" : ` EXTENDS ${bases}`}\n${method}\nEND_INTERFACE\n`;
  const method = (result: string, vars = ""): string =>
    `METHOD M : ${result}\n${vars}\nEND_METHOD`;
  const input = (type: string): string => `VAR_INPUT x : ${type}; END_VAR`;
  const main = (used: string): string =>
    `PROGRAM Main\nVAR q : ${used}; END_VAR\nEND_PROGRAM\n`;
  for (const [set, options] of SETS) {
    it.each([
      ["DINT", "", "it returns DINT, the other INT"],
      ["INT", input("DINT"), "it has 1 parameter(s), the other 0"],
    ])(
      `refuses the result or inputs %s %s (${set})`,
      (result, vars, detail) => {
        expect(
          errorsOf(
            itf("A", method("INT")) +
              itf("B", method(result, vars), "A") +
              main("B"),
            options,
          ),
        ).toEqual([
          `Method 'M' of INTERFACE 'B' does not match the one of its base 'A': ${detail}`,
        ]);
      },
    );

    it(`refuses two bases that differ, once (${set})`, () => {
      expect(
        errorsOf(
          itf("A", method("INT", input("INT"))) +
            itf("B", method("INT", input("DINT"))) +
            itf("C", "", "A, B") +
            itf("D", "", "C") +
            main("D"),
          options,
        ),
      ).toEqual([
        "Method 'M' of INTERFACE 'A' does not match the one of the other base 'B': parameter 1 'x' is INT, the other's 'x' is DINT",
      ]);
    });
  }

  it("refuses a PROPERTY of another type", () => {
    const property = (type: string): string =>
      `PROPERTY P : ${type}\nGET END_GET\nEND_PROPERTY`;
    expect(
      errorsOf(
        itf("A", property("INT")) + itf("B", property("DINT"), "A") + main("B"),
        IN_TWINCAT,
      ),
    ).toEqual([
      "Property 'P' of INTERFACE 'B' does not match the one of its base 'A': it is DINT, the other INT",
    ]);
  });
});

describe("an inherited METHOD for an interface", () => {
  const source = (access: string): string => `INTERFACE I
METHOD M : INT
END_METHOD
END_INTERFACE
FUNCTION_BLOCK FA
METHOD ${access} M : INT
M := 5;
END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK FB EXTENDS FA IMPLEMENTS I
END_FUNCTION_BLOCK
PROGRAM Main
VAR y : FB; a : I; r : INT; END_VAR
a := y; r := a.M();
END_PROGRAM
`;
  for (const [set, options] of SETS) {
    it(`must be PUBLIC (${set})`, () => {
      for (const access of ["PRIVATE", "PROTECTED"]) {
        expect(errorsOf(source(access), options)).toEqual([
          `FUNCTION_BLOCK 'FB' implements 'I' but does not provide method 'M': the one it inherits is ${access}, an interface's is PUBLIC`,
        ]);
      }
      expect(errorsOf(source("PUBLIC"), options)).toEqual([]);
    });
  }

  it("written without an access specifier says why it is PROTECTED under iec-3", () => {
    expect(errorsOf(source(""), { dialect: "iec-3" })).toEqual([
      "FUNCTION_BLOCK 'FB' implements 'I' but does not provide method 'M': the one it inherits is PROTECTED (it has no access specifier, which IEC 61131-3 reads as PROTECTED), an interface's is PUBLIC",
    ]);
    expect(errorsOf(source(""))).toEqual([]);
  });
});

const INSTANCE_BLOCKS = `TYPE S : STRUCT i1 : I; f1 : FX; END_STRUCT END_TYPE
INTERFACE I
METHOD G : INT
END_METHOD
END_INTERFACE
FUNCTION_BLOCK FX IMPLEMENTS I
VAR_INPUT n : INT := 5; END_VAR
METHOD PUBLIC G : INT
G := n;
END_METHOD
END_FUNCTION_BLOCK
FUNCTION FG : INT
VAR_INPUT i : I; END_VAR
FG := i.G();
END_FUNCTION
FUNCTION_BLOCK FA
VAR_INPUT x1 : FX; itf : I; s1 : S; END_VAR
METHOD PUBLIC X : FX
X := x1;
END_METHOD
METHOD PUBLIC XR : REFERENCE TO FX
XR REF= x1;
END_METHOD
METHOD PUBLIC XP : POINTER TO FX
XP := ADR(x1);
END_METHOD
METHOD PUBLIC XI : I
XI := x1;
END_METHOD
METHOD PUBLIC XS : S
XS := s1;
END_METHOD
METHOD PUBLIC Me : REFERENCE TO FA
Me REF= THIS^;
END_METHOD
PROPERTY PUBLIC P : FX
GET
P := x1;
END_GET
END_PROPERTY
PROPERTY PUBLIC PR : REFERENCE TO FX
GET
PR REF= x1;
END_GET
END_PROPERTY
PROPERTY PUBLIC IP : I
GET
IP := itf;
END_GET
SET
itf := IP;
END_SET
END_PROPERTY
END_FUNCTION_BLOCK
FUNCTION FF : FX
END_FUNCTION
PROGRAM Main
VAR a : FA; f : FX; r1,r2,r3,r4,r5,r6,r7,r8 : INT; q : I; s : S; b : BOOL; aa : ARRAY[0..1] OF I; END_VAR
`;

describe("an interface given an instance returned by value", () => {
  it.each([
    "q := a.X();",
    "q := FF();",
    "q := a.P;",
    "a.IP := a.X();",
    "s.i1 := FF();",
    "aa[1] := (FF());",
    "q := a.XS().f1;",
    "q := a.Me().P;",
    "q := a.Me().X();",
    "q := SEL(b, f, a.x1);",
  ])("refuses %s", (statement) => {
    expect(
      errorsOf(`${INSTANCE_BLOCKS}${statement}\nEND_PROGRAM\n`, IN_TWINCAT),
    ).toEqual([
      "Cannot assign FX to I: the instance is a copy that ends with the statement; store it in a variable first",
    ]);
  });

  it.each(["r1 := FG(a.X());", "r1 := FG(i := a.P);"])(
    "takes the argument of %s, which lasts as long as the call",
    (statement) => {
      expect(
        errorsOf(`${INSTANCE_BLOCKS}${statement}\nEND_PROGRAM\n`, IN_TWINCAT),
      ).toEqual([]);
    },
  );
});

describe("a PRIVATE or ABSTRACT FB_init", () => {
  it("stays PRIVATE for a call from outside", () => {
    expect(
      errorsOf(
        `FUNCTION_BLOCK FA
VAR_OUTPUT v : INT; END_VAR
METHOD PRIVATE FB_init : BOOL
v := v + 1;
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main
VAR x1 : FA; END_VAR
x1.FB_init(FALSE, FALSE);
END_PROGRAM
`,
        IN_TWINCAT,
      ),
    ).toEqual([
      "Cannot call PRIVATE method 'FB_init' of 'FA' from outside 'FA'.",
    ]);
  });

  it("must be provided when a base leaves it open", () => {
    expect(
      errorsOf(
        `FUNCTION_BLOCK ABSTRACT FA
METHOD PUBLIC ABSTRACT FB_init : BOOL
VAR_INPUT bInitRetains : BOOL; bInCopyCode : BOOL; END_VAR
END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK FB EXTENDS FA
END_FUNCTION_BLOCK
PROGRAM Main
VAR x1 : FB; END_VAR
END_PROGRAM
`,
        IN_TWINCAT,
      ),
    ).toEqual([
      "FUNCTION_BLOCK 'FB' does not provide the ABSTRACT method 'FB_init' of 'FA'; declare 'FB' ABSTRACT or give it one",
    ]);
  });
});
