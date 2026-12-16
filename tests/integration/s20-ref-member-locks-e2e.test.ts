// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * E2E (STRUCPP_THREADED): an access through a `REFERENCE TO` member or
 * element (`gs.r`, `gs.arr[i].r`, `ls.r`, `gt.ri.a`) bound into a shared
 * CONFIGURATION global reads the binding first, under its owner's lock when
 * it lives in one, then reaches the target under the lock of the global it is
 * bound into (`iec_ref_read` / `iec_ref_store` / `iec_ref_lock`), not under
 * the owner's lock or none. A part of such a target given to a REFERENCE TO
 * input (`F(rd := gt.ri.a)`, which failed g++) or bound by REF=
 * (`lr REF= gt.ri.a`, which kept gt's lock) keeps the target's lock
 * (`iec_ref_member`). `gs.r REF= g` and `ls.r REF= g` no longer warn "not
 * serialized". Built and run plain and with two tasks, under ThreadSanitizer
 * where g++ links it.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { execSync } from "child_process";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile } from "../../src/index.js";
import {RUNTIME_INCLUDE_PATH, hasGpp, runProgram, runProgramMerged} from "./test-helpers.js";

const TYPES = `TYPE TIN : STRUCT a : DINT; arr : ARRAY[0..2] OF DINT; END_STRUCT END_TYPE
TYPE THS : STRUCT r : REFERENCE TO DINT; END_STRUCT END_TYPE
TYPE TGS : STRUCT r : REFERENCE TO DINT; arr : ARRAY[0..1] OF THS; ri : REFERENCE TO TIN; END_STRUCT END_TYPE
FUNCTION F : DINT
VAR_INPUT rd : REFERENCE TO DINT; END_VAR
rd := rd + 1;
F := rd;
END_FUNCTION
`;

/** One task: every form, with the values it leaves. */
const VALUES = `${TYPES}FUNCTION Bump : DINT
VAR_IN_OUT io : DINT; END_VAR
io := io + 100;
Bump := io;
END_FUNCTION
FUNCTION FOut : BOOL
VAR_OUTPUT o : DINT; END_VAR
o := 1000;
FOut := TRUE;
END_FUNCTION
FUNCTION_BLOCK FBR
VAR_INPUT r : REFERENCE TO DINT; END_VAR
VAR_OUTPUT o : DINT; END_VAR
o := r;
END_FUNCTION_BLOCK
CONFIGURATION Cfg
VAR_GLOBAL g : DINT := 5; g2 : DINT; gs : TGS; gin : TIN; gt : TGS; END_VAR
RESOURCE R ON PLC
TASK T1(INTERVAL := T#10ms, PRIORITY := 1);
PROGRAM ia WITH T1 : PA;
END_RESOURCE
END_CONFIGURATION
PROGRAM PA
VAR_EXTERNAL g : DINT; g2 : DINT; gs : TGS; gin : TIN; gt : TGS; END_VAR
VAR ls : TGS; i : INT := 1; x : DINT; y : DINT; z : DINT; w : DINT; lr : REFERENCE TO DINT;
  b : BOOL; p : POINTER TO DINT; fbi : FBR;
  o1 : DINT; o2 : DINT; o3 : DINT; o4 : DINT; o5 : DINT; o6 : DINT; o7 : DINT; o8 : DINT; o9 : DINT; END_VAR
gs.r REF= g;
gs.r := 7;
x := gs.r;
gs.r.3 := TRUE;
o1 := g;
ls.r REF= g2;
ls.r := 9;
b := ls.r.0;
y := ls.r + gs.r;
gt.ri REF= gin;
ls.ri REF= gin;
gt.ri.a := 3;
ls.ri.arr[i] := 4;
z := F(rd := gt.ri.a) + F(rd := ls.ri.arr[i]) + F(rd := gs.r);
lr REF= gt.ri.a;
lr := lr + 10;
o2 := gin.a;
Bump(io := gs.r);
Bump(io := ls.r);
Bump(io := ls.ri.a);
o3 := g; o4 := g2; o5 := gin.a;
FOut(o => ls.ri.a);
o6 := gin.a;
p := ADR(ls.r);
p^ := p^ + 1;
o7 := g2;
gs.arr[0].r REF= gt.ri.arr[1];
gs.arr[0].r := 42;
o8 := gin.arr[1];
fbi(r := ls.r);
o9 := fbi.o;
w := gt.ri.a;
END_PROGRAM
`;

const VALUES_MAIN = `#include "generated.hpp"
#include <cstdio>
strucpp::Configuration_CFG g_config;
int main() {
    g_config.IA.run();
    auto& p = g_config.IA;
    std::printf("%d %d %d %d %d %d %d %d %d %d %d %d %d %d %d\\n", (int)p.X.get(), (int)p.Y.get(),
                (int)p.Z.get(), (int)p.B.get(), (int)p.W.get(), (int)p.O1.get(), (int)p.O2.get(),
                (int)p.O3.get(), (int)p.O4.get(), (int)p.O5.get(), (int)p.O6.get(), (int)p.O7.get(),
                (int)p.O8.get(), (int)p.O9.get(), (int)p.LR.get());
    return 0;
}
`;

