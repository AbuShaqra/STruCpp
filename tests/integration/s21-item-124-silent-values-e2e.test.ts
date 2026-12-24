// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * E2E for S21 item 124: other silent wrong values.
 * A VAR_INST of a subrange starts at its lower bound; ADR of a REFERENCE TO
 * member of a shared STRUCT global gives the object it refers to; an ARRAY
 * bound of constants past 2^53 is exact. Built with g++ and run.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile, compileStlib } from "../../src/index.js";
import { hasGpp, createPCH, compileAndRunStandalone } from "./test-helpers.js";

const VAR_INST = `FUNCTION_BLOCK FB
METHOD m : INT
VAR_INST s : INT(5..10); END_VAR
m := s;
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main
VAR fb : FB; r : ARRAY[0..0] OF INT; END_VAR
r[0] := fb.m();
END_PROGRAM
`;

const ADR_REFERENCE_MEMBER = `TYPE ST : STRUCT r : REFERENCE TO INT; n : INT; END_STRUCT END_TYPE
CONFIGURATION Cfg
VAR_GLOBAL gi : INT := 42; gs : ST; END_VAR
RESOURCE R ON PLC
TASK T(INTERVAL := T#10ms, PRIORITY := 1);
PROGRAM P WITH T : PA;
END_RESOURCE
END_CONFIGURATION
PROGRAM PA
VAR_EXTERNAL gs : ST; gi : INT; END_VAR
VAR p : POINTER TO INT; r : ARRAY[0..1] OF INT; END_VAR
gs.r REF= gi;
p := ADR(gs.r);
r[0] := p^;
r[1] := gs.r;
END_PROGRAM
`;

const BIG_BOUNDS = `VAR_GLOBAL CONSTANT BIG : LINT := 9007199254740993; BM : LINT := 9007199254740992; END_VAR
TYPE AA : ARRAY[0..BIG - BM] OF INT; END_TYPE
PROGRAM Main
VAR a : ARRAY[0..BIG - BM] OF INT; t : AA; r : ARRAY[0..3] OF LINT; END_VAR
r[0] := UPPER_BOUND(a, 1);
r[1] := UPPER_BOUND(t, 1);
r[2] := SIZEOF(a) / SIZEOF(a[0]);
r[3] := SIZEOF(t) / SIZEOF(t[0]);
END_PROGRAM
`;

const REF_FROM_MEMBER = `TYPE ST : STRUCT r : REFERENCE TO INT; END_STRUCT END_TYPE
CONFIGURATION Cfg
VAR_GLOBAL gi : INT := 42; gs : ST; gs2 : ST; END_VAR
RESOURCE R ON PLC
TASK T(INTERVAL := T#10ms, PRIORITY := 1);
PROGRAM P WITH T : PA;
END_RESOURCE
END_CONFIGURATION
PROGRAM PA
VAR_EXTERNAL gs : ST; gs2 : ST; gi : INT; END_VAR
VAR r : ARRAY[0..2] OF LINT; END_VAR
gs.r REF= gi;
gs2.r REF= gs.r;
gs2.r := 99;
r[0] := gi; r[1] := gs.r; r[2] := gs2.r;
END_PROGRAM
`;

const EXTERNAL_BOUNDS = `VAR_GLOBAL CONSTANT BIG : LINT := 9007199254740993; BM : LINT := 9007199254740992; END_VAR
PROGRAM Main
VAR_EXTERNAL CONSTANT BIG : LINT; BM : LINT; END_VAR
VAR a : ARRAY[0..BIG - BM] OF INT; r : ARRAY[0..1] OF LINT; END_VAR
r[0] := UPPER_BOUND(a, 1);
r[1] := SIZEOF(a) / SIZEOF(a[0]);
END_PROGRAM
`;

const REF_LINK_ANY = `TYPE ST : STRUCT r : REFERENCE TO INT; END_STRUCT END_TYPE
CONFIGURATION Cfg
VAR_GLOBAL gi : INT := 42; gs : ST; END_VAR
RESOURCE R ON PLC
TASK T(INTERVAL := T#10ms, PRIORITY := 1);
PROGRAM P WITH T : PA;
END_RESOURCE
END_CONFIGURATION
FUNCTION FD : DINT
VAR_INPUT a : ANY; END_VAR
FD := a.diSize;
END_FUNCTION
PROGRAM PA
VAR_EXTERNAL gs : ST; gi : INT; END_VAR
VAR pr : REF_TO INT; r : ARRAY[0..1] OF LINT; END_VAR
gs.r REF= gi;
pr := REF_LINK(gs.r);
r[0] := pr^;
r[1] := FD(gs.r);
END_PROGRAM
`;

