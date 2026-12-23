// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * Features global_scope_operator, repeated_semicolons and repeated_named_args
 * (the TwinCAT 3 profile): a leading dot names a global past a local of its
 * name, a repeated `;` after a declaration is nothing, and the last value of a
 * parameter given twice is the one passed.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile } from "../../src/index.js";
import { compileAndRunStandalone, createPCH, hasGpp } from "./test-helpers.js";

type Options = NonNullable<Parameters<typeof compile>[1]>;

const base: Options = {
  fileName: "GVL.st",
  headerFileName: "generated.hpp",
  features: ["+named_global_lists"],
};
const withFeature = (id: string): Options => ({
  ...base,
  features: ["+named_global_lists", `+${id}`],
});
const DOT = withFeature("global_scope_operator");
const errors = (source: string, options: Options): string[] =>
  compile(source, options).errors.map((e) => e.message);

const GLOBALS = `FUNCTION_BLOCK FB_G
VAR_INPUT i : INT; END_VAR
VAR_OUTPUT o : INT; END_VAR
METHOD M : INT
VAR_INPUT i : INT; END_VAR
M := i + 1;
END_METHOD
o := i * 2;
END_FUNCTION_BLOCK
TYPE E_A : (EA0, EA1); END_TYPE
FUNCTION F_A : INT
VAR_INPUT i : INT; END_VAR
F_A := i;
END_FUNCTION
VAR_GLOBAL CONSTANT K : INT := 3; END_VAR
VAR_GLOBAL x : INT := 7; a : ARRAY[0..3] OF INT := [1, 2, 3, 4]; g : FB_G; END_VAR
`;
const main = (vars: string, body: string): string =>
  `${GLOBALS}PROGRAM Main
VAR r : INT; ${vars} END_VAR
${body}
END_PROGRAM
`;

describe("a leading dot", () => {
  it.each([
    "r := .x;",
    "r := .F_A(i := .x);",
    "IF .E_A.EA1 = .EA1 THEN r := 1; END_IF;",
    "r := .GVL.x + .GVL.a[1] + .a[.K];",
    ".x := 1;",
    ".GVL.x := .x;",
    "IF r > 0 AND .x > 0 OR NOT (.x = 1) THEN .x := 2; END_IF;",
    "CASE r OF\n.K: r := 1;\n.GVL.K + 1: r := 2;\nEND_CASE;",
    ".g(i := .x, o => .x);",
    ".GVL.g(i := .GVL.x);",
    "r := .g.M(.x) + .GVL.g.M(i := .GVL.x);",
    "FOR r := .K TO .GVL.K DO .x := r; END_FOR;",
  ])("is accepted in %s", (body) => {
    expect(errors(main("", body), DOT)).toEqual([]);
  });

  it("starts the body of a unit without declarations", () => {
    expect(
      errors(
        `${GLOBALS}FUNCTION_BLOCK FB
METHOD M : BOOL
.GVL.x := 1;
END_METHOD
METHOD PUBLIC N
.x := 1;
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main
.x := 2;
END_PROGRAM
`,
        DOT,
      ),
    ).toEqual([]);
  });

  it("is accepted in declarations", () => {
    for (const range of ["0.. .K", "0...K"]) {
      expect(
        errors(
          main(
            `b : ARRAY[${range}] OF INT; n : INT := .x; m : INT := .GVL.K;`,
            ";",
          ),
          DOT,
        ),
        range,
      ).toEqual([]);
    }
  });

  it("still reads a member after a line break", () => {
    expect(
      errors(
        main("s : FB_G;", "r := s\n.o;\ns\n.i := 1;"),
        withFeature("global_scope_operator"),
      ),
    ).toEqual([]);
  });

  it("is refused before anything but a global", () => {
    expect(errors(main("y : INT;", "r := .y;"), DOT)).toEqual([
      "'.Y' names nothing global: a leading dot takes a global variable, a global variable list, a POU, a type or an enumeration value",
    ]);
    expect(errors(main("", "r := .GVL.y;"), DOT)).toEqual([
      "'Y' is not a variable of global variable list 'GVL'",
    ]);
    expect(errors(main(".y : INT;", ";"), DOT)).toEqual([
      "Unexpected `.`: a leading dot names a global variable in an expression or a statement",
    ]);
    expect(
      errors("PROGRAM Main\nVAR y, r : INT; END_VAR\nr := .y;\nEND_PROGRAM\n", {
        features: DOT.features,
      }),
    ).toHaveLength(1);
  });

  it("is a parse error without the feature", () => {
    expect(errors(main("", "r := .x;"), base)[0]).toContain("Unexpected `.`");
    expect(
      errors(main("", "r := .x;"), { ...base, dialect: "iec-3" })[0],
    ).toContain("Unexpected `.`");
  });
});