/** Two tasks: PA through member references, PB on the targets directly. */
const RACE = `${TYPES}CONFIGURATION Cfg
VAR_GLOBAL g : DINT; gin : TIN; gs : TGS; gt : TGS; END_VAR
RESOURCE R ON PLC
TASK T1(INTERVAL := T#10ms, PRIORITY := 1);
TASK T2(INTERVAL := T#10ms, PRIORITY := 2);
PROGRAM ia WITH T1 : PA;
PROGRAM ib WITH T2 : PB;
END_RESOURCE
END_CONFIGURATION
PROGRAM PA
VAR_EXTERNAL g : DINT; gin : TIN; gs : TGS; gt : TGS; END_VAR
VAR ls : TGS; lr : REFERENCE TO DINT; x : DINT; runs : DINT; END_VAR
gs.r REF= g;
gs.arr[1].r REF= g;
ls.r REF= g;
gt.ri REF= gin;
ls.ri REF= gin;
lr REF= gt.ri.a;
gs.r := gs.r + 1;
gs.arr[1].r := gs.arr[1].r + 1;
ls.r := ls.r + 1;
x := gs.r + ls.r;
gt.ri.a := gt.ri.a + 1;
ls.ri.a := ls.ri.a + 1;
lr := lr + 1;
x := F(rd := gt.ri.a) + F(rd := ls.ri.a);
runs := runs + 1;
END_PROGRAM
PROGRAM PB
VAR_EXTERNAL g : DINT; gin : TIN; END_VAR
VAR runs : DINT; END_VAR
g := g + 1;
gin.a := gin.a + 1;
runs := runs + 1;
END_PROGRAM
`;

const RACE_MAIN = `#include "generated.hpp"
#include <cstdio>
#include <thread>
strucpp::Configuration_CFG g_config;
int main() {
#ifdef STRUCPP_THREADED
    std::thread ta([&] { for (int i = 0; i < 20000; ++i) g_config.IA.run(); });
    std::thread tb([&] { for (int i = 0; i < 20000; ++i) g_config.IB.run(); });
    ta.join();
    tb.join();
#else
    for (int i = 0; i < 20000; ++i) { g_config.IA.run(); g_config.IB.run(); }
#endif
    std::printf("%d %d\\n", (int)g_config.IA.RUNS.get(), (int)g_config.IB.RUNS.get());
    return 0;
}
`;

/** Whether g++ links a -fsanitize=thread program here. */
function hasTsan(dir: string): boolean {
  const probe = path.join(dir, "tsan_probe.cpp");
  fs.writeFileSync(probe, "int main() { return 0; }\n");
  try {
    execSync(
      `g++ -fsanitize=thread "${probe}" -o "${path.join(dir, "tsan_probe")}" 2>&1`,
    );
    runProgram(path.join(dir, "tsan_probe"), { timeout: 120000 });
    return true;
  } catch {
    return false;
  }
}

