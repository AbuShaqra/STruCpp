// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * dynamic_creation_attribute: `__NEW` of a FUNCTION_BLOCK, STRUCT or UNION
 * needs `{attribute 'enable_dynamic_creation'}` on that declaration.
 * THIS and SUPER outside a FUNCTION_BLOCK.
 */
import * as fs from "fs";
import * as path from "path";
import { fileURLToPath } from "url";
import { describe, expect, it } from "vitest";
import { compile, compileStlib } from "../../src/index.js";

const root = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../..",
);
const twincat = (
  JSON.parse(
    fs.readFileSync(path.join(root, "dialects/twincat3.json"), "utf8"),
  ) as { features: string[] }
).features;
const ON = [...twincat];
const OFF = twincat.filter((f) => f !== "dynamic_creation_attribute");
const A = "{attribute 'enable_dynamic_creation'}\n";

const TYPES = `${A}FUNCTION_BLOCK BA VAR_OUTPUT q : INT; END_VAR END_FUNCTION_BLOCK
FUNCTION_BLOCK BN VAR_OUTPUT q : INT; END_VAR END_FUNCTION_BLOCK
FUNCTION_BLOCK DA EXTENDS BA END_FUNCTION_BLOCK
${A}FUNCTION_BLOCK DN EXTENDS BN END_FUNCTION_BLOCK
${A}TYPE SA : STRUCT a : INT; END_STRUCT; END_TYPE
TYPE SN : STRUCT a : INT; END_STRUCT; END_TYPE
TYPE UN : UNION a : INT; b : WORD; END_UNION; END_TYPE
${A}TYPE UA : UNION a : INT; b : WORD; END_UNION; END_TYPE
TYPE LA : BA; END_TYPE
TYPE LN : BN; END_TYPE
TYPE AR : ARRAY[0..1] OF SN; END_TYPE
TYPE EN : (E1, E2); END_TYPE
`;

const program = (type: string): string =>
  `${TYPES}PROGRAM Main
VAR p : POINTER TO ${type}; END_VAR
p := __NEW(${type});
END_PROGRAM`;

const errorsOf = (
  source: string,
  options: Parameters<typeof compile>[1],
): string[] => compile(source, options).errors.map((e) => e.message);

const missing = (what: string, name: string): string =>
  `__NEW of ${what} '${name}' needs {attribute 'enable_dynamic_creation'} before its declaration`;

describe("dynamic_creation_attribute", () => {
  it.each([
    ["BN", "FUNCTION_BLOCK", "BN"],
    ["DA", "FUNCTION_BLOCK", "DA"],
    ["LN", "FUNCTION_BLOCK", "BN"],
    ["SN", "STRUCT", "SN"],
    ["UN", "UNION", "UN"],
  ])("refuses __NEW(%s) without the attribute", (type, what, name) => {
    expect(errorsOf(program(type), { features: ON })).toEqual([
      missing(what, name),
    ]);
    expect(errorsOf(program(type), { features: OFF })).toEqual([]);
  });

  it.each(["BA", "DN", "LA", "SA", "UA", "AR", "EN", "INT"])(
    "accepts __NEW(%s)",
    (type) => {
      const result = compile(program(type), { features: ON });
      expect(result.errors).toEqual([]);
      expect(
        result.warnings.filter((w) =>
          w.message.includes("enable_dynamic_creation"),
        ),
      ).toEqual([]);
    },
  );

  it("does not check a library's block", () => {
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
        "PROGRAM Main VAR p : POINTER TO LB; END_VAR p := __NEW(LB); END_PROGRAM",
        { features: ON, libraries: [lib.archive] },
      ),
    ).toEqual([]);
  });

  it("needs no attribute with no dialect flag, and iec-3 has no __NEW", () => {
    const source = `FUNCTION_BLOCK BN END_FUNCTION_BLOCK
PROGRAM Main VAR p : POINTER TO BN; END_VAR p := __NEW(BN); END_PROGRAM`;
    expect(errorsOf(source, {})).toEqual([]);
    const iec = errorsOf(source, { dialect: "iec-3" });
    expect(iec.length).toBeGreaterThan(0);
    expect(iec.join("\n")).not.toContain("enable_dynamic_creation");
  });
});

describe("THIS and SUPER outside a FUNCTION_BLOCK", () => {
  it.each(["THIS^.n", "THIS.n", "SUPER^.n"])(
    "refuses %s in a PROGRAM's METHOD",
    (use) => {
      const errors = errorsOf(
        `PROGRAM Main
VAR n : INT; END_VAR
METHOD M : INT
M := ${use};
END_METHOD
n := M();
END_PROGRAM`,
        { features: ON },
      );
      expect(errors).toEqual([
        `${use.replace(/[.^].*/, "")} exists only in a FUNCTION_BLOCK, which has instances`,
      ]);
    },
  );
});
