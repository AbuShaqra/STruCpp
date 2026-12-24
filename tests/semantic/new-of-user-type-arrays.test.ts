// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * no_new_user_type_arrays: `__NEW(T, n)` of a FUNCTION_BLOCK, STRUCT or UNION
 * is refused in the TwinCAT set and taken in the default set.
 */
import * as fs from "fs";
import { describe, expect, it } from "vitest";
import { compile, compileStlib, resolveDialect } from "../../src/index.js";
import { analyzeTestFile } from "../../src/semantic/analyzer.js";
import { parseTestFile } from "../../src/testing/test-parser.js";

const ON = (
  JSON.parse(
    fs.readFileSync(
      new URL("../../dialects/twincat3.json", import.meta.url),
      "utf8",
    ),
  ) as { features: string[] }
).features;
const OFF = ON.filter((f) => f !== "no_new_user_type_arrays");

const A = "{attribute 'enable_dynamic_creation'}\n";
const TYPES = `${A}FUNCTION_BLOCK FA VAR_OUTPUT q : INT; END_VAR END_FUNCTION_BLOCK
${A}TYPE ST : STRUCT a : INT; END_STRUCT; END_TYPE
${A}TYPE UN : UNION a : INT; b : WORD; END_UNION; END_TYPE
TYPE EN : (E1, E2); END_TYPE
TYPE LA : FA; END_TYPE
TYPE AR : ARRAY[0..1] OF ST; END_TYPE
TYPE AF : ARRAY[0..1] OF FA; END_TYPE
TYPE LS : ST; END_TYPE
TYPE LE : EN; END_TYPE
TYPE AI : ARRAY[0..1] OF INT; END_TYPE
TYPE NR : INT; END_TYPE
TYPE SR : INT(0..3); END_TYPE
`;

const program = (type: string, call: string): string =>
  `${TYPES}PROGRAM Main
VAR p : POINTER TO ${type}; n : INT := 2; END_VAR
p := ${call};
END_PROGRAM`;

const refusal = (type: string, what: string, name: string): string =>
  `__NEW(${type}, n) creates an array of ${what} '${name}', which the feature no_new_user_type_arrays refuses: create each object with a __NEW of its own`;

const errorsOf = (
  source: string,
  options: Parameters<typeof compile>[1],
): string[] =>
  compile(source, options).errors.map(
    (e) => `${e.line}:${e.column} ${e.message}`,
  );

describe("no_new_user_type_arrays", () => {
  it.each([
    ["FA", "FUNCTION_BLOCK", "FA"],
    ["ST", "STRUCT", "ST"],
    ["UN", "UNION", "UN"],
    ["LA", "FUNCTION_BLOCK", "FA"],
    ["LS", "STRUCT", "ST"],
  ])("refuses __NEW(%s, n)", (type, what, name) => {
    for (const size of ["3", "n"]) {
      const source = program(type, `__NEW(${type}, ${size})`);
      expect(errorsOf(source, { features: ON })).toEqual([
        `18:6 ${refusal(type, what, name)}`,
      ]);
      expect(errorsOf(source, { features: OFF })).toEqual([]);
      expect(errorsOf(source, { features: ["+union"] })).toEqual([]);
    }
  });

  it.each(["FA", "ST", "UN", "EN", "LA", "AR", "AF"])(
    "takes one object, __NEW(%s)",
    (type) => {
      expect(
        errorsOf(program(type, `__NEW(${type})`), { features: ON }),
      ).toEqual([]);
    },
  );

  it.each(["INT", "LREAL", "NR", "SR", "AI", "EN", "LE", "AR", "AF"])(
    "takes __NEW(%s, 3)",
    (type) => {
      expect(
        errorsOf(program(type, `__NEW(${type}, 3)`), { features: ON }),
      ).toEqual([]);
    },
  );

  it("refuses it in a global's initial value and in a METHOD", () => {
    const source = `${TYPES}VAR_GLOBAL g : POINTER TO FA := __NEW(FA, 2); END_VAR
${A}FUNCTION_BLOCK FM
METHOD M : BOOL
VAR p : POINTER TO ST; END_VAR
p := __NEW(ST, 2);
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main VAR f : FM; END_VAR f.M(); g^(); END_PROGRAM`;
    expect(errorsOf(source, { features: ON })).toEqual([
      `16:33 ${refusal("FA", "FUNCTION_BLOCK", "FA")}`,
      `21:6 ${refusal("ST", "STRUCT", "ST")}`,
    ]);
    expect(errorsOf(source, { features: OFF })).toEqual([]);
  });

  it("refuses a library's block", () => {
    const lib = compileStlib(
      [
        {
          source:
            "FUNCTION_BLOCK LB VAR_OUTPUT q : INT; END_VAR END_FUNCTION_BLOCK",
          fileName: "lb.st",
        },
      ],
      { name: "lx", version: "1.0.0", namespace: "strucpp" },
    );
    expect(lib.errors).toEqual([]);
    expect(
      errorsOf(
        "PROGRAM Main VAR p : POINTER TO LB; END_VAR p := __NEW(LB, 2); END_PROGRAM",
        { features: ON, libraries: [lib.archive] },
      ),
    ).toEqual([`1:50 ${refusal("LB", "FUNCTION_BLOCK", "LB")}`]);
  });

  it("refuses it in a test file", () => {
    const messages = (features: string[]): string[] => {
      const result = compile(`${TYPES}PROGRAM Main END_PROGRAM`, { features });
      expect(result.errors).toEqual([]);
      const dialect = resolveDialect({ features });
      const parsed = parseTestFile(
        `TEST 't'
VAR p : POINTER TO FA; END_VAR
p := __NEW(FA, 2);
END_TEST`,
        "t.test.st",
        dialect,
      );
      expect(parsed.errors).toEqual([]);
      return analyzeTestFile(
        parsed.testFile!,
        result.symbolTables!,
        result.ast,
        dialect,
      ).errors.map((e) => e.message);
    };
    expect(messages(ON)).toEqual([refusal("FA", "FUNCTION_BLOCK", "FA")]);
    expect(messages(OFF)).toEqual([]);
  });

  it("iec-3 has no __NEW at all", () => {
    const errors = errorsOf(program("FA", "__NEW(FA, 3)"), {
      dialect: "iec-3",
    }).join("\n");
    expect(errors).toContain("__NEW needs the feature dynamic_memory");
    expect(errors).not.toContain("no_new_user_type_arrays");
  });
});
