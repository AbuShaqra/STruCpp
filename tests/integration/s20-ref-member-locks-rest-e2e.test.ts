// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * E2E (STRUCPP_THREADED), the rest of items 72-73: a statement reaching one
 * `REFERENCE TO` member twice (`gs.r := gs.r + 1`) reads its binding once, so
 * a rebind by another task cannot mix targets; a reference inside another's
 * target (`gs.ri.r2`) is read, written and rebound under the lock of the
 * global it lives in, then reaches its own target under that one's;
 * `THIS.r` / `SUPER.rb` take the lock as `r` does; and a callee whose struct
 * input holds such a reference (`ga.arr[F(s := h)]`) is called before the
 * target's lock, not inside it. Built and run plain and with two tasks, under
 * ThreadSanitizer where g++ links it.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { execSync } from "child_process";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile } from "../../src/index.js";
import {RUNTIME_INCLUDE_PATH, hasGpp, runProgram, runProgramMerged} from "./test-helpers.js";

const TYPES = `TYPE TIN2 : STRUCT a : DINT; arr : ARRAY[0..2] OF DINT; END_STRUCT END_TYPE
TYPE TIN : STRUCT a : DINT; r2 : REFERENCE TO DINT; rs : REFERENCE TO TIN2; END_STRUCT END_TYPE
TYPE TGS : STRUCT r : REFERENCE TO DINT; ri : REFERENCE TO TIN; END_STRUCT END_TYPE
TYPE TG : STRUCT a : DINT; arr : ARRAY[0..1] OF DINT; END_STRUCT END_TYPE
TYPE THS : STRUCT ri : REFERENCE TO TG; END_STRUCT END_TYPE
FUNCTION Fr : DINT
VAR_INPUT rd : REFERENCE TO DINT; END_VAR
rd := rd + 1;
Fr := rd;
END_FUNCTION
FUNCTION F : DINT
VAR_INPUT s : THS; END_VAR
F := s.ri.a * 0;
END_FUNCTION
FUNCTION_BLOCK FB0
VAR_INPUT rb : REFERENCE TO DINT; END_VAR
END_FUNCTION_BLOCK
FUNCTION_BLOCK FBT EXTENDS FB0
VAR_INPUT r : REFERENCE TO DINT; ri : REFERENCE TO TIN; END_VAR
VAR_OUTPUT o : DINT; END_VAR
METHOD M : DINT
THIS.r := THIS.r * 2;
M := THIS.r;
END_METHOD
THIS.r := THIS.r + 1;
THIS.ri.a := THIS.ri.a + 1;
THIS.ri.r2 := THIS.ri.r2 + 1;
SUPER.rb := SUPER.rb + 3;
o := THIS.r + SUPER.rb + M();
END_FUNCTION_BLOCK
`;

/** One task: every form, with the values it leaves. */
const VALUES = `${TYPES}CONFIGURATION Cfg
VAR_GLOBAL g1 : DINT := 10; g2 : DINT := 20; g3 : DINT := 30; gin : TIN; gin2 : TIN2; gs : TGS; END_VAR
RESOURCE R ON PLC
TASK T1(INTERVAL := T#10ms, PRIORITY := 1);
PROGRAM ia WITH T1 : PA;
END_RESOURCE
END_CONFIGURATION
PROGRAM PA
VAR_EXTERNAL g1 : DINT; g2 : DINT; g3 : DINT; gin : TIN; gin2 : TIN2; gs : TGS; END_VAR
VAR ls : TGS; lr : REFERENCE TO DINT; x1 : DINT; x2 : DINT; x3 : DINT; x4 : DINT; x5 : DINT;
  x6 : DINT; x7 : DINT; x8 : DINT; p : POINTER TO DINT; fi : FBT; i : INT := 1; END_VAR
gs.r REF= g1;
gs.r := gs.r + 1;
gs.ri REF= gin;
gs.ri.r2 REF= g2;
ls.ri REF= gin;
gin.rs REF= gin2;
gs.ri.r2 := gs.ri.r2 + 1;
ls.ri.r2 := ls.ri.r2 + gs.ri.r2;
gs.ri.r2.0 := TRUE;
x1 := gs.ri.r2;
gs.ri.rs.arr[i] := gs.ri.rs.arr[i] + 7;
x2 := Fr(rd := gs.ri.r2) + Fr(rd := gs.ri.rs.a);
p := ADR(ls.ri.r2);
p^ := p^ + 101;
lr REF= gs.ri.rs.arr[i];
lr := lr + 1000;
x3 := gin2.arr[1];
IF gs.ri.r2 = gs.ri.r2 THEN x4 := gs.ri.r2; END_IF;
WHILE gs.ri.rs.a < 5 DO gs.ri.rs.a := gs.ri.rs.a + 1; END_WHILE;
x5 := gin2.a;
fi.r REF= g3;
fi.rb REF= g3;
fi.ri REF= gin;
fi();
x6 := fi.o;
x7 := g3;
x8 := gin.a;
END_PROGRAM
`;

