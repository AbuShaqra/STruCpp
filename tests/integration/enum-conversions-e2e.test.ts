// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * Feature enum_conversions (the TwinCAT 3 profile): a value of one enumeration
 * stands for another whose base type is no narrower, by its number.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile } from "../../src/index.js";
import { compileAndRunStandalone, createPCH, hasGpp } from "./test-helpers.js";

const FEATURES = {
  features: ["+enum_conversions", "+postfix_enum_base"],
  headerFileName: "generated.hpp",
} as const;

const TYPES = `TYPE EA : (A0, A1, A2 := 5); END_TYPE
TYPE EB : (B0, B1, B5 := 5, B7 := 7); END_TYPE
TYPE EW : (W0, W1) UDINT; END_TYPE
TYPE EL : (BIG := 100000) UDINT; END_TYPE
TYPE EN : (N0, N1, N9 := 9) UINT; END_TYPE
TYPE ST : STRUCT a : EA := EB.B1; b : EB; END_STRUCT END_TYPE
FUNCTION FA : INT
VAR_INPUT a : EA; END_VAR
FA := TO_INT(a);
END_FUNCTION
FUNCTION_BLOCK FB
VAR_INPUT a : EA; END_VAR
VAR_OUTPUT o : INT; END_VAR
METHOD M : INT
VAR_INPUT a : EA; END_VAR
M := TO_INT(a);
END_METHOD
o := TO_INT(a);
END_FUNCTION_BLOCK
FUNCTION GB : EB
GB := EA.A2;
END_FUNCTION
`;

const messages = (
  vars: string,
  body: string,
  options: Parameters<typeof compile>[1] = FEATURES,
): string[] =>
  compile(
    `${TYPES.replace(" := EB.B1", "").replace("GB := EA.A2", "GB := EB.B5")}PROGRAM Main
VAR a : EA; b : EB; w : EW; i : INT; ${vars} END_VAR
${body}
END_PROGRAM
`,
    options,
  ).errors.map((e) => e.message);

