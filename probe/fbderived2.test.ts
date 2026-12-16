import { describe, it } from "vitest";
import { compile } from "../src/index.js";

describe("derived FB false negative", () => {
  it("accepts, emits base input", () => {
    const r = compile(`FUNCTION_BLOCK Base
VAR_INPUT x : INT; END_VAR
END_FUNCTION_BLOCK
FUNCTION_BLOCK Derived EXTENDS Base
VAR_INPUT y : STRING; END_VAR
END_FUNCTION_BLOCK
PROGRAM Main
VAR d : Derived; s : STRING; END_VAR
; d(s);
END_PROGRAM`);
    console.log("errors", JSON.stringify(r.errors.map((e) => e.message)));
    for (const line of r.cppCode.split("\n")) if (/D\.(X|Y) =/.test(line)) console.log("CPP", line.trim());
  });
});
