// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * E2E (STRUCPP_THREADED): an index of a shared global that calls a METHOD,
 * ACTION or block body is read before the target's lock only when what that
 * call runs may reach another shared global, not when another METHOD of the
 * same block does.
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

const SOURCE = `TYPE ST : STRUCT a : DINT; arr : ARRAY[0..3] OF DINT; END_STRUCT END_TYPE
FUNCTION_BLOCK Obj
VAR_EXTERNAL g2 : ST; END_VAR
VAR k : DINT := 1; END_VAR
METHOD PUBLIC Cheap : DINT
Cheap := k;
END_METHOD
METHOD PUBLIC Other : DINT
Other := g2.a;
END_METHOD
METHOD PUBLIC Ladder : DINT VAR_INPUT n : DINT; END_VAR
IF n > 0 THEN Ladder := Ladder(n - 1); ELSE Ladder := THIS.Cheap(); END_IF;
END_METHOD
METHOD PUBLIC Via : DINT
Via := Other();
END_METHOD
METHOD PUBLIC ViaThis : DINT
ViaThis := THIS.g2.a;
END_METHOD
METHOD PUBLIC Prop : DINT
Prop := P;
END_METHOD
METHOD PUBLIC Virt : DINT
Virt := k;
END_METHOD
METHOD PUBLIC Hidden : DINT
VAR g2 : DINT := 2; END_VAR
Hidden := g2;
END_METHOD
METHOD PUBLIC Default : DINT
VAR v : DINT := g2.a; END_VAR
Default := v;
END_METHOD
PROPERTY PUBLIC P : DINT
GET P := g2.a; END_GET
END_PROPERTY
ACTION ActK: k := 1; END_ACTION
ACTION ActG: k := g2.a; END_ACTION
END_FUNCTION_BLOCK
FUNCTION_BLOCK Sub EXTENDS Obj
METHOD PUBLIC OVERRIDE Virt : DINT
Virt := RG();
END_METHOD
METHOD PUBLIC Inherited : DINT
Inherited := Cheap();
END_METHOD
METHOD PUBLIC InheritedG : DINT
InheritedG := Other();
END_METHOD
METHOD PUBLIC Up : DINT
Up := SUPER.Virt();
END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK Runs
VAR_EXTERNAL g2 : ST; END_VAR
VAR_OUTPUT q : DINT; END_VAR
METHOD PUBLIC Reads : DINT
Reads := g2.a;
END_METHOD
q := 1;
END_FUNCTION_BLOCK
FUNCTION RG : DINT
VAR_EXTERNAL g2 : ST; END_VAR
RG := g2.a;
END_FUNCTION
FUNCTION F : DINT
VAR o : Obj; s : Sub; r : Runs; END_VAR
F := CALL;
END_FUNCTION
FUNCTION FBody : DINT
VAR r : Runs; END_VAR
r(); FBody := r.q;
END_FUNCTION
FUNCTION FActK : DINT
VAR o : Obj; END_VAR
o.ActK(); FActK := o.Cheap();
END_FUNCTION
FUNCTION FActG : DINT
VAR o : Obj; END_VAR
o.ActG(); FActG := o.Cheap();
END_FUNCTION
FUNCTION H : DINT
VAR_EXTERNAL gs : ST; END_VAR
H := gs.a;
END_FUNCTION
PROGRAM PA
VAR_EXTERNAL gs : ST; END_VAR
VAR n : DINT; o : Obj; x : DINT; END_VAR
n := n + 1; gs.arr[INDEX] := n;
END_PROGRAM
PROGRAM PB
VAR_EXTERNAL g2 : ST; END_VAR
g2.arr[H()] := 4;
END_PROGRAM
CONFIGURATION Cfg
VAR_GLOBAL gs : ST := (a := 2); g2 : ST := (a := 1); END_VAR
RESOURCE R ON PLC
TASK T1(INTERVAL := T#10ms, PRIORITY := 1);
TASK T2(INTERVAL := T#10ms, PRIORITY := 2);
PROGRAM ia WITH T1 : PA;
PROGRAM ib WITH T2 : PB;
END_RESOURCE
END_CONFIGURATION`;

