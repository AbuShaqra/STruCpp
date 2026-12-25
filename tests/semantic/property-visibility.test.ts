/**
 * A PRIVATE property is reachable only inside its block; a PROTECTED one
 * inside its block and the blocks derived from it, as for methods. Reading
 * and writing from outside are refused.
 */
import { describe, it, expect } from "vitest";
import { compile, compileLibraries } from "../../src/index.js";
import { compileStlib } from "../../src/library/library-compiler.js";
import { TWINCAT_PROFILE } from "../support/twincat-profile.js";

type Options = Parameters<typeof compile>[1];
const MODES: Array<[string, Options]> = [
  ["no dialect", { features: ["+property"] }],
  // FB properties need fb_property, off in iec-3: kept here.
  ["iec-3", { dialect: "iec-3", features: ["+property", "+fb_property"] }],
  ["strict", { strict: true, features: ["+property"] }],
];

const TYPES = `FUNCTION_BLOCK FB_A
VAR _v : INT := 3; END_VAR
PROPERTY PRIVATE Pv : INT
GET Pv := _v; END_GET
SET _v := Pv; END_SET
END_PROPERTY
PROPERTY PROTECTED Pt : INT
GET Pt := _v * 10; END_GET
SET _v := Pt; END_SET
END_PROPERTY
PROPERTY Pub : INT
GET Pub := Pv + THIS.Pt; END_GET
END_PROPERTY
END_FUNCTION_BLOCK
`;

const errors = (extra: string, body: string, options: Options): string[] =>
  compile(
    `${TYPES}${extra}PROGRAM Main
VAR f : FB_A; a : INT; END_VAR
${body}
END_PROGRAM
`,
    options,
  ).errors.map((e) => e.message);

const PRIV =
  "Cannot access PRIVATE property 'Pv' of 'FB_A' from outside 'FB_A'.";

describe("property visibility", () => {
  for (const [label, options] of MODES) {
    describe(label, () => {
      it("refuses reading and writing a PRIVATE or PROTECTED property from outside", () => {
        expect(errors("", "a := f.Pv;", options)).toEqual([PRIV]);
        expect(errors("", "f.Pv := 1;", options)).toEqual([PRIV]);
        expect(errors("", "a := f.Pt;", options)).toEqual([
          "Cannot access PROTECTED property 'Pt' of 'FB_A' from 'PROGRAM'.",
        ]);
        expect(errors("", "a := f.Pub;", options)).toEqual([]);
      });

      it("lets a derived block use PROTECTED, not PRIVATE", () => {
        const derived = (body: string): string =>
          `FUNCTION_BLOCK FB_D EXTENDS FB_A\nMETHOD M : INT\n${body}\nEND_METHOD\nEND_FUNCTION_BLOCK\n`;
        expect(
          errors(derived("M := Pt + THIS.Pt + SUPER.Pt;"), "", options),
        ).toEqual([]);
        expect(errors(derived("M := Pv;"), "", options)).toEqual([PRIV]);
        expect(errors(derived("M := THIS.Pv;"), "", options)).toEqual([PRIV]);
      });
    });
  }
});

describe("property visibility behind a PROPERTY", () => {
  const HOLDER = `FUNCTION_BLOCK FB_H
VAR_OUTPUT a : FB_A; END_VAR
VAR v : INT; END_VAR
PROPERTY Ptr : POINTER TO FB_A GET Ptr := ADR(a); END_GET END_PROPERTY
PROPERTY Me : REFERENCE TO FB_A GET Me REF= a; END_GET END_PROPERTY
METHOD Own : INT Own := v; END_METHOD
END_FUNCTION_BLOCK
`;
  it.each([
    "a := h.Me.Pv;",
    "h.Me.Pv := 1;",
    "a := h.Ptr^.Pv;",
    "h.Ptr^.Pv := 1;",
  ])("is checked: %s", (statement) => {
    const source = (s: string): string[] =>
      compile(
        `${TYPES}${HOLDER}PROGRAM Main VAR h : FB_H; a : INT; END_VAR ${s} END_PROGRAM`,
        TWINCAT_PROFILE,
      ).errors.map((e) => e.message);
    expect(source(statement)).toEqual([PRIV]);
    expect(source(statement.replace("Pv", "Pt"))).toHaveLength(1);
    expect(source("a := h.Me.Pub + h.Ptr^.Pub;")).toEqual([]);
  });

  it("warns of another library's INTERNAL one in a group", () => {
    const r = compileLibraries(
      { libraries: ["LA", "LB"].map((name) => ({ name, files: [name] })) },
      [
        {
          library: "LA",
          fileName: "LA",
          source: (TYPES + HOLDER).replace(
            "PROPERTY PRIVATE",
            "PROPERTY INTERNAL",
          ),
        },
        {
          library: "LB",
          fileName: "LB",
          source:
            "FUNCTION F_B : INT VAR h : FB_H; END_VAR h.Me.Pv := 6; F_B := h.Ptr^.Pv; END_FUNCTION",
        },
      ],
      TWINCAT_PROFILE,
    );
    expect(r.errors).toEqual([]);
    const told = (r.warnings ?? []).filter((w) =>
      w.message.includes("INTERNAL"),
    );
    expect(told).toHaveLength(2);
  });

  it("is checked with both blocks in a compiled library", () => {
    const lib = compileStlib([{ source: TYPES + HOLDER, fileName: "la.st" }], {
      name: "LA",
      version: "1.0.0",
      namespace: "la",
      ...TWINCAT_PROFILE,
    });
    expect(lib.errors).toEqual([]);
    const program = (s: string): string[] =>
      compile(`PROGRAM Main VAR h : FB_H; a : INT; END_VAR ${s} END_PROGRAM`, {
        ...TWINCAT_PROFILE,
        libraries: [lib.archive],
      }).errors.map((e) => e.message);
    for (const path of ["h.Me", "h.Ptr^"]) {
      expect(program(`a := ${path}.Pv;`)).toEqual([PRIV]);
      expect(program(`${path}.Pv := 1;`)).toEqual([PRIV]);
      expect(program(`a := ${path}.Pt;`)).toHaveLength(1);
      expect(program(`a := ${path}.nope;`)).toEqual([
        "Function block 'FB_A' has no member 'nope'",
      ]);
      expect(program(`a := ${path}.Pub;`)).toEqual([]);
    }
  });
});
