// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * Forms that were refused or failed g++: a STRUCT extending a library STRUCT,
 * a FUNCTION's ARRAY result viewed by a VAR_INPUT ARRAY[*], a long-date TYPE
 * default as an ARRAY element or STRUCT field, `FUNCTION F : ARRAY[..] OF T`,
 * and a member written as another member's renamed C++ name.
 */
import { describe, it, expect } from "vitest";
import { compile, compileStlib } from "../../src/index.js";
import type { CompileOptions } from "../../src/types.js";
import { discoverStlibs } from "../../src/node/library-loader.js";
import { loadStlibArchive } from "../../src/library/library-loader.js";
import type { StlibArchive } from "../../src/library/library-manifest.js";
import {
  DEFAULT_FEATURES,
  KNOWN_FEATURES,
  resolveDialect,
  type DialectProfile,
} from "../../src/dialect.js";

const BUNDLED = discoverStlibs("libs");
const FEATURES = ["+library_namespaces", "+struct_extends", "+union"];

const MODES: Array<[string, Partial<CompileOptions>]> = [
  ["default", {}],
  ["iec-3", { dialect: "iec-3" }],
  ["--strict", { strict: true }],
];

interface Result {
  errors: string[];
  warnings: string[];
  cpp: string;
}

function run(
  source: string,
  options: Partial<CompileOptions> = {},
  libraries: StlibArchive[] = [],
): Result {
  const r = compile(source, {
    ...options,
    features: FEATURES,
    libraries: [...BUNDLED, ...libraries],
  });
  return {
    errors: r.errors.map((e) => e.message),
    warnings: r.warnings.map((e) => e.message),
    cpp: `${r.headerCode}\n${r.cppCode}`,
  };
}

/** A library archive compiled from `source`, as a consumer loads it. */
function library(
  source: string,
  name: string,
  edit?: (archive: StlibArchive) => void,
): StlibArchive {
  const r = compileStlib([{ source, fileName: `${name}.st` }], {
    name,
    version: "1.0.0",
    namespace: "strucpp",
    stNamespace: name.toUpperCase(),
    dependencies: BUNDLED,
    features: FEATURES,
  });
  expect(r.errors).toEqual([]);
  const archive = JSON.parse(JSON.stringify(r.archive)) as StlibArchive;
  edit?.(archive);
  return loadStlibArchive(archive);
}

