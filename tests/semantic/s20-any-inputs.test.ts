// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * S20 item 93: `VAR_INPUT v : ANY;` (and ANY_NUM, ANY_REAL, ...) in a user
 * FUNCTION was "Undefined type 'ANY'". It is now the descriptor
 * `__SYSTEM.AnyType` (typeclass, pvalue, diSize) in the body, and each
 * argument is checked against the generic type at the call. A generic type
 * anywhere else is refused, and under iec-3 everywhere
 * (tests/integration/s20-any-inputs-e2e.test.ts builds and runs the calls).
 */
import { describe, it, expect } from "vitest";
import { compile } from "../../src/index.js";
import { lowerAnyInputs } from "../../src/semantic/any-inputs.js";
import { compileStlib } from "../../src/library/library-compiler.js";
import { loadStlibArchive } from "../../src/library/library-loader.js";

const FUNCTIONS = `FUNCTION F_Any : DINT
VAR_INPUT v : ANY; END_VAR
VAR pi : POINTER TO INT; ps : POINTER TO STRING; s : STRING; END_VAR
F_Any := v.diSize;
IF v.typeclass = __SYSTEM.TYPE_CLASS.TYPE_INT THEN
  pi := v.pvalue;
  F_Any := pi^;
ELSIF v.typeclass = __SYSTEM.TYPE_CLASS.TYPE_STRING THEN
  ps := v.pvalue;
  s := ps^;
END_IF;
END_FUNCTION
FUNCTION F_Gen : INT
VAR_INPUT r : ANY_REAL; n : ANY_NUM; t : ANY_STRING; b : ANY_BIT; d : ANY_DATE; END_VAR
VAR c : __SYSTEM.TYPE_CLASS; a : __SYSTEM.AnyType; END_VAR
c := r.typeclass;
a := n;
CASE t.typeclass OF
  __SYSTEM.TYPE_CLASS.TYPE_STRING: F_Gen := 1;
  __SYSTEM.TYPE_CLASS.TYPE_WSTRING: F_Gen := 2;
END_CASE;
END_FUNCTION
FUNCTION F_Fwd : DINT
VAR_INPUT v : ANY_NUM; END_VAR
F_Fwd := F_Any(v);
END_FUNCTION
`;

const program = (body: string, decls = ""): string =>
  `${FUNCTIONS}TYPE E : (A, B); END_TYPE
TYPE S1 : STRUCT x : INT; END_STRUCT END_TYPE
PROGRAM Main
VAR i : INT; l : LREAL; r : REAL; st : STRING(10); ws : WSTRING; w : WORD;
  t : TIME; dt1 : DATE; k : DINT; e1 : E; s1 : S1; arr : ARRAY[0..1] OF INT;
  c : CHAR; p : POINTER TO INT;
${decls}END_VAR
${body}
END_PROGRAM`;

const messages = (
  source: string,
  options: { strict?: boolean; dialect?: string } = {},
): { errors: string[]; warnings: string[] } => {
  const r = compile(source, options);
  return {
    errors: r.errors.map((e) => `${e.line}:${e.column} ${e.message}`),
    warnings: r.warnings.map((e) => e.message),
  };
};