const LOCAL_REFERENCE_MEMBER = `TYPE ST : STRUCT r : REFERENCE TO INT; END_STRUCT END_TYPE
PROGRAM P
VAR lv : INT := 9; ls : ST; p : POINTER TO INT; r : ARRAY[0..0] OF LINT; END_VAR
ls.r REF= lv;
p := ADR(ls.r);
r[0] := p^;
END_PROGRAM
`;

const EXTERNAL_SHADOW = `VAR_GLOBAL CONSTANT L : LINT := 5; K : LINT := L; END_VAR
PROGRAM Main
VAR_EXTERNAL CONSTANT K : LINT; END_VAR
VAR CONSTANT L : LINT := 2; END_VAR
VAR a : ARRAY[0..K] OF INT; r : ARRAY[0..2] OF LINT; END_VAR
r[0] := UPPER_BOUND(a, 1);
r[1] := SIZEOF(a) / SIZEOF(a[0]);
r[2] := K;
END_PROGRAM
`;

const TYPED_CASE_RANGES = `PROGRAM Main
VAR x : INT; r : ARRAY[0..4] OF LINT; i : INT; n : INT; END_VAR
x := -1;
CASE x OF
  SINT#16#FF..0: r[0] := 111;
  ELSE r[0] := 999;
END_CASE;
n := 0;
FOR i := 3 TO 0 BY SINT#16#FF DO
  n := n + 1;
END_FOR;
r[1] := n;
r[2] := i;
x := -1;
CASE x OF
  SINT#16#FF: r[3] := 7;
  ELSE r[3] := 8;
END_CASE;
r[4] := 0;
END_PROGRAM
`;

const NEGATED_TYPED_LABEL = `PROGRAM Main
VAR x : INT; r : ARRAY[0..0] OF LINT; END_VAR
x := 5;
CASE x OF
  -INT#5: r[0] := 1;
  ELSE r[0] := 2;
END_CASE;
END_PROGRAM
`;

