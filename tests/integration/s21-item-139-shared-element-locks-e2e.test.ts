// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * E2E for S21 item 139: shared ARRAY globals and pointers to a STRUCT.
 * An index of a shared global is read where it stands, not ahead of the
 * statement; one that reaches another lock through a PROPERTY getter or a
 * REFERENCE TO member is read before the target's lock; a FUNCTION output
 * into an element or bit reads its index once, outside the lock, and stores
 * into the same element; and `EN` guards the copy-in.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { execSync } from "child_process";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import {
  compile as compileWith,
  type CompileOptions,
} from "../../src/index.js";
import { discoverStlibs } from "../../src/node/library-loader.js";
import { hasGpp, RUNTIME_INCLUDE_PATH, runProgram } from "./test-helpers.js";

/** Whether `code` runs `call` inside a `with_lock` of `outer`. */
function callsUnderLock(code: string, outer: string, call: RegExp): boolean {
  const open = new RegExp(`\\b${outer}->with_lock\\(`, "g");
  for (let m = open.exec(code); m !== null; m = open.exec(code)) {
    let depth = 1;
    let i = m.index + m[0].length;
    for (; i < code.length && depth > 0; i++) {
      if (code[i] === "(") depth++;
      else if (code[i] === ")") depth--;
    }
    if (call.test(code.slice(m.index + m[0].length, i))) return true;
  }
  return false;
}

const GLOBALS = `VAR_GLOBAL
  ga : ARRAY[0..3] OF DINT := [7, 8, 9, 10];
  gb : ARRAY[0..2] OF DINT := [2, 0, 0];
  gbits : ARRAY[0..2] OF BYTE := [0, 0, 0];
  gp : POINTER TO DINT;
  gq : ARRAY[0..2] OF POINTER TO DINT;
  n : DINT := 0;
END_VAR`;

const EXTERNALS = `VAR_EXTERNAL
  ga : ARRAY[0..3] OF DINT; gb : ARRAY[0..2] OF DINT;
  gbits : ARRAY[0..2] OF BYTE; gp : POINTER TO DINT;
  gq : ARRAY[0..2] OF POINTER TO DINT; n : DINT;
END_VAR`;

/** The FG block and LS STRUCT the program declares: a getter and a member reference. */
const FG_LS = `FUNCTION_BLOCK FG
VAR_EXTERNAL gb : ARRAY[0..2] OF DINT; END_VAR
PROPERTY Q : DINT
GET
  Q := gb[0];
END_GET
END_PROPERTY
END_FUNCTION_BLOCK
TYPE LS : STRUCT r : REFERENCE TO DINT; END_STRUCT END_TYPE`;

const HELPERS = `FUNCTION Bump : DINT
VAR_EXTERNAL gb : ARRAY[0..2] OF DINT; END_VAR
gb[1] := gb[1] + 1;
Bump := 10;
END_FUNCTION
FUNCTION Tick : DINT
VAR_EXTERNAL n : DINT; END_VAR
n := n + 1;
Tick := 1;
END_FUNCTION
FUNCTION OutD : DINT
VAR_OUTPUT o : DINT; END_VAR
o := 99;
OutD := 0;
END_FUNCTION
FUNCTION OutB : BOOL
VAR_OUTPUT o : BOOL; END_VAR
o := TRUE;
OutB := TRUE;
END_FUNCTION
FUNCTION Use : DINT
VAR_INPUT a : DINT; b : DINT; END_VAR
Use := a + b;
END_FUNCTION`;

function source(body: string, extra = FG_LS, vars = ""): string {
  return `${HELPERS}
${extra}
CONFIGURATION Cfg
${GLOBALS}
  RESOURCE R ON PLC
    TASK T1(INTERVAL := T#10ms, PRIORITY := 1);
    PROGRAM P WITH T1 : PA;
  END_RESOURCE
END_CONFIGURATION
PROGRAM PA
${EXTERNALS}
VAR
  r : DINT; r2 : DINT; z : BOOL; f : FG; ls : LS; p : POINTER TO DINT;
  a : ARRAY[0..2] OF DINT := [0, 0, 0]; ${vars}
END_VAR
${body}
END_PROGRAM
`;
}

