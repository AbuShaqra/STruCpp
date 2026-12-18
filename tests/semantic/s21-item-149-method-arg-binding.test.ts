// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * S21 item 149: method-call arguments bind by name then position exactly as
 * codegen does, so a named argument does not shift the positional checks.
 */
import { describe, it, expect } from "vitest";
import { compile, compileStlib } from "../../src/index.js";

const TYPES = `FUNCTION_BLOCK FB
METHOD M : DINT
VAR_INPUT a : STRING; q : BOOL; END_VAR
M := LEN(a);
END_METHOD
METHOD N : DINT
VAR_INPUT a : INT; q : BOOL; END_VAR
N := a;
END_METHOD
END_FUNCTION_BLOCK
FUNCTION GetF : FB
VAR f : FB; END_VAR
GetF := f;
END_FUNCTION
`;

describe("S21 item 149: method-call argument binding", () => {
  it("binds a positional argument to the slot a named argument left", () => {
    const r = compile(
      `${TYPES}PROGRAM Main
VAR f : FB; n : DINT; END_VAR
n := f.M(q := TRUE, 'ok');
END_PROGRAM`,
      { headerFileName: "generated.hpp" },
    );
    expect(r.errors).toEqual([]);
    expect(r.cppCode).toContain("F.M(");
  });

  it("checks the positional argument against the unclaimed slot", () => {
    const r = compile(
      `${TYPES}PROGRAM Main
VAR f : FB; n : DINT; END_VAR
n := f.M(q := TRUE, TRUE);
END_PROGRAM`,
      { headerFileName: "generated.hpp" },
    );
    expect(r.errors.some((e) => e.message.includes("STRING"))).toBe(true);
  });

  it("uses the shared binding on chained method calls", () => {
    const ok = compile(
      `${TYPES}PROGRAM Main
VAR n : DINT; END_VAR
n := GetF().M(q := TRUE, 'ok');
END_PROGRAM`,
      { headerFileName: "generated.hpp" },
    );
    expect(ok.errors).toEqual([]);
    const bad = compile(
      `${TYPES}PROGRAM Main
VAR n : DINT; END_VAR
n := GetF().M(q := TRUE, TRUE);
END_PROGRAM`,
      { headerFileName: "generated.hpp" },
    );
    expect(bad.errors.length).toBeGreaterThan(0);
  });

  it("binds an unrecorded library method's arguments by name and position", () => {
    const built = compileStlib(
      [
        {
          source: `FUNCTION_BLOCK FB_Cnt
METHOD X : DINT
VAR_INPUT a : STRING; q : BOOL; END_VAR
X := LEN(a);
END_METHOD
END_FUNCTION_BLOCK`,
          fileName: "l.st",
        },
      ],
      { name: "LU", version: "1.0.0", namespace: "lu" },
    ).archive;
    const raw = JSON.parse(JSON.stringify(built)) as typeof built;
    delete raw.manifest.stringLengthsRecorded;
    for (const fb of raw.manifest.functionBlocks) {
      for (const method of fb.methods ?? []) delete method.prototypeShapes;
    }
    const ok = compile(
      `PROGRAM Main
VAR tn : FB_Cnt; n : DINT; END_VAR
n := tn.X(q := TRUE, 'ok');
END_PROGRAM`,
      { headerFileName: "generated.hpp", libraries: [raw] },
    );
    expect(ok.errors).toEqual([]);
    const bad = compile(
      `PROGRAM Main
VAR tn : FB_Cnt; n : DINT; END_VAR
n := tn.X(q := TRUE, TRUE);
END_PROGRAM`,
      { headerFileName: "generated.hpp", libraries: [raw] },
    );
    expect(bad.errors.length).toBeGreaterThan(0);
  });

  it("checks a method call on a TYPE alias of an FB", () => {
    const ok = compile(
      `${TYPES}TYPE FA : FB; END_TYPE
PROGRAM Main
VAR fa : FA; n : DINT; END_VAR
n := fa.M(q := TRUE, 'ok');
END_PROGRAM`,
      { headerFileName: "generated.hpp" },
    );
    expect(ok.errors).toEqual([]);
    for (const call of ["fa.M(q := TRUE, TRUE)", "fa.M(a := TRUE)"]) {
      const r = compile(
        `${TYPES}TYPE FA : FB; END_TYPE
PROGRAM Main
VAR fa : FA; n : DINT; END_VAR
n := ${call};
END_PROGRAM`,
        { headerFileName: "generated.hpp" },
      );
      expect(r.errors.length, call).toBeGreaterThan(0);
    }
  });

  it("checks library-typed chain and derived method calls", () => {
    const library = compileStlib(
      [
        {
          source: `FUNCTION_BLOCK FB_Cnt
METHOD X : DINT
VAR_INPUT a : STRING; q : BOOL; END_VAR
X := LEN(a);
END_METHOD
END_FUNCTION_BLOCK`,
          fileName: "l.st",
        },
      ],
      { name: "LCh", version: "1.0.0", namespace: "lch" },
    ).archive;
    const badChain = compile(
      `FUNCTION GetLib : FB_Cnt
VAR f : FB_Cnt; END_VAR
GetLib := f;
END_FUNCTION
PROGRAM Main
VAR n : DINT; END_VAR
n := GetLib().X(q := TRUE, TRUE);
END_PROGRAM`,
      {
        headerFileName: "generated.hpp",
        libraries: [library],
        features: ["+call_result_access"],
      },
    );
    expect(badChain.errors.length).toBeGreaterThan(0);
    const badDerived = compile(
      `FUNCTION_BLOCK D EXTENDS FB_Cnt
END_FUNCTION_BLOCK
PROGRAM Main
VAR d : D; n : DINT; END_VAR
n := d.X(q := TRUE, TRUE);
END_PROGRAM`,
      { headerFileName: "generated.hpp", libraries: [library] },
    );
    expect(badDerived.errors.length).toBeGreaterThan(0);
  });
});