describe("S20 items 72-73: accesses through a REFERENCE TO member take the target's lock", () => {
  it("reads and writes through the binding under the target's lock", () => {
    const r = compile(VALUES, { headerFileName: "generated.hpp" });
    expect(r.errors).toEqual([]);
    const binding = "GS->with_lock([&](auto* __glk){ return (*__glk).R; })";
    expect(r.cppCode).toContain(
      `strucpp::iec_ref_store(${binding}, "gs.R", strucpp::iec_site{"PA", 37}, __gwv_`,
    );
    expect(r.cppCode).toContain(
      `X = strucpp::iec_ref_read(${binding}, "gs.R", strucpp::iec_site{"PA", 38});`,
    );
    // gs.r.3 := TRUE: one read-modify-write under g's lock
    expect(r.cppCode).toMatch(
      /strucpp::iec_ref_lock\(GS->with_lock\(\[&\]\(auto\* __glk\)\{ return \(\*__glk\)\.R; \}\), "gs\.R", strucpp::iec_site\{"PA", 39\}, \[&\]\(auto\* __glk\)\{ __glk->set\(/,
    );
    expect(r.cppCode).toContain(
      'strucpp::iec_ref_store(LS.R, "ls.R", strucpp::iec_site{"PA", 42}, __gwv_',
    );
    expect(r.cppCode).toContain(
      'strucpp::iec_ref_lock(LS.RI, "ls.ri", strucpp::iec_site{"PA", 48}, [&](auto* __glk){ strucpp::iec_at((*__glk).ARR, strucpp::iec_site{"PA", 48}, I) = __gwv_',
    );
    // Never the target written under its owner's lock
    expect(r.cppCode).not.toContain("(*__glk).R = ");
  });

  it("binds a part of the target with the target's lock (iec_ref_member)", () => {
    const r = compile(VALUES, { headerFileName: "generated.hpp" });
    expect(r.errors).toEqual([]);
    const member =
      'strucpp::iec_ref_member(GT->with_lock([&](auto* __glk){ return (*__glk).RI; }), "gt.ri", strucpp::iec_site{"PA", 49}, [&](auto* __glk) -> decltype(auto) { return ((*__glk).A); })';
    expect(r.cppCode).toContain(`F(${member})`);
    expect(r.cppCode).toContain(
      'LR.bind(strucpp::iec_ref_member(GT->with_lock([&](auto* __glk){ return (*__glk).RI; }), "gt.ri", strucpp::iec_site{"PA", 50}',
    );
    expect(r.cppCode).not.toContain("*GT);");
    // gs.arr[0].r REF= gt.ri.arr[1]: the source bound before gs's lock is taken
    expect(r.cppCode).toMatch(
      /\{ auto (__grb_\d+) = strucpp::iec_ref_member\(GT->with_lock\([^\n]*GS->with_lock\(\[&\]\(auto\* __glk\) \{ strucpp::iec_at\(\(\*__glk\)\.ARR, strucpp::iec_site\{"PA", 62\}, 0\)\.R\.bind\(\1\); \}\); \}/,
    );
  });

  it("no longer warns 'not serialized' on REF= into a member reference", () => {
    const r = compile(RACE, { headerFileName: "generated.hpp" });
    expect(r.errors).toEqual([]);
    expect(r.warnings.filter((w) => /not serialized/.test(w.message))).toEqual(
      [],
    );
  });

  it("leaves a unit binding no reference into a shared global unchanged", () => {
    const r = compile(
      `${TYPES}PROGRAM P
VAR ls : TGS; v : DINT; x : DINT; END_VAR
ls.r REF= v;
ls.r := 3;
x := ls.r;
END_PROGRAM
`,
      { headerFileName: "generated.hpp" },
    );
    expect(r.errors).toEqual([]);
    expect(r.cppCode).not.toContain("iec_ref_read");
    expect(r.cppCode).not.toContain("iec_ref_store");
  });

  describe.skipIf(!hasGpp)("built and run", () => {
    let dir: string;
    beforeAll(() => {
      dir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-s20-refmember-"));
    });
    afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));

    const build = (
      source: string,
      main: string,
      threaded: boolean,
      tsan = false,
    ): string => {
      const r = compile(source, { headerFileName: "generated.hpp" });
      expect(r.errors).toEqual([]);
      fs.writeFileSync(path.join(dir, "generated.hpp"), r.headerCode);
      fs.writeFileSync(path.join(dir, "generated.cpp"), r.cppCode);
      fs.writeFileSync(path.join(dir, "main.cpp"), main);
      const exe = path.join(dir, threaded ? "t" : "u");
      execSync(
        `g++ -std=c++17 ${threaded ? "-DSTRUCPP_THREADED" : ""} ${tsan ? "-fsanitize=thread -g -O1" : "-O1"} ` +
          `-I"${RUNTIME_INCLUDE_PATH}" -I"${dir}" "${path.join(dir, "generated.cpp")}" ` +
          `"${path.join(dir, "main.cpp")}" -o "${exe}" -pthread 2>&1`,
        { encoding: "utf-8" },
      );
      return runProgramMerged(exe, {
        timeout: 240000,
        env: {
          ...process.env,
          TSAN_OPTIONS: "halt_on_error=0 detect_deadlocks=1",
        },
      });
    };

    // x 7; y 9+15; z 4+5+16; b 1; w 1000; o1 g 15; o2 a 14; o3..o5 the
    // in-outs; o6 the output; o7 g2 via ADR; o8 via gs.arr[0].r; o9 fbi.o; lr 1000
    const EXPECTED = "7 24 25 1 1000 15 14 116 109 114 1000 110 42 110 1000";
    for (const threaded of [false, true]) {
      it(`writes and reads the bound targets (${threaded ? "threaded" : "plain"})`, () => {
        expect(build(VALUES, VALUES_MAIN, threaded).trim()).toBe(EXPECTED);
      }, 120000);
    }

    it("runs two tasks without a data race in a threaded build", () => {
      const out = build(RACE, RACE_MAIN, true, hasTsan(dir));
      expect(out).not.toContain("ThreadSanitizer");
      expect(out.trim()).toBe("20000 20000");
    }, 300000);

    it("runs two tasks without STRUCPP_THREADED", () => {
      expect(build(RACE, RACE_MAIN, false).trim()).toBe("20000 20000");
    }, 300000);
  });
});
