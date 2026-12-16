import { describe, it } from "vitest";
import { compile } from "../src/index.js";

const show = (label: string, r: ReturnType<typeof compile>) => {
  console.log(label, JSON.stringify({
    errors: r.errors.map((e) => `${e.line}:${e.column} ${e.message}`),
    warnings: r.warnings.map((w) => `${w.line}:${w.column} ${w.message}`),
  }));
  if (r.errors.length === 0) {
    for (const line of r.cppCode.split("\n")) {
      if (/^\s+[A-Z]\.(?:V|O|X|Y)\b/.test(line) || /\.(?:V|O|X|Y) =/.test(line)) console.log("CPP", label, line.trim());
    }
  }
};

describe("FB output-first positional", () => {
  it("output before input", () => {
    const src = `FUNCTION_BLOCK FB1
VAR_OUTPUT o : STRING; END_VAR
VAR_INPUT v : INT; END_VAR
END_FUNCTION_BLOCK
PROGRAM Main
VAR f : FB1; s : STRING; END_VAR
; f(s);
END_PROGRAM`;
    show("fbOutFirst", compile(src));
  });
  it("input before output (control)", () => {
    const src = `FUNCTION_BLOCK FB2
VAR_INPUT v : INT; END_VAR
VAR_OUTPUT o : STRING; END_VAR
END_FUNCTION_BLOCK
PROGRAM Main
VAR f : FB2; s : STRING; END_VAR
; f(s);
END_PROGRAM`;
    show("fbInFirst", compile(src));
  });
  it("output first mixed named", () => {
    const src = `FUNCTION_BLOCK FB3
VAR_OUTPUT o : STRING; END_VAR
VAR_INPUT v1 : INT; v2 : BOOL; END_VAR
END_FUNCTION_BLOCK
PROGRAM Main
VAR f : FB3; s : STRING; END_VAR
; f(v2 := TRUE, s);
END_PROGRAM`;
    show("fbOutFirstMixed", compile(src));
  });
});
