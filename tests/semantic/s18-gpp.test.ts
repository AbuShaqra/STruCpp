// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * Forms that passed the check and then failed g++, in default, iec-3 and
 * --strict: a global FB instance named like a runtime function with an
 * FB_init, a member renamed onto a METHOD's name, an interface call to a
 * METHOD named like an interface on the way, an offset address stored into
 * an INT, FOR bounds of no integer value, ANY_REAL functions of an integer,
 * strings stored into numbers and durations, ABS and NEG of a BOOL, SEL and
 * MUX of a TIME and an LTIME, `p^` bound to a VAR_IN_OUT, a VAR_INPUT
 * ARRAY[*] given another element type or rank, and a parameter named like a
 * type its FUNCTION uses.
 */
import { describe, it, expect } from "vitest";
import { compile, compileStlib } from "../../src/index.js";
import type { CompileOptions } from "../../src/types.js";
import type { CompilationUnit } from "../../src/frontend/ast.js";
import { discoverStlibs } from "../../src/node/library-loader.js";
import { loadStlibArchive } from "../../src/library/library-loader.js";
import type { StlibArchive } from "../../src/library/library-manifest.js";

const BUNDLED = discoverStlibs("libs");
const FEATURES = ["+fb_init", "+self_caret"];

const MODES: Array<[string, Partial<CompileOptions>]> = [
  ["default", { features: FEATURES }],
  ["iec-3", { dialect: "iec-3", features: FEATURES }],
  ["--strict", { strict: true, features: FEATURES }],
];
/** Modes with POINTER TO (iec-3 has none). */
const POINTER_MODES = MODES.filter(([m]) => m !== "iec-3");

function compiled(
  source: string,
  options: Partial<CompileOptions> = {},
  libraries: StlibArchive[] = [],
): ReturnType<typeof compile> {
  return compile(source, {
    features: FEATURES,
    headerFileName: "generated.hpp",
    ...options,
    libraries: [...BUNDLED, ...libraries],
  });
}

function diagnostics(
  source: string,
  options: Partial<CompileOptions> = {},
): { errors: string[]; warnings: string[] } {
  const r = compiled(source, options);
  return {
    errors: r.errors.map((e) => e.message),
    warnings: r.warnings.map((e) => e.message),
  };
}

describe("item 1: a global FB instance `ge` with an FB_init", () => {
  const SRC = `FUNCTION_BLOCK FB
VAR_OUTPUT o : INT; END_VAR
METHOD PUBLIC FB_init : BOOL
VAR_INPUT bInitRetains : BOOL; bInCopyCode : BOOL; END_VAR
o := 5;
END_METHOD
END_FUNCTION_BLOCK
VAR_GLOBAL ge : FB; END_VAR
PROGRAM Main
VAR R1 : DINT; END_VAR
R1 := ge.o;
END_PROGRAM
`;
  it.each(MODES)("runs the FB_init on the renamed instance (%s)", (_m, o) => {
    const r = compiled(SRC, o);
    expect(r.errors).toEqual([]);
    expect(r.headerCode).toContain("GE_.FB::FB_INIT(false, false);");
    expect(r.headerCode).not.toMatch(/\bGE\.FB::/);
  });
});

