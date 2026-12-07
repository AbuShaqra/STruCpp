// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * S20 item 66, built with g++ and run: the forms a VAR_IN_OUT POINTER TO T
 * or REF_TO T still accepts once a value (a REFERENCE TO, a variable of T, a
 * pointer to another type) is refused. A POINTER TO T variable, a member
 * pointer and an array element pointer bind the pointer itself, so a write
 * through it and a rebinding in the callee reach the caller; FB, function and
 * method in-outs, in the unit and from a library.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { execSync } from "child_process";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile, compileStlib } from "../../src/index.js";
import { loadStlibArchive } from "../../src/library/library-loader.js";
import type { StlibArchive } from "../../src/library/library-manifest.js";
import { hasGpp, RUNTIME_INCLUDE_PATH } from "./test-helpers.js";

/** Callees that write through, and move, their pointer in-out. */
const CALLEES = `FUNCTION Bump : DINT
VAR_IN_OUT v : POINTER TO DINT; END_VAR
v^ := v^ + 1;
Bump := v^;
END_FUNCTION
FUNCTION_BLOCK FB
VAR_IN_OUT io : POINTER TO DINT; nx : POINTER TO DINT; END_VAR
io^ := io^ + 10;
io := nx;
END_FUNCTION_BLOCK
FUNCTION_BLOCK FR
VAR_IN_OUT io : REF_TO DINT; END_VAR
io^ := io^ + 100;
END_FUNCTION_BLOCK
FUNCTION_BLOCK HOLD
METHOD M : DINT
VAR_IN_OUT mv : POINTER TO DINT; END_VAR
mv^ := mv^ * 2;
M := mv^;
END_METHOD
END_FUNCTION_BLOCK
`;

const MAIN_CPP = `#include "generated.hpp"
#include <iostream>
int main() {
    static strucpp::Program_MAIN p;
    p.run();
    std::cout << p.X << " " << p.Y << " " << p.Z << " " << p.N << " " << p.M << " " << p.MOVED
              << std::endl;
    return 0;
}
`;

/** Each program is built in a directory of its own. */
function build(
  root: string,
  name: string,
  source: string,
  libraries?: StlibArchive[],
): string {
  const r = compile(source, {
    headerFileName: "generated.hpp",
    ...(libraries ? { libraries } : {}),
  });
  expect(r.errors).toEqual([]);
  expect(r.warnings).toEqual([]);
  const dir = path.join(root, name);
  fs.mkdirSync(dir);
  fs.writeFileSync(path.join(dir, "generated.hpp"), r.headerCode);
  fs.writeFileSync(path.join(dir, "generated.cpp"), r.cppCode);
  fs.writeFileSync(path.join(dir, "main.cpp"), MAIN_CPP);
  const exe = path.join(dir, "prog");
  execSync(
    `g++ -std=c++14 -I"${RUNTIME_INCLUDE_PATH}" -I"${dir}" ` +
      `"${path.join(dir, "generated.cpp")}" "${path.join(dir, "main.cpp")}" -o "${exe}" 2>&1`,
    { encoding: "utf-8" },
  );
  return execSync(`"${exe}"`, { encoding: "utf-8", timeout: 10000 }).trim();
}

const PROGRAM = `PROGRAM MAIN
VAR f : FB; fr : FR; h : HOLD; s : SP; x : DINT := 1; y : DINT := 20; z : DINT := 300;
  p : POINTER TO DINT; q : POINTER TO DINT; r : REF_TO DINT; a : ARRAY[0..1] OF POINTER TO DINT;
  n : DINT; m : DINT; moved : BOOL; END_VAR
p := ADR(x); q := ADR(z); r := REF(y);
s.p := ADR(y); a[1] := ADR(z);
n := Bump(v := p);
f(io := p, nx := q);
moved := p = q;
m := h.M(mv := s.p);
fr(io := r);
n := n + Bump(a[1]);
END_PROGRAM`;

describe.skipIf(!hasGpp)(
  "S20 item 66: pointers into a VAR_IN_OUT POINTER TO or REF_TO",
  () => {
    let root: string;
    beforeAll(() => {
      root = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-s20-ptrinout-"));
    });
    afterAll(() => fs.rmSync(root, { recursive: true, force: true }));

    // x: 1 +1 +10; y: 20 *2 +100; z: 300 +1; n: 2 + 301; m: 40; p moved to q
    const expected = "12 140 301 303 40 1";

    it("binds local, member and element pointers through FB, function and method", () => {
      expect(
        build(
          root,
          "local",
          `TYPE SP : STRUCT p : POINTER TO DINT; END_STRUCT END_TYPE\n${CALLEES}${PROGRAM}`,
        ),
      ).toBe(expected);
    });

    it("binds them through a library's FB, function and method", () => {
      const built = compileStlib(
        [{ source: CALLEES, fileName: "callees.st" }],
        { name: "ptrinout", version: "1.0.0", namespace: "ptrinout" },
      );
      expect(built.errors).toEqual([]);
      const lib = loadStlibArchive(JSON.parse(JSON.stringify(built.archive)));
      expect(
        build(
          root,
          "library",
          `TYPE SP : STRUCT p : POINTER TO DINT; END_STRUCT END_TYPE\n${PROGRAM}`,
          [lib],
        ),
      ).toBe(expected);
    });
  },
);
