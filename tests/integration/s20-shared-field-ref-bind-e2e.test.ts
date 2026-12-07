// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * E2E: REF= into a `REFERENCE TO` member or element of a composite
 * CONFIGURATION global (`gs.r REF= g`, `gs.arr[i].r REF= g`) binds the member
 * itself, under that global's lock, not the copy `with_lock` returns (g++
 * failed on `iec_bind_shared` of an rvalue; `gs.r REF= lv` bound the copy and
 * did nothing). An index reading another global is read before the lock.
 * A REF= of a shared global into a plain reference whose accesses take the
 * global's lock does not warn "not serialized". Built and run plain and with
 * STRUCPP_THREADED.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { execSync } from "child_process";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile } from "../../src/index.js";
import { hasGpp, RUNTIME_INCLUDE_PATH } from "./test-helpers.js";

const TYPES = `TYPE THS : STRUCT r : REFERENCE TO DINT; END_STRUCT END_TYPE
TYPE TGS : STRUCT r : REFERENCE TO DINT; arr : ARRAY[0..1] OF THS; n : INT; END_STRUCT END_TYPE
`;

const VALUES = `${TYPES}CONFIGURATION Cfg
VAR_GLOBAL g : DINT := 5; g2 : DINT := 50; gs : TGS; gs2 : TGS; END_VAR
RESOURCE R ON PLC
TASK T1(INTERVAL := T#10ms, PRIORITY := 1);
PROGRAM ia WITH T1 : PA;
END_RESOURCE
END_CONFIGURATION
PROGRAM PA
VAR_EXTERNAL g : DINT; g2 : DINT; gs : TGS; gs2 : TGS; END_VAR
VAR lv : DINT := 3; ls : TGS; i : INT := 1; a : DINT; b : DINT; c : DINT; d : DINT; e : DINT; END_VAR
gs.r REF= g;
gs.r := 7;
a := g;
gs.r REF= lv;
gs.r := 11;
b := gs.r + g;
gs.arr[i].r REF= g;
gs.arr[i].r := gs.arr[i].r + 1;
c := g;
gs.arr[gs2.n].r REF= g2;
gs.arr[0].r := 51;
d := g2;
ls.r REF= g;
ls.r := 9;
e := g;
END_PROGRAM
`;

const VALUES_MAIN = `#include "generated.hpp"
#include <cstdio>
strucpp::Configuration_CFG g_config;
int main() {
    g_config.IA.run();
    std::printf("%d %d %d %d %d %d\\n", (int)g_config.IA.A.get(), (int)g_config.IA.LV.get(),
                (int)g_config.IA.B.get(), (int)g_config.IA.C.get(), (int)g_config.IA.D.get(),
                (int)g_config.IA.E.get());
    return 0;
}
`;

/** Two tasks binding into each other's global, an index read from the other. */
const ORDER = `${TYPES}CONFIGURATION Cfg
VAR_GLOBAL g : DINT; gs : TGS; gs2 : TGS; END_VAR
RESOURCE R ON PLC
TASK T1(INTERVAL := T#10ms, PRIORITY := 1);
TASK T2(INTERVAL := T#10ms, PRIORITY := 2);
PROGRAM ia WITH T1 : PA;
PROGRAM ib WITH T2 : PB;
END_RESOURCE
END_CONFIGURATION
PROGRAM PA
VAR_EXTERNAL g : DINT; gs : TGS; gs2 : TGS; END_VAR
VAR runs : DINT; END_VAR
gs.arr[gs2.n].r REF= g;
gs.n := 1;
runs := runs + 1;
END_PROGRAM
PROGRAM PB
VAR_EXTERNAL g : DINT; gs : TGS; gs2 : TGS; END_VAR
VAR runs : DINT; END_VAR
gs2.arr[gs.n].r REF= g;
gs2.n := 1;
runs := runs + 1;
END_PROGRAM
`;