describe("STRUCT EXTENDS a library STRUCT", () => {
  it.each(MODES)(
    "a base holding TIME, LTIME, a library FB or other library types builds after it (%s)",
    (_mode, options) => {
      const lib = library(
        `TYPE LE : (RED, GREEN := 5, BLUE); END_TYPE
TYPE LS : STRUCT a : INT := 3; t : TIME := T#2s; lt : LTIME := LTIME#3ms; e : LE := GREEN; tn : TON; END_STRUCT; END_TYPE`,
        "ltm",
      );
      const r = run(
        `TYPE MS EXTENDS LS : STRUCT c : INT := 7; END_STRUCT; END_TYPE
PROGRAM MAIN
VAR m : MS; END_VAR
END_PROGRAM`,
        options,
        [lib],
      );
      expect(r.errors).toEqual([]);
      // MS waits for the library STRUCT it starts from
      expect(r.cpp.indexOf("struct STRUCPP_MAY_ALIAS LS")).toBeLessThan(
        r.cpp.indexOf("struct STRUCPP_MAY_ALIAS MS"),
      );
    },
  );

  const LIB = `TYPE LIN : STRUCT v : INT := 9; END_STRUCT; END_TYPE
TYPE LB : STRUCT z : DINT := 11; END_STRUCT; END_TYPE
TYPE LS EXTENDS LB : STRUCT a : INT := 3; n : LIN; END_STRUCT; END_TYPE
TYPE LR : STRUCT lin : LIN; END_STRUCT; END_TYPE
TYPE LU : UNION a : INT; b : WORD; END_UNION; END_TYPE`;
  const SOURCE = (
    base: string,
  ): string => `TYPE MS EXTENDS ${base} : STRUCT c : INT := 7; END_STRUCT; END_TYPE
PROGRAM MAIN
VAR s : MS := (a := 5, c := 1); r : DINT; END_VAR
r := s.a + s.z + s.n.v + s.c;
END_PROGRAM`;

  it.each(MODES)(
    "takes the base's fields, each at the library's default (%s)",
    (_mode, options) => {
      const lib = library(LIB, "lsx");
      for (const base of ["LS", "LSX.LS"]) {
        const r = run(SOURCE(base), options, [lib]);
        expect(r.errors).toEqual([]);
        expect(r.warnings).toEqual([]);
        expect(r.cpp).toContain("IEC_INT A = LS{}.A;");
        expect(r.cpp).toContain("IEC_DINT Z = LS{}.Z;");
        expect(r.cpp).toContain("IEC_INT C = 7;");
      }
    },
  );

  it("a field repeating an inherited one is refused", () => {
    const r = run(
      "TYPE MS EXTENDS LS : STRUCT a : INT; END_STRUCT; END_TYPE",
      {},
      [library(LIB, "lsx")],
    );
    expect(r.errors).toEqual([
      "Field 'A' of STRUCT 'MS' is already inherited from 'LS'",
    ]);
  });

  it("a renamed field builds and a UNION is refused; an archive without fields as before", () => {
    const lib = library(LIB, "lsx");
    const renamed = run(
      `TYPE MS EXTENDS LR : STRUCT c : INT := 7; END_STRUCT; END_TYPE
PROGRAM MAIN
VAR s : MS; r : DINT; END_VAR
r := s.lin.v + s.c;
END_PROGRAM`,
      {},
      [lib],
    );
    expect(renamed.errors).toEqual([]);
    expect(renamed.cpp).toContain("LIN LIN_ = LR{}.LIN_;");
    expect(run(SOURCE("LU"), {}, [lib]).errors[0]).toBe(
      "STRUCT 'MS' cannot extend 'LU', a UNION from a library: the base must be a STRUCT",
    );
    const old = library(LIB, "lsx", (archive) => {
      for (const t of archive.manifest.types) delete t.fields;
    });
    expect(run(SOURCE("LS"), {}, [old]).errors[0]).toBe(
      "STRUCT 'MS' cannot extend 'LS', a type from a library: the base must be a STRUCT",
    );
  });
});

