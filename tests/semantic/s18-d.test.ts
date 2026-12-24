// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * S18 batch D: a METHOD, and an INTERFACE METHOD prototype, with an inline
 * ARRAY result parses and is checked as a FUNCTION's: a warning by default,
 * an error under iec-3 and --strict, accepted in every mode with
 * inline_array_result. An ARRAY[*] result is refused.
 */
import { describe, it, expect } from "vitest";
import { compile } from "../../src/index.js";
import type { CompileOptions } from "../../src/types.js";

const MESSAGE =
  "METHOD 'M' has an inline ARRAY result type, which IEC 61131-3 does not allow: declare an ARRAY type and return that";

const METHOD = `FUNCTION_BLOCK FB
METHOD PUBLIC M : ARRAY[1..3] OF INT
  M[1] := 1;
END_METHOD
END_FUNCTION_BLOCK
PROGRAM P
VAR fb : FB; a : ARRAY[1..3] OF INT; END_VAR
a := fb.M();
END_PROGRAM`;

describe("a METHOD with an inline ARRAY result", () => {
  it("parses and warns by default", () => {
    const r = compile(METHOD);
    expect(r.errors).toEqual([]);
    expect(r.warnings.map((w) => w.message)).toEqual([MESSAGE]);
  });

  it("is accepted with inline_array_result", () => {
    const r = compile(METHOD, { features: ["+inline_array_result"] });
    expect(r.errors).toEqual([]);
    expect(r.warnings).toEqual([]);
    expect(r.success).toBe(true);
  });

  it.each<[string, Partial<CompileOptions>]>([
    ["iec-3", { dialect: "iec-3" }],
    ["--strict", { strict: true }],
  ])("is an error under %s", (_mode, options) => {
    expect(compile(METHOD, options).errors.map((e) => e.message)).toEqual([
      MESSAGE,
    ]);
  });
});

describe("an INTERFACE METHOD prototype with an inline ARRAY result", () => {
  const SRC = `INTERFACE I
METHOD M : ARRAY[1..3] OF INT
END_METHOD
END_INTERFACE`;

  it("parses and warns by default", () => {
    const r = compile(SRC);
    expect(r.errors).toEqual([]);
    expect(r.warnings.map((w) => w.message)).toEqual([MESSAGE]);
  });

  it("is accepted with inline_array_result", () => {
    expect(compile(SRC, { features: ["+inline_array_result"] }).errors).toEqual(
      [],
    );
    expect(
      compile(SRC, { features: ["+inline_array_result"] }).warnings,
    ).toEqual([]);
  });
});

describe("a METHOD result of ARRAY[*]", () => {
  it("is refused: a result needs fixed bounds", () => {
    const r = compile(`FUNCTION_BLOCK FB
METHOD PUBLIC M : ARRAY[*] OF INT
END_METHOD
END_FUNCTION_BLOCK`);
    expect(r.errors.map((e) => e.message)).toEqual([
      "METHOD 'M' returns a variable-length ARRAY[*]: a result needs fixed bounds",
    ]);
  });
});

describe("method signature shapes", () => {
  it("refuses an OVERRIDE whose inline ARRAY result bounds differ", () => {
    const r = compile(
      `FUNCTION_BLOCK Base
METHOD PUBLIC M : ARRAY[1..3] OF INT
END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK Derived EXTENDS Base
METHOD PUBLIC OVERRIDE M : ARRAY[1..4] OF INT
END_METHOD
END_FUNCTION_BLOCK`,
      { features: ["+inline_array_result"] },
    );
    expect(r.errors.map((e) => e.message)).toEqual([
      "Method 'M' in 'Derived' has different signature than parent method in 'Base'. Expected: (void) : ARRAY[1..3] OF INT, got: (void) : ARRAY[1..4] OF INT.",
    ]);
  });

  it("refuses an interface METHOD whose ARRAY element length differs", () => {
    const r = compile(
      `INTERFACE I
METHOD M : ARRAY[1..3] OF STRING(5)
END_METHOD
END_INTERFACE
FUNCTION_BLOCK FB IMPLEMENTS I
METHOD PUBLIC M : ARRAY[1..3] OF STRING(10)
END_METHOD
END_FUNCTION_BLOCK`,
      { features: ["+inline_array_result"] },
    );
    expect(r.errors.map((e) => e.message)).toEqual([
      "Method 'M' of FUNCTION_BLOCK 'FB' does not match interface 'I': it returns ARRAY[1..3] OF STRING(10), the interface ARRAY[1..3] OF STRING(5)",
    ]);
  });
});

