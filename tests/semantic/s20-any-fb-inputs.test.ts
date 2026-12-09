// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * S20 item 95: `VAR_INPUT v : ANY;` (and ANY_NUM, ANY_INT, ...) of a
 * FUNCTION_BLOCK and of a METHOD (an INTERFACE's too) was refused. It is now
 * the descriptor `__SYSTEM.AnyType`, as a FUNCTION's is (item 93): each
 * argument is checked against the generic type at the call, at a store into
 * the input (`fb.v := x`), and only a variable is passed. Outputs, in-outs,
 * results and a PROGRAM's own inputs stay refused
 * (tests/integration/s20-any-fb-inputs-e2e.test.ts builds and runs the calls).
 */
import { describe, it, expect } from "vitest";
import { compile } from "../../src/index.js";
import { compileStlib } from "../../src/library/library-compiler.js";
import { loadStlibArchive } from "../../src/library/library-loader.js";

const BLOCKS = `INTERFACE I_Size
METHOD Size : DINT
VAR_INPUT a : ANY; END_VAR
END_METHOD
END_INTERFACE
FUNCTION_BLOCK FB_Any IMPLEMENTS I_Size
VAR_INPUT v : ANY; n : INT; END_VAR
VAR_OUTPUT o : DINT; END_VAR
METHOD Size : DINT
VAR_INPUT a : ANY; END_VAR
Size := a.diSize;
END_METHOD
METHOD Frac : DINT
VAR_INPUT r : ANY_REAL; END_VAR
Frac := r.diSize;
END_METHOD
o := Size(v) + THIS^.Size(a := v);
END_FUNCTION_BLOCK
FUNCTION_BLOCK FB_Int
VAR_INPUT k : ANY_INT; END_VAR
END_FUNCTION_BLOCK
FUNCTION_BLOCK FB_Der EXTENDS FB_Any
o := Size(v);
END_FUNCTION_BLOCK
`;

const program = (body: string, decls = ""): string =>
  `${BLOCKS}PROGRAM Main
VAR fb : FB_Any; fi : FB_Int; d : FB_Der; it : I_Size;
  arr : ARRAY[0..1] OF FB_Any; p : POINTER TO FB_Any;
  i : INT; l : LREAL; r : REAL; st : STRING(10); w : WORD; k : DINT; c : CHAR;
${decls}END_VAR
${body}
END_PROGRAM`;

const messages = (
  source: string,
  options: { strict?: boolean; dialect?: string } = {},
): string[] =>
  compile(source, { features: ["self_caret"], ...options }).errors.map(
    (e) => `${e.line}:${e.column} ${e.message}`,
  );

describe("S20 item 95: ANY inputs of a FUNCTION_BLOCK and a METHOD", () => {
  it.each([[{}], [{ strict: true }]])(
    "accepts a variable at every call and store form (%o)",
    (options) => {
      expect(
        messages(
          program(`fb(v := i);
fb(i, 1);
fb.v := st;
fb();
fi(k := k);
fi.k := i;
k := fb.Size(a := l);
k := fb.Frac(r := r);
it := fb;
k := it.Size(st);
d(v := l);
arr[1](v := i);
k := arr[0].Size(a := w);
p := ADR(fb);
p^(v := k);
k := p^.Size(a := i);`),
          options,
        ),
      ).toEqual([]);
    },
  );

  it("wraps the arguments of a member's call, SUPER^'s METHOD and a nested instance", () => {
    const source = `${BLOCKS}TYPE S_Hold : STRUCT f : FB_Any; END_STRUCT END_TYPE
FUNCTION_BLOCK FB_Over EXTENDS FB_Any
VAR q : SINT; END_VAR
METHOD Size : DINT
VAR_INPUT a : ANY; END_VAR
Size := SUPER^.Size(a := q) + a.diSize;
END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK FB_Hold
VAR inner : FB_Any; k : LINT; END_VAR
inner(v := k);
END_FUNCTION_BLOCK
PROGRAM Main
VAR s : S_Hold; w : WORD; z : DINT; END_VAR
s.f(v := w);
z := s.f.Size(a := w);
END_PROGRAM`;
    const r = compile(source, { features: ["self_caret"] });
    expect(r.errors).toEqual([]);
    for (const line of [
      "S.F.V = strucpp::iec_any(__SYSTEM_TYPE_CLASS::TYPE_WORD, W);",
      "Z = S.F.SIZE(strucpp::iec_any(__SYSTEM_TYPE_CLASS::TYPE_WORD, W));",
      "FB_ANY::SIZE(strucpp::iec_any(__SYSTEM_TYPE_CLASS::TYPE_SINT, Q))",
      "INNER.V = strucpp::iec_any(__SYSTEM_TYPE_CLASS::TYPE_LINT, K);",
    ]) {
      expect(r.cppCode).toContain(line);
    }
  });

  it("refuses an argument outside the input's class, at a call and at a store", () => {
    expect(
      messages(
        program(`fi(k := l);
fi.k := r;
k := fb.Frac(r := i);
fi(k := c);`),
      ),
    ).toEqual([
      "30:9 Argument 'k' of 'fi' expects ANY_INT, got LREAL",
      "31:9 Argument 'k' of 'fi' expects ANY_INT, got REAL",
      "32:19 Argument 'r' of 'fb.Frac' expects ANY_REAL, got INT",
      "33:9 Argument 'k' of 'fi' is a CHAR, which has no __SYSTEM.TYPE_CLASS: an ANY_INT input does not take it",
    ]);
  });

  it("refuses a constant, an expression and a call result in every mode", () => {
    const source = program(
      `fb(v := 5);
fb.v := i + 1;
k := fb.Size(a := kc);
k := it.Size(ABS(i));`,
      "END_VAR\nVAR CONSTANT kc : INT := 3;\n",
    );
    const expected = [
      "32:9 Argument 'v' of 'fb' is no variable: an ANY input takes a variable, whose address it passes; a constant or an expression is refused, as in TwinCAT",
      "33:9 Argument 'v' of 'fb' is no variable: an ANY input takes a variable, whose address it passes; a constant or an expression is refused, as in TwinCAT",
      "34:19 Argument 'a' of 'fb.Size' is the constant 'kc': an ANY input passes the address of a variable, through which the callee can write; a constant is refused",
      "35:14 Argument 'a' of 'it.Size' is no variable: an ANY input takes a variable, whose address it passes; a constant or an expression is refused, as in TwinCAT",
    ];
    expect(messages(source)).toEqual(expected);
    expect(messages(source, { strict: true })).toEqual(expected);
  });

  it("refuses a generic input given in an instance's initial value", () => {
    expect(
      messages(
        program(
          "",
          "fb2 : FB_Any := (v := i, n := 1); fa : ARRAY[0..1] OF FB_Any := [(n := 1), (v := i)];\n",
        ),
      ),
    ).toEqual([
      "29:18 VAR_INPUT 'v' of 'FB_Any' is of generic type 'ANY': it cannot be given in an initial value; assign it or pass it at a call",
      "29:77 VAR_INPUT 'v' of 'FB_Any' is of generic type 'ANY': it cannot be given in an initial value; assign it or pass it at a call",
    ]);
  });

  it("refuses a generic output, in-out, result, initial value and PROGRAM input", () => {
    const source = `FUNCTION_BLOCK FB_O
VAR_INPUT d : ANY := 5; END_VAR
VAR_OUTPUT q : ANY; END_VAR
VAR_IN_OUT io : ANY_NUM; END_VAR
METHOD M : ANY_INT
VAR_OUTPUT mo : ANY; END_VAR
END_METHOD
END_FUNCTION_BLOCK
FUNCTION F_D : INT
VAR_INPUT v : ANY_NUM := 1; END_VAR
F_D := 1;
END_FUNCTION
PROGRAM P
VAR_INPUT pv : ANY; END_VAR
END_PROGRAM`;
    expect(messages(source)).toEqual([
      "10:15 VAR_INPUT 'v' of FUNCTION 'F_D' of generic type 'ANY_NUM' cannot have an initial value: it takes the address of a variable at the call",
      "2:15 VAR_INPUT 'd' of FUNCTION_BLOCK 'FB_O' of generic type 'ANY' cannot have an initial value: it takes the address of a variable at the call",
      "3:16 Generic type 'ANY' is not supported for VAR_OUTPUT 'q' of FUNCTION_BLOCK 'FB_O': only a VAR_INPUT takes ANY or ANY_<type>",
      "4:17 Generic type 'ANY_NUM' is not supported for VAR_IN_OUT 'io' of FUNCTION_BLOCK 'FB_O': only a VAR_INPUT takes ANY or ANY_<type>",
      "6:17 Generic type 'ANY' is not supported for VAR_OUTPUT 'mo' of METHOD 'FB_O.M': only a VAR_INPUT takes ANY or ANY_<type>",
      "5:12 Generic type 'ANY_INT' is not supported as the result of METHOD 'FB_O.M': only a VAR_INPUT takes ANY or ANY_<type>",
      "14:16 Generic type 'ANY' is not supported for VAR_INPUT 'pv' of PROGRAM 'P': only a VAR_INPUT of a FUNCTION, FUNCTION_BLOCK or METHOD takes ANY or ANY_<type>",
    ]);
  });

  it("refuses an FB or METHOD generic input under iec-3", () => {
    const source = `FUNCTION_BLOCK FB_I
VAR_INPUT v : ANY_NUM; END_VAR
METHOD M : INT
VAR_INPUT a : ANY; END_VAR
END_METHOD
END_FUNCTION_BLOCK`;
    expect(messages(source, { dialect: "iec-3" })).toEqual([
      "2:15 Generic type 'ANY_NUM' in VAR_INPUT 'v' of FUNCTION_BLOCK 'FB_I' is not IEC 61131-3 Ed. 3: ANY and ANY_<type> type only the standard functions' inputs",
      "4:15 Generic type 'ANY' in VAR_INPUT 'a' of METHOD 'FB_I.M' is not IEC 61131-3 Ed. 3: ANY and ANY_<type> type only the standard functions' inputs",
    ]);
  });

  it("adds the __SYSTEM types for a block's generic input", () => {
    const r = compile(`FUNCTION_BLOCK FB
VAR_INPUT v : ANY; END_VAR
END_FUNCTION_BLOCK`);
    expect(
      r.ast?.types.filter((t) => t.systemType === true).map((t) => t.name),
    ).toEqual(["__SYSTEM_TYPE_CLASS", "__SYSTEM_ANYTYPE"]);
  });
});

describe("S20 item 95: a library FB with ANY inputs", () => {
  const lib = compileStlib(
    [
      {
        source: `INTERFACE I_L
METHOD Show : DINT
VAR_INPUT a : ANY; END_VAR
END_METHOD
END_INTERFACE
FUNCTION_BLOCK FB_L IMPLEMENTS I_L
VAR_INPUT v : ANY_NUM; x : INT; END_VAR
VAR_OUTPUT o : DINT; END_VAR
METHOD Show : DINT
VAR_INPUT a : ANY; END_VAR
Show := a.diSize;
END_METHOD
o := v.diSize + x;
END_FUNCTION_BLOCK`,
        fileName: "lib.st",
      },
    ],
    { name: "any-fb-lib", version: "1.0.0", namespace: "any_fb_lib" },
  );

  it("records the generic inputs in its manifest, as version 3", () => {
    expect(lib.errors).toEqual([]);
    expect(lib.archive.manifest.types).toEqual([]);
    const fb = lib.archive.manifest.functionBlocks[0]!;
    expect(fb.inputs).toEqual([
      { name: "v", type: "ANY_NUM", anyInput: true },
      { name: "x", type: "INT" },
    ]);
    expect(fb.methods?.[0]?.parameters[0]).toMatchObject({
      name: "a",
      type: "ANY",
      anyInput: true,
      direction: "input",
    });
    expect(
      lib.archive.manifest.interfaces?.[0]?.methods[0]?.parameters[0],
    ).toMatchObject({ type: "ANY", anyInput: true });
    expect(lib.archive.formatVersion).toBe(3);
    const loaded = loadStlibArchive(JSON.parse(JSON.stringify(lib.archive)));
    expect(loaded.manifest.functionBlocks[0]!.inputs[0]!.anyInput).toBe(true);
  });

  it("checks a caller's arguments, also through a derived block and the interface", () => {
    const source = `FUNCTION_BLOCK FB_D EXTENDS FB_L
END_FUNCTION_BLOCK
PROGRAM Main
VAR fb : FB_L; d : FB_D; it : I_L; i : INT; b : BOOL; k : DINT; END_VAR
fb(v := i, x := 1);
fb.v := k;
k := fb.Show(a := b);
it := fb;
k := it.Show(i);
d(v := i);
fb(v := b);
d.v := 3;
k := it.Show(a := 2);
END_PROGRAM`;
    const errors = (dialect?: string): string[] =>
      compile(source, {
        libraries: [lib.archive],
        ...(dialect !== undefined ? { dialect } : {}),
      }).errors.map((e) => `${e.line}:${e.column} ${e.message}`);
    const expected = [
      "11:9 Argument 'v' of 'fb' expects ANY_NUM, got BOOL",
      "12:8 Argument 'V' of 'd' is no variable: an ANY_NUM input takes a variable, whose address it passes; a constant or an expression is refused, as in TwinCAT",
      "13:19 Argument 'a' of 'it.SHOW' is no variable: an ANY input takes a variable, whose address it passes; a constant or an expression is refused, as in TwinCAT",
    ];
    expect(errors()).toEqual(expected);
    // A library's generic input is a standard function's under iec-3
    expect(errors("iec-3")).toEqual(expected);
  });
});

describe("S20 item 95 review: TYPE_CLASS values are written qualified only", () => {
  const ENUM = `TYPE E_K : (TYPE_BOOL, TYPE_INT, TYPE_REAL); END_TYPE
`;
  const MAIN = `PROGRAM Main
VAR e : E_K; TYPE_DINT : INT; k : INT; END_VAR
e := TYPE_INT;
IF e = TYPE_REAL THEN k := 1; END_IF;
TYPE_DINT := 3;
CASE e OF TYPE_BOOL: k := 2; END_CASE;
END_PROGRAM`;
  const library = compileStlib(
    [
      {
        source: `FUNCTION_BLOCK FB_L
VAR_INPUT v : ANY; END_VAR
END_FUNCTION_BLOCK`,
        fileName: "lib.st",
      },
    ],
    { name: "any-enum-lib", version: "1.0.0", namespace: "any_enum_lib" },
  );

  it("leaves the sources' values of those names theirs, beside a library block's ANY input", () => {
    const r = compile(ENUM + MAIN, { libraries: [library.archive] });
    expect(r.errors).toEqual([]);
    expect(r.cppCode).toContain("E = E_K::TYPE_INT;");
  });

  it("leaves them theirs beside the unit's own FB or FUNCTION ANY input", () => {
    for (const pou of [
      "FUNCTION_BLOCK FB_P\nVAR_INPUT v : ANY; END_VAR\nEND_FUNCTION_BLOCK\n",
      "FUNCTION F_P : INT\nVAR_INPUT v : ANY; END_VAR\nF_P := 1;\nEND_FUNCTION\n",
    ]) {
      expect(compile(ENUM + pou + MAIN).errors).toEqual([]);
    }
  });

  it("keeps the qualified value, and refuses a bare one the sources do not declare", () => {
    const source = `FUNCTION_BLOCK FB_P
VAR_INPUT v : ANY; END_VAR
VAR_OUTPUT k : INT; END_VAR
IF v.typeclass = __SYSTEM.TYPE_CLASS.TYPE_INT THEN k := 1; END_IF;
IF v.typeclass = TYPE_INT THEN k := 2; END_IF;
END_FUNCTION_BLOCK`;
    expect(
      compile(source).errors.map((e) => `${e.line}:${e.column} ${e.message}`),
    ).toEqual(["5:18 Undeclared variable 'TYPE_INT'"]);
  });

  it("leaves a program that names no ANY input unchanged by such a library", () => {
    const source = `PROGRAM Main
VAR x : DINT; END_VAR
x := x + 1;
END_PROGRAM`;
    const plain = compile(source);
    const linked = compile(source, { libraries: [library.archive] });
    expect(linked.errors).toEqual([]);
    expect(linked.headerCode).toBe(plain.headerCode);
    expect(linked.cppCode).toBe(plain.cppCode);
  });
});
