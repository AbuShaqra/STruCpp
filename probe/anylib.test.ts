import { describe, it, expect } from "vitest";
import { compile } from "../src/index.js";
import { compileStlib } from "../src/library/library-compiler.js";

const show = (r: { errors: { line: number; column: number; message: string }[]; warnings: string[] }) => ({
  errors: r.errors.map((e) => `${e.line}:${e.column} ${e.message}`),
  warnings: r.warnings,
});

const lib = (outFirst: boolean) => {
  const body = outFirst
    ? `FUNCTION LO : INT
VAR_OUTPUT o : INT; END_VAR
VAR_INPUT v : ANY; END_VAR
LO := 1;
END_FUNCTION`
    : `FUNCTION LO : INT
VAR_INPUT v : ANY; END_VAR
VAR_OUTPUT o : INT; END_VAR
LO := 1;
END_FUNCTION`;
  return compileStlib([{ source: body, fileName: "lo.st" }], {
    name: "lo-lib",
    version: "1.0.0",
    namespace: "lo_lib",
  });
};

describe("probe library ANY output-before-input", () => {
  it("out first", () => {
    const l = lib(true);
    expect(l.success).toBe(true);
    console.log("manifest", JSON.stringify(l.archive.manifest.functions));
    const r = compile(
      `PROGRAM Main
VAR y : INT; x : INT; END_VAR
y := LO(y, x);
END_PROGRAM`,
      { libraries: [l.archive] },
    );
    console.log("outfirst", show(r));
  });
  it("in first", () => {
    const l = lib(false);
    const r = compile(
      `PROGRAM Main
VAR y : INT; x : INT; END_VAR
y := LO(y, x);
END_PROGRAM`,
      { libraries: [l.archive] },
    );
    console.log("inf", show(r));
  });
});
