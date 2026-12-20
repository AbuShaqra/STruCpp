// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * Recent S21 syntax has explicit feature ids: enabled in the default set,
 * refused under iec-3, and enabled again with --feature +id.
 */
import { describe, it, expect } from "vitest";
import { compile, type CompileOptions } from "../../src/index.js";
import { parseTestFile } from "../../src/testing/test-parser.js";
import { analyzeTestFile } from "../../src/semantic/analyzer.js";
import {
  DEFAULT_FEATURES,
  KNOWN_FEATURES,
  resolveDialect,
} from "../../src/dialect.js";

const NEW_FEATURES = [
  "omitted_named_args",
  "trailing_call_commas",
  "empty_init_parens",
  "empty_array_literals",
  "short_circuit_boolean_ops",
  "contextual_keyword_names",
  "method_internal_visibility",
  "statement_labels",
  "permissive_for",
] as const;

function errorsOf(source: string, opts: CompileOptions = {}): string[] {
  return compile(source, {
    headerFileName: "generated.hpp",
    ...opts,
  }).errors.map((e) => e.message);
}

const CALL = `FUNCTION F : INT
VAR_INPUT a : INT := 5; b : INT := 6; END_VAR
F := a * 10 + b;
END_FUNCTION
PROGRAM Main
VAR x : INT; END_VAR
`;
const CALL_END = `END_PROGRAM`;

const CASES: Array<{
  id: (typeof NEW_FEATURES)[number];
  source: string;
  message: string;
}> = [
  {
    id: "omitted_named_args",
    source: `${CALL}x := F(a := , b := 2);\n${CALL_END}`,
    message:
      "Named argument without a value needs the feature omitted_named_args",
  },
  {
    id: "trailing_call_commas",
    source: `${CALL}x := F(1, 2,);\n${CALL_END}`,
    message:
      "Trailing comma in a call argument list needs the feature trailing_call_commas",
  },
  {
    id: "empty_init_parens",
    source: `FUNCTION_BLOCK FB END_FUNCTION_BLOCK
PROGRAM Main
VAR fb : FB(); END_VAR
${CALL_END}`,
    message: "Empty init parentheses needs the feature empty_init_parens",
  },
  {
    id: "empty_array_literals",
    source: `PROGRAM Main
VAR a : ARRAY[0..1] OF INT := []; END_VAR
${CALL_END}`,
    message: "An empty array literal needs the feature empty_array_literals",
  },
  {
    id: "short_circuit_boolean_ops",
    source: `PROGRAM Main
VAR a, b, r : BOOL; END_VAR
r := a AND_THEN b;
r := a OR_ELSE b;
${CALL_END}`,
    message: "AND_THEN needs the feature short_circuit_boolean_ops",
  },
  {
    id: "contextual_keyword_names",
    source: `PROGRAM Main
VAR Task : INT; END_VAR
Task := 1;
${CALL_END}`,
    message:
      "Keyword 'TASK' used as a name needs the feature contextual_keyword_names",
  },
  {
    id: "method_internal_visibility",
    source: `FUNCTION_BLOCK FB
METHOD INTERNAL M
END_METHOD
END_FUNCTION_BLOCK`,
    message: "METHOD INTERNAL needs the feature method_internal_visibility",
  },
  {
    id: "statement_labels",
    source: `PROGRAM Main
VAR x : INT; END_VAR
start:
x := 1;
${CALL_END}`,
    message: "Statement label needs the feature statement_labels",
  },
  {
    id: "permissive_for",
    source: `PROGRAM Main
VAR i, j, sum : INT; END_VAR
FOR i := 1 TO j := 3 DO
  sum := sum + i;
END_FOR;
${CALL_END}`,
    message: "TO endVar := endValue needs the feature permissive_for",
  },
];