describe("an enumeration standing for another", () => {
  it("stay apart without the feature, under iec-3 and --strict", () => {
    const refused = ["Cannot assign EB to EA"];
    const postfix = { features: ["+postfix_enum_base"] };
    expect(messages("", "a := b;", postfix)).toEqual(refused);
    expect(messages("", "a := b;", { ...postfix, dialect: "iec-3" })).toContain(
      refused[0],
    );
    expect(messages("", "a := b;", { ...FEATURES, strict: true })).toContain(
      refused[0],
    );
  });

  it("captures an output into another enumeration unless that one is narrower", () => {
    const run = (call: string): string[] =>
      compile(
        `${TYPES}TYPE ES : SINT (S0, S1); END_TYPE
FUNCTION_BLOCK FO
VAR_OUTPUT e : EA; END_VAR
METHOD M
VAR_OUTPUT e : EA; END_VAR
END_METHOD
END_FUNCTION_BLOCK
FUNCTION FE : INT
VAR_OUTPUT e : EA; END_VAR
END_FUNCTION
PROGRAM Main
VAR f : FO; a : EA; b : EB; n : ES; i : INT; END_VAR
${call}
END_PROGRAM
`,
        FEATURES,
      ).errors.map((e) => e.message);
    for (const to of ["f(e => X);", "f.M(e => X);", "i := FE(e => X);"]) {
      expect(run(to.replace("X", "a"))).toEqual([]);
      expect(run(to.replace("X", "b"))).toEqual([]);
      expect(run(to.replace("X", "n"))).toEqual(["Cannot assign EA to ES"]);
    }
  });

  it("finds labels that are one number in the selector's base type", () => {
    const warnings = (labels: string): string[] =>
      compile(
        `TYPE EA : (A0, A1); END_TYPE
TYPE EN : (N0, NBIG := 40000) UINT; END_TYPE
TYPE EQ1 : (Q := -25536); END_TYPE
PROGRAM Main
VAR a : EA; n : EN; i : INT; END_VAR
${labels}
END_PROGRAM
`,
        FEATURES,
      )
        .warnings.map((w) => w.message)
        .filter((m) => m.includes("overlaps"));
    expect(
      warnings("CASE a OF EN.NBIG: i := 1; EQ1.Q: i := 2; END_CASE;"),
    ).toHaveLength(1);
    expect(
      warnings("CASE a OF EN.N0: i := 1; EQ1.Q: i := 2; END_CASE;"),
    ).toEqual([]);
  });

  it("takes a base type no wider, as TwinCAT, with its warning", () => {
    expect(messages("n : EN;", "w := a; n := a; a := n; w := n;")).toEqual([]);
    expect(
      compile(
        `${TYPES}PROGRAM Main
VAR a : EA; b : EB; END_VAR
a := b;
END_PROGRAM
`,
        FEATURES,
      )
        .warnings.map((w) => w.message)
        .filter((m) => m.includes("to another (EA)")),
    ).toHaveLength(2);
  });

  it("stay apart when the source's base type is wider", () => {
    expect(messages("", "a := w;")).toEqual(["Cannot assign EW to EA"]);
    expect(messages("", "i := FA(w);")).toEqual([
      "Cannot assign EW to parameter 'a' of type EA",
    ]);
    expect(messages("", "CASE a OF\nEW.W1: i := 1;\nEND_CASE;")).toEqual([
      "CASE label of type EW does not match the selector of type EA",
    ]);
  });

  it("combine in arithmetic whatever their base types", () => {
    expect(messages("u : UDINT;", "u := w + b; u := EW.W1 + EA.A2;")).toEqual(
      [],
    );
    expect(
      messages("u : UDINT;", "u := w + b;", {
        features: ["+postfix_enum_base"],
      }),
    ).toHaveLength(1);
  });

  it("stay apart as ARRAYs and in a VAR_IN_OUT of another base type", () => {
    expect(
      compile(
        `${TYPES}TYPE EX : DINT (W0, W1); END_TYPE
FUNCTION FV : INT
VAR_IN_OUT a : EA; END_VAR
FV := 1;
END_FUNCTION
PROGRAM Main
VAR b : EX; i : INT; aa : ARRAY[0..1] OF EA; ab : ARRAY[0..1] OF EB; END_VAR
i := FV(b);
aa := ab;
END_PROGRAM
`,
        FEATURES,
      ).errors.map((e) => e.line),
    ).toHaveLength(2);
  });

  it("warns on a CASE label whose number, not name, another label has", () => {
    const warnings = (labels: string): string[] =>
      compile(
        `TYPE EA : (Run, Stop); END_TYPE
TYPE EB : (Idle, Run, Stop); END_TYPE
PROGRAM Main
VAR a : EA; i : INT; END_VAR
CASE a OF
${labels}
END_CASE;
END_PROGRAM
`,
        FEATURES,
      )
        .warnings.map((w) => w.message)
        // A label of another enumeration has a warning of its own
        .filter((m) => !m.includes("they are compared by number"));
    expect(warnings("EA.Stop: i := 1;\nEB.Run: i := 2;")).toEqual([
      "CASE label RUN overlaps an earlier label; only the first that matches runs",
    ]);
    expect(warnings("EA.Stop: i := 1;\nEB.Stop: i := 2;")).toEqual([]);
  });

  describe.skipIf(!hasGpp)("built and run", () => {
    let tempDir: string;
    let pchPath: string;
    beforeAll(() => {
      tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-same-base-"));
      pchPath = createPCH(tempDir);
    });
    afterAll(() => {
      fs.rmSync(tempDir, { recursive: true, force: true });
    });

    it("keeps the number in every form", () => {
      const r = compile(
        `${TYPES}VAR_GLOBAL CONSTANT K : EA := EB.B5; END_VAR
PROGRAM Main
VAR
a : EA := EB.B1; b : EB; s : ST; f : FB; aa : ARRAY[0..1] OF EA := [EB.B1, EB.B7];
l : (L0, L1, L2, L3); m : (M0, M1, M2, M3);
o1, o2, o3, o4, o5, o6, o7, o8, o9, o10, o11, o12 : INT; u : UDINT; w : EW; n : EN;
END_VAR
o1 := TO_INT(a) * 10 + TO_INT(s.a);
b := EA.A2;
o2 := TO_INT(b);
o3 := FA(EB.B7) + FA(a := b);
f(a := b);
o4 := f.o + f.M(EB.B1);
aa[0] := EB.B5;
o5 := TO_INT(aa[0]) * 10 + TO_INT(aa[1]);
o6 := TO_INT(GB());
CASE a OF
EB.B0: o7 := 1;
EB.B1: o7 := 2;
END_CASE;
o8 := EA.A2 + EB.B7;
u := EL.BIG + EA.A2;
w := EB.B1;
n := EB.B5;
a := n;
m := M3;
l := m;
o9 := TO_INT(l);
b := EA.A1 + EB.B1 + 5;
o10 := TO_INT(b);
o11 := TO_INT(K);
CASE a OF
EA.A1: o12 := 1;
EB.B1: o12 := 2;
EB.B5, EB.B7: o12 := 3;
END_CASE;
END_PROGRAM
`,
        FEATURES,
      );
      expect(r.errors.map((e) => e.message)).toEqual([]);
      const out = compileAndRunStandalone({
        tempDir,
        pchPath,
        headerCode: r.headerCode,
        cppCode: r.cppCode,
        testName: "same_base",
        mainCode: `#include <iostream>
int main() {
  strucpp::Program_MAIN p;
  p.run();
  std::cout << p.O1 << " " << p.O2 << " " << p.O3 << " " << p.O4 << " "
            << p.O5 << " " << p.O6 << " " << p.O7 << " " << p.O8 << " "
            << p.O9 << " " << p.O10 << " " << p.O11 << " "
            << p.O12 << " " << p.U << std::endl;
  return 0;
}
`,
      });
      expect(out).toBe("11 5 12 6 57 5 2 12 3 7 5 3 100005");
    }, 60000);

    it("declares an enumeration before the types whose defaults name it", () => {
      const r = compile(
        `TYPE EA : (A0, A1); END_TYPE
TYPE S1 : STRUCT m : EA := ZL.X; n : EA := W; k : INT := ZL.X + ZM.W; END_STRUCT END_TYPE
TYPE S2 : STRUCT v : ARRAY[0..1] OF EA := [ZL.X, ZL.Y]; s : S1 := (m := ZL.Y); END_STRUCT END_TYPE
TYPE ED : EA := ZL.X; END_TYPE
TYPE S3 : STRUCT d : ED; END_STRUCT END_TYPE
TYPE ZL : (Y, X); END_TYPE
TYPE ZM : (V, W); END_TYPE
PROGRAM Main
VAR s : S1; t : S2; u : S3; o1, o2, o3 : INT; END_VAR
o1 := TO_INT(s.m) * 100 + TO_INT(s.n) * 10 + s.k;
o2 := TO_INT(t.v[0]) * 100 + TO_INT(t.v[1]) * 10 + TO_INT(t.s.m);
o3 := TO_INT(u.d);
END_PROGRAM
`,
        FEATURES,
      );
      expect(r.errors.map((e) => e.message)).toEqual([]);
      const out = compileAndRunStandalone({
        tempDir,
        pchPath,
        headerCode: r.headerCode,
        cppCode: r.cppCode,
        testName: "default_order",
        mainCode: `#include <iostream>
int main() {
  strucpp::Program_MAIN p;
  p.run();
  std::cout << p.O1 << " " << p.O2 << " " << p.O3 << std::endl;
  return 0;
}
`,
      });
      expect(out).toBe("112 100 1");
    }, 60000);

    it("computes an enumeration with a wider integer in the wider type", () => {
      const r = compile(
        `TYPE EA : (A0, A1, A2 := 5); END_TYPE
TYPE EB : (B0, B1); END_TYPE
PROGRAM Main
VAR d : DINT := 100000; l : LINT := 5000000000; a : EA; o1, o2, o4 : DINT; o3 : LINT; big : BOOL; END_VAR
o1 := d + EA.A1;
o2 := d + EA.A1 + EB.B1;
o3 := EA.A2 + l;
big := l + EA.A1 > 5000000000;
a := EA.A1 + 4;
o4 := TO_DINT(a) + 100000;
END_PROGRAM
`,
        FEATURES,
      );
      expect(r.errors.map((e) => e.message)).toEqual([]);
      const out = compileAndRunStandalone({
        tempDir,
        pchPath,
        headerCode: r.headerCode,
        cppCode: r.cppCode,
        testName: "wider_operand",
        mainCode: `#include <iostream>
int main() {
  strucpp::Program_MAIN p;
  p.run();
  std::cout << p.O1 << " " << p.O2 << " " << p.O3 << " " << p.O4 << " "
            << p.BIG << std::endl;
  return 0;
}
`,
      });
      expect(out).toBe("100001 100002 5000000005 100005 1");
    }, 60000);
  });
});