describe("item 2: a member renamed onto a METHOD's written name", () => {
  const SRC = `FUNCTION_BLOCK FB
VAR start : INT := 1; start_ : INT := 2; END_VAR
METHOD PUBLIC Start : INT
Start := 4;
END_METHOD
METHOD PUBLIC start__ : INT
start__ := 3;
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main
VAR R1, R2 : DINT; f : FB; END_VAR
R1 := f.Start(); R2 := f.start__();
END_PROGRAM
`;
  it.each(MODES.filter(([m]) => m !== "iec-3"))(
    "renames the METHOD's slot, not the member (%s)",
    (_m, o) => {
      const r = compiled(SRC, o);
      expect(r.errors).toEqual([]);
      const ast = r.ast as CompilationUnit;
      expect(ast.methodNameCollisions).toEqual({ FB: ["START__"] });
      expect(r.headerCode).toContain("IEC_INT START__;");
      expect(r.headerCode).toContain("virtual IEC_INT START___();");
      expect(r.cppCode).toContain("F.START___()");
    },
  );

  it("keeps the IEC Ed. 3 identifier errors under iec-3", () => {
    const { errors } = diagnostics(SRC, MODES[1]![1]);
    expect(errors).toEqual([
      "Identifier 'start_' is not allowed in IEC 61131-3 Ed. 3: an identifier may not end with an underscore; rename it",
      "Identifier 'start__' is not allowed in IEC 61131-3 Ed. 3: an identifier may not contain two consecutive underscores; rename it",
    ]);
  });

  // A slot a library declares keeps the library's C++ name
  it.each([
    [
      "an interface",
      `INTERFACE I
METHOD start_ : INT
END_METHOD
END_INTERFACE
`,
      "IMPLEMENTS LI.I",
      "I",
    ],
    [
      "a base block",
      `FUNCTION_BLOCK FBB
METHOD PUBLIC start_ : INT
start_ := 3;
END_METHOD
END_FUNCTION_BLOCK
`,
      "EXTENDS LI.FBB",
      "FBB",
    ],
  ])(
    "refuses it in a slot %s of a library declares",
    (_k, lib, head, owner) => {
      const r = compileStlib([{ source: lib, fileName: "li.st" }], {
        name: "li",
        version: "1.0.0",
        namespace: "strucpp",
        stNamespace: "LI",
        dependencies: BUNDLED,
      });
      expect(r.errors).toEqual([]);
      const archive = loadStlibArchive(JSON.parse(JSON.stringify(r.archive)));
      for (const [m, o] of MODES.filter(([m]) => m !== "iec-3")) {
        const errors = compiled(
          `FUNCTION_BLOCK FB ${head}
VAR start : INT := 1; END_VAR
METHOD PUBLIC Start : INT
Start := 4;
END_METHOD
METHOD PUBLIC start_ : INT
start_ := 3;
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main
VAR f : FB; END_VAR
f();
END_PROGRAM
`,
          { ...o, features: [...FEATURES, "+library_namespaces"] },
          [archive],
        ).errors.map((e) => e.message);
        expect(errors, m).toHaveLength(1);
        expect(errors[0], m).toMatch(
          new RegExp(
            `^METHOD 'start_' of 'FB' has the C\\+\\+ name a renamed member of 'FB' takes, and cannot be renamed: library '${owner}' declares it under that name; rename the member or the METHOD$`,
            "i",
          ),
        );
      }
    },
  );

  it("records the C++ name of the renamed METHOD in a library manifest", () => {
    const r = compileStlib(
      [
        {
          source: `FUNCTION_BLOCK FBL
VAR start : INT := 1; END_VAR
METHOD PUBLIC Start : INT
Start := 4;
END_METHOD
METHOD PUBLIC start_ : INT
start_ := 3;
END_METHOD
END_FUNCTION_BLOCK
`,
          fileName: "l.st",
        },
      ],
      {
        name: "l",
        version: "1.0.0",
        namespace: "strucpp",
        dependencies: BUNDLED,
      },
    );
    expect(r.errors).toEqual([]);
    const archive = loadStlibArchive(JSON.parse(JSON.stringify(r.archive)));
    const fb = archive.manifest.functionBlocks.find((f) => f.name === "FBL");
    const method = fb?.methods?.find((m) => m.name.toUpperCase() === "START_");
    expect(method?.cppName).toBe("START__");
  });
});

describe("item 3: an interface call to a METHOD named like an interface on the way", () => {
  const SRC = `INTERFACE I_B
METHOD I_X : INT END_METHOD
END_INTERFACE
INTERFACE I_X EXTENDS I_B
METHOD Other : INT END_METHOD
END_INTERFACE
FUNCTION_BLOCK FB IMPLEMENTS I_X
METHOD PUBLIC I_X : INT
  I_X := 5;
END_METHOD
METHOD PUBLIC Other : INT
  Other := 6;
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main
VAR A, B : INT; f : FB; i : I_X; END_VAR
i := f;
A := i.I_X(); B := i.Other();
END_PROGRAM
`;
  it.each(MODES)("calls it through the declaring interface (%s)", (_m, o) => {
    const r = compiled(SRC, o);
    expect(r.errors).toEqual([]);
    expect(r.cppCode).toContain("static_cast<I_B&>(itf_ref(I)).I_X()");
    expect(r.cppCode).toContain("itf_ref(I).OTHER()");
  });
});

