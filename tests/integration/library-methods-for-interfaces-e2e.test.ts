// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * A METHOD a block inherits, from the sources or a library, for an INTERFACE:
 * its signature is compared, and with differing_signatures it may have more
 * inputs and outputs than the INTERFACE's.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile } from "../../src/index.js";
import { compileStlib } from "../../src/library/library-compiler.js";
import { compileAndRunStandalone, createPCH, hasGpp } from "./test-helpers.js";

const FEATURES = (
  JSON.parse(
    fs.readFileSync(
      new URL("../../dialects/twincat3.json", import.meta.url),
      "utf8",
    ),
  ) as { features: string[] }
).features.map((f) => `+${f.replace(/^\+/, "")}`);
const OFF = FEATURES.filter((f) => f !== "+differing_signatures");

interface Form {
  /** Result type, parameters and body of the inherited METHOD. */
  type?: string;
  params: string;
  body: string;
  /** Parameters of the INTERFACE's. */
  wanted?: string;
  call?: string;
}
const INPUT = "VAR_INPUT a : INT; END_VAR";

describe.each(["sources", "library"])("a base block of the %s", (from) => {
  const build = (
    { type = "INT", params, body, wanted = INPUT, call = "r := i.M(3);" }: Form,
    features = FEATURES,
  ): ReturnType<typeof compile> => {
    const base = `TYPE T : STRUCT x : INT := 4; END_STRUCT; END_TYPE
FUNCTION_BLOCK B VAR z : INT := 70; END_VAR METHOD PUBLIC M : ${type} ${params} ${body} END_METHOD END_FUNCTION_BLOCK
`;
    const rest = `INTERFACE I METHOD M : INT ${wanted} END_METHOD END_INTERFACE
FUNCTION_BLOCK D EXTENDS B IMPLEMENTS I END_FUNCTION_BLOCK
PROGRAM Main VAR r : INT; q : INT; d : D; i : I; END_VAR i := d; ${call} END_PROGRAM
`;
    const options = { features, headerFileName: "generated.hpp" };
    if (from === "sources") return compile(base + rest, options);
    const { archive, errors } = compileStlib(
      [{ fileName: "l.st", source: base }],
      { name: "LM", version: "1.0.0", namespace: "lm", features },
    );
    expect(errors).toEqual([]);
    return compile(rest, { ...options, libraries: [archive] });
  };
  const errorsOf = (form: Form, features = FEATURES): string[] =>
    build(form, features).errors.map((e) => e.message);
  const mismatch = (detail: string): string =>
    `Method 'M' of FUNCTION_BLOCK 'D' does not match interface 'I': ${detail}`;

  it("of another type, result or fewer parameters is refused", () => {
    expect(
      errorsOf({ params: "VAR_INPUT a : STRING(9); END_VAR", body: "M := 1;" }),
    ).toEqual([
      mismatch("parameter 1 'a' is STRING(9), the interface's 'a' is INT"),
    ]);
    expect(
      errorsOf({ type: "STRING(9)", params: INPUT, body: "M := 'a';" }),
    ).toEqual([mismatch("it returns STRING(9), the interface INT")]);
    for (const params of [
      "",
      `${INPUT} VAR_IN_OUT o : INT; END_VAR`,
      "VAR_OUTPUT o : INT; p : INT; END_VAR",
    ]) {
      expect(errorsOf({ params, body: "M := 1;" })).toHaveLength(1);
    }
  });

  it("of another parameter name gives a warning", () => {
    const result = build({
      params: "VAR_INPUT zz : INT; END_VAR",
      body: "M := zz;",
    });
    expect(result.errors).toEqual([]);
    expect(result.warnings.map((w) => w.message)).toEqual([
      "Parameter 1 'zz' of method 'M' of FUNCTION_BLOCK 'D' is named 'a' in interface 'I': a call with named arguments through the FB differs from one through the interface",
    ]);
  });

  it("with more parameters needs differing_signatures and gives a warning", () => {
    const form: Form = {
      params: `VAR_INPUT a : INT; k : INT := 1; END_VAR VAR_OUTPUT o : INT; END_VAR`,
      body: "M := a + k;",
    };
    expect(errorsOf(form, OFF)).toEqual([
      mismatch("it has 3 parameter(s), the interface 1"),
    ]);
    const result = build(form);
    expect(result.errors).toEqual([]);
    expect(result.warnings.map((w) => w.message)).toEqual([
      "Parameter 2 'k' of method 'M' of FUNCTION_BLOCK 'D' is not in interface 'I': a call through the interface passes its initial value",
      "Parameter 3 'o' of method 'M' of FUNCTION_BLOCK 'D' is not in interface 'I': a call through the interface drops its value",
    ]);
  });

  describe.skipIf(!hasGpp)("run", () => {
    let dir = "";
    let pch = "";
    beforeAll(() => {
      dir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-inherited-"));
      pch = createPCH(dir);
    });
    afterAll(() => {
      if (dir !== "") fs.rmSync(dir, { recursive: true, force: true });
    });
    let count = 0;

    it.each<[string, Form, string]>([
      ["the same parameters", { params: INPUT, body: "M := a;" }, "3"],
      [
        "constant initial values",
        {
          params:
            "VAR_INPUT a : INT; k : INT := 5; t : T := (x := 6); u : T; s : STRING := 'ab'; END_VAR",
          body: "M := a + k + t.x + u.x;",
        },
        "18",
      ],
      [
        "initial values that read an input and a member",
        {
          params: "VAR_INPUT a : INT; k : INT := a + 1; l : INT := z; END_VAR",
          body: "M := a + k + l;",
        },
        "77",
      ],
      [
        "outputs of its own, one before the input",
        {
          params:
            "VAR_OUTPUT o : INT; END_VAR VAR_INPUT a : INT; END_VAR VAR_OUTPUT v : ARRAY[0..1] OF INT; END_VAR",
          body: "M := a; o := 4;",
        },
        "3",
      ],
      [
        "an input after the shared output, another type",
        {
          params:
            "VAR_INPUT a : DINT; END_VAR VAR_OUTPUT o : INT; END_VAR VAR_INPUT k : INT := 2; END_VAR",
          body: "M := DINT_TO_INT(a) + k; o := 30;",
          wanted: `${INPUT} VAR_OUTPUT o : INT; END_VAR`,
          call: "r := i.M(3, o => q); r := r + q;",
        },
        "35",
      ],
      [
        "a call through the block",
        {
          params: "VAR_INPUT a : INT; k : INT := 2; END_VAR",
          body: "M := a + k;",
          call: "r := d.M(1, 5) + d.M(1);",
        },
        "9",
      ],
    ])("%s", (_name, form, expected) => {
      const result = build(form);
      expect(result.errors.map((e) => e.message)).toEqual([]);
      expect(
        compileAndRunStandalone({
          tempDir: dir,
          pchPath: pch,
          headerCode: result.headerCode,
          cppCode: result.cppCode,
          testName: `inherited${count++}`,
          mainCode: `#include <iostream>\nint main() { strucpp::Program_MAIN p; p.run(); std::cout << p.R.get(); }\n`,
        }).trim(),
      ).toBe(expected);
    });
  });
});
