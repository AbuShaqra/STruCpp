// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * S22 item 5: TwinCAT/CODESYS MEMSET, MEMMOVE and MEMCMP built-ins.
 */
import { describe, it, expect } from "vitest";
import { compile } from "../../src/index.js";

const SOURCE = `TYPE Buf : STRUCT a : INT; b : INT; END_STRUCT END_TYPE
PROGRAM Main
VAR
  buf : ARRAY[0..7] OF BYTE;
  s : Buf;
  dst : ARRAY[0..3] OF BYTE;
  src : ARRAY[0..3] OF BYTE;
  n : UDINT;
  c : DINT;
  ok : BOOL;
  p : POINTER TO BYTE;
END_VAR
n := MEMSET(ADR(buf), 16#AA, SIZEOF(buf));
MEMSET(destAddr := ADR(s), fillByte := 0, n := SIZEOF(s));
n := MEMMOVE(ADR(dst), ADR(src), SIZEOF(src));
MEMMOVE(destAddr := ADR(dst), srcAddr := ADR(src), n := SIZEOF(src));
c := MEMCMP(ADR(dst), ADR(src), SIZEOF(src));
c := MEMCMP(pBuf1 := ADR(dst), pBuf2 := ADR(src), n := SIZEOF(src));
ok := c = 0;
n := MEMSET(0, 0, 0);
n := MEMSET(p, 0, 8);
END_PROGRAM
`;