describe("item 4: an offset address stored into an INT", () => {
  const SRC = `PROGRAM Main
VAR k : INT; plt : POINTER TO LINT; pi : POINTER TO INT; w : LINT; v : INT; END_VAR
plt := ADR(w); pi := ADR(v);
k := MAX(plt + 1, plt) + 0 * pi^;
k := MAX(plt + 1, plt) + 0;
END_PROGRAM
`;
  const MSG =
    "__XWORD gives a 64-bit address, which INT cannot hold; use a POINTER TO or PVOID, or __XWORD, LWORD or ULINT";
  it.each(POINTER_MODES)("is the address-store error (%s)", (_m, o) => {
    const { errors } = diagnostics(SRC, o);
    const pointer =
      "Argument 'IN1' of 'MAX' expects ANY_ELEMENTARY, got POINTER TO LINT";
    expect(errors).toEqual([pointer, MSG, pointer, MSG]);
  });

  it("refuses an __XWORD variable plus an integer too (S20 item 14)", () => {
    const { errors } = diagnostics(
      `PROGRAM Main
VAR R1 : DINT; xw : __XWORD := 5; END_VAR
R1 := xw + 1;
END_PROGRAM
`,
    );
    expect(errors).toEqual([MSG.replace("INT cannot", "DINT cannot")]);
  });
});

describe("item 5: FOR with a bound of no integer value", () => {
  const SRC = `TYPE MyT : TIME; END_TYPE
PROGRAM Main
VAR R1 : DINT; i : INT; t : TIME; s : STRING; d : DATE; m : MyT; c : CHAR; END_VAR
FOR i := 0 TO t DO R1 := R1 + 1; END_FOR;
FOR i := s TO 10 DO R1 := R1 + 1; END_FOR;
FOR i := 0 TO 10 BY m DO R1 := R1 + 1; END_FOR;
FOR i := 0 TO d DO R1 := R1 + 1; END_FOR;
FOR i := 0 TO c DO R1 := R1 + 1; END_FOR;
END_PROGRAM
`;
  it.each(MODES)("is an error for a date, time or string (%s)", (_m, o) => {
    const { errors, warnings } = diagnostics(SRC, o);
    const tail =
      "has no integer value for control variable 'i' (INT); FOR takes integer start, end and step values";
    expect(errors).toEqual([
      `FOR end value of type TIME ${tail}`,
      `FOR start value of type STRING ${tail}`,
      `FOR step value of type MYT ${tail}`,
      `FOR end value of type DATE ${tail}`,
    ]);
    // A CHAR keeps its warning: it runs
    expect(warnings).toContain(
      "FOR end value type CHAR is not compatible with control variable type INT",
    );
  });

  // LDATE counted days, while LDATE_TO_LINT gives nanoseconds
  it.each(MODES)("is an error for an LDATE (%s)", (_m, o) => {
    expect(
      diagnostics(
        `PROGRAM Main
VAR R1 : DINT; l : LINT; t : LDATE; END_VAR
FOR l := 0 TO t DO R1 := R1 + 1; END_FOR;
END_PROGRAM
`,
        o,
      ).errors,
    ).toEqual([
      "FOR end value of type LDATE has no integer value for control variable 'l' (LINT); FOR takes integer start, end and step values",
    ]);
  });

  const LONG = `PROGRAM Main
VAR R1 : DINT; l : LINT; i : INT; t : LTIME; td : LTOD; ld : LDT; END_VAR
FOR l := 0 TO t DO R1 := R1 + 1; END_FOR;
FOR l := td TO 3 DO R1 := R1 + 1; END_FOR;
FOR i := 0 TO 10 BY t DO R1 := R1 + 1; END_FOR;
FOR l := ld TO 3 DO R1 := R1 + 1; END_FOR;
END_PROGRAM
`;
  it("keeps an LTIME, LTOD or LDT bound as its raw count by default", () => {
    const { errors, warnings } = diagnostics(LONG);
    expect(errors).toEqual([]);
    expect(warnings).toEqual([
      "FOR end value type LTIME is not compatible with control variable type LINT",
      "FOR start value type LTOD is not compatible with control variable type LINT",
      "FOR start value type LDT is not compatible with control variable type LINT",
    ]);
  });

  it.each(MODES.slice(1))(
    "refuses an LTIME, LTOD or LDT bound under %s",
    (_m, o) => {
      expect(diagnostics(LONG, o).errors).toEqual([
        "FOR end value of type LTIME is no integer for control variable 'l' (LINT); convert it with LTIME_TO_LINT",
        "FOR start value of type LTOD is no integer for control variable 'l' (LINT); convert it with LTOD_TO_LINT",
        "FOR step value of type LTIME is no integer for control variable 'i' (INT); convert it with LTIME_TO_LINT",
        "FOR start value of type LDT is no integer for control variable 'l' (LINT); convert it with LDT_TO_LINT",
      ]);
    },
  );
});

