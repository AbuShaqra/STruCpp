// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * S20 items 29–31. 29: a FUNCTION's or METHOD's VAR_OUTPUT REFERENCE TO warns
 * at its declaration (an error under --strict), and capturing it with `=>`
 * (it failed g++) is refused; an FB's is left as it was. 30: an output of a REF_TO alias type is captured as the
 * REF_TO it names, and a REF_TO alias and the REF_TO it names assign both
 * ways. 31: a library block METHOD's outputs are checked as an in-unit one's.
 */
import { describe, it, expect } from "vitest";
import { compile, compileStlib } from "../../src/index.js";
import { loadStlibArchive } from "../../src/library/library-loader.js";
import type { StlibArchive } from "../../src/library/library-manifest.js";

const REFERENCE_OUTPUTS = `FUNCTION_BLOCK FBR
VAR_IN_OUT x : DINT; END_VAR
VAR_OUTPUT o : REFERENCE TO DINT; END_VAR
o REF= x;
END_FUNCTION_BLOCK
FUNCTION FR : INT
VAR_IN_OUT x : DINT; END_VAR
VAR_OUTPUT o : REFERENCE TO DINT; END_VAR
o REF= x;
FR := 1;
END_FUNCTION
FUNCTION_BLOCK H
METHOD MR : INT
VAR_IN_OUT x : DINT; END_VAR
VAR_OUTPUT o : REFERENCE TO DINT; END_VAR
o REF= x;
MR := 1;
END_METHOD
END_FUNCTION_BLOCK
`;

const declarationText = (pou: string): string =>
  `VAR_OUTPUT 'o' of '${pou}' is a REFERENCE TO, which an output cannot be; declare it REF_TO or POINTER TO`;

const captureText = (name: string): string =>
  `Cannot capture '${name}' from a REFERENCE TO output: a function or method's REFERENCE TO output cannot be captured with =>; declare it REF_TO or POINTER TO`;

function run(
  source: string,
  options: { strict?: boolean; libraries?: StlibArchive[] } = {},
): { errors: string[]; warnings: string[] } {
  const r = compile(source, options);
  return {
    errors: r.errors.map((e) => e.message),
    warnings: r.warnings.map((e) => e.message),
  };
}

describe("S20-29: REFERENCE TO outputs", () => {
  const program = (body: string): string => `${REFERENCE_OUTPUTS}PROGRAM MAIN
VAR a : DINT := 5; d : DINT; r : REFERENCE TO DINT; f : FBR; h : H; n : INT; END_VAR
${body}
END_PROGRAM`;

  it("warns at a function's or method's declaration and accepts calls that capture nothing", () => {
    const r = run(program("n := FR(x := a); n := h.MR(x := a); f(x := a);"));
    expect(r.errors).toEqual([]);
    // An FB's builds and is read as a member: no warning
    expect(r.warnings).toEqual([
      declarationText("FR"),
      declarationText("H.MR"),
    ]);
  });

  it("makes the declaration an error under --strict", () => {
    const r = run(program("f(x := a);"), { strict: true });
    expect(r.errors).toEqual([declarationText("FR"), declarationText("H.MR")]);
  });

  it("refuses capturing a function's or method's into a reference or a value", () => {
    expect(
      run(
        program(
          "n := FR(x := a, o => r); n := h.MR(x := a, o => d); n := FR(a, d);",
        ),
      ).errors,
    ).toEqual([captureText("r"), captureText("d"), captureText("d")]);
  });

  it("keeps an FB's capture, which copies the value", () => {
    expect(run(program("f(x := a, o => d);")).errors).toEqual([]);
  });
});

const ALIASES = `FUNCTION_BLOCK FBase
VAR_OUTPUT v : DINT; END_VAR
END_FUNCTION_BLOCK
FUNCTION_BLOCK FDer EXTENDS FBase
END_FUNCTION_BLOCK
TYPE RI : REF_TO DINT; END_TYPE
TYPE RFD : REF_TO FDer; END_TYPE
TYPE RFB : REF_TO FBase; END_TYPE
FUNCTION F : INT
VAR_INPUT p : RI; END_VAR
VAR_OUTPUT o : RI; END_VAR
o := p;
F := 1;
END_FUNCTION
FUNCTION FD : INT
VAR_INPUT p : RFD; END_VAR
VAR_OUTPUT o : RFD; END_VAR
o := p;
FD := 1;
END_FUNCTION
FUNCTION_BLOCK FBO
VAR_INPUT p : RFD; END_VAR
VAR_OUTPUT o : RFD; END_VAR
o := p;
END_FUNCTION_BLOCK
`;

