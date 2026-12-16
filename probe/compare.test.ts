import { describe, it } from "vitest";
import { compile } from "../src/index.js";
import { compileStlib } from "../src/library/library-compiler.js";

const show = (label: string, r: ReturnType<typeof compile>) => {
  console.log(label, JSON.stringify({
    errors: r.errors.map((e) => `${e.line}:${e.column} ${e.message}`),
    warnings: r.warnings.map((w) => `${w.line}:${w.column} ${w.message}`),
  }));
};

const PROGS: Record<string, string> = {
  mixedFn: `FUNCTION fa : INT
VAR_INPUT a : INT; c : BOOL; b : INT; END_VAR
fa := 1;
END_FUNCTION
PROGRAM Main
VAR i : STRING; t : INT; y : INT; END_VAR
y := fa(c := TRUE, i, t);
END_PROGRAM`,
  mixedFnOk: `FUNCTION fa : INT
VAR_INPUT a : INT; c : BOOL; b : INT; END_VAR
fa := 1;
END_FUNCTION
PROGRAM Main
VAR i, t : INT; y : INT; END_VAR
y := fa(c := TRUE, i, t);
END_PROGRAM`,
  fbDerived: `FUNCTION_BLOCK Base
VAR_INPUT x : STRING; END_VAR
END_FUNCTION_BLOCK
FUNCTION_BLOCK Derived EXTENDS Base
VAR_INPUT y : INT; END_VAR
END_FUNCTION_BLOCK
PROGRAM Main
VAR d : Derived; s : STRING; END_VAR
; d(s, 1);
END_PROGRAM`,
  fbDerivedMixed: `FUNCTION_BLOCK Base
VAR_INPUT x : STRING; END_VAR
END_FUNCTION_BLOCK
FUNCTION_BLOCK Derived EXTENDS Base
VAR_INPUT y : INT; END_VAR
END_FUNCTION_BLOCK
PROGRAM Main
VAR d : Derived; s : STRING; END_VAR
; d(y := 1, s);
END_PROGRAM`,
  fbMixed: `FUNCTION_BLOCK FB1
VAR_INPUT a : INT; b : BOOL; END_VAR
END_FUNCTION_BLOCK
PROGRAM Main
VAR f : FB1; s : STRING; END_VAR
; f(a := 1, s);
END_PROGRAM`,
  dupNamed: `FUNCTION fa : INT
VAR_INPUT a : INT; c : BOOL; END_VAR
fa := 1;
END_FUNCTION
PROGRAM Main
VAR i : INT; y : INT; END_VAR
y := fa(a := 1, a := 2, i);
END_PROGRAM`,
  unknownNamed: `FUNCTION fa : INT
VAR_INPUT a : INT; c : BOOL; END_VAR
fa := 1;
END_FUNCTION
PROGRAM Main
VAR i : INT; y : INT; END_VAR
y := fa(zz := 1, i);
END_PROGRAM`,
  enArg: `FUNCTION fa : INT
VAR_INPUT a : INT; c : BOOL; END_VAR
fa := 1;
END_FUNCTION
PROGRAM Main
VAR i : INT; y : INT; END_VAR
y := fa(EN := TRUE, c := TRUE, i);
END_PROGRAM`,
  outArrow: `FUNCTION fa : INT
VAR_INPUT a : INT; END_VAR
VAR_OUTPUT o : INT; END_VAR
fa := 1;
END_FUNCTION
PROGRAM Main
VAR i, o : INT; y : INT; END_VAR
y := fa(o => o, i);
END_PROGRAM`,
  namedOutput: `FUNCTION fa : INT
VAR_INPUT a : INT; END_VAR
VAR_OUTPUT o : INT; END_VAR
fa := 1;
END_FUNCTION
PROGRAM Main
VAR i, o : INT; y : INT; END_VAR
y := fa(o := 5, i);
END_PROGRAM`,
  positionalOutputFirst: `FUNCTION fa : INT
VAR_OUTPUT o : INT; END_VAR
VAR_INPUT v : INT; END_VAR
fa := 1;
END_FUNCTION
PROGRAM Main
VAR o, v, y : INT; END_VAR
y := fa(o, v);
END_PROGRAM`,
  stdBattery: `PROGRAM Main
VAR a, b, c : INT; r : INT; x : BOOL; s : STRING; arr : ARRAY[1..3] OF INT; k : INT; END_VAR
r := ADD(a, b); r := MUL(a, b); r := SEL(x, a, b); r := MAX(a, b);
r := LIMIT(a, b, c); r := SHL(a, 2); r := ROL(a, 2);
r := LEN(s); s := LEFT(s, 2); s := MID(s, 1, 2); s := INSERT(s, s, 1);
x := EQ(a, b); x := GT(a, b); r := MOVE(a); k := SIZEOF(a);
r := INT_TO_REAL(a) > 0.0 ? r : r;
END_PROGRAM`,
  methodMixed: `FUNCTION_BLOCK FB1
VAR_INPUT a : INT; b : BOOL; END_VAR
METHOD M : INT
VAR_INPUT p : INT; q : BOOL; END_VAR
M := 1;
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main
VAR f : FB1; s : STRING; r : INT; END_VAR
r := f.M(q := TRUE, s);
END_PROGRAM`,
  interfaceMixed: `INTERFACE I1
METHOD M : INT
VAR_INPUT p : INT; q : BOOL; END_VAR
END_METHOD
END_INTERFACE
FUNCTION_BLOCK FB1 IMPLEMENTS I1
METHOD M : INT
VAR_INPUT p : INT; q : BOOL; END_VAR
M := 1;
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main
VAR it : I1; f : FB1; s : STRING; r : INT; END_VAR
it := f;
r := it.M(q := TRUE, s);
END_PROGRAM`,
};

describe("compare branch vs development", () => {
  for (const [name, src] of Object.entries(PROGS)) {
    it(name, () => { show(name, compile(src)); });
  }
  it("libOutFirst", () => {
    const l = compileStlib([{ source: `FUNCTION LO : INT
VAR_OUTPUT o : INT; END_VAR
VAR_INPUT v : ANY; END_VAR
LO := 1;
END_FUNCTION`, fileName: "lo.st" }], { name: "lo-lib", version: "1.0.0", namespace: "lo_lib" });
    show("libOutFirst", compile(`PROGRAM Main
VAR y : INT; x : INT; END_VAR
y := LO(y, x);
END_PROGRAM`, { libraries: [l.archive] }));
    show("libOutFirstNamed", compile(`PROGRAM Main
VAR y : INT; x : INT; END_VAR
y := LO(o => y, x);
END_PROGRAM`, { libraries: [l.archive] }));
  });
  it("libOutFirstPlain", () => {
    const l = compileStlib([{ source: `FUNCTION LP : INT
VAR_OUTPUT o : INT; END_VAR
VAR_INPUT v : INT; END_VAR
LP := 1;
END_FUNCTION`, fileName: "lp.st" }], { name: "lp-lib", version: "1.0.0", namespace: "lp_lib" });
    show("lpPure", compile(`PROGRAM Main
VAR y : INT; x : INT; VAR_OUTPUTEND : INT; END_VAR
y := LP(y, x);
END_PROGRAM`, { libraries: [l.archive] }));
    show("lpMixed", compile(`PROGRAM Main
VAR y : INT; x : INT; END_VAR
y := LP(v := 1, y);
END_PROGRAM`, { libraries: [l.archive] }));
  });
});
