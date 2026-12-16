import { describe, it, expect } from "vitest";
import { analyze } from "../src/index.js";
import { compileStlib } from "../src/library/library-compiler.js";

const lib = () => compileStlib([{ source: `FUNCTION LO : INT
VAR_OUTPUT o : INT; END_VAR
VAR_INPUT v : ANY; END_VAR
LO := 1;
END_FUNCTION`, fileName: "lo.st" }], { name: "lo-lib", version: "1.0.0", namespace: "lo_lib" });

type AnyRec = Record<string, unknown>;
const walk = (n: unknown, hits: AnyRec[]): void => {
  if (n === null || typeof n !== "object") return;
  if (Array.isArray(n)) { for (const e of n) walk(e, hits); return; }
  const r = n as AnyRec;
  if (r.kind === "FunctionCallExpression") hits.push(r);
  for (const [k, v] of Object.entries(r)) { if (k !== "sourceSpan") walk(v, hits); }
};

describe("probe AST analyze", () => {
  it("dump", () => {
    const r = analyze(
      `PROGRAM Main
VAR y : INT; x : INT; END_VAR
y := LO(y, x);
END_PROGRAM`,
      { libraries: [lib().archive] },
    );
    console.log("errors", r.errors.map((e) => `${e.line}:${e.column} ${e.message}`));
    const hits: AnyRec[] = [];
    walk(r.ast, hits);
    for (const h of hits) {
      const args = (h.arguments as AnyRec[]).map((a) => {
        const v = a.value as AnyRec;
        return {
          name: a.name, isOutput: a.isOutput, valueKind: v.kind,
          anyArgument: v.anyArgument, fn: v.functionName,
          line: (v.sourceSpan as AnyRec)?.startLine,
          inner: v.kind === "FunctionCallExpression" ? (v.arguments as AnyRec[]).map((ia) => ({ n: ia.name, k: (ia.value as AnyRec).kind, nm: (ia.value as AnyRec).name })) : undefined,
        };
      });
      console.log("CALL", h.functionName, JSON.stringify(args, null, 1));
    }
  });
});