describe("a FUNCTION's ARRAY result given to a VAR_INPUT ARRAY[*]", () => {
  const SOURCE = `TYPE AT3 : ARRAY[0..2] OF INT; END_TYPE
TYPE AD : ARRAY[0..2] OF DINT; END_TYPE
TYPE AS : ARRAY[0..1] OF STRING(10); END_TYPE
FUNCTION G : AT3
G[0] := 1;
END_FUNCTION
FUNCTION GD : AD
GD[0] := 1;
END_FUNCTION
FUNCTION GS : AS
GS[0] := 'a';
END_FUNCTION
FUNCTION GI : INT
GI := 1;
END_FUNCTION
FUNCTION F : INT
VAR_INPUT a : ARRAY[*] OF INT; END_VAR
F := a[0];
END_FUNCTION
FUNCTION F2 : INT
VAR_INPUT a : ARRAY[*, *] OF INT; END_VAR
F2 := 0;
END_FUNCTION
FUNCTION FS : INT
VAR_INPUT a : ARRAY[*] OF STRING(10); END_VAR
FS := 0;
END_FUNCTION
PROGRAM MAIN
VAR r : INT; END_VAR
r := F(a := G()) + F(G()) + F(a := (G()));
`;
  const REFUSED = (what: string): string =>
    `'a' is a VAR_INPUT ARRAY[*], a view of the caller's array: it cannot take ${what}; store it in an array variable first`;

  it.each(MODES)(
    "of the view's rank and element: held for the call (%s)",
    (_mode, options) => {
      const r = run(`${SOURCE}END_PROGRAM`, options);
      expect(r.errors).toEqual([]);
      expect(r.cpp).toContain("F(strucpp::iec_viewed_result(G()))");
    },
  );

  it.each(MODES)(
    "another element, rank or STRING element, a scalar result or an array literal: refused as before (%s)",
    (_mode, options) => {
      const r = run(
        `${SOURCE}r := F(a := GD()) + F2(a := G()) + FS(a := GS()) + F(a := GI()) + F(a := [1, 2]);
END_PROGRAM`,
        options,
      );
      expect(r.errors).toEqual([
        REFUSED("a call result"),
        REFUSED("a call result"),
        REFUSED("a call result"),
        REFUSED("a call result"),
        REFUSED("an array literal"),
      ]);
    },
  );

  it.each(MODES)(
    "an element of an alias of an elementary type is another C++ element: refused unless the view names it (%s)",
    (_mode, options) => {
      const source = (view: string): string => `TYPE MI : INT; END_TYPE
TYPE AM : ARRAY[0..1] OF MI; END_TYPE
FUNCTION GN : AM
GN[0] := 4;
END_FUNCTION
FUNCTION S : DINT
VAR_INPUT a : ARRAY[*] OF ${view}; END_VAR
S := a[0];
END_FUNCTION
PROGRAM MAIN
VAR r : DINT; END_VAR
r := S(GN());
END_PROGRAM`;
      expect(run(source("INT"), options).errors).toEqual([
        REFUSED("a call result"),
      ]);
      expect(run(source("MI"), options).errors).toEqual([]);
    },
  );

  it.each(MODES)(
    "a viewed result is evaluated in ST order with the other arguments (%s)",
    (_mode, options) => {
      const r = run(
        `TYPE AT3 : ARRAY[0..2] OF INT; END_TYPE
VAR_GLOBAL gv : INT := 1; END_VAR
FUNCTION G : AT3
VAR_EXTERNAL gv : INT; END_VAR
gv := gv * 10; G[1] := gv;
END_FUNCTION
FUNCTION S3 : INT
VAR_INPUT a : ARRAY[*] OF INT; k : INT; END_VAR
S3 := a[1] + k;
END_FUNCTION
PROGRAM MAIN
VAR r : INT; END_VAR
VAR_EXTERNAL gv : INT; END_VAR
r := S3(G(), gv);
END_PROGRAM`,
        options,
      );
      expect(r.errors).toEqual([]);
      expect(r.cpp).toMatch(
        /auto (__sqa\w+) = strucpp::iec_viewed_result\(G\(\)\); return S3\(\1, GV\)/,
      );
    },
  );

  it("a library FUNCTION's ARRAY[*] input is checked as a user one", () => {
    const lib = library(
      `FUNCTION LF : INT
VAR_INPUT a : ARRAY[*] OF INT; END_VAR
LF := a[0];
END_FUNCTION`,
      "lvw",
    );
    const source = (
      call: string,
    ): string => `TYPE AT3 : ARRAY[0..2] OF INT; END_TYPE
TYPE AD : ARRAY[0..2] OF DINT; END_TYPE
FUNCTION G : AT3
G[0] := 1;
END_FUNCTION
FUNCTION GD : AD
GD[0] := 1;
END_FUNCTION
PROGRAM MAIN
VAR r : INT; END_VAR
r := ${call};
END_PROGRAM`;
    const viewed = run(source("LF(a := G())"), {}, [lib]);
    expect(viewed.errors).toEqual([]);
    expect(viewed.cpp).toContain("LF(strucpp::iec_viewed_result(G()))");
    expect(run(source("LF(a := GD())"), {}, [lib]).errors).toEqual([
      REFUSED("a call result"),
    ]);
  });
});