describe("a repeated `;` after a declaration", () => {
  const source = `FUNCTION_BLOCK FB
VAR x : INT;; y : INT;;; END_VAR
PROPERTY P : INT;;
GET
P := x;
END_GET
END_PROPERTY
END_FUNCTION_BLOCK
TYPE S : STRUCT a : INT;; b : INT; END_STRUCT END_TYPE
`;
  const features = ["+property", "+property_header_semicolon"];

  it("is accepted with the feature only", () => {
    expect(
      errors(source, { features: [...features, "+repeated_semicolons"] }),
    ).toEqual([]);
    expect(errors(source, { features })).toHaveLength(4);
  });
});

describe("CASE labels after ELSE", () => {
  const bodies = [
    "CASE r OF\n1: r := 2;\nELSE\nr := 3;\n5: r := 4;\nEND_CASE;",
    "CASE r OF\nELSE\nr := 3;\n5, 6: r := 4;\n7: ;\nEND_CASE;",
  ];

  it("are accepted with the feature only", () => {
    for (const body of bodies) {
      expect(
        errors(main("", body), withFeature("case_else_anywhere")),
        body,
      ).toEqual([]);
      expect(errors(main("", body), base).length, body).toBeGreaterThan(0);
    }
  });

  it("allow one ELSE and one use of each label", () => {
    const twice =
      "CASE r OF\nELSE\nr := 3;\n5: r := 4;\nELSE\nr := 1;\nEND_CASE;";
    expect(
      errors(main("", twice), withFeature("case_else_anywhere")).length,
    ).toBeGreaterThan(0);
  });
});

describe("a parameter given twice", () => {
  const TWICE = withFeature("repeated_named_args");
  const result = (body: string, options = TWICE) =>
    compile(main("q : INT; h : FB_G;", body), options);

  it("is a warning with the feature and an error without", () => {
    const r = result("h(i := 1, i := 2);");
    expect(r.errors).toEqual([]);
    expect(
      r.warnings.map((w) => [w.line, w.message]).filter(([l]) => l === 19),
    ).toEqual([
      [
        19,
        "Parameter 'i' of 'FB_G' is given more than once: only the last value is used",
      ],
    ]);
    expect(result("h(i := 1, i := 2);", base).errors).toHaveLength(1);
  });

  it("is accepted for one output given twice to the same variable", () => {
    expect(result("h(o => q, o => q);").errors).toEqual([]);
    expect(result("h(i := TO_INT(q), i := 2);").errors).toEqual([]);
  });

  it("stays an error where dropping one would lose something", () => {
    expect(result("h(o => q, o => r);").errors).toHaveLength(1);
    expect(result("h(i := h.M(1), i := 2);").errors).toHaveLength(1);
  });

  it("stays an error for the inputs of a METHOD or FUNCTION, as in TwinCAT", () => {
    expect(result("r := h.M(i := 1, i := 2);").errors).toHaveLength(1);
    expect(result("r := F_A(i := 1, i := 2);").errors).toHaveLength(1);
  });
});

describe.skipIf(!hasGpp)("built and run", () => {
  let tempDir: string;
  let pchPath: string;
  beforeAll(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-relaxed-"));
    pchPath = createPCH(tempDir);
  });
  afterAll(() => {
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  it("reaches the global past a local and passes the last value", () => {
    const r = compile(
      `${GLOBALS}FUNCTION_BLOCK FB_L
VAR x : INT := 100; o : INT;; END_VAR
METHOD Set
VAR_INPUT x : INT; END_VAR
.x := x;
END_METHOD
o := .x * 10 + .GVL.a[.K];
x := x + 1;
END_FUNCTION_BLOCK
PROGRAM Main
VAR x : INT := 50; K : INT := 9; f : FB_L; h : FB_G; o1, o2, o3, o4, o5, o6, n : INT; END_VAR
o1 := .x + x;
f();
o2 := f.o;
f.Set(5);
o3 := .x;
h(i := 1, i := 4);
o4 := h.o;
.g(i := .K);
o5 := .GVL.g.o + K;
FOR n := 0 TO 3 DO
CASE n OF
0: o6 := o6 * 10 + 1;
ELSE
o6 := o6 * 10 + 2;
2: o6 := o6 * 10 + 3;
END_CASE;
END_FOR;
END_PROGRAM
`,
      {
        ...base,
        features: [
          "+named_global_lists",
          "+global_scope_operator",
          "+repeated_semicolons",
          "+repeated_named_args",
          "+case_else_anywhere",
        ],
      },
    );
    expect(r.errors).toEqual([]);
    const names = [1, 2, 3, 4, 5, 6].map((n) => `O${n}`);
    const out = compileAndRunStandalone({
      tempDir,
      pchPath,
      headerCode: r.headerCode,
      cppCode: r.cppCode,
      mainCode: `#include "generated.hpp"
#include <iostream>
int main() {
  strucpp::Program_MAIN p;
  p.run();
  std::cout ${names.map((n) => `<< (int)p.${n}.get() << " "`).join(" ")};
  return 0;
}
`,
      testName: "relaxed_syntax",
    });
    expect(out.trim()).toBe("57 74 5 8 15 1232");
  });
});
