// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * S22 item 6: TwinCAT library VAR_IN_OUT parameters accept literals and
 * expressions, passed through a temporary copy; user POUs keep the rule.
 */
import { describe, it, expect } from "vitest";
import { compile, compileStlib } from "../../src/index.js";
import { loadStlibArchive } from "../../src/library/library-loader.js";

const LIB = `TYPE TStr : STRING(20); END_TYPE
FUNCTION FS : INT
VAR_IN_OUT s : STRING(20); END_VAR
FS := LEN(s);
END_FUNCTION
FUNCTION FSA : INT
VAR_IN_OUT s : TStr; END_VAR
FSA := LEN(s);
END_FUNCTION
FUNCTION FR : INT
VAR_IN_OUT r : REFERENCE TO STRING(20); END_VAR
FR := LEN(r);
END_FUNCTION
FUNCTION FP : INT
VAR_IN_OUT p : POINTER TO STRING(20); END_VAR
FP := 0;
END_FUNCTION
FUNCTION FA : INT
VAR_IN_OUT a : ARRAY[0..2] OF INT; END_VAR
FA := a[0];
END_FUNCTION
FUNCTION_BLOCK LB
VAR_IN_OUT s : STRING(20); END_VAR
VAR_OUTPUT o : INT; END_VAR
METHOD M : INT
VAR_IN_OUT s : STRING(20); END_VAR
M := LEN(s);
END_METHOD
o := LEN(s);
END_FUNCTION_BLOCK
`;

const library = () => {
  const lib = compileStlib([{ source: LIB, fileName: "l.st" }], {
    name: "l",
    version: "1.0.0",
    namespace: "l",
  });
  expect(lib.errors).toEqual([]);
  return loadStlibArchive(JSON.parse(JSON.stringify(lib.archive)));
};

describe("S22 item 6: library VAR_IN_OUT arguments", () => {
  it("accepts literals, expressions, constants and named arguments for a library function and method", () => {
    const r = compile(
      `PROGRAM Main
VAR
  n : INT;
  b : LB;
  s : STRING(20) := 'hi';
  out : ARRAY[0..3] OF INT;
END_VAR
n := FS('EventCat');
n := FS(s := 'EventCat');
n := FS(CONCAT(s, 'x'));
n := b.M('member');
n := b.M(s := 'member');
n := FS(k);
b('fb');
out[0] := n;
END_PROGRAM
VAR_GLOBAL CONSTANT k : STRING(20) := 'key'; END_VAR`,
      { headerFileName: "generated.hpp", libraries: [library()] },
    );
    expect(r.errors.map((e) => e.message)).toEqual([]);
    expect(r.cppCode.match(/__carg_\d+/g)?.length).toBeGreaterThanOrEqual(6);
  });

  it("still refuses a literal for a user VAR_IN_OUT in every dialect", () => {
    const source = `FUNCTION F : INT
VAR_IN_OUT s : STRING(20); END_VAR
F := LEN(s);
END_FUNCTION
PROGRAM Main VAR n : INT; END_VAR
n := F('x');
END_PROGRAM`;
    for (const options of [
      {},
      { strict: true },
      { dialect: "iec-3" as const },
    ]) {
      const r = compile(source, {
        headerFileName: "generated.hpp",
        ...options,
      });
      expect(
        r.errors.map((e) => e.message),
        JSON.stringify(options),
      ).toEqual(["VAR_IN_OUT 's' must be bound to a variable, not a literal"]);
    }
  });

  it("keeps the library literal form under strict modes refused", () => {
    const source = `PROGRAM Main VAR n : INT; END_VAR
n := FS('EventCat');
END_PROGRAM`;
    for (const options of [{ strict: true }, { dialect: "iec-3" as const }]) {
      const r = compile(source, {
        headerFileName: "generated.hpp",
        libraries: [library()],
        ...options,
      });
      expect(
        r.errors.map((e) => e.message),
        JSON.stringify(options),
      ).toContain("VAR_IN_OUT 's' must be bound to a variable, not a literal");
    }
  });
  it("still type-checks an incompatible library in-out value", () => {
    const r = compile(
      `PROGRAM Main VAR n : INT; END_VAR
n := FS(123);
END_PROGRAM`,
      { headerFileName: "generated.hpp", libraries: [library()] },
    );
    expect(r.errors.map((e) => e.message)).toEqual([
      "Argument 's' of 'FS' expects STRING, got INT",
    ]);
  });
  it("keeps REFERENCE TO and POINTER TO library in-outs variable-only", () => {
    const r = compile(
      `PROGRAM Main VAR n : INT; END_VAR
n := FR('abc');
n := FP('abc');
END_PROGRAM`,
      { headerFileName: "generated.hpp", libraries: [library()] },
    );
    expect(r.errors.map((e) => e.message)).toEqual([
      "VAR_IN_OUT 'r' must be bound to a variable, not a literal",
      "VAR_IN_OUT 'p' must be bound to a variable, not a literal",
    ]);
  });

  it("passes literals through FB instance expressions and constant arrays", () => {
    const r = compile(
      `TYPE BOX : STRUCT fb : LB; END_STRUCT END_TYPE
VAR_GLOBAL CONSTANT karr : ARRAY[0..2] OF INT := [1, 2, 3]; END_VAR
PROGRAM Main
VAR
  sbox : BOX;
  fbs : ARRAY[0..0] OF LB;
  b : LB;
  p : POINTER TO LB;
  n : INT;
END_VAR
sbox.fb(s := 'abc');
fbs[0]('xyz');
p := ADR(b);
p^('q');
n := FA(karr);
END_PROGRAM`,
      { headerFileName: "generated.hpp", libraries: [library()] },
    );
    expect(r.errors.map((e) => e.message)).toEqual([]);
    expect(r.cppCode).toContain("__io_");
    expect(r.cppCode).toContain("__carg_");
  });

  it("warns once when a library in-out cuts a long string literal", () => {
    const r = compile(
      `PROGRAM Main VAR n : INT; END_VAR
n := FS('123456789012345678901234567890');
END_PROGRAM`,
      { headerFileName: "generated.hpp", libraries: [library()] },
    );
    expect(r.errors).toEqual([]);
    expect(r.warnings.map((w) => w.message)).toEqual([
      "A STRING literal of 30 characters is longer than STRING(20): it is cut to 20",
    ]);
    const alias = compile(
      `PROGRAM Main VAR n : INT; END_VAR
n := FSA('123456789012345678901234567890');
END_PROGRAM`,
      { headerFileName: "generated.hpp", libraries: [library()] },
    );
    expect(alias.errors).toEqual([]);
    expect(alias.warnings.map((w) => w.message)).toEqual([
      "A STRING literal of 30 characters is longer than STRING(20): it is cut to 20",
    ]);
  });
});
