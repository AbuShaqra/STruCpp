// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * S22 TwinCAT features have explicit default-set feature ids: enabled by
 * default and in the TwinCAT profile, refused when disabled or under iec-3.
 */
import { describe, it, expect } from "vitest";
import { compile, compileStlib, type CompileOptions } from "../../src/index.js";
import { loadStlibArchive } from "../../src/library/library-loader.js";
import {
  DEFAULT_FEATURES,
  KNOWN_FEATURES,
  resolveDialect,
} from "../../src/dialect.js";

const NEW_FEATURES = [
  "property_header_semicolon",
  "trailing_enum_commas",
  "set_reset_assignments",
  "enum_integer_ops",
  "memory_builtins",
  "library_inout_arguments",
  "reference_property_writes",
] as const;

function errorsOf(source: string, opts: CompileOptions = {}): string[] {
  return compile(source, {
    headerFileName: "generated.hpp",
    ...opts,
  }).errors.map((e) => e.message);
}

const LIB = `FUNCTION FS : INT
VAR_IN_OUT s : STRING(20); END_VAR
FS := LEN(s);
END_FUNCTION`;
const library = () => {
  const lib = compileStlib([{ source: LIB, fileName: "l.st" }], {
    name: "l",
    version: "1.0.0",
    namespace: "l",
  });
  expect(lib.errors).toEqual([]);
  return loadStlibArchive(JSON.parse(JSON.stringify(lib.archive)));
};

const CASES: Array<{
  id: (typeof NEW_FEATURES)[number];
  source: string;
  message: string;
  opts?: CompileOptions;
}> = [
  {
    id: "property_header_semicolon",
    source: `FUNCTION_BLOCK FB
PROPERTY P : INT;
GET
END_GET
END_PROPERTY
END_FUNCTION_BLOCK`,
    message:
      "Trailing ';' after a PROPERTY header needs the feature property_header_semicolon",
  },
  {
    id: "trailing_enum_commas",
    source: `TYPE E : (A, B,); END_TYPE
PROGRAM Main
VAR e : (X, Y,); END_VAR
END_PROGRAM`,
    message:
      "Trailing comma in an enumeration member list needs the feature trailing_enum_commas",
  },
  {
    id: "set_reset_assignments",
    source: `PROGRAM Main
VAR a, b : BOOL; END_VAR
a S= b;
a R= b;
END_PROGRAM`,
    message: "S= needs the feature set_reset_assignments",
  },
  {
    id: "enum_integer_ops",
    source: `TYPE E : INT (A := 0, B := 1); END_TYPE
PROGRAM Main
VAR e : E; i : INT; END_VAR
e := 1;
i := e;
e := i;
END_PROGRAM`,
    message: "Cannot assign INT to E",
  },
  {
    id: "memory_builtins",
    source: `PROGRAM Main
VAR buf : ARRAY[0..3] OF BYTE; n : UDINT; END_VAR
n := MEMSET(ADR(buf), 0, 4);
END_PROGRAM`,
    message: "MEMSET needs the feature memory_builtins",
  },
  {
    id: "reference_property_writes",
    source: `FUNCTION_BLOCK C
VAR target : INT; END_VAR
PROPERTY P : REFERENCE TO INT
GET P REF= target; END_GET
END_PROPERTY
END_FUNCTION_BLOCK
PROGRAM Main
VAR c : C; END_VAR
c.P := 1;
END_PROGRAM`,
    message: "Property 'P' of 'C' is read-only (no SET accessor).",
  },
];

describe("S22 feature ids", () => {
  it("registers every id in the default set but not in iec-3", () => {
    for (const id of NEW_FEATURES) {
      expect(KNOWN_FEATURES).toContain(id);
      expect(DEFAULT_FEATURES.has(id)).toBe(true);
      expect(resolveDialect({ dialect: "iec-3" }).features).not.toContain(id);
      expect(resolveDialect({ features: [`+${id}`] }).features).toContain(id);
    }
  });

  it.each(CASES)(
    "$id compiles by default and is refused when disabled",
    (c) => {
      expect(errorsOf(c.source)).toEqual([]);
      expect(
        errorsOf(c.source, { features: [`-${c.id}`], ...c.opts }),
      ).toContain(c.message);
      expect(errorsOf(c.source, { dialect: "iec-3" })).not.toEqual([]);
      expect(
        errorsOf(c.source, {
          dialect: "iec-3",
          features: ["+pointer_to", "+reference_to", "+ref_assign", `+${c.id}`],
        }),
      ).not.toContain(c.message);
    },
  );

  it("refuses library VAR_IN_OUT literals when library_inout_arguments is off", () => {
    const source = `PROGRAM Main
VAR n : INT; END_VAR
n := FS('EventCat');
END_PROGRAM`;
    expect(errorsOf(source, { libraries: [library()] })).toEqual([]);
    expect(
      errorsOf(source, {
        libraries: [library()],
        features: ["-library_inout_arguments"],
      }),
    ).toContain("VAR_IN_OUT 's' must be bound to a variable, not a literal");
    expect(
      errorsOf(source, { libraries: [library()], dialect: "iec-3" }),
    ).toContain("VAR_IN_OUT 's' must be bound to a variable, not a literal");
  });

  it("validates enum arithmetic results passed to integer inputs with the feature on under iec-3", () => {
    const source = `TYPE E : INT (A := 0); END_TYPE
FUNCTION FI : INT
VAR_INPUT x : INT; END_VAR
FI := x;
END_FUNCTION
PROGRAM Main
VAR e : E; i : INT; END_VAR
i := FI(e + 1);
END_PROGRAM`;
    expect(
      errorsOf(source, {
        dialect: "iec-3",
        features: ["+enum_integer_ops"],
      }),
    ).toEqual([]);
  });

  it("refuses a nested write through a GET-only REFERENCE TO property when the feature is off", () => {
    const source = `FUNCTION_BLOCK Z
VAR PUBLIC v : INT; END_VAR
END_FUNCTION_BLOCK
FUNCTION_BLOCK C
VAR PUBLIC target : Z; END_VAR
PROPERTY P : REFERENCE TO Z
GET P REF= target; END_GET
END_PROPERTY
END_FUNCTION_BLOCK
PROGRAM Main
VAR c : C; END_VAR
c.P.v := 1;
END_PROGRAM`;
    expect(errorsOf(source)).toEqual([]);
    expect(
      errorsOf(source, { features: ["-reference_property_writes"] }),
    ).toContain("Property 'P' of 'C' is read-only (no SET accessor).");
  });

  it("gates MEMCPY as the other memory built-ins", () => {
    const source = `PROGRAM Main
VAR dst : ARRAY[0..3] OF BYTE; src : ARRAY[0..3] OF BYTE; n : UDINT; END_VAR
n := MEMCPY(ADR(dst), ADR(src), 4);
END_PROGRAM`;
    const refused = ["MEMCPY needs the feature memory_builtins"];
    expect(errorsOf(source)).toEqual([]);
    expect(errorsOf(source, { features: ["-memory_builtins"] })).toEqual(
      refused,
    );
    expect(
      errorsOf(source, { dialect: "iec-3", features: ["+pointer_to"] }),
    ).toEqual(refused);
    expect(
      errorsOf(
        `PROGRAM Main
VAR dst : ARRAY[0..3] OF BYTE; n : UDINT; END_VAR
n := MEMSET(ADR(dst), 0, 4);
END_PROGRAM`,
        { dialect: "iec-3", features: ["+pointer_to"] },
      ),
    ).toContain("MEMSET needs the feature memory_builtins");
  });
});