describe("S20 item 93: ANY inputs of a user FUNCTION", () => {
  it.each([[{}], [{ strict: true }]])(
    "accepts a variable of each class in it (%o)",
    (options) => {
      const r = messages(
        program(`k := F_Any(i);
k := F_Any(v := l);
k := F_Any(st);
k := F_Any(arr[1]);
k := F_Any(s1.x);
k := F_Any(p^);
i := F_Gen(r, k, ws, w, dt1);
i := F_Gen(l, l, st, w, t);
k := F_Fwd(i);`),
        options,
      );
      expect(r.errors).toEqual([]);
      expect(r.warnings.filter((w) => w.includes("ANY"))).toEqual([]);
    },
  );

  it("refuses an argument outside the input's class", () => {
    const r = messages(program(`i := F_Gen(i, st, l, w, dt1);`));
    expect(r.errors).toEqual([
      "34:12 Argument 'r' of 'F_Gen' expects ANY_REAL, got INT",
      "34:15 Argument 'n' of 'F_Gen' expects ANY_NUM, got STRING",
      "34:19 Argument 't' of 'F_Gen' expects ANY_STRING, got LREAL",
    ]);
  });

  it("refuses an argument that is no elementary value", () => {
    const r = messages(
      program(`k := F_Any(e1);
k := F_Any(s1);
k := F_Any(arr);
k := F_Any(c);`),
    );
    expect(r.errors).toEqual([
      "34:12 Argument 'v' of 'F_Any' is an enumeration: an ANY input takes an elementary value here",
      "35:12 Argument 'v' of 'F_Any' is of type S1: an ANY input takes an elementary value here",
      "36:12 Argument 'v' of 'F_Any' is of type ARRAY OF INT: an ANY input takes an elementary value here",
      "37:12 Argument 'v' of 'F_Any' is a CHAR, which has no __SYSTEM.TYPE_CLASS: an ANY input does not take it",
    ]);
  });

  it.each([[{}], [{ strict: true }], [{ dialect: "tc" }]])(
    "refuses a constant, an expression and a call result in every mode (user 2026-12-08) (%o)",
    (mode) => {
      const body = `k := F_Any(42);
k := F_Any(i + 1);
k := F_Any('abc');
k := F_Any(ABS(i));
k := F_Any(INT#5);
k := F_Any(w.3);`;
      const text = (at: string): string =>
        `${at} Argument 'v' of 'F_Any' is no variable: an ANY input takes a variable, whose address it passes; a constant or an expression is refused, as in TwinCAT`;
      const options =
        mode.dialect === "tc"
          ? {
              dialect: {
                id: "tc",
                name: "tc",
                extends: "iec-3",
                features: ["pointer_to" as const],
                semantics: {},
              },
            }
          : mode;
      const r = compile(program(body), options);
      expect(r.errors.map((e) => `${e.line}:${e.column} ${e.message}`)).toEqual(
        ["34:12", "35:12", "36:12", "37:12", "38:12", "39:12"].map(text),
      );
      expect(r.warnings.map((w) => w.message)).not.toContainEqual(
        expect.stringContaining("F_Any"),
      );
    },
  );

  it.each([[{}], [{ strict: true }]])(
    "refuses a named constant, an enumeration value and a PROPERTY in every mode (%o)",
    (mode) => {
      const source = `${FUNCTIONS}TYPE E : (A, B); END_TYPE
FUNCTION_BLOCK FB
VAR x : INT; END_VAR
PROPERTY P : INT
GET P := x;
END_GET
SET x := P;
END_SET
END_PROPERTY
END_FUNCTION_BLOCK
FUNCTION_BLOCK FB2
VAR_EXTERNAL CONSTANT gc : INT; END_VAR
VAR k : DINT; END_VAR
k := F_Any(gc);
END_FUNCTION_BLOCK
VAR_GLOBAL CONSTANT gc : INT := 5; END_VAR
PROGRAM Main
VAR k : DINT; fb : FB; END_VAR
VAR CONSTANT kc : INT := 3; END_VAR
k := F_Any(kc);
k := F_Any(gc);
k := F_Any(E.A);
k := F_Any(A);
k := F_Any(fb.P);
END_PROGRAM`;
      const constant = (at: string, name: string): string =>
        `${at} Argument 'v' of 'F_Any' is ${name}: an ANY input passes the address of a variable, through which the callee can write; a constant is refused`;
      expect(messages(source, mode).errors).toEqual([
        constant("46:12", "the constant 'kc'"),
        constant("47:12", "the constant 'gc'"),
        constant("48:12", "the enumeration value 'E.A'"),
        constant("49:12", "the enumeration value 'A'"),
        "50:12 Argument 'v' of 'F_Any' is no variable: an ANY input takes a variable, whose address it passes; a constant or an expression is refused, as in TwinCAT",
        constant("40:12", "the constant 'gc'"),
      ]);
    },
  );

  it("refuses a library's constant", () => {
    const lib = compileStlib(
      [
        {
          source: "VAR_GLOBAL CONSTANT LC : INT := 4; END_VAR",
          fileName: "c.st",
        },
      ],
      { name: "const-lib", version: "1.0.0", namespace: "const_lib" },
    );
    expect(lib.errors).toEqual([]);
    const r = compile(
      `${FUNCTIONS}PROGRAM Main
VAR k : DINT; END_VAR
k := F_Any(LC);
END_PROGRAM`,
      { libraries: [lib.archive] },
    );
    expect(r.errors.map((e) => `${e.line}:${e.column} ${e.message}`)).toEqual([
      "29:12 Argument 'v' of 'F_Any' is the constant 'LC': an ANY input passes the address of a variable, through which the callee can write; a constant is refused",
    ]);
  });

  it("types a FUNCTION's own result through members, elements and a dereference", () => {
    const r =
      messages(`${FUNCTIONS}TYPE S2 : STRUCT a : INT; b : ARRAY[0..1] OF INT; END_STRUCT END_TYPE
FUNCTION F_Self : REAL
VAR k : DINT; END_VAR
k := F_Any(F_Self);
END_FUNCTION
FUNCTION F_S : S2
VAR k : DINT; END_VAR
k := F_Any(F_S.a);
k := F_Any(F_S.b[1]);
k := F_Any(F_S.b);
END_FUNCTION
FUNCTION F_P : POINTER TO INT
VAR k : DINT; END_VAR
k := F_Any(F_P^);
k := F_Any(F_P);
END_FUNCTION`);
    expect(r.errors).toEqual([
      "36:12 Argument 'v' of 'F_Any' is an ARRAY: an ANY input takes an elementary value here",
      "41:12 Argument 'v' of 'F_Any' is a pointer or reference: an ANY input takes an elementary value here",
    ]);
  });

  it("adds no error to an undeclared name or a variable of an undefined type", () => {
    const r = messages(
      program(
        `k := F_Any(nosuch);
k := F_Any(x);`,
        "x : NoSuch;\n",
      ),
    );
    expect(r.errors).toEqual([
      "33:5 Undefined type 'NoSuch' in PROGRAM 'Main'",
      "35:12 Undeclared variable 'nosuch'",
    ]);
  });

  it("keeps its own error for a name of no known type no other error names", () => {
    // A program or a TYPE is no variable; nothing else refuses it here
    const r =
      messages(`${FUNCTIONS}TYPE S2 : STRUCT a : INT; END_STRUCT END_TYPE
PROGRAM Main
VAR k : DINT; END_VAR
k := F_Any(Main);
k := F_Any(S2);
END_PROGRAM`);
    expect(r.errors).toEqual(
      [
        ["30:12", "Main"],
        ["31:12", "S2"],
      ].map(
        ([at, name]) =>
          `${at} Argument 'v' of 'F_Any': the type of '${name}' is not known here, so its __SYSTEM.TYPE_CLASS cannot be given`,
      ),
    );
  });

  it("keeps its own error when an unrelated error elsewhere names the same name", () => {
    const r =
      messages(`${FUNCTIONS}TYPE S2 : STRUCT a : INT; END_STRUCT END_TYPE
PROGRAM Main
VAR k : DINT; s : S2; END_VAR
k := s.S2;
k := F_Any(S2);
END_PROGRAM`);
    expect(r.errors).toContainEqual(
      "31:12 Argument 'v' of 'F_Any': the type of 'S2' is not known here, so its __SYSTEM.TYPE_CLASS cannot be given",
    );
    expect(r.errors.filter((e) => e.startsWith("30:"))).not.toEqual([]);
    expect(r.errors.find((e) => e.startsWith("30:"))).toContain("'S2'");
  });

  it("keeps its own error beside an Undeclared or Undefined error of another POU or file", () => {
    const fbm = `FUNCTION_BLOCK FB_M
METHOD M : INT
M := 1;
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Other
VAR r : INT; z : f; END_VAR
r := F;
END_PROGRAM
`;
    const main = `${FUNCTIONS}PROGRAM Main
VAR r : DINT; f : FB_M; END_VAR
r := F_Any(f.M);
END_PROGRAM`;
    const notKnown =
      "Argument 'v' of 'F_Any': the type of 'f' is not known here, so its __SYSTEM.TYPE_CLASS cannot be given";
    const one = messages(fbm + main).errors;
    expect(one).toContain(`38:12 ${notKnown}`);
    expect(one).toContain("8:6 Undeclared variable 'F'");
    expect(one).toContain("7:18 Undefined type 'f' in PROGRAM 'Other'");
    const two = compile(main, {
      additionalSources: [{ source: fbm, fileName: "other.st" }],
    }).errors.map((e) => `${e.line}:${e.column} ${e.message}`);
    expect(two).toContain(`29:12 ${notKnown}`);
    expect(two).toContain("8:6 Undeclared variable 'F'");
  });

  it("adds no error beside the Undefined type of a pointer's target", () => {
    const r = messages(program("k := F_Any(q^);", "q : POINTER TO NoSuch;\n"));
    expect(r.errors).toEqual([
      "33:5 Undefined type 'NoSuch' in PROGRAM 'Main'",
    ]);
  });

  it("refuses a PROPERTY of a FUNCTION's result, and reports a member of a METHOD's result once", () => {
    const r =
      messages(`${FUNCTIONS}TYPE S2 : STRUCT a : INT; END_STRUCT END_TYPE
FUNCTION_BLOCK FB
VAR x : INT; M2 : S2; k : DINT; END_VAR
PROPERTY P : INT
GET P := x; END_GET
END_PROPERTY
METHOD M2 : INT
k := F_Any(M2.a);
END_METHOD
END_FUNCTION_BLOCK
FUNCTION F_FB : FB
VAR k : DINT; END_VAR
k := F_Any(F_FB.P);
END_FUNCTION`);
    expect(r.errors).toEqual([
      "39:12 Argument 'v' of 'F_Any' is no variable: an ANY input takes a variable, whose address it passes; a constant or an expression is refused, as in TwinCAT",
      "34:12 A value of type 'INT' has no member 'a'",
    ]);
  });

  it("refuses a VAR_EXTERNAL without CONSTANT bound to a CONSTANT global", () => {
    // The external itself is refused since S20 item 96
    const r = messages(`${FUNCTIONS}VAR_GLOBAL CONSTANT gc : INT := 5; END_VAR
FUNCTION_BLOCK FB
VAR_EXTERNAL gc : INT; END_VAR
VAR k : DINT; END_VAR
k := F_Any(gc);
END_FUNCTION_BLOCK`);
    expect(r.errors).toEqual([
      "31:12 Argument 'v' of 'F_Any' is the constant 'gc': an ANY input passes the address of a variable, through which the callee can write; a constant is refused",
      "29:14 VAR_EXTERNAL 'gc' names the VAR_GLOBAL CONSTANT 'gc': declare it VAR_EXTERNAL CONSTANT",
    ]);
  });

  it("refuses a PROPERTY through a REFERENCE TO, a POINTER TO, an element and a member", () => {
    const r = messages(`${FUNCTIONS}FUNCTION_BLOCK FB
VAR x : INT; END_VAR
PROPERTY P : INT
GET P := x; END_GET
SET x := P; END_SET
END_PROPERTY
END_FUNCTION_BLOCK
TYPE SW : STRUCT f : FB; END_STRUCT END_TYPE
PROGRAM Main
VAR k : DINT; pfb : POINTER TO FB; rfb : REFERENCE TO FB; afb : ARRAY[1..2] OF FB; sw : SW; END_VAR
k := F_Any(pfb^.P);
k := F_Any(rfb.P);
k := F_Any(afb[1].P);
k := F_Any(sw.f.P);
END_PROGRAM`);
    expect(r.errors).toEqual(
      ["37:12", "38:12", "39:12", "40:12"].map(
        (at) =>
          `${at} Argument 'v' of 'F_Any' is no variable: an ANY input takes a variable, whose address it passes; a constant or an expression is refused, as in TwinCAT`,
      ),
    );
  });

  it("refuses an inherited PROPERTY of a library FB named bare in a METHOD", () => {
    const lib = compileStlib(
      [
        {
          source: `FUNCTION_BLOCK LFB
VAR_OUTPUT o : INT; END_VAR
VAR x : INT; END_VAR
PROPERTY LP : INT
GET LP := x; END_GET
END_PROPERTY
END_FUNCTION_BLOCK`,
          fileName: "p.st",
        },
      ],
      { name: "prop-lib", version: "1.0.0", namespace: "prop_lib" },
    );
    expect(lib.errors).toEqual([]);
    const r = compile(
      `${FUNCTIONS}FUNCTION_BLOCK PF EXTENDS LFB
METHOD N : DINT
N := F_Any(LP);
N := F_Any(o);
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main
VAR f : PF; END_VAR
END_PROGRAM`,
      { libraries: [lib.archive] },
    );
    expect(r.errors.map((e) => `${e.line}:${e.column} ${e.message}`)).toEqual([
      "29:12 Argument 'v' of 'F_Any' is no variable: an ANY input takes a variable, whose address it passes; a constant or an expression is refused, as in TwinCAT",
    ]);
  });

  it("refuses a PROPERTY that hides a global of its name inside the FB, and accepts a local of the name", () => {
    const lib = compileStlib(
      [
        {
          source: `FUNCTION_BLOCK LFB
VAR x : INT; END_VAR
PROPERTY LP : INT
GET LP := x; END_GET
END_PROPERTY
END_FUNCTION_BLOCK`,
          fileName: "p.st",
        },
      ],
      { name: "prop-lib", version: "1.0.0", namespace: "prop_lib" },
    );
    expect(lib.errors).toEqual([]);
    const r = compile(
      `${FUNCTIONS}VAR_GLOBAL LP : INT; P : INT; END_VAR
FUNCTION_BLOCK PF EXTENDS LFB
VAR y : INT; END_VAR
PROPERTY P : INT
GET P := y; END_GET
END_PROPERTY
METHOD N : DINT
N := F_Any(LP);
N := F_Any(P);
END_METHOD
METHOD L : DINT
VAR LP : INT; END_VAR
L := F_Any(LP);
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main
VAR f : PF; k : DINT; END_VAR
k := F_Any(LP);
END_PROGRAM`,
      { libraries: [lib.archive] },
    );
    expect(r.errors.map((e) => `${e.line}:${e.column} ${e.message}`)).toEqual(
      ["34:12", "35:12"].map(
        (at) =>
          `${at} Argument 'v' of 'F_Any' is no variable: an ANY input takes a variable, whose address it passes; a constant or an expression is refused, as in TwinCAT`,
      ),
    );
  });

  it("refuses a PROPERTY of a library FB", () => {
    const lib = compileStlib(
      [
        {
          source: `FUNCTION_BLOCK LFB
VAR x : INT; END_VAR
PROPERTY LP : INT
GET LP := x; END_GET
END_PROPERTY
END_FUNCTION_BLOCK`,
          fileName: "p.st",
        },
      ],
      { name: "prop-lib", version: "1.0.0", namespace: "prop_lib" },
    );
    expect(lib.errors).toEqual([]);
    const r = compile(
      `${FUNCTIONS}PROGRAM Main
VAR k : DINT; fb : LFB; END_VAR
k := F_Any(fb.LP);
END_PROGRAM`,
      { libraries: [lib.archive] },
    );
    expect(r.errors.map((e) => `${e.line}:${e.column} ${e.message}`)).toEqual([
      "29:12 Argument 'v' of 'F_Any' is no variable: an ANY input takes a variable, whose address it passes; a constant or an expression is refused, as in TwinCAT",
    ]);
  });

  it("refuses a descriptor passed on to an input narrower than ANY", () => {
    const source = `FUNCTION F_R : INT
VAR_INPUT x : ANY_REAL; END_VAR
F_R := 1;
END_FUNCTION
FUNCTION F_Pass : INT
VAR_INPUT v : ANY; END_VAR
F_Pass := F_R(v);
END_FUNCTION`;
    expect(messages(source).errors).toEqual([
      "7:15 Argument 'x' of 'F_R' is an ANY descriptor, whose type is known only when the program runs: pass it to an input of type ANY",
    ]);
  });

  it("refuses a generic type anywhere but a VAR_INPUT of a FUNCTION, FUNCTION_BLOCK or METHOD", () => {
    const source = `FUNCTION F_O : INT
VAR_OUTPUT o : ANY; END_VAR
VAR_IN_OUT io : ANY_NUM; END_VAR
VAR loc : ANY_INT; pa : POINTER TO ANY; END_VAR
F_O := 1;
END_FUNCTION
FUNCTION F_S : ANY_NUM
VAR_INPUT x : INT; END_VAR
END_FUNCTION
PROGRAM PR
VAR_INPUT a : ANY; END_VAR
VAR b : ANY_BIT; END_VAR
END_PROGRAM
TYPE ST : STRUCT f : ANY; END_STRUCT END_TYPE`;
    expect(messages(source).errors).toEqual([
      "2:16 Generic type 'ANY' is not supported for VAR_OUTPUT 'o' of FUNCTION 'F_O': only a VAR_INPUT takes ANY or ANY_<type>",
      "3:17 Generic type 'ANY_NUM' is not supported for VAR_IN_OUT 'io' of FUNCTION 'F_O': only a VAR_INPUT takes ANY or ANY_<type>",
      "4:11 Generic type 'ANY_INT' is not supported for VAR 'loc' of FUNCTION 'F_O': only a VAR_INPUT takes ANY or ANY_<type>",
      "4:25 Generic type 'ANY' is not supported for VAR 'pa' of FUNCTION 'F_O': only a VAR_INPUT takes ANY or ANY_<type>",
      "7:16 Generic type 'ANY_NUM' is not supported as the result of FUNCTION 'F_S': only a VAR_INPUT takes ANY or ANY_<type>",
      "11:15 Generic type 'ANY' is not supported for VAR_INPUT 'a' of PROGRAM 'PR': only a VAR_INPUT of a FUNCTION, FUNCTION_BLOCK or METHOD takes ANY or ANY_<type>",
      "12:9 Generic type 'ANY_BIT' is not supported for VAR 'b' of PROGRAM 'PR': only a VAR_INPUT of a FUNCTION, FUNCTION_BLOCK or METHOD takes ANY or ANY_<type>",
      "14:22 Generic type 'ANY' is not supported here: only a VAR_INPUT of a FUNCTION, FUNCTION_BLOCK or METHOD takes ANY or ANY_<type>",
    ]);
  });

  it("refuses a referenced generic input", () => {
    const source = `FUNCTION F_P : INT
VAR_INPUT p : POINTER TO ANY; END_VAR
F_P := 1;
END_FUNCTION`;
    expect(messages(source).errors).toEqual([
      "2:15 Generic type 'ANY' cannot be referenced in VAR_INPUT 'p' of FUNCTION 'F_P': declare the input 'ANY' itself",
    ]);
  });

  it("refuses a generic input under iec-3, without an undefined-type error", () => {
    const source = `FUNCTION F_I : INT
VAR_INPUT v : ANY_NUM; END_VAR
F_I := 1;
END_FUNCTION`;
    expect(messages(source, { dialect: "iec-3" }).errors).toEqual([
      "2:15 Generic type 'ANY_NUM' in VAR_INPUT 'v' of FUNCTION 'F_I' is not IEC 61131-3 Ed. 3: ANY and ANY_<type> type only the standard functions' inputs",
    ]);
  });

  it("accepts it under a profile that extends iec-3 without pointer_to", () => {
    const source = `FUNCTION F_C : DINT
VAR_INPUT v : ANY; END_VAR
IF v.typeclass = __SYSTEM.TYPE_CLASS.TYPE_INT THEN F_C := v.diSize; END_IF
END_FUNCTION
PROGRAM Main
VAR i : INT; k : DINT; END_VAR
k := F_C(i);
END_PROGRAM`;
    const r = compile(source, {
      dialect: {
        id: "tc",
        name: "tc",
        extends: "iec-3",
        features: [],
        semantics: {},
      },
    });
    expect(r.errors).toEqual([]);
  });

  it("keeps a TYPE of a generic name declared by the sources", () => {
    const source = `TYPE ANY_NUM : INT; END_TYPE
FUNCTION F_T : INT
VAR_INPUT v : ANY_NUM; END_VAR
F_T := v + 1;
END_FUNCTION`;
    expect(messages(source).errors).toEqual([]);
  });
});