describe("a PROGRAM method with an inline ARRAY result", () => {
  const SRC = `PROGRAM P
METHOD PUBLIC M : ARRAY[1..3] OF INT
END_METHOD
END_PROGRAM`;

  it("parses, needs program_methods, and warns by default", () => {
    expect(
      compile(SRC, { features: ["+program_methods"] }).warnings.map(
        (w) => w.message,
      ),
    ).toEqual([MESSAGE]);
    expect(
      compile(SRC, {
        features: ["+program_methods", "+inline_array_result"],
      }).warnings,
    ).toEqual([]);
  });

  it("is an error under --strict", () => {
    expect(
      compile(SRC, {
        strict: true,
        features: ["+program_methods"],
      }).errors.map((e) => e.message),
    ).toEqual([MESSAGE]);
  });
});

describe("ARRAY[*] and REFERENCE TO ARRAY aliases as a METHOD result", () => {
  it("refuses an ARRAY[*] alias result", () => {
    const r = compile(`TYPE AV : ARRAY[*] OF INT; END_TYPE
FUNCTION_BLOCK FB
METHOD PUBLIC M : AV
END_METHOD
END_FUNCTION_BLOCK`);
    expect(r.errors.map((e) => e.message)).toContain(
      "METHOD 'M' returns a variable-length ARRAY[*]: a result needs fixed bounds",
    );
  });

  it("reports only the REFERENCE TO ARRAY refusal, not an inline ARRAY result", () => {
    const r = compile(`TYPE RA : REFERENCE TO ARRAY[1..3] OF INT; END_TYPE
FUNCTION_BLOCK FB
METHOD PUBLIC M : RA
END_METHOD
END_FUNCTION_BLOCK`);
    expect(r.errors.length).toBeGreaterThan(0);
    expect(
      [...r.errors, ...r.warnings].map((e) => e.message).join("\n"),
    ).not.toContain("inline ARRAY result");
  });
});

describe("variable-length element shapes in signatures", () => {
  it("refuses ARRAY[*] elements of another STRING length", () => {
    const r = compile(`INTERFACE I
METHOD M : INT
VAR_INPUT a : ARRAY[*] OF STRING(5); END_VAR
END_METHOD
END_INTERFACE
FUNCTION_BLOCK FB IMPLEMENTS I
METHOD PUBLIC M : INT
VAR_INPUT a : ARRAY[*] OF STRING(10); END_VAR
END_METHOD
END_FUNCTION_BLOCK`);
    const text = r.errors.map((e) => e.message).join("\n");
    expect(text).toContain("does not match interface 'I'");
    expect(text).toContain("ARRAY[*] OF STRING(10)");
    expect(text).toContain("ARRAY[*] OF STRING(5)");
  });

  it("accepts ARRAY[1..3] OF STRING and ... OF STRING(254), the same C++ type", () => {
    const r = compile(`INTERFACE I
METHOD M : INT
VAR_INPUT a : ARRAY[1..3] OF STRING; END_VAR
END_METHOD
END_INTERFACE
FUNCTION_BLOCK FB IMPLEMENTS I
METHOD PUBLIC M : INT
VAR_INPUT a : ARRAY[1..3] OF STRING(254); END_VAR
END_METHOD
END_FUNCTION_BLOCK`);
    expect(r.errors).toEqual([]);
  });
});