describe("item 6: an ANY_REAL function given an integer", () => {
  const NAMES = [
    "SQRT",
    "LN",
    "LOG",
    "EXP",
    "SIN",
    "COS",
    "TAN",
    "ASIN",
    "ACOS",
    "ATAN",
  ];
  const src = (call: string): string => `PROGRAM Main
VAR R1 : LREAL; i : INT := 16; END_VAR
R1 := ${call};
END_PROGRAM
`;
  it.each(NAMES)("%s(i) passes i as an LREAL by default", (name) => {
    const r = compiled(src(`${name}(i)`));
    expect(r.errors).toEqual([]);
    expect(r.warnings).toEqual([]);
    expect(r.cppCode).toContain(`${name}(::strucpp::TO_LREAL(I))`);
  });

  it.each(
    NAMES.flatMap((n) => [
      [n, "iec-3", MODES[1]![1]],
      [n, "--strict", MODES[2]![1]],
    ]) as Array<[string, string, Partial<CompileOptions>]>,
  )("%s(i) is an error under %s", (name, _m, o) => {
    const { errors } = diagnostics(src(`${name}(i)`), o);
    expect(errors).toEqual([
      `${name} takes ANY_REAL (IEC 61131-3 Table 29), not the integer INT: convert it with INT_TO_LREAL or INT_TO_REAL`,
    ]);
  });

  it.each(MODES)("an INT subrange follows the same rule (%s)", (m, o) => {
    const { errors } = diagnostics(
      `TYPE TSub : INT(0..100); END_TYPE
PROGRAM Main
VAR R1 : LREAL; sr : INT(0..100) := 9; ss : TSub := 25; END_VAR
R1 := SQRT(sr) + ROUND(ss);
END_PROGRAM
`,
      o,
    );
    expect(errors).toEqual(
      m === "default"
        ? []
        : [
            "SQRT takes ANY_REAL (IEC 61131-3 Table 29), not the integer subrange of INT: convert it with INT_TO_LREAL or INT_TO_REAL",
            "ROUND takes ANY_REAL (IEC 61131-3 Table 29), not the integer TSUB: convert it with INT_TO_LREAL or INT_TO_REAL",
          ],
    );
  });

  it.each(MODES)("an untyped literal is taken in every mode (%s)", (_m, o) => {
    expect(diagnostics(src("SQRT(16)"), o).errors).toEqual([]);
  });

  it("types the result LREAL, and TRUNC's LINT", () => {
    const { warnings } = diagnostics(`PROGRAM Main
VAR i : INT := 16; k : INT; li : LINT; END_VAR
k := SQRT(i);
li := TRUNC(i);
END_PROGRAM
`);
    expect(warnings).toEqual([
      "Implicit narrowing conversion from LREAL to INT",
    ]);
  });

  it("leaves ATAN2 and EXPT of integers as they were", () => {
    for (const [, o] of MODES) {
      expect(diagnostics(src("ATAN2(i, i) + EXPT(i, 2)"), o).errors).toEqual(
        [],
      );
    }
  });
});

