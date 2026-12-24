// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * E2E (STRUCPP_THREADED): accesses through a `REFERENCE TO` member of a shared
 * CONFIGURATION global that another PROGRAM binds again. Each takes the lock
 * of the target, whichever POU contains the REF=,
 * and a statement reaching one element twice by indices only known at run time
 * (`gs.arr[F()].r := gs.arr[F()].r + 1`) reads its binding once.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { execSync } from "child_process";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile } from "../../src/index.js";
import {
  RUNTIME_INCLUDE_PATH,
  hasGpp,
  runProgramMerged,
} from "./test-helpers.js";

const RUNS = 100000;

const TYPES = `TYPE TS : STRUCT r : REFERENCE TO DINT; pad : DINT; END_STRUCT END_TYPE
TYPE TIN : STRUCT r : REFERENCE TO DINT; a : DINT; END_STRUCT END_TYPE
TYPE TG : STRUCT arr : ARRAY[0..1] OF TS; m : ARRAY[0..1, 0..1] OF TS; ri : REFERENCE TO TIN; END_STRUCT END_TYPE
FUNCTION F : INT
VAR_INPUT k : INT; END_VAR
F := k;
END_FUNCTION
`;

const GLOBALS =
  "a1 : DINT; a2 : DINT; b1 : DINT; b2 : DINT; c1 : DINT; c2 : DINT; gs : TG; gin : TIN;";

const configuration = (programs: string): string => `CONFIGURATION Cfg
VAR_GLOBAL ${GLOBALS} END_VAR
RESOURCE Res ON PLC
TASK T1(INTERVAL := T#10ms, PRIORITY := 1);
TASK T2(INTERVAL := T#10ms, PRIORITY := 2);
${programs}
END_RESOURCE
END_CONFIGURATION
`;

/** PROGRAM Main runs `main`; PROGRAM Flip runs `flip` with n counting its runs. */
const twoTasks = (
  main: string,
  flip: string,
  pous = "",
  mainVars = "",
  flipVars = "",
): string => `${TYPES}${pous}${configuration(
  "PROGRAM ia WITH T1 : Main;\nPROGRAM ib WITH T2 : Flip;",
)}PROGRAM Main
VAR_EXTERNAL gs : TG; gin : TIN; END_VAR
VAR i : INT := 1; ${mainVars} END_VAR
${main}
END_PROGRAM
PROGRAM Flip
VAR_EXTERNAL ${GLOBALS} END_VAR
VAR n : DINT; ${flipVars} END_VAR
n := n + 1;
${flip}
END_PROGRAM
`;

/** Binds `target` to the globals `x1` and `x2` in turn. */
const rebind = (target: string, x: string): string =>
  `IF n MOD 2 = 0 THEN ${target} REF= ${x}1; ELSE ${target} REF= ${x}2; END_IF;`;

/** Flip once, then Main RUNS times while Flip runs; the sum of each pair of globals. */
const RACE_MAIN = `#include "generated.hpp"
#include <atomic>
#include <cstdio>
#include <thread>
strucpp::Configuration_CFG g_config;
int main() {
    g_config.IB.run();
    std::atomic<bool> stop{false};
    std::thread flip([&] { while (!stop) g_config.IB.run(); });
    std::thread count([&] { for (int i = 0; i < ${RUNS}; ++i) g_config.IA.run(); });
    count.join();
    stop = true;
    flip.join();
    std::printf("%d %d %d\\n", (int)strucpp::A1.value.get() + (int)strucpp::A2.value.get(),
                (int)strucpp::B1.value.get() + (int)strucpp::B2.value.get(),
                (int)strucpp::C1.value.get() + (int)strucpp::C2.value.get());
    return 0;
}
`;

const cpp = (source: string): string => {
  const r = compile(source, { headerFileName: "generated.hpp" });
  expect(r.errors).toEqual([]);
  return r.cppCode;
};