describe("signature mismatch messages and reference elements", () => {
  it("shows the differing parameter types in an OVERRIDE message", () => {
    const r = compile(
      `FUNCTION_BLOCK Base
METHOD PUBLIC M : INT
VAR_INPUT s : STRING(5); END_VAR
END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK Derived EXTENDS Base
METHOD PUBLIC OVERRIDE M : INT
VAR_INPUT s : STRING(10); END_VAR
END_METHOD
END_FUNCTION_BLOCK`,
    );
    const text = r.errors.map((e) => e.message).join("\n");
    expect(text).toContain("(STRING(5)) : INT");
    expect(text).toContain("(STRING(10)) : INT");
  });

  it("refuses ARRAY[*] elements with another reference level", () => {
    const r = compile(`INTERFACE I
METHOD M : INT
VAR_INPUT a : ARRAY[*] OF INT; END_VAR
END_METHOD
END_INTERFACE
FUNCTION_BLOCK FB IMPLEMENTS I
METHOD PUBLIC M : INT
VAR_INPUT a : ARRAY[*] OF POINTER TO INT; END_VAR
END_METHOD
END_FUNCTION_BLOCK`);
    const text = r.errors.map((e) => e.message).join("\n");
    expect(text).toContain("does not match interface 'I'");
    expect(text).toContain("ARRAY[*] OF POINTER TO INT");
  });
});

describe("reference levels and pathological VLA names in messages", () => {
  it("shows differing reference levels in an OVERRIDE message", () => {
    const r = compile(
      `FUNCTION_BLOCK Base
METHOD PUBLIC M : INT
VAR_INPUT p : POINTER TO INT; END_VAR
END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK Derived EXTENDS Base
METHOD PUBLIC OVERRIDE M : INT
VAR_INPUT p : POINTER TO POINTER TO INT; END_VAR
END_METHOD
END_FUNCTION_BLOCK`,
    );
    const text = r.errors.map((e) => e.message).join("\n");
    expect(text).toContain("POINTER TO INT");
    expect(text).toContain("POINTER TO POINTER TO INT");
  });

  it("spells REF_TO as written in a message", () => {
    const r = compile(
      `FUNCTION_BLOCK Base
METHOD PUBLIC M : INT
VAR_INPUT p : REF_TO INT; END_VAR
END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK Derived EXTENDS Base
METHOD PUBLIC OVERRIDE M : INT
VAR_INPUT p : INT; END_VAR
END_METHOD
END_FUNCTION_BLOCK`,
    );
    expect(r.errors.map((e) => e.message).join("\n")).toContain("REF_TO INT");
  });

  it("keeps the outer reference level of an ARRAY type in a message", () => {
    const r = compile(
      `FUNCTION_BLOCK Base
METHOD PUBLIC M : INT
VAR_INPUT a : POINTER TO ARRAY[1..3] OF INT; END_VAR
END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK Derived EXTENDS Base
METHOD PUBLIC OVERRIDE M : INT
VAR_INPUT a : ARRAY[1..3] OF INT; END_VAR
END_METHOD
END_FUNCTION_BLOCK`,
    );
    expect(r.errors.map((e) => e.message).join("\n")).toContain(
      "POINTER TO ARRAY[1..3] OF INT",
    );
  });

  it("does not expand a pathological __VLA_ rank name", () => {
    const r = compile(`TYPE __VLA_99999999999999999999D_INT : REAL; END_TYPE
FUNCTION_BLOCK FB
VAR_IN_OUT x : REFERENCE TO __VLA_99999999999999999999D_INT; END_VAR
END_FUNCTION_BLOCK
PROGRAM P
VAR i : INT; fb : FB; END_VAR
fb(x := i);
END_PROGRAM`);
    const text = [...r.errors, ...r.warnings].map((e) => e.message).join("\n");
    expect(text).not.toContain("Semantic analysis failed");
    expect(text).toContain("ARRAY[");
    expect(text).not.toMatch(/(\*, ){100,}/);
  });
});

describe("typeText's own pathological VLA rank", () => {
  it("clamps a signature-message rank instead of allocating it", () => {
    const r = compile(`TYPE __VLA_99999999999999999999D_INT : REAL; END_TYPE
FUNCTION_BLOCK Base
METHOD PUBLIC M : INT
VAR_INPUT a : __VLA_99999999999999999999D_INT; END_VAR
END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK Derived EXTENDS Base
METHOD PUBLIC OVERRIDE M : INT
VAR_INPUT a : INT; END_VAR
END_METHOD
END_FUNCTION_BLOCK`);
    const text = r.errors.map((e) => e.message).join("\n");
    expect(text).not.toContain("Semantic analysis failed");
    expect(text).not.toMatch(/(\*, ){100,}/);
    // The override signature message itself, which is where typeText runs
    expect(text).toContain("has different signature");
    expect(text).toContain("ARRAY[");
  });
});