describe("S22 item 5: memory built-ins", () => {
  it("compiles MEMSET, MEMMOVE and MEMCMP with positional and named arguments", () => {
    const r = compile(SOURCE, { headerFileName: "generated.hpp" });
    expect(r.errors.map((e) => e.message)).toEqual([]);
    expect(r.cppCode).toContain("MEMSET(");
    expect(r.cppCode).toContain("MEMMOVE(");
    expect(r.cppCode).toContain("MEMCMP(");
  });

  it("returns UDINT from MEMSET/MEMMOVE and DINT from MEMCMP", () => {
    const r = compile(
      `PROGRAM Main
VAR
  buf : ARRAY[0..3] OF BYTE;
  n : UDINT;
  c : DINT;
  bad : INT;
END_VAR
n := MEMSET(ADR(buf), 0, 4);
n := MEMMOVE(ADR(buf), ADR(buf), 4);
c := MEMCMP(ADR(buf), ADR(buf), 4);
bad := MEMSET(ADR(buf), 0, 4);
bad := MEMCMP(ADR(buf), ADR(buf), 4);
END_PROGRAM`,
      { headerFileName: "generated.hpp" },
    );
    expect(r.errors.map((e) => e.message)).toEqual([]);
    expect(
      r.warnings.filter((w) => w.message.startsWith("Implicit narrowing")),
    ).toHaveLength(2);
  });

  it("warns on MEMSET or MEMMOVE into a function block instance and errors under strict", () => {
    const source = `FUNCTION_BLOCK FB VAR a : INT; END_VAR END_FUNCTION_BLOCK
PROGRAM Main
VAR f : FB; n : UDINT; i : INT; END_VAR
n := MEMSET(ADR(f), fillByte := 0, n := SIZEOF(f));
n := MEMMOVE(ADR(f), ADR(i), n := 4);
END_PROGRAM`;
    const r = compile(source, { headerFileName: "generated.hpp" });
    expect(r.errors).toEqual([]);
    expect(
      r.warnings.filter((w) =>
        w.message.startsWith("MEMSET into an instance of FUNCTION_BLOCK"),
      ),
    ).toHaveLength(1);
    expect(
      r.warnings.filter((w) =>
        w.message.startsWith("MEMMOVE into an instance of FUNCTION_BLOCK"),
      ),
    ).toHaveLength(1);
    const strict = compile(source, {
      headerFileName: "generated.hpp",
      strict: true,
    });
    expect(
      strict.errors.filter((e) =>
        e.message.startsWith("MEMSET into an instance of FUNCTION_BLOCK"),
      ),
    ).toHaveLength(1);
    expect(
      strict.errors.filter((e) =>
        e.message.startsWith("MEMMOVE into an instance of FUNCTION_BLOCK"),
      ),
    ).toHaveLength(1);
  });

  it("refuses a missing or non-integer length", () => {
    const r = compile(
      `PROGRAM Main
VAR buf : ARRAY[0..3] OF BYTE; s : STRING; END_VAR
MEMSET(ADR(buf), 0);
MEMMOVE(ADR(buf), ADR(buf), s);
END_PROGRAM`,
      { headerFileName: "generated.hpp" },
    );
    expect(r.errors.length).toBeGreaterThan(0);
  });
  it("accepts NULL and 0 as null addresses", () => {
    const r = compile(
      `PROGRAM Main
VAR buf : ARRAY[0..3] OF BYTE; n : UDINT; c : DINT; END_VAR
n := MEMSET(NULL, 0, 4);
n := MEMMOVE(ADR(buf), NULL, 2);
n := MEMSET(0, 0, 4);
c := MEMCMP(ADR(buf), NULL, 2);
END_PROGRAM`,
      { headerFileName: "generated.hpp" },
    );
    expect(r.errors).toEqual([]);
  });

  it("refuses a REFERENCE TO or non-address value where an address is required", () => {
    const r = compile(
      `PROGRAM Main
VAR
  buf : ARRAY[0..3] OF BYTE;
  s : STRING;
  x : BYTE := 8;
  r : REFERENCE_TO BYTE := x;
  n : UDINT;
  c : DINT;
END_VAR
n := MEMSET(r, 16#AA, 1);
n := MEMSET(buf, 0, 4);
n := MEMMOVE(ADR(buf), s, 4);
c := MEMCMP(buf, ADR(buf), 4);
END_PROGRAM`,
      { headerFileName: "generated.hpp" },
    );
    expect(r.errors.map((e) => e.message)).toEqual([
      "Argument 'DESTADDR' of 'MEMSET' is a REFERENCE TO: it passes the referenced value, not its address; use ADR(R)",
      "Argument 'DESTADDR' of 'MEMSET' expects an address, got ARRAY OF BYTE",
      "Argument 'SRCADDR' of 'MEMMOVE' expects an address, got STRING",
      "Argument 'PBUF1' of 'MEMCMP' expects an address, got ARRAY OF BYTE",
    ]);
  });

  it("checks the fill byte and byte count conversions", () => {
    const source = `PROGRAM Main
VAR buf : ARRAY[0..3] OF BYTE; i : INT := -1; n : UDINT; END_VAR
n := MEMSET(ADR(buf), 0, -1);
n := MEMSET(ADR(buf), i, i);
END_PROGRAM`;
    const r = compile(source, { headerFileName: "generated.hpp" });
    expect(r.errors).toEqual([]);
    expect(r.warnings.map((w) => w.message)).toEqual([
      "The constant expression is -1, outside UDINT (0..4294967295): it wraps",
      "Implicit narrowing conversion from INT to USINT",
      "Cannot pass INT to an input of type UDINT without a conversion; use INT_TO_UDINT",
    ]);
    const strict = compile(source, {
      headerFileName: "generated.hpp",
      strict: true,
    });
    expect(strict.errors.map((e) => e.message)).toEqual([
      "Argument 'N' of 'MEMSET' expects UDINT, got INT",
      "Implicit conversion from INT to USINT is not allowed; use INT_TO_USINT",
      "Implicit conversion from INT to UDINT is not allowed; use INT_TO_UDINT",
    ]);
  });

  it("does not warn for a user-defined MEMSET shadowing the builtin", () => {
    const r = compile(
      `FUNCTION MEMSET : UDINT
VAR_INPUT destAddr : __XWORD; fillByte : USINT; n : UDINT; END_VAR
MEMSET := 0;
END_FUNCTION
FUNCTION_BLOCK FB VAR a : INT; END_VAR END_FUNCTION_BLOCK
PROGRAM Main
VAR f : FB; n : UDINT; END_VAR
n := MEMSET(ADR(f), 0, 4);
END_PROGRAM`,
      { headerFileName: "generated.hpp" },
    );
    expect(r.errors).toEqual([]);
    expect(
      r.warnings.filter((w) => w.message.startsWith("MEMSET into")),
    ).toEqual([]);
  });

  it("sequences a MEMCMP property getter before later call operands", () => {
    const r = compile(
      `FUNCTION_BLOCK FB
VAR_INPUT p, q : POINTER TO INT; END_VAR
PROPERTY PG : DINT
GET PG := MEMCMP(p, q, 2); END_GET
END_PROPERTY
END_FUNCTION_BLOCK
FUNCTION Inc : INT
VAR_IN_OUT x : INT; END_VAR
x := x + 1; Inc := 1;
END_FUNCTION
PROGRAM Main
VAR a, b : INT := 5; f : FB; v : INT; END_VAR
f.p := ADR(a); f.q := ADR(b);
v := ADD(f.PG, Inc(a));
END_PROGRAM`,
      { headerFileName: "generated.hpp", features: ["property"] },
    );
    expect(r.errors).toEqual([]);
    expect(r.cppCode).toContain("iec_snapshot(F.get_PG())");
  });
  it("accepts address aliases, REF_TO expressions and __XWORD/PVOID arguments", () => {
    const r = compile(
      `TYPE PB : POINTER TO BYTE; END_TYPE
TYPE RB : REF_TO BYTE; END_TYPE
PROGRAM Main
VAR
  buf : ARRAY[0..3] OF BYTE;
  x : BYTE := 8;
  xw : __XWORD;
  p : PB;
  r : RB;
  n : UDINT;
  c : DINT;
  u : ULINT;
END_VAR
xw := ADR(buf);
n := MEMSET(xw, 0, 2);
u := MEMCPY(xw, ADR(buf), 2);
n := MEMSET(p, 0, 1);
n := MEMMOVE(r, p, 1);
c := MEMCMP(REF(x), p, 1);
END_PROGRAM`,
      { headerFileName: "generated.hpp" },
    );
    expect(r.errors).toEqual([]);
  });
});