let dir = "";
const run = (source: string, main: string, threaded: boolean): string => {
  const own = fs.mkdtempSync(path.join(dir, "p-"));
  const r = compile(source, { headerFileName: "generated.hpp" });
  expect(r.errors).toEqual([]);
  fs.writeFileSync(path.join(own, "generated.hpp"), r.headerCode);
  fs.writeFileSync(path.join(own, "generated.cpp"), r.cppCode);
  fs.writeFileSync(path.join(own, "main.cpp"), main);
  const exe = path.join(own, "prog");
  execSync(
    `g++ -std=c++17 -O1 ${threaded ? "-DSTRUCPP_THREADED" : ""} -I"${RUNTIME_INCLUDE_PATH}" -I"${own}" ` +
      `"${path.join(own, "generated.cpp")}" "${path.join(own, "main.cpp")}" -o "${exe}" -pthread 2>&1`,
    { encoding: "utf-8" },
  );
  return runProgramMerged(exe, { timeout: 120000 }).trim();
};

beforeAll(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-reflocks-"));
});
afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));

describe("a member reference another POU binds", () => {
  const COUNT = "gs.arr[0].r := gs.arr[0].r + 1;";
  const USE = `FUNCTION_BLOCK Use
VAR_IN_OUT io : TS; END_VAR
io.r := io.r + 1;
END_FUNCTION_BLOCK
`;
  const LOCKED = /iec_ref_store\((__grb_\d+), "gs\.arr\.r"/;
  const LOCKED_INOUT = 'strucpp::iec_ref_store((*IO).R, "io.r"';

  it("is reached under its target's lock when only another PROGRAM binds it", () => {
    expect(cpp(twoTasks(COUNT, rebind("gs.arr[0].r", "a")))).toMatch(LOCKED);
  });

  it("is when a block binds it through its VAR_IN_OUT", () => {
    const bind = `FUNCTION_BLOCK Bind
VAR_EXTERNAL a1 : DINT; END_VAR
VAR_IN_OUT io : TS; END_VAR
io.r REF= a1;
END_FUNCTION_BLOCK
`;
    const flip = "b(io := gs.arr[0]);";
    expect(cpp(twoTasks(COUNT, flip, bind, "", "b : Bind;"))).toMatch(LOCKED);
    expect(
      cpp(
        twoTasks(
          "u(io := gs.arr[0]);",
          flip,
          USE + bind,
          "u : Use;",
          "b : Bind;",
        ),
      ),
    ).toContain(LOCKED_INOUT);
  });

  it.each([
    ["REF=", "lr : REFERENCE TO TS;", "lr REF= gs.arr[0]; lr.r REF= a1;"],
    [
      "REF= in its declaration",
      "lr : REFERENCE TO TG REF= gs;",
      "lr.arr[0].r REF= a1;",
    ],
    ["a copied STRUCT", "ls : TS;", "ls.r REF= a1; gs.arr[0] := ls;"],
  ])("is when it is bound through %s", (_, vars, flip) => {
    expect(
      cpp(twoTasks("u(io := gs.arr[0]);", flip, USE, "u : Use;", vars)),
    ).toContain(LOCKED_INOUT);
  });

  it("is when a pointer to its STRUCT binds it", () => {
    const flip = "p := ADR(gs.arr[0]); p^.r REF= a1;";
    expect(cpp(twoTasks(COUNT, flip, "", "", "p : POINTER TO TS;"))).toMatch(
      LOCKED,
    );
  });

  it("takes no lock when no POU binds into a shared global", () => {
    const code = cpp(
      twoTasks(COUNT, "gs.arr[0].r REF= x;", "", "", "x : DINT;"),
    );
    expect(code).not.toContain("iec_ref_store");
  });

  it("ends on references bound in a circle", () => {
    const code =
      cpp(`TYPE TN : STRUCT next : REFERENCE TO TN; prev : REFERENCE TO TN; r : REFERENCE TO DINT; END_STRUCT END_TYPE
CONFIGURATION Cfg
VAR_GLOBAL a1 : DINT; END_VAR
RESOURCE Res ON PLC
TASK T1(INTERVAL := T#10ms, PRIORITY := 1);
PROGRAM ia WITH T1 : Main;
END_RESOURCE
END_CONFIGURATION
PROGRAM Main
VAR_EXTERNAL a1 : DINT; END_VAR
VAR x : TN; y : TN; END_VAR
x.next REF= y; y.prev REF= x; x.prev REF= y; y.next REF= x;
x.r REF= a1;
y.next.r := y.next.r + 1;
END_PROGRAM
`);
    expect(code).toContain('"y.next.r"');
    expect(code).toContain("iec_ref_store");
  });

  it.skipIf(!hasGpp)(
    "loses no increment while another task binds it",
    () => {
      const source = twoTasks(
        `${COUNT}
gs.ri.r := gs.ri.r + 1;
gs.m[1, 0].r := gs.m[1, 0].r + 1;`,
        `gs.ri REF= gin;
${rebind("gs.arr[0].r", "a")}
${rebind("gin.r", "b")}
${rebind("gs.m[1, 0].r", "c")}`,
      );
      expect(run(source, RACE_MAIN, true)).toBe(`${RUNS} ${RUNS} ${RUNS}`);
    },
    180000,
  );
});

describe("a member reference reached by indices known only at run time", () => {
  it("reads each element's binding once per statement", () => {
    const code = cpp(
      twoTasks(
        "gs.arr[F(0)].r := gs.arr[F(0)].r + 1;",
        rebind("gs.arr[0].r", "a"),
      ),
    );
    const memo = /auto (__grb_\d+) = strucpp::iec_bindings<2, 1>\(/.exec(code);
    expect(memo).not.toBeNull();
    expect(code).toContain(`iec_ref_read(${memo![1]!}(F(0)), "gs.arr.r"`);
    expect(code).toContain(`iec_ref_store(${memo![1]!}(F(0)), "gs.arr.r"`);
  });

  it("reads different literal elements as they stand", () => {
    const code = cpp(
      twoTasks("gs.arr[0].r := gs.arr[1].r + 1;", rebind("gs.arr[0].r", "a")),
    );
    expect(code).not.toContain("iec_bindings");
  });

  describe.skipIf(!hasGpp)("built and run", () => {
    it("loses no increment while another task binds it", () => {
      const source = twoTasks(
        `gs.arr[F(0)].r := gs.arr[F(0)].r + 1;
gs.arr[i].r := gs.arr[1].r + 1;
IF gs.ri.r >= 0 THEN gs.m[F(1), i - 1].r := gs.m[i, F(0)].r + 1; END_IF;`,
        `gs.ri REF= gin;
gin.r REF= a1;
${rebind("gs.arr[0].r", "a")}
${rebind("gs.arr[1].r", "b")}
${rebind("gs.m[1, 0].r", "c")}`,
      );
      expect(run(source, RACE_MAIN, true)).toBe(`${RUNS} ${RUNS} ${RUNS}`);
    }, 180000);

    // Next counts its calls: 1, then 0, 1, ...; Rebind binds arr[0] to c1
    const VALUES = `${TYPES}FUNCTION_BLOCK Counter
VAR_OUTPUT n : INT; END_VAR
METHOD Next : INT
n := n + 1;
Next := n MOD 2;
END_METHOD
END_FUNCTION_BLOCK
FUNCTION Rebind : INT
VAR_EXTERNAL gs : TG; c1 : DINT; END_VAR
gs.arr[0].r REF= c1;
Rebind := 0;
END_FUNCTION
${configuration("PROGRAM ia WITH T1 : Main;")}PROGRAM Main
VAR_EXTERNAL ${GLOBALS} END_VAR
VAR c : Counter; calls : INT; x : DINT; u : ULINT := 1; END_VAR
a1 := 10; b1 := 20; c1 := 30;
gs.ri REF= gin;
gin.r REF= b1;
gs.arr[0].r REF= a1;
gs.arr[1].r REF= b1;
gs.arr[c.Next()].r := gs.arr[c.Next()].r * 100 + gs.arr[c.Next()].r;
calls := c.n;
IF gs.arr[F(1)].r = gs.arr[u].r AND gs.arr[F(0)].r = a1 THEN x := 1; END_IF;
gs.arr[Rebind()].r := gs.arr[0].r + 5;
END_PROGRAM
`;
    const VALUES_MAIN = `#include "generated.hpp"
#include <cstdio>
strucpp::Configuration_CFG g_config;
int main() {
    g_config.IA.run();
    std::printf("%d %d %d %d %d\\n", (int)strucpp::A1.value.get(), (int)strucpp::B1.value.get(),
                (int)strucpp::C1.value.get(), (int)g_config.IA.CALLS.get(), (int)g_config.IA.X.get());
    return 0;
}
`;
    // value first: arr[1] and arr[0] read, then the store into arr[1]; Rebind runs before the value is read
    for (const threaded of [false, true]) {
      it(`runs each index call once, in order (${threaded ? "threaded" : "plain"})`, () => {
        expect(run(VALUES, VALUES_MAIN, threaded)).toBe("10 2010 35 3 1");
      }, 120000);
    }
  });
});
