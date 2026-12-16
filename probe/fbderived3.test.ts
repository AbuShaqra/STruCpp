import { describe, it } from "vitest";
import { compile } from "../src/index.js";

const src = (strict: boolean) => `FUNCTION_BLOCK Base
VAR_INPUT x : INT; END_VAR
END_FUNCTION_BLOCK
FUNCTION_BLOCK Derived EXTENDS Base
VAR_INPUT y : REAL; END_VAR
END_FUNCTION_BLOCK
PROGRAM Main
VAR d : Derived; r : REAL; END_VAR
; d(r);
END_PROGRAM`;

describe("derived FB lost narrowing", () => {
  it("plain", () => {
    for (const strict of [false, true]) {
      const r = compile(src(strict), strict ? { strict: true } : {});
      console.log(strict ? "strict" : "plain", JSON.stringify({
        errors: r.errors.map((e) => `${e.line}:${e.column} ${e.message}`),
        warnings: r.warnings.map((w) => `${w.line}:${w.column} ${w.message}`),
      }));
      for (const line of r.cppCode.split("\n")) if (/D\.(X|Y) =/.test(line)) console.log("CPP", strict ? "strict" : "plain", line.trim());
    }
  });
});