describe("S20 item 93: the lowering", () => {
  it("adds the __SYSTEM types only to a unit that uses them", () => {
    const used = compile(`FUNCTION F : INT
VAR_INPUT v : ANY; END_VAR
F := 1;
END_FUNCTION`);
    expect(
      used.ast?.types.filter((t) => t.systemType === true).map((t) => t.name),
    ).toEqual(["__SYSTEM_TYPE_CLASS", "__SYSTEM_ANYTYPE"]);
    const plain = compile(`FUNCTION F : INT
VAR_INPUT v : INT; END_VAR
F := 1;
END_FUNCTION`);
    expect(plain.ast?.types).toEqual([]);
  });

  it("returns no error for a unit without a generic type", () => {
    const r = compile(`PROGRAM P
VAR x : INT; END_VAR
x := ABS(x);
END_PROGRAM`);
    expect(r.ast).toBeDefined();
    expect(lowerAnyInputs(r.ast!, [], false)).toEqual([]);
  });
});

describe("S20 item 93: a library FUNCTION with an ANY input", () => {
  const lib = compileStlib(
    [
      {
        source: `FUNCTION F_Lib : DINT
VAR_INPUT v : ANY_INT; x : INT; END_VAR
F_Lib := v.diSize + x;
END_FUNCTION`,
        fileName: "lib.st",
      },
    ],
    { name: "any-lib", version: "1.0.0", namespace: "any_lib" },
  );

  it("records the generic input in its manifest, without the __SYSTEM types", () => {
    expect(lib.success).toBe(true);
    expect(lib.archive.manifest.types).toEqual([]);
    expect(lib.archive.manifest.functions[0]!.parameters).toEqual([
      { name: "v", type: "ANY_INT", direction: "input", anyInput: true },
      { name: "x", type: "INT", direction: "input" },
    ]);
  });

  it("marks the archive version 3, which an older loader refuses", () => {
    expect(lib.archive.formatVersion).toBe(3);
    const plain = compileStlib(
      [
        {
          source: `FUNCTION F_Plain : DINT
VAR_INPUT x : INT; END_VAR
F_Plain := x;
END_FUNCTION`,
          fileName: "plain.st",
        },
      ],
      { name: "plain-lib", version: "1.0.0", namespace: "plain_lib" },
    );
    expect(plain.archive.formatVersion).toBe(1);
    const loaded = loadStlibArchive(JSON.parse(JSON.stringify(lib.archive)));
    expect(loaded.formatVersion).toBe(3);
    expect(loaded.manifest.functions[0]!.parameters[0]!.anyInput).toBe(true);
  });

  it("checks a caller's argument against the generic type", () => {
    const source = `PROGRAM Main
VAR i : INT; l : LREAL; k : DINT; END_VAR
k := F_Lib(i, 1);
k := F_Lib(l, 1);
END_PROGRAM`;
    const r = compile(source, { libraries: [lib.archive] });
    expect(r.errors.map((e) => `${e.line}:${e.column} ${e.message}`)).toEqual([
      "4:12 Argument 'v' of 'F_LIB' expects ANY_INT, got LREAL",
    ]);
    // A library's generic input is a standard function's under iec-3
    const ok = compile(source.replace("k := F_Lib(l, 1);\n", ""), {
      libraries: [lib.archive],
      dialect: "iec-3",
    });
    expect(ok.errors).toEqual([]);
  });
});