describe("S21 item 124: bound diagnostics", () => {
  it.each([
    ["ARRAY[0..-1]", "-1"],
    ["ARRAY[0..SINT#16#FF]", "-1"],
    ["ARRAY[0..-SINT#16#7F]", "-127"],
  ])("refuses %s", (bound, reported) => {
    const r = compile(
      `TYPE A : ${bound} OF INT; END_TYPE
PROGRAM Main
VAR t : A; END_VAR
END_PROGRAM
`,
      { headerFileName: "generated.hpp" },
    );
    expect(r.success).toBe(false);
    expect(
      r.errors?.some((e) =>
        e.message.includes(
          `upper bound ${reported} of an ARRAY dimension is below its lower bound 0`,
        ),
      ),
    ).toBe(true);
  });

  it("reads a signed based literal as its bit pattern in an ARRAY bound", () => {
    const r = compile(
      `PROGRAM Main
VAR a : ARRAY[0..-SINT#16#FF] OF INT; END_VAR
END_PROGRAM
`,
      { headerFileName: "generated.hpp" },
    );
    expect(r.errors).toEqual([]);
    expect(r.headerCode).toContain("Array1D<IEC_INT, 0, 1>");
  });

  it("reads a signed based literal as its bit pattern in an enum value and a subrange bound", () => {
    const r = compile(
      `VAR_GLOBAL CONSTANT C : INT := SINT#16#FF; END_VAR
TYPE E : (A := SINT#16#FF, B := -SINT#16#FF); END_TYPE
TYPE N : (G := C, H); END_TYPE
TYPE S : INT (-1..SINT#16#7F); END_TYPE
TYPE T : INT (C..10); END_TYPE
PROGRAM Main
VAR e : E; n : N; v : S; t : T; END_VAR
e := A; n := G; v := 1; t := 1;
END_PROGRAM
`,
      { headerFileName: "generated.hpp" },
    );
    expect(r.errors).toEqual([]);
    expect(r.headerCode).toContain("enum class E : INT_t { A = -1, B = 1 };");
    expect(r.headerCode).toContain("enum class N : INT_t { G = -1, H };");
    expect(r.headerCode).toContain("constexpr INT_t S_MIN = -1;");
    expect(r.headerCode).toContain("constexpr INT_t S_MAX = 127;");
    expect(r.headerCode).toContain("constexpr INT_t T_MIN = -1;");
  });

  it("keeps an enum member and an ARRAY bound naming it on the same value", () => {
    const r = compile(
      `VAR_GLOBAL CONSTANT BIG : LINT := 9007199254740993; BM : LINT := 9007199254740992; END_VAR
TYPE E : (AA := SINT#16#FF, BB, CC := BIG - BM); END_TYPE
PROGRAM Main
VAR a : ARRAY[0..BB] OF INT; e : E; END_VAR
e := E#BB;
END_PROGRAM
`,
      { headerFileName: "generated.hpp" },
    );
    expect(r.errors).toEqual([]);
    expect(r.headerCode).toContain(
      "enum class E : INT_t { AA = -1, BB, CC = 1 };",
    );
    expect(r.headerCode).toContain("Array1D<IEC_INT, 0, 0> A;");
  });

  it("resolves an enum value naming an enum declared later", () => {
    const r = compile(
      `TYPE E : (A := F.X); END_TYPE
TYPE F : (X := 7); END_TYPE
TYPE AR : ARRAY[0..E.A] OF INT; END_TYPE
PROGRAM Main
VAR arr : AR; ev : E; END_VAR
ev := E#A;
END_PROGRAM
`,
      { headerFileName: "generated.hpp" },
    );
    expect(r.errors).toEqual([]);
    expect(r.headerCode).toContain("enum class E : INT_t { A = 7 };");
    expect(r.headerCode).toContain("using AR = Array1D<IEC_INT, 0, 7>;");
  });

  it("refuses an enum value naming a member of a local variable", () => {
    const r = compile(
      `TYPE ST : STRUCT K : INT; END_STRUCT END_TYPE
VAR_GLOBAL CONSTANT K : INT := 42; END_VAR
PROGRAM Main
VAR s : ST; e : (A := s.K, B); END_VAR
e := A;
END_PROGRAM
`,
      { headerFileName: "generated.hpp" },
    );
    expect(r.success).toBe(false);
    expect(
      r.errors?.some((e) =>
        e.message.includes(
          "The value of 'A' in an inline enumeration must be a constant expression: 's' is not a constant",
        ),
      ),
    ).toBe(true);
  });

  it("refuses an ARRAY bound naming an enum value that is -1 past 2^53", () => {
    const r = compile(
      `VAR_GLOBAL CONSTANT BIG : LINT := 9007199254740993; BM : LINT := 9007199254740992; END_VAR
TYPE E : (A := BM - BIG); END_TYPE
PROGRAM Main
VAR a : ARRAY[0..A] OF INT; e : E; END_VAR
e := E#A;
END_PROGRAM
`,
      { headerFileName: "generated.hpp" },
    );
    expect(r.success).toBe(false);
    expect(
      r.errors?.some((e) =>
        e.message.includes(
          "upper bound -1 of an ARRAY dimension is below its lower bound 0",
        ),
      ),
    ).toBe(true);
  });

  it("refuses an ARRAY bound naming an enum member whose value is the bit pattern", () => {
    const r = compile(
      `TYPE E : (AA := SINT#16#FF, BB); END_TYPE
PROGRAM Main
VAR a : ARRAY[0..E.AA] OF INT; END_VAR
END_PROGRAM
`,
      { headerFileName: "generated.hpp" },
    );
    expect(r.success).toBe(false);
    expect(
      r.errors?.some((e) =>
        e.message.includes(
          "upper bound -1 of an ARRAY dimension is below its lower bound 0",
        ),
      ),
    ).toBe(true);
  });

  it("refuses a member of a variable as an ARRAY bound", () => {
    const r = compile(
      `TYPE ST : STRUCT K : INT; END_STRUCT END_TYPE
VAR_GLOBAL CONSTANT K : INT := 42; END_VAR
PROGRAM Main
VAR s : ST; a : ARRAY[0..s.K] OF INT; END_VAR
END_PROGRAM
`,
      { headerFileName: "generated.hpp" },
    );
    expect(r.success).toBe(false);
    expect(
      r.errors?.some((e) => e.message.includes("'s.K' is not a constant")),
    ).toBe(true);
  });

  it("refuses an enumeration whose member depends on itself", () => {
    const r = compile(
      `TYPE E : (A := E.A + 1); END_TYPE
PROGRAM Main
VAR e : E; END_VAR
e := A;
END_PROGRAM
`,
      { headerFileName: "generated.hpp" },
    );
    expect(r.success).toBe(false);
    expect(
      r.errors?.some((e) =>
        e.message.includes(
          "The value of an enumeration member of 'E' depends on itself",
        ),
      ),
    ).toBe(true);
  });

  it("resolves a chain of enums declared before their values", () => {
    const declarations = Array.from({ length: 12 }, (_, i) =>
      i < 11
        ? `TYPE E${i} : (A := E${i + 1}.A + 1); END_TYPE`
        : `TYPE E${i} : (A := 100); END_TYPE`,
    ).join("\n");
    const r = compile(
      `${declarations}
TYPE AR : ARRAY[0..E0.A] OF INT; END_TYPE
PROGRAM Main
VAR arr : AR; r : ARRAY[0..0] OF LINT; END_VAR
r[0] := UPPER_BOUND(arr, 1);
END_PROGRAM
`,
      { headerFileName: "generated.hpp" },
    );
    expect(r.errors).toEqual([]);
    expect(r.headerCode).toContain("enum class E0 : INT_t { A = 111 };");
    expect(r.headerCode).toContain("using AR = Array1D<IEC_INT, 0, 111>;");
  });

  it("resolves a long chain of members declared in reverse order", () => {
    const members = Array.from(
      { length: 15 },
      (_, i) => `A${i} := E.A${i + 1} + 1`,
    );
    const r = compile(
      `TYPE E : (${members.join(", ")}, A15 := 0); END_TYPE
TYPE AR : ARRAY[0..E.A0] OF INT; END_TYPE
PROGRAM Main
VAR t : AR; r : ARRAY[0..0] OF LINT; END_VAR
r[0] := UPPER_BOUND(t, 1);
END_PROGRAM
`,
      { headerFileName: "generated.hpp" },
    );
    expect(r.errors).toEqual([]);
    expect(r.headerCode).toContain("enum class E : INT_t { A0 = 15,");
    expect(r.headerCode).toContain("using AR = Array1D<IEC_INT, 0, 15>;");
  });

  it("resolves a 256-member chain at the pass cap", () => {
    const members = Array.from(
      { length: 255 },
      (_, i) => `A${i} := E.A${i + 1} + 1`,
    );
    const r = compile(
      `TYPE E : (${members.join(", ")}, A255 := 0); END_TYPE
TYPE AR : ARRAY[0..E.A0] OF INT; END_TYPE
PROGRAM Main
VAR t : AR; r : ARRAY[0..0] OF LINT; END_VAR
r[0] := UPPER_BOUND(t, 1);
END_PROGRAM
`,
      { headerFileName: "generated.hpp" },
    );
    expect(r.errors).toEqual([]);
    expect(r.headerCode).toContain("enum class E : INT_t { A0 = 255,");
    expect(r.headerCode).toContain("using AR = Array1D<IEC_INT, 0, 255>;");
  });

  it("refuses an inline ARRAY bound in an INTERFACE method", () => {
    const r = compile(
      `VAR_GLOBAL CONSTANT K : INT := -1; END_VAR
INTERFACE I
METHOD m
VAR_IN_OUT a : ARRAY[0..K] OF INT; END_VAR
END_METHOD
END_INTERFACE
PROGRAM Main
VAR v : INT; END_VAR
v := 1;
END_PROGRAM
`,
      { headerFileName: "generated.hpp" },
    );
    expect(r.success).toBe(false);
    expect(
      r.errors?.some((e) =>
        e.message.includes(
          "upper bound -1 of an ARRAY dimension is below its lower bound 0",
        ),
      ),
    ).toBe(true);
  });

  it("refuses a global-list constant's typed literal as an ARRAY bound", () => {
    const r = compile(
      `PROGRAM MAIN
VAR a : ARRAY[0..GVL.K] OF INT; END_VAR
END_PROGRAM
`,
      {
        headerFileName: "generated.hpp",
        fileName: "main.st",
        additionalSources: [
          {
            source: "VAR_GLOBAL CONSTANT K : SINT := SINT#16#FF; END_VAR",
            fileName: "GVL.st",
            globalListName: "GVL",
          },
        ],
        features: ["named_global_lists"],
      },
    );
    expect(r.success).toBe(false);
    expect(
      r.errors?.some((e) =>
        e.message.includes(
          "upper bound -1 of an ARRAY dimension is below its lower bound 0",
        ),
      ),
    ).toBe(true);
  });

  it("records a signed based literal library constant as its value", () => {
    const lib = compileStlib(
      [
        {
          source: `VAR_GLOBAL CONSTANT K : INT := SINT#16#FF; END_VAR
FUNCTION_BLOCK FB
VAR CONSTANT C : INT := -SINT#16#FF; END_VAR
END_FUNCTION_BLOCK`,
          fileName: "lconst.st",
        },
      ],
      { name: "lconst", version: "1.0.0", namespace: "lconst" },
    );
    expect(lib.errors).toEqual([]);
    const global = (lib.archive.manifest.globals ?? []).find(
      (g) => g.name === "K",
    );
    expect(global?.value).toBe(-1);
    const local = (lib.archive.manifest.functionBlocks?.[0]?.locals ?? []).find(
      (l) => l.name === "C",
    );
    expect(local?.value).toBe(1);
  });

  it("folds a library constant of 2^53 into a subrange bound", () => {
    const lib = compileStlib(
      [
        {
          source: "VAR_GLOBAL CONSTANT K : LINT := 1; END_VAR",
          fileName: "k.st",
        },
      ],
      {
        name: "L",
        version: "1.0.0",
        namespace: "L",
        features: ["library_namespaces"],
      },
    );
    expect(lib.errors).toEqual([]);
    const global = (lib.archive.manifest.globals ?? []).find(
      (g) => g.name === "K",
    );
    expect(global).toBeDefined();
    // A loaded stlib carries every digit; compileStlib drops a value past 2^53
    global!.value = 9007199254740992;
    const r = compile(
      `TYPE Big : LINT (0..L.K); END_TYPE
PROGRAM Main
VAR b : Big; END_VAR
b := 1;
END_PROGRAM
`,
      {
        headerFileName: "generated.hpp",
        libraries: [lib.archive],
        features: ["library_namespaces"],
      },
    );
    expect(r.errors).toEqual([]);
    expect(r.headerCode).toContain(
      "constexpr LINT_t BIG_MAX = 9007199254740992;",
    );
  });
});