describe("S20-30: REF_TO alias outputs and stores", () => {
  const errors = (body: string): string[] =>
    run(`${ALIASES}PROGRAM MAIN
VAR a : DINT; d : FDer; ri : RI; rx : REF_TO DINT; rl : REF_TO LINT; lw : LWORD; i : DINT;
  rfd : RFD; rd : REF_TO FDer; rb : REF_TO FBase; rfb : RFB; u : FBO; n : INT; END_VAR
${body}
END_PROGRAM`).errors;

  it("captures an alias output into the alias or the REF_TO it names", () => {
    expect(
      errors(`n := F(p := REF(a), o => ri);
n := F(p := REF(a), o => rx);
n := FD(p := REF(d), o => rd);
u(p := REF(d), o => rfd);
u(p := REF(d), o => rb);
u(p := REF(d), o => rfb);`),
    ).toEqual([]);
  });

  it("refuses an alias output into another target or a base's REF_TO from a function", () => {
    expect(
      errors(`n := F(p := REF(a), o => rl);
n := FD(p := REF(d), o => rb);
n := F(p := REF(a), o => lw);
u(p := REF(d), o => i);`),
    ).toEqual([
      "Cannot assign REF_TO DINT to REF_TO LINT: a function or method's REF_TO output can only be captured into a REF_TO of its declared type",
      "Cannot assign REF_TO FDer to REF_TO FBase: a function or method's REF_TO output can only be captured into a REF_TO of its declared type",
      "Cannot assign RI to 'lw': a function or method's output of the REF_TO type RI can only be captured into a REF_TO of its target",
      "Cannot assign RFD to 'i': a function block's output of the REF_TO type RFD can only be captured into a REF_TO of its target",
    ]);
  });

  it("assigns an FB REF_TO alias and the REF_TO it names both ways", () => {
    expect(
      errors(
        `rfd := REF(d); rd := rfd; rfd := rd; rb := rfd; rfb := rd; rfb := rfd;`,
      ),
    ).toEqual([]);
  });

  it("still refuses a base's REF_TO into a derived alias", () => {
    expect(errors("rfd := rb;")).toEqual([
      "Cannot assign REF_TO FBase to REF_TO FDer: a REF_TO can only hold a reference to its declared type",
    ]);
  });
});