describe("a long-date TYPE default as an ARRAY element or STRUCT field", () => {
  const SOURCE = `TYPE TD : DATE := LDATE#2020-01-01; END_TYPE
TYPE TT : TOD := LTOD#10:00:00.5; END_TYPE
TYPE TDT : DT := LDT#2020-01-01-00:00:00; END_TYPE
TYPE ST : STRUCT d : TD; t : TT; x : TDT; END_STRUCT; END_TYPE
PROGRAM MAIN
VAR a : ARRAY[0..2] OF TD; b : ARRAY[0..1] OF TT; c : ARRAY[0..1] OF TDT; s : ST; END_VAR
END_PROGRAM`;
  const MESSAGES = [
    "Cannot assign LDATE to TD without a conversion; use LDATE_TO_DATE",
    "Cannot assign LTIME_OF_DAY to TT without a conversion; use LTOD_TO_TOD",
    "Cannot assign LDATE_AND_TIME to TDT without a conversion; use LDT_TO_DT",
  ];

  it("warns once per TYPE by default and converts, as a variable of the TYPE does", () => {
    const r = run(SOURCE);
    expect(r.errors).toEqual([]);
    expect(r.warnings).toEqual(MESSAGES);
    expect(r.cpp).toContain("LDATE_TO_DATE");
  });

  it.each(MODES.slice(1))(
    "is the same error, once per TYPE, under %s",
    (_mode, options) => {
      const r = run(SOURCE, options);
      expect(r.errors).toEqual(MESSAGES);
      expect(r.warnings).toEqual([]);
    },
  );
});

describe("FUNCTION F : ARRAY[..] OF T", () => {
  const MESSAGE =
    "FUNCTION 'F' has an inline ARRAY result type, which IEC 61131-3 does not allow: declare an ARRAY type and return that";
  const SOURCE = (body: string): string => `FUNCTION F : ARRAY[0..2] OF INT
F[0] := 1;
END_FUNCTION
PROGRAM MAIN
VAR x : ARRAY[0..2] OF INT; END_VAR
${body}
END_PROGRAM`;

  it("parses and builds: a warning by default", () => {
    const r = run(SOURCE("x := F();"));
    expect(r.errors).toEqual([]);
    expect(r.warnings).toEqual([MESSAGE]);
    expect(r.cpp).toContain("Array1D<IEC_INT, 0, 2> F()");
  });

  it.each(MODES.slice(1))("is an error under %s", (_mode, options) => {
    expect(run(SOURCE("x := F();"), options).errors).toEqual([MESSAGE]);
  });

  it.each(MODES)(
    "the feature inline_array_result accepts it silently (%s)",
    (_mode, options) => {
      const r = compile(SOURCE("x := F();"), {
        ...options,
        features: [...FEATURES, "+inline_array_result"],
        libraries: BUNDLED,
      });
      expect(r.errors.map((e) => e.message)).toEqual([]);
      expect(r.warnings.map((e) => e.message)).toEqual([]);
    },
  );

  it("a profile listing inline_array_result accepts it, under --strict too; iec-3 itself does not list it", () => {
    const profile: DialectProfile = {
      id: "vendor-ar",
      name: "vendor-ar",
      extends: "iec-3",
      features: ["inline_array_result"],
      semantics: {},
    };
    for (const strict of [false, true]) {
      const r = compile(SOURCE("x := F();"), { dialect: profile, strict });
      expect(r.errors.map((e) => e.message)).toEqual([]);
      expect(r.warnings.map((e) => e.message)).toEqual([]);
    }
    expect(KNOWN_FEATURES).toContain("inline_array_result");
    expect(DEFAULT_FEATURES.has("inline_array_result")).toBe(false);
    expect(resolveDialect({ dialect: "iec-3" }).features).not.toContain(
      "inline_array_result",
    );
  });

  it("another bound or a single value as the target is refused, as for an ARRAY type result", () => {
    for (const result of ["ARRAY[0..2] OF INT", "AT3"]) {
      const r = run(`TYPE AT3 : ARRAY[0..2] OF INT; END_TYPE
FUNCTION F : ${result}
F[0] := 1;
END_FUNCTION
PROGRAM MAIN
VAR x : ARRAY[0..1] OF INT; i : INT; END_VAR
x := F(); i := F();
END_PROGRAM`);
      expect(r.errors).toEqual([
        "Cannot store ARRAY[0..2] OF INT in a variable of type ARRAY[0..1] OF INT; the bounds differ",
        "Cannot assign an array to a single value",
      ]);
    }
  });

  it("an ARRAY[*] result is refused, inline or an ARRAY type", () => {
    for (const result of ["ARRAY[*] OF INT", "AV"]) {
      const r = run(`TYPE AV : ARRAY[*] OF INT; END_TYPE
FUNCTION F : ${result}
F[0] := 1;
END_FUNCTION`);
      expect(r.errors).toEqual([
        "FUNCTION 'F' returns a variable-length ARRAY[*]: a result needs fixed bounds",
      ]);
    }
  });

  it("a library records the result's bounds; its consumers check them", () => {
    const lib = library(
      `FUNCTION LF : ARRAY[1..3] OF STRING(5)
LF[1] := 'a';
END_FUNCTION`,
      "lar",
    );
    const entry = lib.manifest.functions.find((f) => f.name === "LF");
    expect(entry?.returnArray).toEqual({
      arrayDimensions: [{ start: 1, end: 3 }],
      elementTypeName: "STRING",
      elementMaxLength: 5,
    });
    const r = run(
      `PROGRAM MAIN
VAR x : ARRAY[1..3] OF STRING(5); y : ARRAY[0..2] OF STRING(5); END_VAR
x := LF(); y := LF();
END_PROGRAM`,
      {},
      [lib],
    );
    expect(r.errors).toEqual([
      "Cannot store ARRAY[1..3] OF STRING in a variable of type ARRAY[0..2] OF STRING; the bounds differ",
    ]);
  });
});

