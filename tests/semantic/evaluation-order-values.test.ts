// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * Evaluation order and values (S16 batch F), at the compiler level:
 * - only an argument list or operator where a call's write meets another
 *   part of the statement is emitted in order; side-effect-free lists keep
 *   their C++;
 * - MEMCPY into a value holding a FUNCTION_BLOCK warns (error under
 *   --strict / iec-3) through aliases, REF_TO, arrays and STRUCTs;
 * - ADR of an interface variable inside a STRUCT or array initializer is
 *   refused, as in a body;
 * - a nested list over a library ARRAY type is accepted;
 * - TIME bound to an LTIME in-out keeps its copy warning and builds.
 */
import { describe, it, expect } from "vitest";
import { compile } from "../../src/index.js";
import { compileStlib } from "../../src/library/library-compiler.js";
import { loadStlibArchive } from "../../src/library/library-loader.js";

const build = (src: string, options: Record<string, unknown> = {}) =>
  compile(src, { headerFileName: "g.hpp", ...options });
const errorsOf = (src: string, options: Record<string, unknown> = {}) =>
  build(src, options).errors.map((e) => e.message);
const warningsOf = (src: string, options: Record<string, unknown> = {}) =>
  build(src, options).warnings.map((e) => e.message);

const FUNCS = `FUNCTION BUMPS : INT VAR_IN_OUT q : STRING; END_VAR q := CONCAT(q, 'x'); BUMPS := 1; END_FUNCTION
FUNCTION ADD2 : INT VAR_INPUT x, y : INT; END_VAR ADD2 := x * 10 + y; END_FUNCTION
FUNCTION PURE : INT VAR_INPUT x : INT; END_VAR VAR t : INT; p : POINTER TO INT; END_VAR p := ADR(t); p^ := x; PURE := t; END_FUNCTION
VAR_GLOBAL g : INT; END_VAR
FUNCTION SETG : INT VAR_EXTERNAL g : INT; END_VAR g := 1; SETG := 1; END_FUNCTION
`;

describe("ST order of call arguments in the generated C++", () => {
  const body = (stmt: string): string =>
    build(`${FUNCS}PROGRAM Main
VAR_EXTERNAL g : INT; END_VAR
VAR t : STRING; a, b, v : INT; END_VAR
${stmt}
END_PROGRAM
`).cppCode;

  it("snapshots an argument a later argument's in-out or global write can reach", () => {
    expect(body("v := ADD2(LEN(t), BUMPS(q := t));")).toContain("__sqa");
    expect(body("v := ADD2(g, SETG());")).toContain("__sqa");
  });

  it("keeps the C++ of argument lists without such a write", () => {
    for (const stmt of [
      "v := ADD2(LEN(t), LEN(t));",
      "v := ADD2(a, PURE(b));",
      "v := ADD2(a, BUMPS(q := t));",
      "v := ADD2(PURE(a), PURE(a)) + g;",
    ]) {
      const cpp = body(stmt);
      expect(cpp, stmt).not.toContain("__sqa");
      expect(cpp, stmt).not.toContain("iec_snapshot");
    }
  });
});

describe("MEMCPY into a value holding a FUNCTION_BLOCK", () => {
  const src = (
    stmts: string,
  ): string => `FUNCTION_BLOCK FX VAR_INPUT k : INT; END_VAR END_FUNCTION_BLOCK
TYPE PFX : POINTER TO FX; END_TYPE
TYPE AFX : FX; END_TYPE
TYPE SH : STRUCT f : FX; END_STRUCT; END_TYPE
TYPE SH2 : STRUCT s : SH; END_STRUCT; END_TYPE
PROGRAM Main
VAR fa : FX; pa : PFX; rx : REF_TO FX; fz : AFX; sh, sh1 : SH; sh2 : SH2; ash : ARRAY[0..1] OF SH;
  afx : ARRAY[0..1] OF FX; buf : ARRAY[0..63] OF BYTE; u : ULINT; END_VAR
${stmts}
END_PROGRAM
`;
  const fb =
    "MEMCPY into an instance of FUNCTION_BLOCK 'FX' overwrites its hidden dispatch data as if it were its members and breaks the instance; copy its members instead";
  const struct = (name: string): string =>
    `MEMCPY into STRUCT '${name}', which holds an instance of FUNCTION_BLOCK 'FX', overwrites the instance's hidden dispatch data as if it were its members and breaks it; copy the members instead`;
  const bad = [
    "u := MEMCPY(pa, ADR(buf), 4);",
    "u := MEMCPY(rx, ADR(buf), 4);",
    "u := MEMCPY(ADR(fz), ADR(buf), 4);",
    "u := MEMCPY(ADR(afx), ADR(buf), 4);",
    "u := MEMCPY(ADR(sh), ADR(buf), 4);",
    "u := MEMCPY(ADR(sh2), ADR(buf), 4);",
    "u := MEMCPY(ADR(ash), ADR(buf), 4);",
  ].join("\n");
  const expected = [fb, fb, fb, fb, struct("SH"), struct("SH2"), struct("SH")];

  it("warns by default, refuses under --strict and iec-3", () => {
    expect(errorsOf(src(bad)).filter((e) => e.startsWith("MEMCPY"))).toEqual(
      [],
    );
    expect(warningsOf(src(bad)).filter((w) => w.startsWith("MEMCPY"))).toEqual(
      expected,
    );
    expect(
      errorsOf(src(bad), { strict: true }).filter((e) =>
        e.startsWith("MEMCPY"),
      ),
    ).toEqual(expected);
  });

  it("keeps a copy between values of the same shape and reading one's bytes", () => {
    const ok =
      "u := MEMCPY(ADR(sh), ADR(sh1), SIZEOF(sh));\nu := MEMCPY(ADR(afx), ADR(fa), SIZEOF(fa));\nu := MEMCPY(ADR(buf), ADR(sh), 4);";
    for (const options of [{}, { strict: true }]) {
      expect(
        [...errorsOf(src(ok), options), ...warningsOf(src(ok), options)].filter(
          (m) => m.startsWith("MEMCPY"),
        ),
      ).toEqual([]);
    }
  });
});

