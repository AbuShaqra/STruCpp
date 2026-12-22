// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy

/**
 * Empty named output assignment (`Q :=`, `Q := ,`) is an omitted/unconnected
 * output argument in TwinCAT calls; non-empty `Q := 5` still needs `=>`, and
 * omitted inputs keep their defaults and required-input checks.
 */
import { describe, it, expect } from "vitest";
import { compile, compileStlib } from "../../src/index.js";

const errorsOf = (
  source: string,
  options: Parameters<typeof compile>[1] = {},
): string[] =>
  compile(source, { headerFileName: "generated.hpp", ...options }).errors.map(
    (e) => e.message,
  );

const BASE = `INTERFACE I
METHOD M : INT
VAR_INPUT x : INT := 5; END_VAR
VAR_OUTPUT Q : INT; END_VAR
END_METHOD
END_INTERFACE
FUNCTION Fn : INT
VAR_INPUT x : INT := 5; y : INT := 6; END_VAR
VAR_OUTPUT Q : INT; R : INT; END_VAR
Q := x + 1; R := y + 2;
Fn := Q * 10 + R;
END_FUNCTION
FUNCTION_BLOCK Obj IMPLEMENTS I
VAR_INPUT x : INT := 5; y : INT := 6; END_VAR
VAR_OUTPUT Q : INT; R : INT; END_VAR
METHOD M : INT
VAR_INPUT x : INT := 5; END_VAR
VAR_OUTPUT Q : INT; END_VAR
Q := x + 1;
M := Q;
END_METHOD
Q := x + 1; R := y + 2;
END_FUNCTION_BLOCK
PROGRAM Prog
VAR_INPUT x : INT := 5; END_VAR
VAR_OUTPUT Q : INT; R : INT; END_VAR
Q := x + 1; R := x + 2;
END_PROGRAM
`;

describe("omitted output assignment", () => {
  it("accepts Q := and Q := , on function, FB, method and interface calls", () => {
    expect(
      errorsOf(`${BASE}
PROGRAM Main
VAR a, rr : INT; o : Obj; itf : I; END_VAR
a := Fn(x := 1, y := 2, Q := );
a := Fn(x := 1, y := 2, Q := ,);
a := Fn(Q := , x := 3, y := 4, R => rr);
o(x := 1, y := 2, Q := );
o(x := 1, y := 2, Q := , R => rr);
a := o.M(x := 1, Q := );
itf := o;
a := itf.M(x := 1, Q := ,);
END_PROGRAM`),
    ).toEqual([]);
  });

  it("accepts an omitted output on a PROGRAM call with program_methods", () => {
    expect(
      errorsOf(
        `${BASE}
PROGRAM Main
VAR rr : INT; END_VAR
Prog(Q := );
Prog(Q := , R => rr, x := 2);
END_PROGRAM`,
        { features: ["+program_methods"] },
      ),
    ).toEqual([]);
  });

  it("accepts an omitted output on a library FUNCTION call", () => {
    const built = compileStlib(
      [
        {
          fileName: "L.st",
          source: `FUNCTION LF : INT
VAR_INPUT x : INT := 1; END_VAR
VAR_OUTPUT Q : INT; R : INT; END_VAR
Q := x + 1; R := x + 2;
LF := Q * 10 + R;
END_FUNCTION`,
        },
      ],
      { name: "L", version: "1.0.0", namespace: "l" },
    );
    expect(built.errors).toEqual([]);
    expect(
      errorsOf(
        `PROGRAM Main
VAR a, rr : INT; END_VAR
a := LF(x := 2, Q := , R => rr);
END_PROGRAM`,
        { libraries: [built.archive!] },
      ),
    ).toEqual([]);
  });

  it("still refuses a value assigned with := to an output", () => {
    expect(
      errorsOf(`${BASE}
PROGRAM Main
VAR a : INT; o : Obj; itf : I; END_VAR
a := Fn(x := 1, Q := 5);
o(x := 1, Q := 5);
a := o.M(x := 1, Q := 5);
itf := o;
a := itf.M(x := 1, Q := 5);
END_PROGRAM`),
    ).toEqual([
      "'Q' is a VAR_OUTPUT: capture it with '=>'",
      "'Q' is a VAR_OUTPUT: capture it with '=>'",
      "'Q' is a VAR_OUTPUT: capture it with '=>'",
      "'Q' is a VAR_OUTPUT: capture it with '=>'",
    ]);
    expect(
      errorsOf(
        `${BASE}
PROGRAM Main
Prog(Q := 5);
END_PROGRAM`,
        { features: ["+program_methods"] },
      ),
    ).toEqual(["'Q' is a VAR_OUTPUT of PROGRAM 'Prog': capture it with '=>'"]);
  });

  it("keeps omitted input defaults and required-input checks", () => {
    expect(
      errorsOf(`${BASE}
PROGRAM Main
VAR a : INT; END_VAR
a := Fn(x := , y := 2);
END_PROGRAM`),
    ).toEqual([]);
    expect(
      errorsOf(`FUNCTION Req : INT
VAR_INPUT a : INT; END_VAR
Req := a;
END_FUNCTION
PROGRAM Main
VAR x : INT; END_VAR
x := Req(a := );
END_PROGRAM`),
    ).toEqual(["'Req' is missing required input: A"]);
  });
});
