// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * S20 item 66: a VAR_IN_OUT POINTER TO T or REF_TO T given a value, not an
 * address, was passed by copy-in / copy-out (a warning), so the pointer got
 * the target's value. Refused: a REFERENCE TO, a variable of T or of another
 * known type that is no address-width integer, and a pointer to another
 * type that is not derived from T. Still accepted: a pointer of T, a REF_TO
 * into a POINTER TO, a pointer to a derived FB, an address-width integer.
 */
import { describe, it, expect } from "vitest";
import { compile, compileStlib } from "../../src/index.js";
import { loadStlibArchive } from "../../src/library/library-loader.js";

const CALLEES = `TYPE ST : STRUCT p : POINTER TO DINT; d : DINT; END_STRUCT END_TYPE
FUNCTION_BLOCK FBX
END_FUNCTION_BLOCK
FUNCTION_BLOCK FBD EXTENDS FBX
END_FUNCTION_BLOCK
FUNCTION_BLOCK FB
VAR_IN_OUT io : POINTER TO DINT; END_VAR
io^ := io^ + 1;
END_FUNCTION_BLOCK
FUNCTION_BLOCK FR
VAR_IN_OUT io : REF_TO DINT; END_VAR
io^ := io^ + 1;
END_FUNCTION_BLOCK
FUNCTION_BLOCK PQ
VAR_IN_OUT io : POINTER TO FBX; END_VAR
END_FUNCTION_BLOCK
FUNCTION_BLOCK H
METHOD M : DINT
VAR_IN_OUT mv : POINTER TO DINT; END_VAR
M := mv^;
END_METHOD
END_FUNCTION_BLOCK
FUNCTION Fn : DINT
VAR_IN_OUT v : POINTER TO DINT; END_VAR
Fn := v^;
END_FUNCTION
`;

const VARS = `f : FB; fr : FR; pq : PQ; h : H; x : DINT; n : DINT; s : ST;
  lr : REFERENCE TO DINT; pd : POINTER TO DINT; rd : REF_TO DINT;
  pi : POINTER TO INT; pb : POINTER TO BYTE; dw : DWORD; lw : LWORD;
  px : POINTER TO FBX; pdx : POINTER TO FBD; fx : FBX;`;

const program = (body: string): string =>
  `${CALLEES}PROGRAM MAIN
VAR ${VARS} END_VAR
lr REF= x;
${body}
END_PROGRAM`;

const errors = (body: string): string[] =>
  compile(program(body)).errors.map((e) => e.message);

const refused = (param: string, type: string, arg: string, what: string) =>
  `VAR_IN_OUT '${param}' of type ${type} cannot be bound to '${arg}', ${what}: pass a ${type} variable, set with ${type.startsWith("REF_TO") ? "REF" : "ADR"}(...)`;

