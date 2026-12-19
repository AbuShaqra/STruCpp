// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * S21 item 162: TwinCAT/CODESYS enum arithmetic, integer comparisons and NOT,
 * gated like the item 157(c) enum-to-base assignment.
 */
import { describe, it, expect } from "vitest";
import { compile } from "../../src/index.js";

const SOURCE = `TYPE E_State : INT (Idle := 0, Run := 1, Error := 2); END_TYPE
PROGRAM Main
VAR e : E_State; i : INT; n : INT; ok : BOOL; END_VAR
e := E_State#Idle;
e := e + 1;
i := e + 1;
e := e + n;
e := e * n;
e := e / n;
e := e MOD n;
e := e ** 2;
e := -e;
IF e = 2 THEN ok := TRUE; END_IF;
IF e > 1 THEN i := i + 1; END_IF;
e := NOT e;
i := -e;
i := NOT e;
END_PROGRAM
`;

describe("S21 item 162: enum integer operations", () => {
  it("accepts enum arithmetic, NOT and integer comparisons in the default flavour", () => {
    const r = compile(SOURCE, { headerFileName: "generated.hpp" });
    expect(r.errors.map((e) => e.message)).toEqual([]);
    expect(r.cppCode).toContain("static_cast<INT_t>");
    expect(r.cppCode).toContain("static_cast<E_STATE>");
    expect(r.cppCode).toContain("iec_expt<DINT_t>");
    expect(r.cppCode).not.toContain("std::pow");
  });

  it("refuses the same operations under iec-3 and --strict", () => {
    for (const options of [{ dialect: "iec-3" as const }, { strict: true }]) {
      const r = compile(SOURCE, {
        headerFileName: "generated.hpp",
        ...options,
      });
      const messages = r.errors.map((e) => e.message);
      expect(messages, JSON.stringify(options)).toContain(
        "Operator '+' cannot be applied to the enumeration E_STATE; convert it first, for example with TO_INT",
      );
      expect(messages, JSON.stringify(options)).toContain(
        "Cannot compare E_STATE with INT; an enumeration compares only with a value of its own enumeration",
      );
    }
  });

  it("casts the enum to its base for an arithmetic expression assigned to an integer", () => {
    const r = compile(
      `TYPE E_WORD : WORD (A := 1, B := 2); END_TYPE
PROGRAM Main
VAR e : E_WORD; n : WORD; w : WORD; END_VAR
e := E_WORD#B;
w := e + n;
END_PROGRAM`,
      { headerFileName: "generated.hpp" },
    );
    expect(r.errors.map((e) => e.message)).toEqual([]);
    expect(r.cppCode).toContain("static_cast<WORD_t>");
  });

  it("assigns parenthesized enum arithmetic to another integer type", () => {
    const r = compile(
      `TYPE E : INT (A := 0, B := 1); END_TYPE
PROGRAM Main VAR e : E; d : DINT; END_VAR
d := (e + 1);
d := ((e + 1));
d := (NOT e);
END_PROGRAM`,
      { headerFileName: "generated.hpp" },
    );
    expect(r.errors.map((e) => e.message)).toEqual([]);
    expect(r.cppCode).toContain("static_cast<DINT_t>");
  });

  it("passes enum arithmetic results to integer FUNCTION, FB and METHOD inputs", () => {
    const r = compile(
      `TYPE E : INT (A := 0); END_TYPE
FUNCTION FI : INT VAR_INPUT x : INT; END_VAR FI := x; END_FUNCTION
FUNCTION_BLOCK FBB VAR_INPUT x : INT; END_VAR
METHOD M : INT VAR_INPUT y : INT; END_VAR M := y; END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main VAR e : E; i : INT; fb : FBB; END_VAR
i := FI(e + 1);
fb(x := e + 1);
i := fb.M(e + 1);
END_PROGRAM`,
      { headerFileName: "generated.hpp" },
    );
    expect(r.errors.map((e) => e.message)).toEqual([]);
    expect(r.cppCode).toContain("static_cast<INT_t>");
  });

  it("uses exact integer power for bit-string enum bases", () => {
    const r = compile(
      `TYPE E_BYTE : BYTE (A := 0); END_TYPE
PROGRAM Main VAR e : E_BYTE; END_VAR
e := e ** 2;
END_PROGRAM`,
      { headerFileName: "generated.hpp" },
    );
    expect(r.errors.map((e) => e.message)).toEqual([]);
    expect(r.cppCode).toContain("iec_expt<DINT_t>");
    expect(r.cppCode).not.toContain("std::pow");
  });

  it("compares a mixed-sign enum base by value and warns", () => {
    const r = compile(
      `TYPE E : DWORD (A := 1); END_TYPE
PROGRAM Main VAR e : E; ok : BOOL; END_VAR
e := e - 2;
ok := e = -1;
END_PROGRAM`,
      { headerFileName: "generated.hpp" },
    );
    expect(r.errors.map((e) => e.message)).toEqual([]);
    expect(r.warnings?.map((w) => w.message)).toContain(
      "'=' mixes unsigned DWORD and a negative constant: compared by value as LINT; convert one of them",
    );
    expect(r.cppCode).toContain("static_cast<LINT_t>");
  });

  it("keeps bitwise AND of an enum refused", () => {
    const r = compile(
      `TYPE E : (A, B); END_TYPE
PROGRAM Main VAR e : E; b : BOOL; END_VAR b := e AND b; END_PROGRAM`,
      { headerFileName: "generated.hpp" },
    );
    expect(r.errors.map((e) => e.message)).toEqual([
      "Operator 'AND' cannot be applied to the enumeration E; convert it first, for example with TO_INT",
    ]);
  });
});