const ORDER_MAIN = `#include "generated.hpp"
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

const NOT_SERIALIZED = /^REF= of the shared global 'g'.*not serialized/;

describe("S20 item 65: REF= into a member of a composite shared global", () => {
  it("binds the member in place under the global's lock", () => {
    const r = compile(VALUES, { headerFileName: "generated.hpp" });
    expect(r.errors).toEqual([]);
    expect(r.cppCode).toContain(
      "GS->with_lock([&](auto* __glk) { strucpp::iec_bind_shared((*__glk).R, G->value, *G); });",
    );
    expect(r.cppCode).toContain(
      "GS->with_lock([&](auto* __glk) { (*__glk).R.bind(LV); });",
    );
    expect(r.cppCode).toContain(
      'GS->with_lock([&](auto* __glk) { strucpp::iec_bind_shared(strucpp::iec_at((*__glk).ARR, strucpp::iec_site{"PA", 19}, I).R, G->value, *G); });',
    );
    // gs2.n is read before gs's lock is taken
    expect(r.cppCode).toMatch(
      /\{ const auto (__gri_\d+) = strucpp::iec_snapshot\(GS2->with_lock\(\[&\]\(auto\* __glk\)\{ return \(\*__glk\)\.N; \}\)\); GS->with_lock\(\[&\]\(auto\* __glk\) \{ strucpp::iec_bind_shared\(strucpp::iec_at\(\(\*__glk\)\.ARR, strucpp::iec_site\{"PA", 22\}, \1\)\.R, G2->value, \*G2\); \}\); \}/,
    );
    expect(r.cppCode).toContain(
      "strucpp::iec_bind_shared(LS.R, G->value, *G);",
    );
  });

  it("warns 'not serialized' only where accesses through the reference skip the lock", () => {
    const r = compile(
      `${TYPES}CONFIGURATION Cfg
VAR_GLOBAL g : DINT; gs : TGS; gr : REFERENCE TO DINT; END_VAR
RESOURCE R ON PLC
TASK T1(INTERVAL := T#10ms, PRIORITY := 1);
TASK T2(INTERVAL := T#10ms, PRIORITY := 2);
PROGRAM ia WITH T1 : PA;
PROGRAM ib WITH T2 : PB;
END_RESOURCE
END_CONFIGURATION
PROGRAM PA
VAR_EXTERNAL g : DINT; gs : TGS; gr : REFERENCE TO DINT; END_VAR
VAR lr : REFERENCE TO DINT; p : POINTER TO DINT; END_VAR
gr REF= g;
lr REF= g;
gs.r REF= g;
p := ADR(g);
END_PROGRAM
PROGRAM PB
VAR_EXTERNAL g : DINT; gr : REFERENCE TO DINT; END_VAR
gr REF= g;
g := gr + 1;
END_PROGRAM
`,
      { headerFileName: "generated.hpp" },
    );
    expect(r.errors).toEqual([]);
    const lines = r.warnings
      .filter((w) => /not serialized/.test(w.message))
      .map((w) => w.line);
    // gs.r REF= g (accesses through gs.r skip g's lock) and ADR(g) still warn
    expect(lines).toEqual([17, 18]);
    expect(
      r.warnings.filter((w) => NOT_SERIALIZED.test(w.message)),
    ).toHaveLength(1);
    expect(r.cppCode).toContain(
      'strucpp::iec_ref_read(GR->read(), "gr", strucpp::iec_site{"PB", 23})',
    );
    expect(r.cppCode).toContain("strucpp::iec_bind_shared(LR, G->value, *G);");
  });

  describe.skipIf(!hasGpp)("built and run", () => {
    let dir: string;
    beforeAll(() => {
      dir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-s20-fieldref-"));
    });
    afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));

    const build = (source: string, main: string, threaded: boolean): string => {
      const r = compile(source, { headerFileName: "generated.hpp" });
      expect(r.errors).toEqual([]);
      fs.writeFileSync(path.join(dir, "generated.hpp"), r.headerCode);
      fs.writeFileSync(path.join(dir, "generated.cpp"), r.cppCode);
      fs.writeFileSync(path.join(dir, "main.cpp"), main);
      const exe = path.join(dir, threaded ? "t" : "u");
      execSync(
        `g++ -std=c++17 ${threaded ? "-DSTRUCPP_THREADED -pthread" : ""} -O1 ` +
          `-I"${RUNTIME_INCLUDE_PATH}" -I"${dir}" "${path.join(dir, "generated.cpp")}" ` +
          `"${path.join(dir, "main.cpp")}" -o "${exe}" 2>&1`,
        { encoding: "utf-8" },
      );
      return execSync(`"${exe}" 2>&1`, { encoding: "utf-8", timeout: 120000 });
    };

    // a: g via gs.r; lv, b: gs.r rebound to lv (11 + g's 7); c: g via
    // gs.arr[1].r (7 + 1); d: g2 via gs.arr[gs2.n].r; e: g via ls.r
    for (const threaded of [false, true]) {
      it(`writes and reads the bound targets (${threaded ? "threaded" : "plain"})`, () => {
        expect(build(VALUES, VALUES_MAIN, threaded).trim()).toBe(
          "7 11 18 8 51 9",
        );
      }, 120000);

      it(`binds across two tasks without deadlock (${threaded ? "threaded" : "plain"})`, () => {
        expect(build(ORDER, ORDER_MAIN, threaded).trim()).toBe("20000 20000");
      }, 240000);
    }
  });
});