describe("S20-31: library METHOD outputs", () => {
  const lib = (): StlibArchive => {
    const built = compileStlib(
      [
        {
          source: `FUNCTION_BLOCK LBase
VAR_OUTPUT v : DINT; END_VAR
END_FUNCTION_BLOCK
FUNCTION_BLOCK LDer EXTENDS LBase
END_FUNCTION_BLOCK
FUNCTION_BLOCK LImpl
METHOD M : INT
VAR_INPUT p : REF_TO LDer; END_VAR
VAR_OUTPUT o : REF_TO LDer; END_VAR
o := p;
M := 1;
END_METHOD
METHOD MP : INT
VAR_INPUT p : POINTER TO DINT; END_VAR
VAR_OUTPUT o : POINTER TO DINT; END_VAR
o := p;
MP := 1;
END_METHOD
METHOD MR : INT
VAR_IN_OUT x : DINT; END_VAR
VAR_OUTPUT o : REFERENCE TO DINT; END_VAR
o REF= x;
MR := 1;
END_METHOD
END_FUNCTION_BLOCK
`,
          fileName: "lib.st",
        },
      ],
      { name: "reflib", version: "1.0.0", namespace: "reflib" },
    );
    expect(built.errors).toEqual([]);
    return loadStlibArchive(JSON.parse(JSON.stringify(built.archive)));
  };
  const errors = (body: string): string[] =>
    run(
      `TYPE SH : STRUCT f : LImpl; END_STRUCT END_TYPE
PROGRAM MAIN
VAR a : LDer; f : LImpl; fa : ARRAY[1..2] OF LImpl; s : SH; rb : REF_TO LBase; rd : REF_TO LDer;
  pd : POINTER TO DINT; pl : POINTER TO LINT; rx : REF_TO DINT; x : DINT; n : INT; END_VAR
${body}
END_PROGRAM`,
      { libraries: [lib()] },
    ).errors;

  it("accepts captures of the declared type", () => {
    expect(
      errors(`n := f.M(p := REF(a), o => rd);
n := f.MP(p := ADR(x), o => pd);
n := fa[1].M(p := REF(a), o => rd);
n := s.f.MP(p := ADR(x), o => pd);`),
    ).toEqual([]);
  });

  it("refuses mismatched REF_TO, POINTER TO and REFERENCE TO captures", () => {
    expect(
      errors(`n := f.M(p := REF(a), o => rb);
n := f.MP(p := ADR(x), o => pl);
n := f.MP(p := ADR(x), o => rx);
n := fa[1].M(p := REF(a), o => rb);
n := s.f.MP(p := ADR(x), o => pl);
n := f.MR(x := x, o => rx);`),
    ).toEqual([
      "Cannot assign REF_TO LDER to REF_TO LBASE: a function or method's REF_TO output can only be captured into a REF_TO of its declared type",
      "Cannot assign POINTER TO DINT to POINTER TO LINT: a function or method's POINTER TO output can only be captured into a POINTER TO of its declared type",
      "Cannot assign POINTER TO DINT to REF_TO DINT: a function or method's POINTER TO output can only be captured into a POINTER TO of its declared type",
      "Cannot assign REF_TO LDER to REF_TO LBASE: a function or method's REF_TO output can only be captured into a REF_TO of its declared type",
      "Cannot assign POINTER TO DINT to POINTER TO LINT: a function or method's POINTER TO output can only be captured into a POINTER TO of its declared type",
      captureText("rx"),
    ]);
  });
});

describe("S20-31: a library METHOD's value outputs get an in-unit METHOD's diagnostics", () => {
  const VALUES = `FUNCTION_BLOCK LVal
METHOD MU : INT
VAR_OUTPUT o : USINT; w : DINT; s : STRING; t : LTIME; END_VAR
o := 7; w := 70000; s := 'ab'; t := LT#5MS;
MU := 1;
END_METHOD
END_FUNCTION_BLOCK
`;
  const built = compileStlib([{ source: VALUES, fileName: "val.st" }], {
    name: "vallib",
    version: "1.0.0",
    namespace: "vallib",
  });
  const library = loadStlibArchive(JSON.parse(JSON.stringify(built.archive)));
  const main = (capture: string): string => `PROGRAM MAIN
VAR g : LVal; i : INT; tt : TIME; n : INT; END_VAR
n := g.MU(${capture});
END_PROGRAM`;
  const diagnostics = (
    capture: string,
    strict: boolean,
    fromLibrary: boolean,
  ): { errors: string[]; warnings: string[] } =>
    fromLibrary
      ? run(main(capture), { strict, libraries: [library] })
      : run(VALUES + main(capture), { strict });

  it.each([
    ["widening USINT into INT", "o => i"],
    ["narrowing DINT into INT", "w => i"],
    ["LTIME into TIME", "t => tt"],
    ["refused STRING into INT", "s => i"],
  ])("%s", (_label, capture) => {
    expect(built.errors).toEqual([]);
    for (const strict of [false, true]) {
      expect(diagnostics(capture, strict, true)).toEqual(
        diagnostics(capture, strict, false),
      );
    }
    // The pairs differ as the in-unit rules say
    if (capture === "o => i") {
      expect(diagnostics(capture, true, true).errors).toEqual([]);
    }
    if (capture === "w => i") {
      expect(diagnostics(capture, false, true).warnings).toEqual([
        "Implicit narrowing conversion from DINT to INT",
      ]);
    }
    if (capture === "t => tt") {
      expect(diagnostics(capture, true, true).errors).toEqual([
        "Cannot assign LTIME to TIME without a conversion; use LTIME_TO_TIME",
      ]);
    }
    if (capture === "s => i") {
      expect(diagnostics(capture, false, true).errors).toEqual([
        "Cannot assign STRING to INT",
      ]);
    }
  });
});