describe("S20 item 66: a value given to a VAR_IN_OUT POINTER TO or REF_TO", () => {
  it("refuses a REFERENCE TO T for an FB, a function and a method, named or positional", () => {
    const what = "a REFERENCE TO DINT";
    expect(errors("f(io := lr);")).toEqual([
      refused("io", "POINTER TO DINT", "lr", what),
    ]);
    expect(errors("n := Fn(v := lr);")).toEqual([
      refused("v", "POINTER TO DINT", "lr", what),
    ]);
    expect(errors("n := Fn(lr);")).toEqual([
      refused("v", "POINTER TO DINT", "lr", what),
    ]);
    expect(errors("n := h.M(mv := lr);")).toEqual([
      refused("mv", "POINTER TO DINT", "lr", what),
    ]);
    expect(errors("n := h.M(lr);")).toEqual([
      refused("mv", "POINTER TO DINT", "lr", what),
    ]);
  });

  it("refuses a variable of T, of another type and a member, for POINTER TO and REF_TO", () => {
    expect(errors("f(io := x);")).toEqual([
      refused("io", "POINTER TO DINT", "x", "of type DINT"),
    ]);
    expect(errors("f(io := s.d);")).toEqual([
      refused("io", "POINTER TO DINT", "s.d", "of type DINT"),
    ]);
    expect(errors("f(io := dw);")).toEqual([
      refused("io", "POINTER TO DINT", "dw", "of type DWORD"),
    ]);
    expect(errors("fr(io := x);")).toEqual([
      refused("io", "REF_TO DINT", "x", "of type DINT"),
    ]);
    expect(errors("pq(io := fx);")).toEqual([
      refused("io", "POINTER TO FBX", "fx", "of type FBX"),
    ]);
  });

  it("refuses a pointer to another type", () => {
    expect(errors("f(io := pi);")).toEqual([
      refused("io", "POINTER TO DINT", "pi", "a POINTER TO INT"),
    ]);
    expect(errors("n := Fn(pb);")).toEqual([
      refused("v", "POINTER TO DINT", "pb", "a POINTER TO BYTE"),
    ]);
    expect(errors("f(io := px);")).toEqual([
      refused("io", "POINTER TO DINT", "px", "a POINTER TO FBX"),
    ]);
  });

  it("leaves a REF_TO in-out given a reference or pointer to the REF_TO check", () => {
    expect(errors("fr(io := lr);")).toEqual([
      "Cannot assign REFERENCE TO DINT to REF_TO DINT: a REF_TO can only be given REF(...), ADR(...) or a REF_TO of its declared type",
    ]);
  });

  it("accepts a pointer of T, a REF_TO and an address-width integer", () => {
    const r = compile(
      program(
        "pd := ADR(x); rd := REF(x); s.p := pd; f(io := pd); f(io := s.p); fr(io := rd); " +
          "n := Fn(pd); n := h.M(mv := pd); pq(io := px); f(io := rd); f(io := lw);",
      ),
    );
    expect(r.errors).toEqual([]);
    expect(r.cppCode).toContain("F.IO.bind(PD);");
    expect(r.cppCode).toContain("F.IO.bind(S.P);");
    expect(r.cppCode).toContain("N = FN(PD);");
    expect(r.cppCode).toContain("N = H_.M(PD);");
    // An address held in another C++ type: copy-in / copy-out
    expect(r.warnings.map((w) => w.message)).toEqual([
      "VAR_IN_OUT 'io' of type POINTER TO DINT is bound to a variable of type REF_TO DINT; it is passed by copy-in / copy-out, not by reference",
      "VAR_IN_OUT 'io' of type POINTER TO DINT is bound to a variable of type LWORD; it is passed by copy-in / copy-out, not by reference",
    ]);
  });

  it("refuses a derived FB's pointer", () => {
    expect(
      compile(program("pq(io := pdx);")).errors.map((e) => e.message),
    ).toEqual([
      "VAR_IN_OUT 'io' of type POINTER TO FBX cannot be bound to 'pdx', a POINTER TO FBD: pass a POINTER TO FBX variable, set with ADR(...)",
    ]);
  });

  it("checks a library FB's, METHOD's and FUNCTION's POINTER TO in-out", () => {
    const built = compileStlib(
      [
        {
          source: `FUNCTION_BLOCK LFB
METHOD LM : DINT
VAR_IN_OUT mv : POINTER TO DINT; END_VAR
LM := mv^;
END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK LB
VAR_IN_OUT io : POINTER TO DINT; END_VAR
io^ := io^ + 1;
END_FUNCTION_BLOCK
FUNCTION LFn : DINT
VAR_IN_OUT v : POINTER TO DINT; END_VAR
LFn := v^;
END_FUNCTION`,
          fileName: "l.st",
        },
      ],
      { name: "l66", version: "1.0.0", namespace: "l66" },
    );
    expect(built.errors).toEqual([]);
    const lib = loadStlibArchive(JSON.parse(JSON.stringify(built.archive)));
    const source = (body: string): string => `PROGRAM MAIN
VAR f : LFB; lb : LB; x : DINT; lr : REFERENCE TO DINT; pd : POINTER TO DINT; n : DINT; END_VAR
lr REF= x; pd := ADR(x);
${body}
END_PROGRAM`;
    const ok = compile(
      source("n := f.LM(mv := pd); n := LFn(pd); lb(io := pd);"),
      {
        libraries: [lib],
      },
    );
    expect(ok.errors).toEqual([]);
    expect(ok.warnings).toEqual([]);
    const bad = (body: string): string[] =>
      compile(source(body), { libraries: [lib] }).errors.map((e) => e.message);
    expect(bad("n := f.LM(mv := lr);")).toEqual([
      refused("mv", "POINTER TO DINT", "lr", "a REFERENCE TO DINT"),
    ]);
    expect(bad("n := f.LM(x);")).toEqual([
      refused("mv", "POINTER TO DINT", "x", "of type DINT"),
    ]);
    expect(bad("lb(io := x);")).toEqual([
      refused("io", "POINTER TO DINT", "x", "of type DINT"),
    ]);
    expect(bad("n := LFn(v := lr);")).toEqual([
      refused("v", "POINTER TO DINT", "lr", "a REFERENCE TO DINT"),
    ]);
  });
});