describe("recent S21 feature ids", () => {
  it("registers every id in the default set but not in iec-3", () => {
    for (const id of NEW_FEATURES) {
      expect(KNOWN_FEATURES).toContain(id);
      expect(DEFAULT_FEATURES.has(id)).toBe(true);
      expect(resolveDialect({ dialect: "iec-3" }).features).not.toContain(id);
      expect(resolveDialect({ features: [`+${id}`] }).features).toContain(id);
    }
  });

  it.each(CASES)("$id compiles by default and is refused under iec-3", (c) => {
    expect(errorsOf(c.source)).toEqual([]);
    expect(errorsOf(c.source, { dialect: "iec-3" })).toContain(c.message);
    expect(
      errorsOf(c.source, { dialect: "iec-3", features: [`+${c.id}`] }),
    ).toEqual([]);
  });

  it("reports both short-circuit operators", () => {
    const messages = errorsOf(
      `PROGRAM Main
VAR a, b, r : BOOL; END_VAR
r := a AND_THEN b;
r := a OR_ELSE b;
END_PROGRAM`,
      { dialect: "iec-3" },
    );
    expect(messages).toEqual([
      "AND_THEN needs the feature short_circuit_boolean_ops",
      "OR_ELSE needs the feature short_circuit_boolean_ops",
    ]);
  });

  it("reports PROPERTY INTERNAL too", () => {
    const messages = errorsOf(
      `FUNCTION_BLOCK FB
PROPERTY INTERNAL P : INT
GET P := 1; END_GET
END_PROPERTY
END_FUNCTION_BLOCK`,
      { features: ["-method_internal_visibility"] },
    );
    expect(messages).toEqual([
      "PROPERTY INTERNAL needs the feature method_internal_visibility",
    ]);
  });

  it("does not treat a zero-count repetition group as an empty array literal", () => {
    const source = `PROGRAM Main
VAR a : ARRAY[0..1] OF INT := [0(1)]; b : ARRAY[0..1] OF INT := [0(1), 0(2)]; END_VAR
END_PROGRAM`;
    expect(errorsOf(source)).toEqual([]);
    expect(errorsOf(source, { dialect: "iec-3" })).not.toContain(
      "An empty array literal needs the feature empty_array_literals",
    );
  });

  it("refuses a label before an empty statement under iec-3", () => {
    const source = `PROGRAM Main
VAR x : INT; END_VAR
start: ;
x := 1;
END_PROGRAM`;
    expect(errorsOf(source)).toEqual([]);
    for (const opts of [
      { dialect: "iec-3" as const },
      { features: ["-statement_labels"] },
    ]) {
      expect(errorsOf(source, opts)).toContain(
        "Statement label needs the feature statement_labels",
      );
    }
  });

  it("refuses a labeled empty statement in an additional source", () => {
    const r = compile(
      `PROGRAM Main
VAR x : INT; END_VAR
x := 1;
END_PROGRAM`,
      {
        headerFileName: "generated.hpp",
        dialect: "iec-3",
        additionalSources: [
          {
            fileName: "other.st",
            source: `PROGRAM Other
VAR x : INT; END_VAR
start: ;
x := 1;
END_PROGRAM`,
          },
        ],
      },
    );
    expect(
      r.errors.some(
        (e) =>
          e.message === "Statement label needs the feature statement_labels" &&
          e.file === "other.st",
      ),
    ).toBe(true);
  });

  it("keeps argument markers when lowering POU operators", () => {
    const source = `PROGRAM Main
VAR s : STRING; END_VAR
s := __POUNAME(a := );
s := __POUNAME(1,);
END_PROGRAM`;
    expect(
      errorsOf(source, {
        features: ["+vendor_operators", "-omitted_named_args"],
      }),
    ).toContain(
      "Named argument without a value needs the feature omitted_named_args",
    );
    expect(
      errorsOf(source, {
        features: ["+vendor_operators", "-trailing_call_commas"],
      }),
    ).toContain(
      "Trailing comma in a call argument list needs the feature trailing_call_commas",
    );
  });

  it("keeps argument markers when lowering test-file POU operators", () => {
    const source = `PROGRAM P
END_PROGRAM`;
    const tests = `TEST 't'
VAR s : STRING; END_VAR
  s := __POSITION(a := );
  s := __POSITION(1,);
END_TEST
`;
    for (const [feature, message] of [
      [
        "-omitted_named_args",
        "Named argument without a value needs the feature omitted_named_args",
      ],
      [
        "-trailing_call_commas",
        "Trailing comma in a call argument list needs the feature trailing_call_commas",
      ],
    ] as const) {
      const opts = { features: ["+vendor_operators", feature] };
      const src = compile(source, opts);
      expect(src.errors).toEqual([]);
      const parsed = parseTestFile(tests, "t.st", opts);
      expect(parsed.errors).toEqual([]);
      const errors = analyzeTestFile(
        parsed.testFile!,
        src.symbolTables!,
      ).errors.map((e) => e.message);
      expect(errors).toContain(message);
    }
  });
});
