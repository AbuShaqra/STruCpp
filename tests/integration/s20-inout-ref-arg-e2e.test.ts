// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * S20 item 59, built with g++ and run: a VAR_IN_OUT REFERENCE TO T given a
 * REFERENCE TO T aliases that reference, as the C++ parameter (the reference
 * itself) says. A write goes to its target and a REF= in the callee rebinds
 * the caller's reference. The argument was emitted as its target and failed
 * g++. Covered: local, member and CONFIGURATION global references (the global
 * reached unlocked during the call, as a shared global's in-out is, also under
 * STRUCPP_THREADED); FB, function and method in-outs, in the unit and from a
 * library; a variable of T through a temporary reference.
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

/** Callees that write through, and rebind, their REFERENCE TO in-out. */
const CALLEES = `FUNCTION Rebind : BOOL
VAR_IN_OUT v : REFERENCE TO DINT; t : DINT; END_VAR
v REF= t;
Rebind := __ISVALIDREF(v);
END_FUNCTION
FUNCTION Twice : DINT
VAR_IN_OUT v : REFERENCE TO DINT; END_VAR
v := v * 2;
Twice := v;
END_FUNCTION
FUNCTION_BLOCK FB
VAR_IN_OUT io : REFERENCE TO DINT; tgt : DINT; END_VAR
VAR_INPUT rb : BOOL; END_VAR
VAR b : BOOL; END_VAR
IF rb THEN b := Rebind(v := io, t := tgt); END_IF
io := io + 1;
END_FUNCTION_BLOCK
FUNCTION_BLOCK HOLD
METHOD M : DINT
VAR_IN_OUT mv : REFERENCE TO DINT; t : DINT; END_VAR
VAR l : REFERENCE TO DINT; b : BOOL; END_VAR
l REF= mv;
b := Rebind(v := l, t := t);
mv REF= l;
mv := mv + 100;
M := mv;
END_METHOD
END_FUNCTION_BLOCK
`;

/** Each program is built in a directory of its own. */
function build(
  root: string,
  name: string,
  source: string,
  main: string,
  options: { threaded?: boolean; libraries?: StlibArchive[] } = {},
): string {
  const r = compile(source, {
    headerFileName: "generated.hpp",
    ...(options.libraries ? { libraries: options.libraries } : {}),
  });
  expect(r.errors).toEqual([]);
  const dir = path.join(root, name);
  fs.mkdirSync(dir);
  fs.writeFileSync(path.join(dir, "generated.hpp"), r.headerCode);
  fs.writeFileSync(path.join(dir, "generated.cpp"), r.cppCode);
  fs.writeFileSync(path.join(dir, "main.cpp"), main);
  const exe = path.join(dir, "prog");
  execSync(
    `g++ -std=c++14 ${options.threaded === true ? "-DSTRUCPP_THREADED" : ""} ` +
      `-I"${RUNTIME_INCLUDE_PATH}" -I"${dir}" "${path.join(dir, "generated.cpp")}" ` +
      `"${path.join(dir, "main.cpp")}" -o "${exe}" -pthread 2>&1`,
    { encoding: "utf-8" },
  );
  return execSync(`"${exe}"`, { encoding: "utf-8", timeout: 10000 }).trim();
}