describe("item 7: strings stored into a number or a duration", () => {
  const SRC = `PROGRAM Main
VAR r : LREAL; a : STRING := '1'; b : STRING := '2'; lt : LTIME; d : DINT; ws : WSTRING; END_VAR
r := SEL(TRUE, a, b);
r := MUX(0, a, b);
r := LIMIT(a, b, a);
lt := a;
lt := ws;
d := SEL(TRUE, a, b);
lt := SEL(TRUE, a, b);
END_PROGRAM
`;
  it.each(MODES)("is refused (%s)", (_m, o) => {
    expect(diagnostics(SRC, o).errors).toEqual([
      "Cannot assign STRING to LREAL",
      "Cannot assign STRING to LREAL",
      "Cannot assign STRING to LREAL",
      "Cannot assign STRING to LTIME",
      "Cannot assign WSTRING to LTIME",
      "Cannot assign STRING to DINT",
      "Cannot assign STRING to LTIME",
    ]);
  });

  it.each(MODES)("keeps SEL of strings into a STRING (%s)", (_m, o) => {
    expect(
      diagnostics(
        `PROGRAM Main
VAR s, a, b : STRING; END_VAR
s := SEL(TRUE, a, b);
s := MUX(1, a, b);
END_PROGRAM
`,
        o,
      ).errors,
    ).toEqual([]);
  });
});

describe("item 8: ABS and NEG of a BOOL", () => {
  const SRC = `PROGRAM Main
VAR R1 : DINT; b : BOOL; END_VAR
R1 := ABS(b);
R1 := NEG(TRUE);
END_PROGRAM
`;
  it.each(MODES)("is refused (%s)", (m, o) => {
    const { errors } = diagnostics(SRC, o);
    expect(errors).toContain(
      "Argument 'IN' of 'ABS' expects ANY_NUM, got BOOL",
    );
    expect(errors).toContain(
      "Argument 'IN' of 'NEG' expects ANY_NUM, got BOOL",
    );
    expect(errors).toHaveLength(m === "--strict" ? 4 : 2);
  });
});

describe("item 9: SEL and MUX of a TIME and an LTIME", () => {
  const SRC = `PROGRAM Main
VAR t : TIME; lt : LTIME; r : LTIME; END_VAR
r := SEL(TRUE, t, lt);
r := MUX(0, t, lt);
t := SEL(TRUE, t, lt);
END_PROGRAM
`;
  it.each(MODES)("is an LTIME (%s)", (m, o) => {
    const r = compiled(SRC, o);
    const store =
      "Cannot assign LTIME to TIME without a conversion; use LTIME_TO_TIME";
    if (m === "default") {
      expect(r.errors).toEqual([]);
      expect(r.warnings.map((w) => w.message)).toEqual([store]);
      expect(r.cppCode).toContain("SEL(true, static_cast<IEC_LTIME>(T), LT)");
    } else {
      expect(r.errors.map((e) => e.message)).toEqual([store]);
    }
  });
});

describe("item 10: a dereference bound to a VAR_IN_OUT", () => {
  const SRC = `FUNCTION F_IO : INT
VAR_IN_OUT x : INT; END_VAR
x := x + 1; F_IO := x;
END_FUNCTION
PROGRAM Main
VAR R1 : DINT; v : INT := 5; pi : POINTER TO INT; END_VAR
pi := ADR(v);
R1 := F_IO(pi^);
END_PROGRAM
`;
  it.each(POINTER_MODES)("binds the target by reference (%s)", (_m, o) => {
    const r = compiled(SRC, o);
    expect(r.errors).toEqual([]);
    expect(r.warnings).toEqual([]);
    expect(r.cppCode).toContain("F_IO(::strucpp::iec_var_at(");
  });

  it.each(POINTER_MODES)("binds an enumeration target too (%s)", (_m, o) => {
    const r = compiled(
      `TYPE E : (A, B, C); END_TYPE
FUNCTION F : INT
VAR_IN_OUT x : E; END_VAR
x := C; F := 1;
END_FUNCTION
PROGRAM Main
VAR R1 : DINT; v : E; p : POINTER TO E; END_VAR
p := ADR(v);
R1 := F(p^);
END_PROGRAM
`,
      o,
    );
    expect(r.errors).toEqual([]);
    expect(r.cppCode).toContain("F(::strucpp::iec_var_at(");
  });
});

