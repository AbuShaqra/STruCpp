// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * A block called through a pointer or a reference whose body frees it, or
 * changes the pointer: the outputs are those of the block that ran, and the
 * memory is given back after they are read.
 */
import { describe, expect, it } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile, type CompileOptions } from "../../src/index.js";
import { compileStlib } from "../../src/library/library-compiler.js";
import { loadStlibFromFile } from "../../src/node/library-loader.js";
import { TWINCAT_PROFILE } from "../support/twincat-profile.js";
import { compileAndRunStandalone, createPCH, hasGpp } from "./test-helpers.js";

/** The INTs `print` of MAIN after one cycle. */
function run(
  source: string,
  print: string[],
  options: Partial<CompileOptions> = {},
): string {
  const r = compile(source, {
    headerFileName: "generated.hpp",
    ...TWINCAT_PROFILE,
    ...options,
  });
  expect(r.errors.map((m) => m.message)).toEqual([]);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-delete-call-"));
  try {
    return compileAndRunStandalone({
      tempDir: dir,
      pchPath: createPCH(dir),
      headerCode: r.headerCode,
      cppCode: r.cppCode,
      mainCode: `#include <iostream>
int main() {
  strucpp::Program_MAIN m;
  m.run();
  if (strucpp::detail::iec_held_calls() != nullptr) std::cout << "held ";
  ${print.map((p) => `std::cout << +m.${p}.get() << " ";`).join("\n  ")}
}`,
      testName: "delete_call",
    }).trim();
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

/** FB_D frees itself, and a new object of its size takes any memory given back at once. */
const BLOCKS = `VAR_GLOBAL gp, gq : POINTER TO FB_D; gExits, gGets : INT; END_VAR
{attribute 'enable_dynamic_creation'}
FUNCTION_BLOCK FB_D
VAR_INPUT x : INT; END_VAR
VAR_OUTPUT y : INT; END_VAR

VAR p : POINTER TO FB_D; END_VAR
METHOD FB_exit : BOOL VAR_INPUT bInCopyCode : BOOL; END_VAR gExits := gExits + 1; END_METHOD
METHOD Free
p := THIS; __DELETE(p); gq := __NEW(FB_D);
END_METHOD
ACTION Act : y := x + 5; Free(); END_ACTION
y := x + 1;
Free();
END_FUNCTION_BLOCK
`;

describe.skipIf(!hasGpp)("a block freed by its own body", () => {
  it.each([
    ["p^()", "p := __NEW(FB_D); p^(x := 1, y => i); e := gExits;", "2 1"],
    ["p[0]()", "p := __NEW(FB_D); p[0](x := 2, y => i); e := gExits;", "3 1"],
    [
      "a REFERENCE TO",
      "p := __NEW(FB_D); r REF= p^; r(x := 3, y => i); e := gExits;",
      "4 1",
    ],
    [
      "an element of an ARRAY of pointers",
      "a[1] := __NEW(FB_D); a[1]^(x := 4, y => i); e := gExits;",
      "5 1",
    ],
    [
      "an ACTION",
      "p := __NEW(FB_D); p^.Act(x := 1, y => i); e := gExits;",
      "6 1",
    ],
    [
      "with EN and ENO",
      "p := __NEW(FB_D); p^(EN := TRUE, x := 6, y => i, ENO => ok); e := gExits + SEL(ok, 0, 10);",
      "7 11",
    ],
    [
      "freed twice in one call",
      "p := __NEW(FB_D); gp := p; h(q := p, y => i); e := gExits;",
      "8 1",
    ],
    [
      "an ACTION through p[0]",
      "a[1] := __NEW(FB_D); a[1][0].Act(x := 2, y => i); e := gExits;",
      "7 1",
    ],
  ])(
    "%s",
    (_name, body, expected) => {
      const out = run(
        `${BLOCKS}
FUNCTION_BLOCK FB_H
VAR_INPUT q : POINTER TO FB_D; END_VAR
VAR_OUTPUT y : INT; END_VAR
q^(x := 7, y => y);
END_FUNCTION_BLOCK
PROGRAM MAIN
VAR
  p : POINTER TO FB_D; r : REFERENCE TO FB_D; a : ARRAY[1..2] OF POINTER TO FB_D;
  h : FB_H; i, e : INT; ok : BOOL;
END_VAR
${body}
END_PROGRAM`,
        ["I", "E"],
      );
      expect(out).toBe(expected);
    },
    120000,
  );

  it("as part of the object that is freed, and in nested calls", () => {
    const out = run(
      `VAR_GLOBAL go, gn : POINTER TO FB_O; gExits : INT; END_VAR
FUNCTION_BLOCK FB_I
VAR_INPUT x : INT; END_VAR
VAR_OUTPUT y : INT; END_VAR
VAR_IN_OUT io : INT; END_VAR
y := x * 2; io := io + 1; __DELETE(go); gn := __NEW(FB_O);
END_FUNCTION_BLOCK
{attribute 'enable_dynamic_creation'}
FUNCTION_BLOCK FB_O
VAR a : ARRAY[1..20] OF INT; f : FB_I; k : INT; END_VAR
VAR_OUTPUT o : INT; END_VAR
METHOD FB_exit : BOOL VAR_INPUT bInCopyCode : BOOL; END_VAR gExits := gExits + 1; END_METHOD
f(x := 4, io := k, y => o); o := o + k;
END_FUNCTION_BLOCK
PROGRAM MAIN
VAR i, j, n, e : INT; END_VAR
go := __NEW(FB_O); go^.f(x := 3, io := n, y => i);
go := __NEW(FB_O); go^(o => j);
e := gExits;
END_PROGRAM`,
      ["I", "N", "J", "E"],
    );
    expect(out).toBe("6 1 9 2");
  }, 120000);

  it("with a body that stops with a fault frees it as well", () => {
    const source = `VAR_GLOBAL gExits : INT; END_VAR
{attribute 'enable_dynamic_creation'}
FUNCTION_BLOCK FB_F
VAR_OUTPUT y : INT; END_VAR
VAR p : POINTER TO FB_F; q : POINTER TO INT; END_VAR
METHOD FB_exit : BOOL VAR_INPUT bInCopyCode : BOOL; END_VAR gExits := gExits + 1; END_METHOD
p := THIS; __DELETE(p); y := q^;
END_FUNCTION_BLOCK
PROGRAM MAIN
VAR p : POINTER TO FB_F; i : INT; END_VAR
p := __NEW(FB_F); p^(y => i);
END_PROGRAM`;
    const r = compile(source, {
      headerFileName: "generated.hpp",
      ...TWINCAT_PROFILE,
    });
    expect(r.errors).toEqual([]);
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-delete-call-"));
    try {
      const out = compileAndRunStandalone({
        tempDir: dir,
        pchPath: createPCH(dir),
        headerCode: r.headerCode,
        cppCode: r.cppCode,
        mainCode: `#include <iostream>
int main() {
  strucpp::Program_MAIN m;
  try { m.run(); } catch (const std::exception&) { std::cout << "fault "; }
  std::cout << (strucpp::detail::iec_held_calls() == nullptr) << " " << +strucpp::GEXITS.get();
}`,
        testName: "delete_fault",
      });
      expect(out.trim()).toBe("fault 1 1");
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }, 120000);
});

describe.skipIf(!hasGpp)("the instance of a call through a pointer", () => {
  it("is found once: the body may change the pointer, and a getter runs once", () => {
    const out = run(
      `VAR_GLOBAL gp : POINTER TO FB; gGets : INT; END_VAR
FUNCTION_BLOCK FB
VAR_INPUT x : INT; END_VAR
VAR_OUTPUT y : INT; END_VAR
y := x + 1; gp := 0;
END_FUNCTION_BLOCK
FUNCTION_BLOCK FB_P
VAR f : FB; END_VAR
PROPERTY Pr : POINTER TO FB
GET gGets := gGets + 1; Pr := ADR(f); END_GET
END_PROPERTY
END_FUNCTION_BLOCK
PROGRAM MAIN
VAR f : FB; h : FB_P; i, j, g : INT; END_VAR
gp := ADR(f); gp^(x := 1, y => i);
h.Pr^(x := 2, y => j); h.Pr^(); g := gGets;
END_PROGRAM`,
      ["I", "J", "G"],
    );
    expect(out).toBe("2 3 2");
  }, 120000);
});

describe.skipIf(!hasGpp)("an input that changes the pointer", () => {
  it("gives the block it points to then, with an output or without one", () => {
    const out = run(
      `FUNCTION_BLOCK FB
VAR_INPUT x : INT; END_VAR
VAR_OUTPUT y : INT; END_VAR
VAR n : INT; END_VAR
n := n + 1; y := x + n * 100;
END_FUNCTION_BLOCK
FUNCTION Mv : INT
VAR_IN_OUT q : POINTER TO FB; END_VAR
VAR_INPUT t : POINTER TO FB; END_VAR
q := t; Mv := 7;
END_FUNCTION
PROGRAM MAIN
VAR f, g : FB; p : POINTER TO FB; i, j, k, l : INT; END_VAR
p := ADR(f); p^(x := Mv(p, ADR(g)), y => i); j := f.y;
p := ADR(f); p^(x := Mv(p, ADR(g))); k := g.y;
p := 0; p^(x := Mv(p, ADR(f)), y => l);
END_PROGRAM`,
      ["I", "J", "K", "L"],
    );
    expect(out).toBe("107 0 207 107");
  }, 120000);
});

describe.skipIf(!hasGpp)(
  "FB_exit through a pointer to a base without one",
  () => {
    const BASE = `{attribute 'enable_dynamic_creation'}
FUNCTION_BLOCK FB_B
VAR n : INT; END_VAR
END_FUNCTION_BLOCK
FUNCTION Drop : BOOL VAR_INPUT p : POINTER TO FB_B; END_VAR __DELETE(p); END_FUNCTION
`;
    const USER = `VAR_GLOBAL gExits : INT; END_VAR
{attribute 'enable_dynamic_creation'}
FUNCTION_BLOCK FB_M EXTENDS FB_B
END_FUNCTION_BLOCK
{attribute 'enable_dynamic_creation'}
FUNCTION_BLOCK FB_C EXTENDS FB_M
METHOD FB_exit : BOOL VAR_INPUT bInCopyCode : BOOL; END_VAR gExits := gExits + 1; END_METHOD
END_FUNCTION_BLOCK
PROGRAM MAIN
VAR b : POINTER TO FB_B; m : POINTER TO FB_M; e : INT; END_VAR
b := __NEW(FB_C); __DELETE(b);
m := __NEW(FB_C); __DELETE(m);
b := __NEW(FB_M); __DELETE(b);
b := __NEW(FB_C); Drop(b);
e := gExits;
END_PROGRAM`;

    it("runs that of the derived block", () => {
      expect(run(BASE + USER, ["E"])).toBe("3");
    }, 120000);

    it("with a block of the program over a bundled one", () => {
      const user = USER.replace("EXTENDS FB_B", "EXTENDS TON")
        .replace("b : POINTER TO FB_B; ", "")
        .replace(/^b := .*\n/gm, "");
      const bundled = loadStlibFromFile(
        path.resolve(__dirname, "../../libs/iec-standard-fb.stlib"),
      );
      expect(run(user, ["E"], { libraries: [bundled] })).toBe("1");
      // Through a pointer to the bundled block itself
      const through = (BASE.slice(BASE.indexOf("FUNCTION Drop")) + USER)
        .replace("EXTENDS FB_B", "EXTENDS TON")
        .replaceAll("POINTER TO FB_B", "POINTER TO TON");
      expect(run(through, ["E"], { libraries: [bundled] })).toBe("3");
    }, 120000);

    it("with the base in a compiled library", () => {
      const lib = compileStlib([{ source: BASE, fileName: "l.st" }], {
        name: "lb",
        version: "1.0.0",
        namespace: "LB",
        ...TWINCAT_PROFILE,
      });
      expect(lib.errors).toEqual([]);
      expect(run(USER, ["E"], { libraries: [lib.archive] })).toBe("3");
    }, 120000);

    it("adds nothing to blocks no derived block with an FB_exit has", () => {
      const r = compile(
        `${BASE}PROGRAM MAIN VAR b : FB_B; END_VAR b(); END_PROGRAM`,
        {
          headerFileName: "generated.hpp",
          ...TWINCAT_PROFILE,
        },
      );
      expect(r.headerCode).not.toContain("__fb_exit_all");
    });
  },
);
