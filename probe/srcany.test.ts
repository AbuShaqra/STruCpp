import { describe, it } from "vitest";
import { compile, analyze } from "../src/index.js";

describe("source FUNCTION ANY after output", () => {
  it("accepts", () => {
    const src = `FUNCTION LS : INT
VAR_OUTPUT o : INT; END_VAR
VAR_INPUT v : ANY; END_VAR
LS := 1;
END_FUNCTION
PROGRAM Main
VAR y : INT; x : INT; END_VAR
y := LS(y, x);
END_PROGRAM`;
    const r = compile(src);
    console.log("srcAny", JSON.stringify({
      errors: r.errors.map((e) => `${e.line}:${e.column} ${e.message}`),
      warnings: r.warnings.map((w) => `${w.line}:${w.column} ${w.message}`),
    }));
    const a = analyze(src);
    type AnyRec = Record<string, unknown>;
    const walk = (n: unknown, hits: AnyRec[]): void => {
      if (n === null || typeof n !== "object") return;
      if (Array.isArray(n)) { for (const e of n) walk(e, hits); return; }
      const r2 = n as AnyRec;
      if (r2.kind === "FunctionCallExpression" && r2.functionName === "LS") hits.push(r2);
      for (const [k, v] of Object.entries(r2)) { if (k !== "sourceSpan") walk(v, hits); }
    };
    const hits: AnyRec[] = [];
    walk(a.ast, hits);
    for (const h of hits) console.log("ARGS", JSON.stringify((h.arguments as AnyRec[]).map((arg) => ({ k: (arg.value as AnyRec).kind, any: (arg.value as AnyRec).anyArgument !== undefined, inner: (arg.value as AnyRec).kind === "FunctionCallExpression" ? ((arg.value as AnyRec).arguments as AnyRec[])[0]?.value && (( (arg.value as AnyRec).arguments as AnyRec[])[0]!.value as AnyRec).name : undefined }))));
  });
});