const VALUES_MAIN = `#include "generated.hpp"
#include <cstdio>
strucpp::Configuration_CFG g_config;
int main() {
    g_config.IA.run();
    auto& p = g_config.IA;
    std::printf("%d %d %d %d %d %d %d %d %d %d\\n", (int)p.X1.get(), (int)p.X2.get(), (int)p.X3.get(),
                (int)p.X4.get(), (int)p.X5.get(), (int)p.X6.get(), (int)p.X7.get(), (int)p.X8.get(),
                (int)strucpp::G1.value.get(), (int)strucpp::G2.value.get());
    return 0;
}
`;

/**
 * Two tasks. PA increments through gs.r, which PB rebinds between g1 and g2
 * (only PA writes them, so g1 + g2 counts its runs); PA writes g4 through
 * gs.ri.r2 and gr.r2, which PB rebinds and writes directly; PA's fi writes g3 through
 * THIS.r, PB directly; PA indexes ga calling F on a reference into gb, PB
 * the other way round.
 */
const RACE = `${TYPES}CONFIGURATION Cfg
VAR_GLOBAL g1 : DINT; g2 : DINT; g3 : DINT; g4 : DINT; gin : TIN; gs : TGS; ga : TG; gb : TG; gr : REFERENCE TO TIN; END_VAR
RESOURCE R ON PLC
TASK T1(INTERVAL := T#10ms, PRIORITY := 1);
TASK T2(INTERVAL := T#10ms, PRIORITY := 2);
PROGRAM ia WITH T1 : PA;
PROGRAM ib WITH T2 : PB;
END_RESOURCE
END_CONFIGURATION
PROGRAM PA
VAR_EXTERNAL g1 : DINT; g2 : DINT; g3 : DINT; g4 : DINT; gin : TIN; gs : TGS; ga : TG; gb : TG; gr : REFERENCE TO TIN; END_VAR
VAR runs : DINT; x : DINT; fi : FBT; h : THS; END_VAR
IF runs = 0 THEN gs.r REF= g1; gs.ri REF= gin; gs.ri.r2 REF= g4; gr REF= gin; END_IF;
gs.r := gs.r + 1;
gs.ri.r2 := gs.ri.r2 + 1;
x := gs.ri.r2;
gr.r2 := gr.r2 + 1;
fi.r REF= g3;
fi.rb REF= g3;
fi.ri REF= gin;
fi();
h.ri REF= gb;
ga.arr[F(s := h)] := runs;
runs := runs + 1;
END_PROGRAM
PROGRAM PB
VAR_EXTERNAL g1 : DINT; g2 : DINT; g3 : DINT; g4 : DINT; gin : TIN; gs : TGS; ga : TG; gb : TG; END_VAR
VAR runs : DINT; h : THS; END_VAR
IF runs MOD 2 = 0 THEN gs.r REF= g1; ELSE gs.r REF= g2; END_IF;
gs.ri REF= gin;
gs.ri.r2 REF= g4;
g4 := g4 + 1;
g3 := g3 + 1;
h.ri REF= ga;
gb.arr[F(s := h)] := runs;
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
    std::printf("%d %d %d\\n", (int)g_config.IA.RUNS.get(), (int)g_config.IB.RUNS.get(),
                (int)strucpp::G1.value.get() + (int)strucpp::G2.value.get());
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

describe("S20 item 85: the rest of the REFERENCE TO member locks", () => {
  const values = compile(VALUES, { headerFileName: "generated.hpp" });
  const race = compile(RACE, { headerFileName: "generated.hpp" });

  it("compiles", () => {
    expect(values.errors).toEqual([]);
    expect(race.errors).toEqual([]);
  });

  it("reads a member reference's binding once per statement", () => {
    expect(race.cppCode).toMatch(
      /auto (__grb_\d+) = GS->with_lock\(\[&\]\(auto\* __glk\)\{ return \(\*__glk\)\.R; \}\);\s*\{\s*auto (__gwv_\d+) = strucpp::iec_add<DINT_t>\(\{strucpp::iec_ref_read\(\1, "gs\.R", [^\n]*\n\s*strucpp::iec_ref_store\(\1, "gs\.R", strucpp::iec_site\{"PA", \d+\}, \2\);/,
    );
    // A condition reads it once too, in a lambda
    expect(values.cppCode).toMatch(
      /if \(\[&\]\(\) \{ auto (__grb_\d+) = GS->with_lock\([^\n]*auto (__grb_\d+) = strucpp::iec_ref_lock\(\1, "gs\.ri", [^\n]*return strucpp::iec_ref_read\(\2, "gs\.ri\.r2", [^\n]*\) == strucpp::iec_ref_read\(\2, /,
    );
  });

  it("reaches a reference inside a target under each global's lock", () => {
    const r2 =
      'strucpp::iec_ref_lock(GS->with_lock([&](auto* __glk){ return (*__glk).RI; }), "gs.ri", strucpp::iec_site{"PA", 46}, [&](auto* __glk){ return (*__glk).R2; })';
    expect(race.cppCode).toContain(
      `X = strucpp::iec_ref_read(${r2}, "gs.ri.r2", strucpp::iec_site{"PA", 46});`,
    );
    // Rebound under the lock of gin, the global r2 lives in
    expect(race.cppCode).toContain(
      'strucpp::iec_ref_lock(GS->with_lock([&](auto* __glk){ return (*__glk).RI; }), "gs.ri", strucpp::iec_site{"PB", 61}, [&](auto* __glk){ strucpp::iec_bind_shared((*__glk).R2, G4->value, *G4); });',
    );
    // ADR: the target, not the reference
    expect(values.cppCode).toContain(
      'P = &(strucpp::iec_ref(strucpp::iec_ref_lock(LS.RI, "ls.ri", strucpp::iec_site{"PA", 54}, [&](auto* __glk){ return (*__glk).R2; }), "ls.ri.r2", strucpp::iec_site{"PA", 54}));',
    );
    expect(race.cppCode).not.toContain("strucpp::iec_ref((*__glk).RI");
  });

  it("takes the lock for THIS.r and SUPER.rb", () => {
    expect(values.cppCode).toContain(
      'strucpp::iec_ref_read(this->R, "THIS.R", strucpp::iec_site{"FBT", 25})',
    );
    expect(values.cppCode).toContain(
      'strucpp::iec_ref_store(FB0::RB, "SUPER.rb", strucpp::iec_site{"FBT", 28}, ',
    );
    expect(values.cppCode).toContain(
      'strucpp::iec_ref_lock(this->RI, "THIS.ri", strucpp::iec_site{"FBT", 26}, [&](auto* __glk){ (*__glk).A = ',
    );
    expect(values.cppCode).not.toMatch(/this->R = |FB0::RB = /);
  });

  it("calls a callee holding a reference member before the target's lock", () => {
    expect(race.cppCode).toMatch(
      /const auto (__gri_\d+) = strucpp::iec_snapshot\(F\(H\)\);\s*\{\s*auto (__gwv_\d+) = RUNS;\s*GA->with_lock\(\[&\]\(auto\* __glk\)\{ strucpp::iec_at\(\(\*__glk\)\.ARR, strucpp::iec_site\{"PA", \d+\}, \1\) = \2; \}\);/,
    );
  });

  it("leaves THIS.r unlocked in a unit binding no reference into a shared global", () => {
    const r = compile(
      `FUNCTION_BLOCK FBX