const MAIN = `#include "generated.hpp"
#include <cstdio>
strucpp::Configuration_CFG g_config;
int main() {
    g_config.P.run();
    std::printf("%d %d %d %d %d %d %d %d %d %d %d\\n",
        (int)g_config.P.R.get(), (int)g_config.P.R2.get(), (int)g_config.P.Z.get(),
        (int)strucpp::GA.value[0], (int)strucpp::GA.value[1],
        (int)strucpp::GA.value[2], (int)strucpp::GA.value[3],
        (int)strucpp::GB.value[0], (int)strucpp::GB.value[1],
        (int)strucpp::GBITS.value[0], (int)strucpp::N.read());
    return 0;
}
`;

/** What the command line loads. */
const BUNDLED = discoverStlibs(path.resolve(__dirname, "../../libs"));

describe.each([
  ["without libraries", []],
  ["with the bundled archives", BUNDLED],
])(
  "S21 item 139: shared element reads and output arguments, %s",
  (_what, libraries) => {
    const compile = (
      st: string,
      options: Partial<CompileOptions>,
    ): ReturnType<typeof compileWith> =>
      compileWith(st, { ...options, libraries });

    describe("generated code", () => {
      it("reads an index of a shared array where it stands", () => {
        const r = compile(
          source("r := Bump() + ga[gb[1]];\nr2 := Use(Bump(), ga[gb[1]]);"),
          { headerFileName: "generated.hpp" },
        );
        expect(r.errors).toEqual([]);
        // Not read ahead of the statement: inside the expression, after Bump
        expect(r.cppCode).not.toMatch(
          /^\s+const auto __gri_\d+ = strucpp::iec_snapshot\(GB->with_lock/m,
        );
        expect(r.cppCode).toMatch(
          /iec_add<DINT_t>\(\{BUMP\(\), \[&\]\(\) -> decltype\(auto\) \{ const auto __gri_\d+ = strucpp::iec_snapshot\(GB->with_lock/,
        );
        expect(r.cppCode).toMatch(
          /const auto __sqa\d+_0 = strucpp::iec_snapshot\(BUMP\(\)\); return USE\(__sqa\d+_0, \[&\]/,
        );
      });

      it("reads an index reaching another lock before the target's", () => {
        const r = compile(
          source("ls.r REF= gb[0];\nr := ga[f.Q];\nr2 := ga[ls.r];"),
          {
            headerFileName: "generated.hpp",
          },
        );
        expect(r.errors).toEqual([]);
        for (const call of [/F\.get_Q\(\)/, /iec_ref_read\(LS_\.R/]) {
          expect(callsUnderLock(r.cppCode, "GA", call)).toBe(false);
        }
        // A reference to a STRUCT: the getter before its target's lock
        const ref = compile(
          `FUNCTION_BLOCK FG
VAR_EXTERNAL gb : ARRAY[0..2] OF DINT; END_VAR
PROPERTY Q : DINT
GET
  Q := gb[0];
END_GET
END_PROPERTY
END_FUNCTION_BLOCK
TYPE ST2 : STRUCT arr : ARRAY[0..2] OF DINT; END_STRUCT END_TYPE
CONFIGURATION Cfg
VAR_GLOBAL gb : ARRAY[0..2] OF DINT := [2, 0, 0];
            gs : ST2 := (arr := [1, 2, 3]); END_VAR
RESOURCE R ON PLC
TASK T1(INTERVAL := T#10ms, PRIORITY := 1);
PROGRAM P WITH T1 : PA;
END_RESOURCE
END_CONFIGURATION
PROGRAM PA
VAR_EXTERNAL gb : ARRAY[0..2] OF DINT; gs : ST2; END_VAR
VAR f : FG; lr : REFERENCE TO ST2; z : DINT; END_VAR
lr REF= gs;
z := lr.arr[f.Q];
END_PROGRAM
`,
          { headerFileName: "generated.hpp" },
        );
        expect(ref.errors).toEqual([]);
        expect(ref.cppCode).toMatch(
          /const auto __gri_\d+ = strucpp::iec_snapshot\(F\.get_Q\(\)\); return strucpp::iec_ref_lock\(/,
        );
      });

      it("reads an output's index once, outside the lock, and stores under it", () => {
        const r = compile(
          source(
            "r := OutD(o => ga[Tick()]);\nz := OutB(o => gbits[1].5);\n" +
              "z := OutB(o => a[Tick()].1);\ngq[1] := p;\n" +
              "r2 := OutD(o => gq[Tick()]^);",
          ),
          { headerFileName: "generated.hpp" },
        );
        expect(r.errors).toEqual([]);
        // One Tick per call: its temp is the one stored through
        const ticks = r.cppCode.match(/iec_snapshot\(TICK\(\)\)/g) ?? [];
        expect(ticks.length).toBe(3);
        expect(r.cppCode).toMatch(
          /const auto __gri_\d+ = strucpp::iec_snapshot\(TICK\(\)\); IEC_DINT __gio_\d+; __gio_\d+ = \(\*strucpp::iec_deref\(strucpp::iec_at\(GQ->read\(\), strucpp::iec_site\{"PA", \d+\}, __gri_\d+\)/,
        );
        expect(callsUnderLock(r.cppCode, "GQ", /TICK\(\)/)).toBe(false);
        // A bit of a shared element: read and written under its lock
        expect(r.cppCode).toMatch(/GBITS->with_lock\([^;]*; __bv = [^;]*<< 5/);
        expect(callsUnderLock(r.cppCode, "GA", /TICK\(\)/)).toBe(false);
      });

      it("keeps the copy-in inside the EN guard", () => {
        const r = compile(
          source(
            "r := OutD(EN := gp <> 0, o => gp[Tick()]);\n" +
              "r2 := OutB(EN := gp <> 0, o => gbits[0].3);\n" +
              "z := OutB(EN := gp <> 0, o => ga[gb[0]].1);",
          ),
          { headerFileName: "generated.hpp" },
        );
        expect(r.errors).toEqual([]);
        const guarded = r.cppCode!.indexOf("GP->read() != 0");
        expect(guarded).toBeGreaterThanOrEqual(0);
        const before = r.cppCode!.slice(0, guarded);
        // The index runs in the guarded block, not before it
        expect(before).not.toContain("TICK()");
        expect(before).not.toMatch(/__gio_\d+ = /);
        expect(r.cppCode!.slice(guarded, guarded + 700)).toContain("TICK()");
        // An index reaching another lock is read in the guard too
        const second = r.cppCode!.indexOf("GP->read() != 0", guarded + 1);
        expect(second).toBeGreaterThan(guarded);
        expect(r.cppCode!.slice(guarded, second)).not.toContain(
          "GB->with_lock",
        );
        expect(r.cppCode!.slice(second, second + 900)).toContain(
          "GB->with_lock",
        );
      });

      it("keeps an assignment's EN-guarded index in the guard", () => {
        const r = compile(
          `FUNCTION Tick : DINT
VAR_EXTERNAL gn : DINT; END_VAR
gn := gn + 1;
Tick := 0;
END_FUNCTION
FUNCTION OutD : DINT
VAR_OUTPUT o : DINT; END_VAR
o := 99;
OutD := 7;
END_FUNCTION
CONFIGURATION Cfg
VAR_GLOBAL ga : ARRAY[0..3] OF DINT := [7, 8, 9, 10]; gb : ARRAY[0..2] OF DINT := [2, 0, 0]; gn : DINT := 0; END_VAR
  RESOURCE R ON PLC
    TASK T1(INTERVAL := T#10ms, PRIORITY := 1);
    PROGRAM P WITH T1 : PA;
  END_RESOURCE
END_CONFIGURATION
PROGRAM PA
VAR_EXTERNAL ga : ARRAY[0..3] OF DINT; gb : ARRAY[0..2] OF DINT; gn : DINT; END_VAR
VAR r : DINT; END_VAR
r := OutD(EN := gn <> 0, o => ga[gb[Tick()]]);
END_PROGRAM
`,
          { headerFileName: "generated.hpp" },
        );
        expect(r.errors).toEqual([]);
        const guard = r.cppCode!.indexOf("GN->read() != 0");
        expect(guard).toBeGreaterThanOrEqual(0);
        expect(r.cppCode!.slice(0, guard)).not.toContain("GB->with_lock");
        expect(r.cppCode!.slice(0, guard)).not.toContain("TICK()");
        expect(r.cppCode!.slice(guard, guard + 900)).toContain("GB->with_lock");
      });

      it("copies an output back inside a condition under one index read", () => {
        const r = compile(
          source("IF OutD(o => ga[gb[0]]) <> -1 THEN r := 1; END_IF;"),
          { headerFileName: "generated.hpp" },
        );
        expect(r.errors).toEqual([]);
        // ga[gb[0]] read once, before GA's lock; its store under the lock
        const snapshots = r.cppCode!.match(
          /const auto __gri_\d+ = strucpp::iec_snapshot\(GB->with_lock/g,
        );
        expect(snapshots?.length).toBe(1);
        expect(callsUnderLock(r.cppCode, "GA", /GB->with_lock/)).toBe(false);
        expect(r.cppCode).toMatch(
          /GA->with_lock\(\[&\]\(auto\* __glk\)\{ strucpp::iec_at\(\(\*__glk\), strucpp::iec_site\{"PA", \d+\}, __gri_\d+\) = __gio_\d+; \}\)/,
        );
      });
    });

    describe("review corrections", () => {
      it("reads an FB output's index outside the target's lock with EN", () => {
        const r = compile(
          `FUNCTION_BLOCK FBA VAR_OUTPUT o : DINT; END_VAR o := 99; END_FUNCTION_BLOCK
CONFIGURATION Cfg
VAR_GLOBAL ga : ARRAY[0..3] OF DINT := [1, 8, 9, 10]; gb : ARRAY[0..2] OF DINT := [2, 0, 0]; gv : DINT := 1; END_VAR
  RESOURCE R ON PLC
    TASK T1(INTERVAL := T#10ms, PRIORITY := 1);
    PROGRAM P WITH T1 : PA;
  END_RESOURCE
END_CONFIGURATION
PROGRAM PA
VAR_EXTERNAL ga : ARRAY[0..3] OF DINT; gb : ARRAY[0..2] OF DINT; gv : DINT; END_VAR
VAR fa : FBA; END_VAR
fa(EN := gv <> 0, o => ga[gb[0]]);
END_PROGRAM
`,
          { headerFileName: "generated.hpp" },
        );
        expect(r.errors).toEqual([]);
        expect(callsUnderLock(r.cppCode, "GA", /GB->with_lock/)).toBe(false);
      });
    });

    describe.skipIf(!hasGpp)("built and run", () => {
      let dir: string;
      beforeAll(() => {
        dir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-s21-139-"));
      });
      afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));

      const build = (
        src: string,
        name: string,
        threaded = false,
        main = MAIN,
      ): string => {
        const r = compile(src, { headerFileName: "generated.hpp" });
        expect(r.errors).toEqual([]);
        const out = path.join(dir, name);
        fs.mkdirSync(out, { recursive: true });
        fs.writeFileSync(path.join(out, "generated.hpp"), r.headerCode);
        fs.writeFileSync(path.join(out, "generated.cpp"), r.cppCode);
        fs.writeFileSync(path.join(out, "main.cpp"), main);
        const exe = path.join(out, "run");
        execSync(
          `g++ -std=c++17 ${threaded ? "-DSTRUCPP_THREADED" : ""} -O1 ` +
            `-I"${RUNTIME_INCLUDE_PATH}" -I"${out}" "${path.join(out, "generated.cpp")}" ` +
            `"${path.join(out, "main.cpp")}" -o "${exe}" -pthread 2>&1`,
          { encoding: "utf-8" },
        );
        return runProgram(exe, { timeout: 240000 }).trim();
      };

      it("reads the index at its place in the statement", () => {
        const out = build(
          source("r := Bump() + ga[gb[1]];\nr2 := ga[gb[1]] + Bump();"),
          "order",
        );
        // 10 + ga[1] (gb[1] is 1), then ga[1] + 10
        expect(out.split(" ").slice(0, 2)).toEqual(["18", "18"]);
      });

      it("reads a property or reference index outside the target's lock", () => {
        const out = build(
          source("ls.r REF= gb[0];\nr := ga[f.Q];\nr2 := ga[ls.r];"),
          "locks",
          true,
        );
        // ga[gb[0]] is 9, ga[gb[0]] again is 9
        expect(out.split(" ").slice(0, 2)).toEqual(["9", "9"]);
      });

      it("stores a FUNCTION output into the element its index names", () => {
        const out = build(
          source(
            "r := OutD(o => ga[Tick()]);\nz := OutB(o => gbits[1].5);\n" +
              "z := OutB(o => a[Tick()].1);\np := ADR(ga[2]);\ngq[1] := p;\n" +
              "r2 := OutD(o => gq[Tick()]^);",
          ),
          "outputs",
        );
        // ga[1] = 99; gbits[1] = 32; then Tick names gq[1], ga[2] = 99
        expect(out).toBe("0 0 1 7 99 99 10 2 0 0 3");
      });

      it("does not run the copy-in of an output with EN FALSE", () => {
        const out = build(
          source(
            "r := OutD(EN := gp <> 0, o => gp[Tick()]);\n" +
              "z := OutB(EN := gp <> 0, o => gbits[0].3);\n" +
              "r2 := OutD(EN := gp <> 0, o => a[Tick()]);",
          ),
          "en",
        );
        // A null gp is never dereferenced and Tick never runs
        expect(out).toBe("0 0 0 7 8 9 10 2 0 0 0");
      });

      it("binds an indexed reference output, an in-out and an ADR", () => {
        const out = build(
          `FUNCTION TickN : DINT
VAR_EXTERNAL n : DINT; END_VAR
n := n + 1;
TickN := 1;
END_FUNCTION
FUNCTION OutD : DINT
VAR_OUTPUT o : DINT; END_VAR
o := 99;
OutD := 7;
END_FUNCTION
FUNCTION UseIo : DINT
VAR_IN_OUT io : DINT; END_VAR
io := io + 5;
UseIo := io;
END_FUNCTION
TYPE ST2 : STRUCT arr : ARRAY[0..2] OF DINT; END_STRUCT END_TYPE
CONFIGURATION Cfg
VAR_GLOBAL gst : ST2 := (arr := [4, 5, 6]); ga : ARRAY[0..2] OF DINT := [7, 8, 9]; n : DINT := 0; END_VAR
  RESOURCE R ON PLC
    TASK T1(INTERVAL := T#10ms, PRIORITY := 1);
    PROGRAM P WITH T1 : PA;
  END_RESOURCE
END_CONFIGURATION
PROGRAM PA
VAR_EXTERNAL gst : ST2; ga : ARRAY[0..2] OF DINT; n : DINT; END_VAR
VAR r : DINT; r2 : DINT; lr : REFERENCE TO ST2; p : POINTER TO DINT; END_VAR
lr REF= gst;
r := OutD(o => lr.arr[TickN()]);
r2 := UseIo(io := lr.arr[TickN()]);
p := ADR(lr.arr[TickN()]);
END_PROGRAM
`,
          "refout",
          false,
          `#include "generated.hpp"
#include <cstdio>
strucpp::Configuration_CFG g_config;
int main() {
    g_config.P.run();
    std::printf("%d %d %d %d %d\\n", (int)g_config.P.R.get(), (int)g_config.P.R2.get(),
        (int)strucpp::GST.value.ARR[0], (int)strucpp::GST.value.ARR[1],
        (int)strucpp::GST.value.ARR[2]);
    return 0;
}
`,
        );
        // OutD writes 99; UseIo adds 5 to the element TickN names
        expect(out).toBe("7 104 4 104 6");
      });

      it("reads a converting VAR_IN_OUT's shared index once", () => {
        const out = build(
          `FUNCTION UseL : LINT
VAR_IN_OUT io : LINT; END_VAR
io := io + 100;
UseL := io;
END_FUNCTION
FUNCTION BumpGB : DINT
VAR_EXTERNAL gb : ARRAY[0..2] OF DINT; END_VAR
gb[1] := gb[1] + 1;
BumpGB := gb[1];
END_FUNCTION
CONFIGURATION Cfg
VAR_GLOBAL ga : ARRAY[0..3] OF DINT := [7, 8, 9, 10]; gb : ARRAY[0..2] OF DINT := [2, 0, 0]; END_VAR
  RESOURCE R ON PLC
    TASK T1(INTERVAL := T#10ms, PRIORITY := 1);
    PROGRAM P WITH T1 : PA;
  END_RESOURCE
END_CONFIGURATION
PROGRAM PA
VAR_EXTERNAL ga : ARRAY[0..3] OF DINT; gb : ARRAY[0..2] OF DINT; END_VAR
VAR r : LINT; END_VAR
r := UseL(io := ga[BumpGB()]);
END_PROGRAM
`,
          "inoutconv",
          false,
          `#include "generated.hpp"
#include <cstdio>
strucpp::Configuration_CFG g_config;
int main() {
    g_config.P.run();
    std::printf("%d %d %d %d\\n", (int)strucpp::GB.value[1], (int)strucpp::GA.value[1],
        (int)strucpp::GA.value[2], (int)strucpp::GA.value[3]);
    return 0;
}
`,
        );
        // BumpGB runs once: index 1, ga[1] = 108
        expect(out).toBe("1 108 9 10");
      });

      it("keeps a write's order when its index only seems to take a lock", () => {
        const out = build(
          `FUNCTION Mark : DINT
VAR_INPUT r : DINT; END_VAR
VAR_EXTERNAL n : DINT; END_VAR
n := n + 1;
Mark := r;
END_FUNCTION
FUNCTION ReadN : DINT
VAR_EXTERNAL n : DINT; END_VAR
ReadN := n;
END_FUNCTION
TYPE LS : STRUCT r : REFERENCE TO DINT; END_STRUCT END_TYPE
CONFIGURATION Cfg
VAR_GLOBAL ga : ARRAY[0..2] OF DINT := [7, 8, 9]; gb : ARRAY[0..2] OF DINT := [2, 0, 0]; n : DINT := 0; END_VAR
  RESOURCE R ON PLC
    TASK T1(INTERVAL := T#10ms, PRIORITY := 1);
    PROGRAM P WITH T1 : PA;
  END_RESOURCE
END_CONFIGURATION
PROGRAM PA
VAR_EXTERNAL ga : ARRAY[0..2] OF DINT; gb : ARRAY[0..2] OF DINT; n : DINT; END_VAR
VAR ls : LS; d : DINT; lr : REFERENCE TO DINT; END_VAR
ls.r REF= d;
lr REF= gb[0];
ga[Mark(ls.r)] := ReadN();
END_PROGRAM
`,
          "orderwrite",
          false,
          `#include "generated.hpp"
#include <cstdio>
strucpp::Configuration_CFG g_config;
int main() {
    g_config.P.run();
    std::printf("%d %d\\n", (int)strucpp::GA.value[0], (int)strucpp::N.read());
    return 0;
}
`,
        );
        // The value runs before the index, as before: ga[0] = 0, then Mark
        expect(out).toBe("0 1");
      });

      it("runs no index of an EN-FALSE call, in assignment, FB and fault forms", () => {
        const common = `FUNCTION Tick : DINT
VAR_EXTERNAL gn : DINT; END_VAR
gn := gn + 1;
Tick := 0;
END_FUNCTION
FUNCTION OutD : DINT
VAR_OUTPUT o : DINT; END_VAR
o := 99;
OutD := 7;
END_FUNCTION
FUNCTION_BLOCK FBA
VAR_OUTPUT o : DINT; END_VAR
o := 99;
END_FUNCTION_BLOCK
CONFIGURATION Cfg
VAR_GLOBAL ga : ARRAY[0..3] OF DINT := [7, 8, 9, 10]; gb : ARRAY[0..2] OF DINT := [2, 0, 0];
            gq : ARRAY[0..2] OF POINTER TO DINT; gn : DINT := 0; END_VAR
  RESOURCE R ON PLC
    TASK T1(INTERVAL := T#10ms, PRIORITY := 1);
    PROGRAM P WITH T1 : PA;
  END_RESOURCE
END_CONFIGURATION
PROGRAM PA
VAR_EXTERNAL ga : ARRAY[0..3] OF DINT; gb : ARRAY[0..2] OF DINT;
              gq : ARRAY[0..2] OF POINTER TO DINT; gn : DINT; END_VAR
VAR r : DINT; fa : FBA; END_VAR
`;
        const main = `#include "generated.hpp"
#include <cstdio>
strucpp::Configuration_CFG g_config;
int main() {
    g_config.P.run();
    std::printf("%d %d %d %d %d\\n", (int)g_config.P.R.get(),
        (int)strucpp::GA.value[0], (int)strucpp::GA.value[1],
        (int)strucpp::GA.value[3], (int)strucpp::GN.read());
    return 0;
}
`;
        const bodies = [
          "r := OutD(EN := gn <> 0, o => ga[gb[Tick()]]);",
          "fa(EN := gn <> 0, o => ga[gb[Tick()]]);",
          "r := OutD(EN := gn <> 0, o => gq[Tick()]^);",
        ];
        for (const [i, body] of bodies.entries()) {
          const out = build(
            common + body + "\nEND_PROGRAM\n",
            `enfalse${i}`,
            false,
            main,
          );
          expect(out).toBe("0 7 8 10 0");
        }
      });

      it("binds an FB in-out to an indexed reference element", () => {
        const out = build(
          `FUNCTION_BLOCK FBIO
VAR_IN_OUT io : DINT; END_VAR
io := io + 5;
END_FUNCTION_BLOCK
TYPE ST2 : STRUCT arr : ARRAY[0..2] OF DINT; END_STRUCT END_TYPE
CONFIGURATION Cfg
VAR_GLOBAL gst : ST2 := (arr := [4, 5, 6]); gb : ARRAY[0..2] OF DINT := [2, 0, 0]; END_VAR
  RESOURCE R ON PLC
    TASK T1(INTERVAL := T#10ms, PRIORITY := 1);
    PROGRAM P WITH T1 : PA;
  END_RESOURCE
END_CONFIGURATION
PROGRAM PA
VAR_EXTERNAL gst : ST2; gb : ARRAY[0..2] OF DINT; END_VAR
VAR fa : FBIO; lr : REFERENCE TO ST2; END_VAR
lr REF= gst;
fa(io := lr.arr[gb[0]]);
END_PROGRAM
`,
          "fbinoutref",
          false,
          `#include "generated.hpp"
#include <cstdio>
strucpp::Configuration_CFG g_config;
int main() {
    g_config.P.run();
    std::printf("%d %d %d\\n", (int)strucpp::GST.value.ARR[0],
        (int)strucpp::GST.value.ARR[1], (int)strucpp::GST.value.ARR[2]);
    return 0;
}
`,
        );
        // gb[0] is 2: the in-out adds 5 to arr[2]
        expect(out).toBe("4 5 11");
      });

      it("does not nest locks between two tasks taking them in opposite orders", () => {
        const src = `${FG_LS}
CONFIGURATION Cfg
${GLOBALS}
  RESOURCE R ON PLC
    TASK T1(INTERVAL := T#10ms, PRIORITY := 1);
    TASK T2(INTERVAL := T#10ms, PRIORITY := 2);
    PROGRAM P WITH T1 : PA;
    PROGRAM Q WITH T2 : PB;
  END_RESOURCE
END_CONFIGURATION
PROGRAM PA
${EXTERNALS}
VAR f : FG; r : DINT; END_VAR
r := ga[f.Q];
END_PROGRAM
PROGRAM PB
${EXTERNALS}
VAR r : DINT; END_VAR
r := gb[ga[2] - 7];
END_PROGRAM
`;
        const main = `#include "generated.hpp"
#include <cstdio>
#include <thread>
strucpp::Configuration_CFG g_config;
int main() {
#ifdef STRUCPP_THREADED
    std::thread ta([&] { for (int i = 0; i < 2000; ++i) g_config.P.run(); });
    std::thread tb([&] { for (int i = 0; i < 2000; ++i) g_config.Q.run(); });
    ta.join();
    tb.join();
#else
    for (int i = 0; i < 2000; ++i) { g_config.P.run(); g_config.Q.run(); }
#endif
    std::printf("%d %d\\n", (int)g_config.P.R.get(), (int)g_config.Q.R.get());
    return 0;
}
`;
        const out = build(src, "tasks", true, main);
        // ga[gb[0]] = 9, gb[ga[2] - 7] = gb[2] = 0
        expect(out).toBe("9 0");
      });
    });
  },
);