describe.skipIf(!hasGpp)(
  "S20 item 59: REFERENCE TO into a VAR_IN_OUT REFERENCE TO",
  () => {
    let root: string;
    beforeAll(() => {
      root = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-s20-inoutref-"));
    });
    afterAll(() => fs.rmSync(root, { recursive: true, force: true }));

    it("writes and rebinds local and member references through FB, function and method", () => {
      const source = `TYPE SR : STRUCT r : REFERENCE TO DINT; END_STRUCT END_TYPE
${CALLEES}PROGRAM MAIN
VAR f : FB; h : HOLD; s : SR; x : DINT := 1; y : DINT := 10; z : DINT := 100; w : DINT := 7;
  r : REFERENCE TO DINT; plain : DINT := 3; n : DINT; m : DINT; rd : DINT; END_VAR
r REF= x;
f(io := r, tgt := y, rb := TRUE);
r := r + 1000;
m := h.M(mv := r, t := z);
r := r + 5000;
rd := r;
s.r REF= w;
n := Twice(v := s.r);
f(io := s.r, tgt := y, rb := FALSE);
n := Twice(v := plain);
END_PROGRAM`;
      const main = `#include "generated.hpp"
#include <iostream>
int main() {
    static strucpp::Program_MAIN p;
    p.run();
    std::cout << p.X << " " << p.Y << " " << p.Z << " " << p.M << " " << p.RD << " "
              << p.W << " " << p.PLAIN << " " << p.N << std::endl;
    return 0;
}
`;
      // x untouched once rebound; y: +1 in FB, +1000 via r; z: +100 in M, +5000 via r;
      // w doubled and incremented through s.r; plain doubled through a temporary
      expect(build(root, "local", source, main)).toBe(
        "1 1011 5200 200 5200 15 6 6",
      );
    });

    it("aliases a CONFIGURATION global and a global's member reference, threaded or not", () => {
      const source = `TYPE SR : STRUCT r : REFERENCE TO DINT; END_STRUCT END_TYPE
${CALLEES}CONFIGURATION Cfg
VAR_GLOBAL g : DINT := 3; h : DINT := 4; k : DINT := 5; gr : REFERENCE TO DINT; gs : SR; END_VAR
RESOURCE R ON PLC
TASK T1(INTERVAL := T#10ms, PRIORITY := 1);
TASK T2(INTERVAL := T#10ms, PRIORITY := 2);
PROGRAM ia WITH T1 : PA;
PROGRAM ib WITH T2 : PB;
END_RESOURCE
END_CONFIGURATION
PROGRAM PA
VAR_EXTERNAL g : DINT; h : DINT; k : DINT; gr : REFERENCE TO DINT; gs : SR; END_VAR
VAR f : FB; o : HOLD; n : DINT; END_VAR
gr REF= g;
n := Twice(v := gr);
f(io := gr, tgt := h, rb := TRUE);
gr := gr + 10;
n := o.M(mv := gr, t := k);
gr := gr + 1000;
n := Rebind(v := gs.r, t := g) AND TRUE;
gs.r := gs.r + 20000;
END_PROGRAM
PROGRAM PB
VAR_EXTERNAL g : DINT; END_VAR
g := g;
END_PROGRAM`;
      const main = `#include "generated.hpp"
#include <cstdio>
strucpp::Configuration_CFG c;
int main() {
    c.IA.run();
    std::printf("%d %d %d\\n", (int)strucpp::G.read(), (int)strucpp::H.read(), (int)strucpp::K.read());
    return 0;
}
`;
      const r = compile(source);
      expect(
        r.warnings.filter((w) =>
          w.message.startsWith(
            "VAR_IN_OUT 'v' refers to the shared global 'gr'",
          ),
        ),
      ).toHaveLength(1);
      // g doubled, then gs.r rebound to it; h: +1, +10; k: +100, +1000
      for (const threaded of [false, true]) {
        expect(
          build(root, threaded ? "global_t" : "global", source, main, {
            threaded,
          }),
        ).toBe("20006 15 1105");
      }
    });

    it("aliases the reference through a library's FB, function and method", () => {
      const built = compileStlib(
        [{ source: CALLEES, fileName: "callees.st" }],
        {
          name: "inoutref",
          version: "1.0.0",
          namespace: "inoutref",
        },
      );
      expect(built.errors).toEqual([]);
      const lib = loadStlibArchive(JSON.parse(JSON.stringify(built.archive)));
      const source = `PROGRAM MAIN
VAR f : FB; h : HOLD; x : DINT := 1; y : DINT := 10; z : DINT := 100; r : REFERENCE TO DINT; n : DINT; END_VAR
r REF= x;
f(io := r, tgt := y, rb := TRUE);
n := h.M(mv := r, t := z);
n := Twice(v := r);
n := h.M(mv := x, t := y);
END_PROGRAM`;
      const main = `#include "generated.hpp"
#include <iostream>
int main() {
    static strucpp::Program_MAIN p;
    p.run();
    std::cout << p.X << " " << p.Y << " " << p.Z << " " << p.N << std::endl;
    return 0;
}
`;
      // r: x -> y (+1) -> z (+100, doubled); x itself is bound by a temporary
      // reference, which the method rebinds to y (+100)
      expect(build(root, "library", source, main, { libraries: [lib] })).toBe(
        "1 111 400 111",
      );
    });
  },
);