VAR_INPUT r : REFERENCE TO DINT; END_VAR
THIS.r := THIS.r + 1;
END_FUNCTION_BLOCK
`,
      { headerFileName: "generated.hpp" },
    );
    expect(r.errors).toEqual([]);
    expect(r.cppCode).toContain(
      'strucpp::iec_ref(this->R, "r", strucpp::iec_site{"FBX", 3}) = strucpp::iec_add<DINT_t>({strucpp::iec_ref(this->R, "r", strucpp::iec_site{"FBX", 3}), 1});',
    );
  });

  describe.skipIf(!hasGpp)("built and run", () => {
    let dir: string;
    beforeAll(() => {
      dir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-s20-refrest-"));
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

    // x1 g2 43; x2 44+1; x3 gin2.arr[1] 1007; x4 g2 after +101; x5 gin2.a;
    // x6 fi.o 34+34+68; x7 g3; x8 gin.a; g1; g2 after f's THIS.ri.r2
    const EXPECTED = "43 45 1007 145 5 136 68 1 11 146";
    for (const threaded of [false, true]) {
      it(`writes and reads the bound targets (${threaded ? "threaded" : "plain"})`, () => {
        expect(build(VALUES, VALUES_MAIN, threaded).trim()).toBe(EXPECTED);
      }, 120000);
    }

    it("runs two tasks without a data race, a deadlock or a mixed target in a threaded build", () => {
      const out = build(RACE, RACE_MAIN, true, hasTsan(dir));
      expect(out).not.toContain("ThreadSanitizer");
      expect(out.trim()).toBe("20000 20000 20000");
    }, 300000);

    it("runs two tasks without STRUCPP_THREADED", () => {
      expect(build(RACE, RACE_MAIN, false).trim()).toBe("20000 20000 20000");
    }, 300000);
  });
});