describe("ADR of an interface variable inside an initializer", () => {
  const message =
    "ADR of a variable of interface I gives the address of the variable, but a POINTER TO an interface points at the implementing instance: take ADR of the FUNCTION_BLOCK instance, or use the interface variable itself";
  const src = `INTERFACE I METHOD M : INT END_METHOD END_INTERFACE
TYPE SP : STRUCT p : POINTER TO I; n : INT; pb : POINTER TO BYTE; END_STRUCT; END_TYPE
TYPE SN : STRUCT s : SP; END_STRUCT; END_TYPE
VAR_GLOBAL ggi : I; gs : SP := (p := ADR(ggi)); END_VAR
PROGRAM Main
VAR gi : I; s : SP := (p := ADR(gi), n := 1); sn : SN := (s := (p := ADR(gi)));
  sa : ARRAY[0..1] OF SP := [(p := ADR(gi)), (n := 2)]; ap : ARRAY[0..1] OF POINTER TO I := [ADR(gi), 0];
  ok : SP := (pb := ADR(gi), n := 3); END_VAR
s.n := ok.n;
END_PROGRAM
`;
  it("is refused in a STRUCT field, nested, in an array element and in a global", () => {
    expect(errorsOf(src)).toEqual(Array(5).fill(message));
  });
});

describe("a nested list over a library ARRAY type", () => {
  it("is accepted as for an ARRAY type of this compile", () => {
    const lib = compileStlib(
      [
        {
          source:
            "TYPE R : INT(3..9); END_TYPE\nTYPE ARR : ARRAY[0..2] OF R; END_TYPE\n",
          fileName: "lx.st",
        },
      ],
      { name: "LX", version: "1.0.0", namespace: "LX", globalConstants: {} },
    );
    expect(lib.errors).toEqual([]);
    const archive = loadStlibArchive(JSON.parse(JSON.stringify(lib.archive)));
    const src = `PROGRAM Main
VAR ap : ARRAY[0..1] OF ARR := [[4, 5, 6]]; v : INT; END_VAR
v := ap[0][1];
END_PROGRAM
`;
    for (const options of [{}, { strict: true }, { dialect: "iec-3" }]) {
      expect(errorsOf(src, { ...options, libraries: [archive] })).toEqual([]);
    }
  });
});

describe("TIME bound to an LTIME in-out", () => {
  it("keeps its copy warning and narrows on the copy-back", () => {
    const r =
      build(`FUNCTION FTm : INT VAR_IN_OUT x : LTIME; END_VAR x := x + LT#1s; FTm := 2; END_FUNCTION
PROGRAM Main
VAR tv : TIME; i : INT; END_VAR
i := FTm(x := tv);
END_PROGRAM
`);
    expect(r.errors).toEqual([]);
    expect(r.warnings.map((w) => w.message)).toEqual([
      "VAR_IN_OUT 'x' of type LTIME is bound to a variable of type TIME; it is passed by copy-in / copy-out, not by reference",
    ]);
    expect(r.cppCode).toMatch(
      /TV = LTIME_TO_TIME_VALUE\(static_cast<int64_t>\(__gio_\d+\)\);/,
    );
  });
});
