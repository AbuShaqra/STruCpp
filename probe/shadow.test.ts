import { describe, it } from "vitest";
import { compile } from "../src/index.js";
import { compileStlib } from "../src/library/library-compiler.js";

const show = (label: string, r: ReturnType<typeof compile>) => {
  console.log(label, JSON.stringify({
    errors: r.errors.map((e) => `${e.line}:${e.column} ${e.message}`),
    warnings: r.warnings.map((w) => `${w.line}:${w.column} ${w.message}`),
  }));
};

const lib = () => compileStlib([{ source: `FUNCTION SH : INT
VAR_INPUT q : STRING; END_VAR
SH := 1;
END_FUNCTION`, fileName: "sh.st" }], { name: "sh-lib", version: "1.0.0", namespace: "sh_lib" });

describe("FB instance shadows library function", () => {
  it("shadow", () => {
    const src = `FUNCTION_BLOCK T
VAR_INPUT p : INT; END_VAR
END_FUNCTION_BLOCK
PROGRAM Main
VAR SH : T; END_VAR
; SH(5);
END_PROGRAM`;
    show("shadow", compile(src, { libraries: [lib().archive] }));
  });
  it("shadow mixed", () => {
    const src = `FUNCTION_BLOCK T
VAR_INPUT p : INT; q2 : BOOL; END_VAR
END_FUNCTION_BLOCK
PROGRAM Main
VAR SH : T; END_VAR
; SH(q2 := TRUE, 5);
END_PROGRAM`;
    show("shadowMixed", compile(src, { libraries: [lib().archive] }));
  });
});