describe("S21 item 124: a reference into a shared global", () => {
  it("warns that REF_LINK and an ANY input of a shared reference member are not serialized", () => {
    const r = compile(REF_LINK_ANY, {
      headerFileName: "generated.hpp",
      threaded: true,
    });
    expect(r.errors).toEqual([]);
    const warnings = r.warnings.filter((w) => /not serialized/.test(w.message));
    expect(warnings.length).toBeGreaterThanOrEqual(2);
    for (const warning of warnings) {
      expect(warning.message).toContain("the shared global 'gs'");
    }
  });

  it("does not warn for a reference into a local variable", () => {
    const r = compile(LOCAL_REFERENCE_MEMBER, {
      headerFileName: "generated.hpp",
      threaded: true,
    });
    expect(r.errors).toEqual([]);
    expect(r.warnings.filter((w) => /not serialized/.test(w.message))).toEqual(
      [],
    );
  });
});

describe.skipIf(!hasGpp)("S21 item 124: other silent wrong values", () => {
  let tempDir: string;
  let pchPath: string;
  beforeAll(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-s21-124-"));
    pchPath = createPCH(tempDir);
  });
  afterAll(() => fs.rmSync(tempDir, { recursive: true, force: true }));

  const run = (
    source: string,
    count: number,
    testName: string,
    configured = false,
  ): string => {
    const r = compile(source, { headerFileName: "generated.hpp" });
    expect(r.errors).toEqual([]);
    const main = `#include <iostream>
int main() {
    ${configured ? "strucpp::Configuration_CFG c; c.P.run(); auto& p = c.P;" : "strucpp::Program_MAIN c; c.run(); auto& p = c;"}
    for (int i = 0; i < ${count}; ++i) std::cout << (i ? " " : "") << +(p.R[i]);
    std::cout << std::endl;
    return 0;
}
`;
    return compileAndRunStandalone({
      tempDir,
      pchPath,
      headerCode: r.headerCode!,
      cppCode: r.cppCode!,
      testName,
      mainCode: main,
    }).trim();
  };

  it("starts a VAR_INST of a subrange at its lower bound", () => {
    expect(run(VAR_INST, 1, "s21_124_varinst")).toBe("5");
  });

  it("takes ADR of a REFERENCE TO member as the referred object", () => {
    expect(run(ADR_REFERENCE_MEMBER, 2, "s21_124_adrref", true)).toBe("42 42");
  });

  it("keeps an ARRAY bound of constants past 2^53 exact", () => {
    expect(run(BIG_BOUNDS, 4, "s21_124_bounds")).toBe("1 1 2 2");
  });

  it("keeps an external constant's ARRAY bound exact", () => {
    expect(run(EXTERNAL_BOUNDS, 2, "s21_124_extbounds")).toBe("1 2");
  });

  it("binds a reference to another reference member", () => {
    expect(run(REF_FROM_MEMBER, 3, "s21_124_refmember", true)).toBe("99 99 99");
  });

  it("takes REF_LINK and an ANY input of a reference member as the referred object", () => {
    expect(run(REF_LINK_ANY, 2, "s21_124_reflink", true)).toBe("42 2");
  });

  it("evaluates a VAR_EXTERNAL CONSTANT's declaration in the file's scope", () => {
    expect(run(EXTERNAL_SHADOW, 3, "s21_124_extshadow")).toBe("5 6 5");
  });

  it("reads typed based literals in CASE ranges, CASE labels and a FOR step", () => {
    expect(run(TYPED_CASE_RANGES, 5, "s21_124_caserange")).toBe("111 4 -1 7 0");
  });

  it("compiles a negated typed CASE label", () => {
    expect(run(NEGATED_TYPED_LABEL, 1, "s21_124_neglabel")).toBe("2");
  });

  it("takes a negated typed literal of an unsigned type as its negative value", () => {
    expect(
      run(
        `PROGRAM Main
VAR x : INT; r : ARRAY[0..0] OF LINT; END_VAR
x := -5;
CASE x OF
  -UINT#5: r[0] := 1;
  ELSE r[0] := 2;
END_CASE;
END_PROGRAM
`,
        1,
        "s21_124_negunsigned",
      ),
    ).toBe("1");
  });

  it("descends a FOR loop whose negative step is past 2^53", () => {
    expect(
      run(
        `PROGRAM Main
VAR i : LINT; n : INT; r : ARRAY[0..0] OF LINT; END_VAR
n := 0;
FOR i := 5 TO 0 BY -9007199254740993 DO n := n + 1; END_FOR;
r[0] := n;
END_PROGRAM
`,
        1,
        "s21_124_hugefor",
      ),
    ).toBe("1");
  });

  it("wraps a negated typed CASE label to an unsigned selector's type", () => {
    expect(
      run(
        `PROGRAM Main
VAR x : UDINT; r : ARRAY[0..1] OF LINT; END_VAR
x := 1;
CASE x OF
  -UINT#5: r[0] := 1;
  ELSE r[0] := 2;
END_CASE;
x := 4294967291;
CASE x OF
  -UINT#5: r[1] := 3;
  ELSE r[1] := 4;
END_CASE;
END_PROGRAM
`,
        2,
        "s21_124_unsignedcase",
      ),
    ).toBe("2 3");
  });

  it("counts a FOR loop with an unsigned control down for a negative step", () => {
    expect(
      run(
        `PROGRAM Main
VAR i : UINT; n : LINT; r : ARRAY[0..0] OF LINT; END_VAR
n := 0;
FOR i := 5 TO 1 BY -9007199254740993 DO n := n + 1; END_FOR;
r[0] := n;
END_PROGRAM
`,
        1,
        "s21_124_unsignedfor",
      ),
    ).toBe("5");
  });

  it("counts a FOR loop on a shared global unsigned control down", () => {
    expect(
      run(
        `VAR_GLOBAL i : UINT; END_VAR
PROGRAM Main
VAR n : LINT; r : ARRAY[0..0] OF LINT; END_VAR
n := 0;
FOR i := 5 TO 1 BY -1 DO n := n + 1; END_FOR;
r[0] := n;
END_PROGRAM
`,
        1,
        "s21_124_globalfor",
      ),
    ).toBe("5");
  });

  it("counts a FOR loop on a function's UINT result down", () => {
    expect(
      run(
        `FUNCTION F : UINT
VAR n : LINT; END_VAR
n := 0;
FOR F := 5 TO 1 BY -1 DO n := n + 1; END_FOR;
F := LINT_TO_UINT(n);
END_FUNCTION
PROGRAM Main
VAR n : LINT; r : ARRAY[0..0] OF LINT; END_VAR
r[0] := F();
END_PROGRAM
`,
        1,
        "s21_124_fnfor",
      ),
    ).toBe("5");
  });

  it("builds a CASE range that spans more values than the selector's width", () => {
    expect(
      run(
        `PROGRAM Main
VAR b : BYTE; r : ARRAY[0..0] OF LINT; END_VAR
b := 1;
CASE b OF
  0..300: r[0] := 1;
  ELSE r[0] := 2;
END_CASE;
END_PROGRAM
`,
        1,
        "s21_124_duprange",
      ),
    ).toBe("1");
  });

  it("converts a typed CASE label in the comparisons lowering to the selector's type", () => {
    expect(
      run(
        `VAR_GLOBAL CONSTANT K1 : INT := 10; K2 : INT := 20; END_VAR
PROGRAM Main
VAR u : UINT; r : ARRAY[0..0] OF LINT; END_VAR
u := 65531;
CASE u OF
  -INT#5: r[0] := 1;
  K1..K2: r[0] := 2;
  ELSE r[0] := 9;
END_CASE;
END_PROGRAM
`,
        1,
        "s21_124_casecmp",
      ),
    ).toBe("1");
  });

  it("compares CASE range labels past the selector's type by value", () => {
    expect(
      run(
        `PROGRAM Main
VAR u : UDINT; s : SINT; r : ARRAY[0..2] OF LINT; END_VAR
u := 4294967291;
CASE u OF
  -5..-1: r[0] := 1;
  ELSE r[0] := 2;
END_CASE;
u := 0;
CASE u OF
  4294967295..4294967296: r[1] := 3;
  ELSE r[1] := 4;
END_CASE;
s := 56;
CASE s OF
  -200..-150: r[2] := 5;
  ELSE r[2] := 6;
END_CASE;
END_PROGRAM
`,
        3,
        "s21_124_caserangeconv",
      ),
    ).toBe("2 4 6");
  });

  it("descends a FOR loop on an inherited signed control shadowing a global", () => {
    expect(
      run(
        `VAR_GLOBAL i : UINT; END_VAR
FUNCTION_BLOCK Base
VAR i : INT; END_VAR
END_FUNCTION_BLOCK
FUNCTION_BLOCK Derived EXTENDS Base
VAR n : LINT; END_VAR
VAR_OUTPUT r : ARRAY[0..0] OF LINT; END_VAR
n := 0;
FOR i := 5 TO 0 BY -1 DO n := n + 1; END_FOR;
r[0] := n;
END_FUNCTION_BLOCK
PROGRAM Main VAR d : Derived; r : ARRAY[0..0] OF LINT; END_VAR
d(); r[0] := d.r[0];
END_PROGRAM
`,
        1,
        "s21_124_inheritedfor",
      ),
    ).toBe("6");
  });

  it("keeps a method's result type when a base member is named like it", () => {
    expect(
      run(
        `FUNCTION_BLOCK Base
VAR RUN_RESULT : UINT; END_VAR
END_FUNCTION_BLOCK
FUNCTION_BLOCK FB EXTENDS Base
METHOD RUN : INT
VAR k : INT; END_VAR
k := 0;
FOR RUN := 5 TO 0 BY -1 DO k := k + 1; END_FOR;
RUN := k;
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main
VAR f : FB; r : ARRAY[0..0] OF LINT; END_VAR
r[0] := f.RUN();
END_PROGRAM
`,
        1,
        "s21_124_methodresultfor",
      ),
    ).toBe("6");
  });

  it("does not repeat a case value across the labels of one CASE", () => {
    const source = `PROGRAM Main
VAR b : BYTE; r : ARRAY[0..1] OF LINT; END_VAR
b := 4;
CASE b OF
  1..5: r[0] := 1;
  4: r[1] := 2;
END_CASE;
END_PROGRAM
`;
    const compiled = compile(source, { headerFileName: "generated.hpp" });
    expect(
      compiled.warnings.some((w) =>
        /repeats a value of another label/.test(w.message),
      ),
    ).toBe(true);
    expect(run(source, 2, "s21_124_duplabel")).toBe("1 0");
  });

  it("warns when a CASE range repeats a label emitted before it", () => {
    const source = `PROGRAM Main
VAR b : BYTE; r : ARRAY[0..1] OF LINT; END_VAR
b := 4;
CASE b OF
  4: r[0] := 1;
  1..5: r[1] := 2;
END_CASE;
END_PROGRAM
`;
    const compiled = compile(source, { headerFileName: "generated.hpp" });
    expect(
      compiled.warnings.some((w) =>
        /The CASE range repeats a value of another label/.test(w.message),
      ),
    ).toBe(true);
    expect(run(source, 2, "s21_124_duprange2")).toBe("1 0");
  });

  it("keeps an inherited member's own type when its name ends like a method result", () => {
    expect(
      run(
        `FUNCTION_BLOCK Base
VAR RUN_RESULT : UINT; END_VAR
END_FUNCTION_BLOCK
FUNCTION_BLOCK FB EXTENDS Base
METHOD RUN : INT
VAR k : INT; END_VAR
k := 0;
FOR RUN_RESULT := 5 TO 40000 BY 10000 DO k := k + 1; END_FOR;
RUN := k;
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main
VAR f : FB; r : ARRAY[0..0] OF LINT; END_VAR
r[0] := f.RUN();
END_PROGRAM
`,
        1,
        "s21_124_memberresultfor",
      ),
    ).toBe("4");
  });

  it("refuses a parameter named as its FUNCTION, whose name is the result", () => {
    const { errors } = compile(`FUNCTION FU : UINT
VAR_INPUT FU : INT; END_VAR
FOR FU := 5 TO 40000 BY 10000 DO ; END_FOR;
END_FUNCTION
PROGRAM Main
VAR R : ARRAY[0..0] OF LINT; END_VAR
R[0] := FU(1);
END_PROGRAM
`);
    expect(errors.map((e) => e.message)).toEqual([
      "Variable 'FU' has the name of its FUNCTION 'FU', which names the result; rename the variable",
    ]);
  });

  it("takes a method-named control as the method's result when a member has that name", () => {
    expect(
      run(
        `FUNCTION_BLOCK FB
VAR RUN : UINT; END_VAR
METHOD RUN : INT
VAR k : INT; END_VAR
k := 0;
FOR RUN := 5 TO 0 BY -1 DO k := k + 1; END_FOR;
RUN := k;
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main
VAR f : FB; R : ARRAY[0..0] OF LINT; END_VAR
R[0] := f.RUN();
END_PROGRAM
`,
        1,
        "s21_124_methodmemberfor",
      ),
    ).toBe("6");
  });

  it("takes a method-named control as the method's result over a same-named function", () => {
    expect(
      run(
        `FUNCTION RUN : INT
RUN := 7;
END_FUNCTION
FUNCTION_BLOCK FB
VAR RUN : UINT; END_VAR
METHOD RUN : UINT
VAR kk : INT; END_VAR
kk := 0;
FOR RUN := 5 TO 40000 BY 10000 DO kk := kk + 1; END_FOR;
RUN := kk;
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main
VAR f : FB; R : ARRAY[0..0] OF LINT; END_VAR
R[0] := f.RUN();
END_PROGRAM
`,
        1,
        "s21_124_fnmethodfor",
      ),
    ).toBe("4");
  });

  it("does not warn for a range that wraps only within itself", () => {
    const compiled = compile(
      `PROGRAM Main
VAR b : BYTE; r : ARRAY[0..0] OF LINT; END_VAR
b := 0;
CASE b OF
  0..300: r[0] := 1;
END_CASE;
END_PROGRAM
`,
      { headerFileName: "generated.hpp" },
    );
    expect(compiled.errors).toEqual([]);
    expect(
      compiled.warnings.filter((w) => /repeats a value/.test(w.message)),
    ).toEqual([]);
  });
});
