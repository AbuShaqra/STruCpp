// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * S21 item 167: TwinCAT project sources with postfix enum bases and
 * conditional pragmas compile under the toolkit/vendor profile that enables
 * both features.
 */
import { describe, it, expect } from "vitest";
import { compile } from "../../src/index.js";
import type { DialectProfile } from "../../src/dialect.js";

const PROFILE: DialectProfile = {
  id: "twincat3",
  name: "TwinCAT 3",
  extends: "iec-3",
  features: ["postfix_enum_base", "conditional_pragmas"],
  semantics: {},
};

const SOURCE = `{IF defined (RIGHT_VARIANT)}
TYPE E_Machine_State : (nIdle, nRun) UINT; END_TYPE
{ELSE}
TYPE E_Machine_State : (nIdle, nStop) UINT; END_TYPE
{END_IF}
PROGRAM Main
VAR s : E_Machine_State; END_VAR
{IF hasvalue(TEST_VARIANT, 'VARIANT_A')}
s := E_Machine_State#nRun;
{ELSIF hasvalue(TEST_VARIANT, 'VARIANT_B')}
s := E_Machine_State#nStop;
{END_IF}
END_PROGRAM
`;

describe("S21 item 167: TwinCAT project pragmas and postfix enum bases", () => {
  it("compiles the project-style features under the vendor profile", () => {
    const right = compile(SOURCE, {
      headerFileName: "generated.hpp",
      dialect: PROFILE,
      pragmaDefines: { RIGHT_VARIANT: "", TEST_VARIANT: "VARIANT_A" },
    });
    expect(right.errors.map((e) => e.message)).toEqual([]);
    expect(right.headerCode).toContain(
      "enum class E_MACHINE_STATE : UINT_t { NIDLE, NRUN };",
    );
    expect(right.cppCode).toContain("E_MACHINE_STATE::NRUN");
    const left = compile(SOURCE, {
      headerFileName: "generated.hpp",
      dialect: PROFILE,
      pragmaDefines: { TEST_VARIANT: "VARIANT_B" },
    });
    expect(left.errors.map((e) => e.message)).toEqual([]);
    expect(left.headerCode).toContain(
      "enum class E_MACHINE_STATE : UINT_t { NIDLE, NSTOP };",
    );
    expect(left.cppCode).toContain("E_MACHINE_STATE::NSTOP");
  });

  it("refuses both forms without the profile features", () => {
    const r = compile(SOURCE, { headerFileName: "generated.hpp" });
    const messages = r.errors.map((e) => e.message).join("\n");
    expect(messages).toContain("they need the feature conditional_pragmas");
    expect(messages).toContain(
      "an enum base type written after the value list needs the feature postfix_enum_base",
    );
  });
});
