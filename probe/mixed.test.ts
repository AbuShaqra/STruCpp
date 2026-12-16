import { describe, it, expect } from "vitest";
import { compile } from "../src/index.js";

const show = (r: { errors: { line: number; column: number; message: string }[]; warnings: string[] }) => ({
  errors: r.errors.map((e) => `${e.line}:${e.column} ${e.message}`),
  warnings: r.warnings.map((w: unknown) => String(w)),
});

describe("probe mixed named+positional landing on output", () => {
  it("source FUNCTION output between inputs", () => {
    const src = `FUNCTION F : INT
VAR_OUTPUT o : STRING; END_VAR
VAR_INPUT v : INT; END_VAR
F := 1;
END_FUNCTION
PROGRAM Main
VAR s : STRING; y : INT; END_VAR
y := F(v := 1, s);
END_PROGRAM`;
    console.log("mixed", show(compile(src)));
  });
  it("source FUNCTION output first, pure positional", () => {
    const src = `FUNCTION F : INT
VAR_OUTPUT o : STRING; END_VAR
VAR_INPUT v : INT; END_VAR
F := 1;
END_FUNCTION
PROGRAM Main
VAR s : STRING; y : INT; END_VAR
y := F(s, 1);
END_PROGRAM`;
    console.log("pos", show(compile(src)));
  });
  it("source FUNCTION middle output mixed", () => {
    const src = `FUNCTION F : INT
VAR_INPUT a : INT; END_VAR
VAR_OUTPUT o : STRING; END_VAR
VAR_INPUT b : INT; END_VAR
F := 1;
END_FUNCTION
PROGRAM Main
VAR s : STRING; y : INT; END_VAR
y := F(b := 1, 2, s);
END_PROGRAM`;
    console.log("middle", show(compile(src)));
  });
});