describe("a member written as another member's renamed C++ name", () => {
  const LIB = `FUNCTION_BLOCK LFB
VAR_INPUT start : INT := 1; END_VAR
METHOD PUBLIC start : INT
start := 40;
END_METHOD
METHOD PUBLIC LFB : INT
LFB := 50;
END_METHOD
END_FUNCTION_BLOCK`;

  it.each([MODES[0]!, MODES[2]!])(
    "is renamed in turn, beside an own, inherited or library member or a library METHOD (%s)",
    (_mode, options) => {
      const lib = library(LIB, "lmc");
      const r = run(
        `FUNCTION_BLOCK D EXTENDS LFB
VAR start_ : INT := 100; lfb_ : INT; END_VAR
END_FUNCTION_BLOCK
FUNCTION_BLOCK FB
VAR_INPUT start : INT := 1; END_VAR
VAR start_ : INT := 100; start__ : INT; END_VAR
METHOD PUBLIC start : INT
start := 40;
END_METHOD
END_FUNCTION_BLOCK
TYPE LS2 : STRUCT v : INT := 9; END_STRUCT; END_TYPE
TYPE S : STRUCT ls2 : LS2; ls2_ : INT := 4; END_STRUCT; END_TYPE`,
        options,
        [lib],
      );
      expect(r.errors).toEqual([]);
      expect(r.warnings).toEqual([]);
      expect(r.cpp).toContain("IEC_INT START__;");
      expect(r.cpp).toContain("IEC_INT LFB__;");
      expect(r.cpp).toContain("IEC_INT START___;");
      expect(r.cpp).toContain("LS2 LS2_{};");
      expect(r.cpp).toContain("IEC_INT LS2__ = 4;");
    },
  );

  it("a library records the name it gives", () => {
    const r = compileStlib(
      [
        {
          source: `FUNCTION_BLOCK FB
VAR_INPUT start : INT := 1; END_VAR
VAR start_ : INT := 100; END_VAR
METHOD PUBLIC start : INT
start := 40;
END_METHOD
END_FUNCTION_BLOCK`,
          fileName: "lrn.st",
        },
      ],
      { name: "lrn", version: "1.0.0", namespace: "strucpp" },
    );
    expect(r.errors).toEqual([]);
    const fb = r.archive.manifest.functionBlocks.find((f) => f.name === "FB");
    expect(fb?.locals?.find((v) => v.name === "START_")?.cppName).toBe(
      "START__",
    );
  });

  it("a member named like an inherited one is still the redeclaration warning, not renamed", () => {
    const r = run(`FUNCTION_BLOCK B
VAR_INPUT start : INT; END_VAR
END_FUNCTION_BLOCK
FUNCTION_BLOCK D EXTENDS B
VAR start : INT; END_VAR
END_FUNCTION_BLOCK`);
    expect(r.cpp).not.toContain("START_");
  });

  it.each([MODES[0]!, MODES[2]!])(
    "only in the scope of the collision: another scope's, a library's member and field keep their names (%s)",
    (_mode, options) => {
      const lib = library(
        `FUNCTION_BLOCK X
VAR_INPUT start_ : INT := 3; END_VAR
VAR_OUTPUT o : INT; start__ : INT; END_VAR
o := start_ * 2; start__ := start_ + 1;
END_FUNCTION_BLOCK
TYPE LS : STRUCT start_ : INT := 8; start : INT := 9; END_STRUCT; END_TYPE`,
        "lx",
      );
      const r = run(
        `VAR_GLOBAL start__ : INT := 50; END_VAR
FUNCTION_BLOCK B
VAR start : INT := 1; END_VAR
METHOD PUBLIC Start : INT
Start := 4;
END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK D EXTENDS B
VAR start_ : INT := 2; END_VAR
END_FUNCTION_BLOCK
PROGRAM MAIN
VAR x : X; s : LS; d : D; start_ : INT := 3; r : DINT; END_VAR
VAR_EXTERNAL start__ : INT; END_VAR
x(start_ := 7); r := x.start__ + s.start_ + start_ + start__;
END_PROGRAM`,
        options,
        [lib],
      );
      expect(r.errors).toEqual([]);
      // D's own member moves; MAIN's, the library's and the global do not
      expect(r.cpp).toContain("IEC_INT START__;");
      expect(r.cpp).toContain("X_.START_ = 7");
      expect(r.cpp).toContain("X_.START__");
      expect(r.cpp).toContain("S.START_");
      expect(r.cpp).not.toContain("S.START__");
    },
  );

  it.each([MODES[0]!, MODES[2]!])(
    "a METHOD's or FUNCTION's own variable written as a member's or another variable's renamed name (%s)",
    (_mode, options) => {
      const r = run(
        `TYPE S3 : STRUCT v : INT := 1; END_STRUCT; END_TYPE
FUNCTION F : DINT
VAR a : S3; s3 : INT := 2; s3_ : INT := 3; END_VAR
F := a.v * 100 + s3 * 10 + s3_;
END_FUNCTION
FUNCTION_BLOCK C
VAR run : INT := 1; END_VAR
METHOD PUBLIC Run : INT
Run := 9;
END_METHOD
METHOD PUBLIC M : INT
VAR run_ : INT := 5; END_VAR
M := run * 10 + run_;
END_METHOD
END_FUNCTION_BLOCK`,
        options,
      );
      expect(r.errors).toEqual([]);
      expect(r.cpp).toContain("S3__");
      expect(r.cpp).toContain("RUN__");
      expect(r.cpp).toContain("IEC_INT RUN_;");
    },
  );
});