describe("item 11: a VAR_INPUT ARRAY[*] given another element type or rank", () => {
  const SRC = `FUNCTION S : DINT
VAR_INPUT a : ARRAY[*] OF INT; END_VAR
S := UPPER_BOUND(a, 1);
END_FUNCTION
FUNCTION SW : DINT
VAR_INPUT a : ARRAY[*] OF WORD; END_VAR
SW := UPPER_BOUND(a, 1);
END_FUNCTION
PROGRAM Main
VAR R1 : DINT; d : ARRAY[0..2] OF DINT; m : ARRAY[0..2, 0..1] OF INT; u : ARRAY[0..1] OF UINT; END_VAR
R1 := S(d);
R1 := S(m);
R1 := SW(u);
END_PROGRAM
`;
  it.each(MODES)(
    "refuses the element type and rank, keeps one storage (%s)",
    (_m, o) => {
      expect(diagnostics(SRC, o).errors).toEqual([
        "VAR_INPUT 'a' of type ARRAY[*] OF INT cannot be bound to a variable of type ARRAY[0..2] OF DINT",
        "VAR_INPUT 'a' of type ARRAY[*] OF INT cannot be bound to a variable of type ARRAY[0..2, 0..1] OF INT",
      ]);
    },
  );
});

describe("item 11: a VAR_INPUT ARRAY[*] given elements of another spelling", () => {
  const SRC = `TYPE MyI : INT; END_TYPE
FUNCTION S : DINT
VAR_INPUT a : ARRAY[*] OF INT; END_VAR
S := UPPER_BOUND(a, 1);
END_FUNCTION
FUNCTION SS : DINT
VAR_INPUT a : ARRAY[*] OF STRING; END_VAR
SS := UPPER_BOUND(a, 1);
END_FUNCTION
FUNCTION SM : DINT
VAR_INPUT a : ARRAY[*] OF MyI; END_VAR
SM := UPPER_BOUND(a, 1);
END_FUNCTION
PROGRAM Main
VAR R1 : DINT; m : ARRAY[0..2] OF MyI; s : ARRAY[0..2] OF STRING(10); t : ARRAY[0..2] OF STRING; END_VAR
R1 := S(m);
R1 := SS(s);
R1 := SS(t) + SM(m);
END_PROGRAM
`;
  it.each(MODES)("refuses an alias or another STRING length (%s)", (_m, o) => {
    expect(diagnostics(SRC, o).errors).toEqual([
      "VAR_INPUT 'a' of type ARRAY[*] OF INT cannot view an array of MYI: its elements are another C++ type; declare the array of INT or pass a copy",
      "VAR_INPUT 'a' of type ARRAY[*] OF STRING cannot view an array of STRING(10): its elements are another C++ type; declare the array of STRING or pass a copy",
    ]);
  });
});

describe("item 12: a parameter named like a type its FUNCTION uses", () => {
  const SRC = `TYPE P : STRUCT v : INT := 3; END_STRUCT; END_TYPE
FUNCTION F : INT
VAR_INPUT p : ARRAY[0..1] OF P; END_VAR
VAR q : P; END_VAR
F := p[0].v + q.v;
END_FUNCTION
PROGRAM Main
VAR R1 : DINT; a : ARRAY[0..1] OF P; END_VAR
R1 := F(a);
END_PROGRAM
`;
  it.each(MODES)("is renamed in the signature and the body (%s)", (_m, o) => {
    const r = compiled(SRC, o);
    expect(r.errors).toEqual([]);
    expect(r.cppCode).toContain("IEC_INT F(Array1D<P, 0, 1> P_)");
    expect(r.cppCode).toContain("P Q;");
  });
});
