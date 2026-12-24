/**
 * property_over_method: a PROPERTY named like a METHOD its block inherits
 * hides it with a warning, as in TwinCAT, and is an error without the feature.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile, type CompileOptions } from "../../src/index.js";
import { compileStlib } from "../../src/library/library-compiler.js";
import { compileAndRunStandalone, createPCH, hasGpp } from "./test-helpers.js";

const twincat = (
  JSON.parse(
    fs.readFileSync(
      new URL("../../dialects/twincat3.json", import.meta.url),
      "utf8",
    ),
  ) as { features: string[] }
).features.map((f) => `+${f.replace(/^\+/, "")}`);
const TWINCAT: Partial<CompileOptions> = {
  dialect: "iec-3",
  features: twincat,
};
const WITHOUT: Partial<CompileOptions> = {
  dialect: "iec-3",
  features: twincat.filter((f) => f !== "+property_over_method"),
};

const CLASH =
  "PROPERTY 'Svc' of FUNCTION_BLOCK 'FB_D' has the name of METHOD 'Svc' it inherits from 'FB_Base'";

const BASE = `FUNCTION_BLOCK FB_Base
VAR_OUTPUT o : INT; END_VAR
METHOD PUBLIC Svc : INT
Svc := 3;
END_METHOD
o := Svc() + THIS^.Svc();
END_FUNCTION_BLOCK
`;
const DERIVED = `INTERFACE I_S
PROPERTY PUBLIC Svc : INT
GET
END_GET
END_PROPERTY
END_INTERFACE
FUNCTION_BLOCK FB_D EXTENDS FB_Base IMPLEMENTS I_S
VAR n : INT; END_VAR
PROPERTY PUBLIC Svc : INT
GET
Svc := 7;
END_GET
END_PROPERTY
SUPER^();
n := Svc * 100 + SUPER^.Svc();
END_FUNCTION_BLOCK
FUNCTION_BLOCK FB_E EXTENDS FB_D
END_FUNCTION_BLOCK
PROGRAM Main
VAR d : FB_D; e : FB_E; i : I_S; r : ARRAY[1..5] OF INT; END_VAR
d();
i := d;
r[1] := d.Svc; r[2] := i.Svc; r[3] := d.n; r[4] := d.o; r[5] := e.Svc;
END_PROGRAM
`;

const compileWith = (source: string, options: Partial<CompileOptions>) =>
  compile(source, { headerFileName: "generated.hpp", ...options });
const errorsOf = (source: string, options: Partial<CompileOptions>) =>
  compileWith(source, options).errors.map((e) => e.message);

describe("property_over_method", () => {
  it("is a warning with the feature and an error without it", () => {
    const on = compileWith(BASE + DERIVED, TWINCAT);
    expect(on.errors).toEqual([]);
    expect(on.warnings.map((w) => w.message)).toContain(
      `${CLASH}, which it hides; rename one of them`,
    );
    const refusal = `${CLASH}; rename one of them`;
    expect(errorsOf(BASE + DERIVED, WITHOUT)).toEqual([refusal]);
    expect(errorsOf(BASE + DERIVED, { dialect: "iec-3" })).toContain(refusal);
  });

  it.each([
    [
      "d();",
      "d(); r[1] := d.Svc();",
      "Function block 'FB_D' has no method 'Svc'",
    ],
    [
      "d();",
      "d(); r[1] := e.Svc();",
      "Function block 'FB_E' has no method 'Svc'",
    ],
    [
      "n := Svc *",
      "n := THIS^.Svc() *",
      "Function block 'FB_D' has no method 'Svc'",
    ],
    [
      "n := Svc *",
      "n := Svc() *",
      "Cannot call 'Svc': it is a PROPERTY, not a function or function block instance",
    ],
  ])("refuses a call of the hidden METHOD (%s -> %s)", (from, to, message) => {
    expect(errorsOf(BASE + DERIVED.replace(from, to), TWINCAT)).toEqual([
      message,
    ]);
  });

  it("refuses a bare call of a PROPERTY that hides nothing", () => {
    const source = `FUNCTION_BLOCK FB
VAR n : INT; END_VAR
PROPERTY PUBLIC P : INT
GET
P := 1;
END_GET
END_PROPERTY
n := P();
END_FUNCTION_BLOCK
PROGRAM Main
VAR f : FB; END_VAR
f();
END_PROGRAM
`;
    for (const options of [{}, TWINCAT]) {
      expect(errorsOf(source, options)).toEqual([
        "Cannot call 'P': it is a PROPERTY, not a function or function block instance",
      ]);
    }
  });

  it.each(["METHOD", "both"])(
    "keeps the refusal of the other way (%s)",
    (w) => {
      const property =
        "PROPERTY PUBLIC X : INT\nGET\nX := 1;\nEND_GET\nEND_PROPERTY\n";
      const method = "METHOD PUBLIC X : INT\nX := 2;\nEND_METHOD\n";
      const source =
        w === "both"
          ? `FUNCTION_BLOCK FB\n${method}${property}END_FUNCTION_BLOCK\n`
          : `FUNCTION_BLOCK FA\n${property}END_FUNCTION_BLOCK\nFUNCTION_BLOCK FB EXTENDS FA\n${method}END_FUNCTION_BLOCK\n`;
      const errors = errorsOf(
        `${source}PROGRAM Main\nVAR f : FB; END_VAR\nf();\nEND_PROGRAM\n`,
        TWINCAT,
      );
      expect(errors).toHaveLength(1);
      expect(errors[0]).toMatch(/rename one of them$/);
    },
  );
});

describe.skipIf(!hasGpp)("a PROPERTY that hides a METHOD, run", () => {
  let tempDir: string;
  let pchPath: string;
  beforeAll(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-pom-"));
    pchPath = createPCH(tempDir);
  });
  afterAll(() => fs.rmSync(tempDir, { recursive: true, force: true }));

  const run = (
    source: string,
    options: Partial<CompileOptions>,
    testName: string,
  ): string => {
    const result = compileWith(source, options);
    expect(result.errors).toEqual([]);
    return compileAndRunStandalone({
      tempDir,
      pchPath,
      headerCode: result.headerCode,
      cppCode: result.cppCode,
      testName,
      mainCode: `#include <iostream>
int main() {
  strucpp::Program_MAIN p;
  p.run();
  for (int i = 1; i <= 5; i++) std::cout << p.R[i].get() << ' ';
}
`,
    }).trim();
  };

  it("gives the PROPERTY outside and the METHOD to the base", () => {
    expect(run(BASE + DERIVED, TWINCAT, "sources")).toBe("7 7 703 6 7");
  });

  it("does so over the METHOD of a library block", () => {
    const lib = compileStlib([{ source: BASE, fileName: "base.st" }], {
      name: "blib",
      version: "1.0.0",
      namespace: "blib",
      ...TWINCAT,
    });
    expect(lib.errors.map((e) => e.message)).toEqual([]);
    const options = { ...TWINCAT, libraries: [lib.archive] };
    expect(run(DERIVED, options, "library")).toBe("7 7 703 6 7");
    expect(
      errorsOf(DERIVED.replace("d();", "d(); r[1] := d.Svc();"), options),
    ).toEqual(["Function block 'FB_D' has no method 'Svc'"]);
  });
});