describe("a library interface reached twice", () => {
  const LIB = `INTERFACE I_A
METHOD M : INT
END_METHOD
END_INTERFACE
INTERFACE I_B EXTENDS I_A
METHOD MB : INT
END_METHOD
END_INTERFACE
INTERFACE I_C EXTENDS I_A
METHOD MC : INT
END_METHOD
END_INTERFACE
FUNCTION_BLOCK LD IMPLEMENTS I_A
METHOD PUBLIC M : INT
M := 5;
END_METHOD
END_FUNCTION_BLOCK`;
  it.each(MODES)(
    "is one virtual base in every mode, by either path (%s)",
    (_mode, options) => {
      const lib = library(LIB, "ldi");
      const both = run(
        `FUNCTION_BLOCK X IMPLEMENTS I_B, I_C
METHOD PUBLIC M : INT
M := 1;
END_METHOD
METHOD PUBLIC MB : INT
MB := 2;
END_METHOD
METHOD PUBLIC MC : INT
MC := 3;
END_METHOD
END_FUNCTION_BLOCK`,
        options,
        [lib],
      );
      expect(both.errors).toEqual([]);
      expect(both.cpp).toMatch(
        /class LD : public virtual I_A \{|class I_B : public virtual I_A \{/,
      );
      expect(both.cpp).toMatch(/class I_[CV] : public virtual I_A \{/);
      const derived = run(
        `INTERFACE I_V EXTENDS I_A
METHOD V : INT
END_METHOD
END_INTERFACE
FUNCTION_BLOCK X EXTENDS LD IMPLEMENTS I_V
METHOD PUBLIC V : INT
V := 7;
END_METHOD
END_FUNCTION_BLOCK`,
        options,
        [lib],
      );
      expect(derived.errors).toEqual([]);
      expect(derived.cpp).toMatch(
        /class LD : public virtual I_A \{|class I_B : public virtual I_A \{/,
      );
      expect(derived.cpp).toMatch(/class I_[CV] : public virtual I_A \{/);
    },
  );
});

describe("a METHOD or FUNCTION parameter written as a renamed member's name", () => {
  it.each([MODES[0]!, MODES[2]!])(
    "is renamed in the signature and body only (%s)",
    (_mode, options) => {
      const r = run(
        `FUNCTION_BLOCK A
VAR start : INT := 1; start_ : INT := 2; END_VAR
METHOD PUBLIC Start : INT
Start := 4;
END_METHOD
METHOD PUBLIC MA : INT
VAR_INPUT start__ : INT; END_VAR
MA := start_ * 100 + start__;
END_METHOD
END_FUNCTION_BLOCK
PROGRAM MAIN
VAR r : INT; a : A; END_VAR
r := a.MA(start__ := 7) + a.MA(8);
END_PROGRAM`,
        options,
      );
      expect(r.errors).toEqual([]);
      expect(r.cpp).toContain("MA(IEC_INT START___)");
      expect(r.cpp).toContain("A_.MA(7)");
      expect(r.cpp).toContain("A_.MA(8)");
    },
  );

  it("iec-3 refuses the names themselves, as before", () => {
    const r = run(
      `FUNCTION_BLOCK P
VAR start : INT := 1; END_VAR
METHOD PUBLIC Start : INT
Start := 4;
END_METHOD
METHOD PUBLIC MP : INT
VAR_INPUT start_ : INT; END_VAR
MP := start + start_;
END_METHOD
END_FUNCTION_BLOCK`,
      MODES[1]![1],
    );
    expect(r.errors).toEqual([
      "Identifier 'start_' is not allowed in IEC 61131-3 Ed. 3: an identifier may not end with an underscore; rename it",
    ]);
  });
});

describe("a STRUCT argument for a library STRUCT parameter", () => {
  const LIB = `TYPE LB : STRUCT z : DINT := 11; END_STRUCT; END_TYPE
TYPE LS EXTENDS LB : STRUCT a : INT := 3; END_STRUCT; END_TYPE
FUNCTION LF : DINT
VAR_INPUT p : LS; END_VAR
LF := p.a * 100 + p.z;
END_FUNCTION`;
  const SOURCE = (types: string, args: string): string => `${types}
FUNCTION UF : DINT
VAR_INPUT p : L1.LS; END_VAR
UF := p.a;
END_FUNCTION
PROGRAM MAIN
VAR r : DINT; m : MS; lb : L1.LB; ls : L1.LS; END_VAR
${args}
END_PROGRAM`;
  it.each(MODES)(
    "a STRUCT derived from it is copied to the library base; another STRUCT is refused as with a user base (%s)",
    (_mode, options) => {
      const lib = library(LIB, "l1");
      const derived = run(
        SOURCE(
          "TYPE MS EXTENDS L1.LS : STRUCT c : INT := 7; END_STRUCT; END_TYPE",
          "r := UF(m) + L1.LF(p := m);",
        ),
        options,
        [lib],
      );
      expect(derived.errors).toEqual([]);
      const other = run(
        SOURCE(
          "TYPE MS : STRUCT c : INT := 7; END_STRUCT; END_TYPE",
          "r := UF(m) + L1.LF(lb) + L1.LF(ls) + UF(p := ls);",
        ),
        options,
        [lib],
      );
      expect(other.errors).toEqual([
        "Cannot assign MS to parameter 'p' of type LS",
        "Cannot assign LB to parameter 'p' of type LS: a structured variable is assignment-compatible only with the same type (LS EXTENDS LB)",
      ]);
    },
  );
});
