// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * Contextual keyword method names: FB METHOD On resolves through instances, member chains
 * and named global lists, gated by contextual_keyword_names.
 */
import { describe, it, expect } from "vitest";
import { resolve } from "node:path";
import { compile } from "../../src/index.js";
import { nodeDialectIO } from "../../src/node/dialect-io.js";

const PROFILE = resolve(__dirname, "../../dialects/twincat3.json");

const SOURCE = `FUNCTION_BLOCK FB_Relay
VAR PUBLIC xCalls : INT; END_VAR
METHOD PUBLIC On : BOOL
xCalls := xCalls + 1;
On := TRUE;
END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK FB_Module
VAR relay : FB_Relay; END_VAR
METHOD PUBLIC RelayOn : BOOL
RelayOn := relay.On();
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main
VAR localRelay : FB_Relay; contactor : FB_Module; a, b, c : BOOL; END_VAR
a := localRelay.On();
b := contactor.RelayOn();
c := GVL_Devices.fbRelay.On();
GVL_Devices.fbRelay.On();
END_PROGRAM`;

const GVL = `VAR_GLOBAL
fbRelay : FB_Relay;
END_VAR`;

const OPTIONS = {
  headerFileName: "generated.hpp",
  fileName: "Main.st",
  features: ["+named_global_lists"],
  additionalSources: [
    {
      fileName: "GVL_Devices.st",
      source: GVL,
      globalListName: "GVL_Devices",
    },
  ],
};

const errorsOf = (options: Parameters<typeof compile>[1] = OPTIONS): string[] =>
  compile(SOURCE, options).errors.map((e) => `${e.line}: ${e.message}`);

describe("Contextual keyword method names: contextual keyword method names", () => {
  it("resolves FB.On() and GVL chain calls without has-no-method errors", () => {
    const result = compile(SOURCE, OPTIONS);
    expect(result.errors).toEqual([]);
    expect(result.errors.map((e) => e.message)).not.toContain(
      "Function block 'FB_RELAY' has no method 'ON'",
    );
    expect(result.headerCode).toContain("IEC_BOOL ON();");
    expect(result.cppCode).toContain("FB_RELAY::ON()");
    expect(result.cppCode).toContain(".ON()");
  });

  it("accepts METHOD On by default and with the TwinCAT profile", () => {
    expect(errorsOf()).toEqual([]);
    expect(
      errorsOf({
        ...OPTIONS,
        dialectFiles: [PROFILE],
        dialectIO: nodeDialectIO,
      }),
    ).toEqual([]);
  });

  it("gates ON as a name by contextual_keyword_names", () => {
    const message =
      "Keyword 'ON' used as a name needs the feature contextual_keyword_names";
    expect(errorsOf({ ...OPTIONS, dialect: "iec-3" })).toEqual([
      `3: ${message}`,
    ]);
    expect(
      errorsOf({
        ...OPTIONS,
        features: ["+named_global_lists", "-contextual_keyword_names"],
      }),
    ).toEqual([`3: ${message}`]);
    expect(
      errorsOf({
        ...OPTIONS,
        dialect: "iec-3",
        features: ["+named_global_lists", "+contextual_keyword_names"],
      }),
    ).toEqual([]);
  });

  it("still gates contextual keyword property names", () => {
    const source = `FUNCTION_BLOCK FB
PROPERTY On : BOOL
GET
END_GET
END_PROPERTY
END_FUNCTION_BLOCK`;
    const r = compile(source, {
      headerFileName: "generated.hpp",
      dialect: "iec-3",
    });
    expect(r.errors.map((e) => e.message)).toContain(
      "Keyword 'ON' used as a name needs the feature contextual_keyword_names",
    );
  });
});
