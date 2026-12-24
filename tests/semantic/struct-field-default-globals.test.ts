/**
 * A STRUCT field default is a constant expression: a VAR_GLOBAL CONSTANT it
 * names (declared before or after the type, plain or list-qualified) is
 * folded to its value; a global variable is an error. A POINTER TO, REF_TO
 * or REFERENCE TO field takes no address or reference as its default.
 */
import { describe, it, expect } from "vitest";
import { compile } from "../../src/index.js";

type Options = Parameters<typeof compile>[1];
const MODES: Array<[string, Options]> = [
  ["no dialect", {}],
  ["iec-3", { dialect: "iec-3" }],
  ["strict", { strict: true }],
];

const errors = (source: string, options: Options): string[] =>
  compile(source, options).errors.map((e) => e.message);

const program = (decls: string): string => `${decls}
PROGRAM Main
VAR l : ST; END_VAR
END_PROGRAM
`;

describe("STRUCT field defaults naming globals", () => {
  for (const [label, options] of MODES) {
    describe(label, () => {
      it("folds CONSTANT globals declared before or after the type", () => {
        const before = compile(
          program(`VAR_GLOBAL CONSTANT K : INT := 4; END_VAR
TYPE ST : STRUCT a : INT := K * 2; END_STRUCT END_TYPE`),
          { ...options, headerFileName: "generated.hpp" },
        );
        expect(before.errors).toEqual([]);
        expect(before.headerCode).toContain(
          "IEC_INT A = strucpp::iec_mul<DINT_t>({static_cast<IEC_INT>(4), 2});",
        );
        const after = compile(
          program(`TYPE ST : STRUCT a : INT := K + J; END_STRUCT END_TYPE
VAR_GLOBAL CONSTANT K : INT := J * 2; J : INT := 3; END_VAR`),
          { ...options, headerFileName: "generated.hpp" },
        );
        expect(after.errors).toEqual([]);
        expect(after.headerCode).toContain(
          "IEC_INT A = strucpp::iec_add<DINT_t>({static_cast<IEC_INT>(strucpp::iec_mul<DINT_t>({static_cast<IEC_INT>(3), 2})), static_cast<IEC_INT>(3)});",
        );
      });

      it("reads another field where a default need not be constant", () => {
        const result = compile(
          program(
            `TYPE ST : STRUCT a : INT := 8; b : INT := a; END_STRUCT END_TYPE`,
          ),
          { ...options, headerFileName: "generated.hpp" },
        );
        if (label === "no dialect") {
          expect(result.errors).toEqual([]);
          expect(result.headerCode).toContain("IEC_INT B = A;");
          return;
        }
        expect(result.errors.map((e) => e.message)).toEqual([
          "The default of STRUCT field 'ST.b' must be a constant expression: 'a' is a field of the STRUCT, not a constant",
        ]);
      });

      it("refuses a global variable", () => {
        expect(
          errors(
            program(`TYPE ST : STRUCT a : INT := G + 1; END_STRUCT END_TYPE
VAR_GLOBAL G : INT := 5; END_VAR`),
            options,
          ),
        ).toEqual([
          "The default of STRUCT field 'ST.a' must be a constant expression: 'G' is a global variable, not a constant",
        ]);
      });

      it("refuses a REF_TO default, keeps REF_TO := NULL", () => {
        expect(
          errors(
            program(`VAR_GLOBAL G : INT; END_VAR
TYPE ST : STRUCT r : REF_TO INT := REF(G); END_STRUCT END_TYPE`),
            options,
          ),
        ).toEqual([
          "REF_TO initializers are not supported in a STRUCT; assign 'ST.r' in the body instead",
        ]);
        expect(
          errors(
            program(
              `TYPE ST : STRUCT r : REF_TO INT := NULL; END_STRUCT END_TYPE`,
            ),
            options,
          ),
        ).toEqual([]);
      });
    });
  }

  it("binds a REFERENCE TO default only to a global variable", () => {
    const field = (value: string): string[] =>
      errors(
        program(`VAR_GLOBAL G : INT; D : DINT; END_VAR
VAR_GLOBAL CONSTANT K : INT := 3; END_VAR
TYPE ST : STRUCT i : INT; r : REFERENCE TO INT := ${value}; END_STRUCT END_TYPE`),
        {},
      );
    const refused =
      "REFERENCE TO 'ST.r' is bound by its default only to a global variable; assign 'ST.r' in the body instead";
    expect(field("REF(G)")).toEqual([]);
    expect(field("G")).toEqual([]);
    expect(field("i")).toEqual([refused]);
    expect(field("5")).toEqual([refused]);
    expect(field("D")).toEqual([
      "REFERENCE TO INT cannot refer to a DINT variable",
    ]);
    expect(field("K")).toEqual([
      "REFERENCE TO 'r' cannot be bound to the constant 'K'",
    ]);
  });

  it("folds a list-qualified constant", () => {
    const result = compile(
      program(
        `TYPE ST : STRUCT a : INT := GVL_C.cDefault + 1; END_STRUCT END_TYPE`,
      ),
      {
        headerFileName: "generated.hpp",
        additionalSources: [
          {
            source: "VAR_GLOBAL CONSTANT cDefault : INT := 41; END_VAR\n",
            fileName: "gvl_c.st",
            globalListName: "GVL_C",
          },
        ],
        features: ["+named_global_lists"],
      },
    );
    expect(result.errors).toEqual([]);
    expect(result.headerCode).toContain(
      "IEC_INT A = strucpp::iec_add<DINT_t>({static_cast<IEC_INT>(41), 1});",
    );
  });

  it("takes a field before a constant of its name with sibling_field_defaults", () => {
    const defaults = (features: string[]): string[] => {
      const result = compile(
        program(`TYPE ST : STRUCT K : INT := 1; J : INT := J; a : INT := K; b : INT := L + 1; L : INT := 5; END_STRUCT END_TYPE
VAR_GLOBAL CONSTANT K : INT := 3; J : INT := 4; L : INT := 6; END_VAR`),
        { headerFileName: "generated.hpp", features },
      );
      expect(result.errors).toEqual([]);
      return ["J", "A"].map(
        (n) => new RegExp(`IEC_INT ${n} = (.*);`).exec(result.headerCode)![1]!,
      );
    };
    expect(defaults([])).toEqual([
      "static_cast<IEC_INT>(4)",
      "static_cast<IEC_INT>(3)",
    ]);
    expect(defaults(["+sibling_field_defaults"])).toEqual([
      "static_cast<IEC_INT>(4)",
      "K",
    ]);
  });
});
