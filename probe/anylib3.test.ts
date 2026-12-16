import { describe, it, expect } from "vitest";
import { compile } from "../src/index.js";
import { compileStlib } from "../src/library/library-compiler.js";

const lib = () => compileStlib([{ source: `FUNCTION LO : INT
VAR_OUTPUT o : INT; END_VAR
VAR_INPUT v : ANY; END_VAR
LO := 1;
END_FUNCTION`, fileName: "lo.st" }], { name: "lo-lib", version: "1.0.0", namespace: "lo_lib" });

describe("probe AST", () => {
  it("dump", () => {
    const r = compile(
      `PROGRAM Main
VAR y : INT; x : INT; END_VAR
y := LO(y, x);
END_PROGRAM`,
      { libraries: [lib().archive] },
    );
    console.log("keys", Object.keys(r));
    console.log("ast keys", r.ast === undefined ? "undefined" : Object.keys(r.ast as object));
    const ast = r.ast as unknown as Record<string, unknown> | undefined;
    console.log("programs", JSON.stringify(ast?.programs, null, 1)?.slice(0, 3000));
  });
});