/** SOURCE without a METHOD that names g2 in a way g++ refuses. */
const withoutMethod = (source: string, name: string): string =>
  source.replace(new RegExp(`METHOD PUBLIC ${name} [^]*?END_METHOD\\n`), "");

const build = (
  call: string,
  index = "F()",
  source = SOURCE,
): { headerCode: string; cppCode: string } => {
  const result = compile(source.replace("CALL", call).replace("INDEX", index), {
    headerFileName: "generated.hpp",
  });
  expect(result.errors).toEqual([]);
  return result;
};

describe("an index calling a METHOD (codegen)", () => {
  it.each([
    "o.Cheap()",
    "o.Ladder(3)",
    "o.Hidden()",
    "s.Inherited()",
    "s.Cheap()",
    "r.q",
  ])("stays in place when the call reaches no other global: %s", (call) => {
    expect(build(call).cppCode).not.toMatch(/__gri_\d+ = [^;]*\bF\(\)/);
  });

  it.each([
    "o.Other()",
    "o.Via()",
    "o.ViaThis()",
    "o.Prop()",
    "o.Default()",
    "s.Virt()",
    "s.InheritedG()",
    "s.Other()",
    "r.Reads()",
    // A block deriving from Obj overrides it
    "o.Virt()",
    "s.Up()",
  ])("is read before the lock when the call may reach one: %s", (call) => {
    expect(build(call).cppCode).toMatch(/__gri_\d+ = [^;]*\bF\(\)/);
  });

  it.each([
    ["FBody()", false],
    ["FActK()", false],
    ["FActG()", true],
    ["o.Cheap()", false],
    ["o.Other()", true],
  ])("tells a block's body and its ACTIONs apart: %s", (index, before) => {
    // PB's own index H() is always read before
    const calls = build("1", index).cppCode.match(/__gri_\d+ = /g) ?? [];
    expect(calls).toHaveLength(before ? 2 : 1);
  });
});

const MAIN = `#include "generated.hpp"
#include <cstdio>
#include <thread>
strucpp::Configuration_CFG g_config;
int main() {
  std::thread ta([] { for (int i = 0; i < 5000; ++i) g_config.IA.run(); });
  std::thread tb([] { for (int i = 0; i < 5000; ++i) g_config.IB.run(); });
  ta.join();
  tb.join();
  g_config.IA.run();
  std::printf("%d\\n", (int)g_config.IA.N.get());
}
`;

describe.skipIf(!hasGpp)("an index calling a METHOD (threaded run)", () => {
  let dir: string;
  beforeAll(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-methlock-"));
  });
  afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));

  it.each(["o.Cheap()", "o.Virt()", "o.Prop()"])(
    "does not deadlock two tasks: %s",
    (call) => {
      const r = build(
        call,
        "F()",
        withoutMethod(withoutMethod(SOURCE, "ViaThis"), "Hidden"),
      );
      fs.writeFileSync(path.join(dir, "generated.hpp"), r.headerCode);
      fs.writeFileSync(path.join(dir, "main.cpp"), MAIN);
      fs.writeFileSync(path.join(dir, "generated.cpp"), r.cppCode);
      const exe = path.join(dir, "t");
      execSync(
        `g++ -std=c++17 -DSTRUCPP_THREADED -O1 -I"${RUNTIME_INCLUDE_PATH}" -I"${dir}" ` +
          `"${path.join(dir, "generated.cpp")}" "${path.join(dir, "main.cpp")}" -o "${exe}" -pthread 2>&1`,
        { encoding: "utf-8" },
      );
      expect(runProgramMerged(exe, { timeout: 60000 }).trim()).toBe("5001");
    },
    120000,
  );
});
