// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * ACTIONs with arguments and blocks called through a member chain, an array
 * element, a pointer, a reference or a call's result; built with g++ and run.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile, compileStlib } from "../../src/index.js";
import type { StlibArchive } from "../../src/library/library-manifest.js";
import {
  compileAndRunStandalone,
  createPCH,
  hasGpp,
  runE2ETestPipeline,
} from "./test-helpers.js";

const FEATURES = (
  JSON.parse(
    fs.readFileSync(
      path.resolve(__dirname, "../../dialects/twincat3.json"),
      "utf8",
    ),
  ) as { features: string[] }
).features.map((f) => `+${f.replace(/^\+/, "")}`);

const ACTIONS = `FUNCTION_BLOCK FB
VAR_INPUT x : INT; z : INT := 1; END_VAR
VAR_OUTPUT y : INT; END_VAR
METHOD PUBLIC Me : REFERENCE TO FB Me REF= THIS^; END_METHOD
METHOD PUBLIC M : INT VAR_INPUT q : INT; END_VAR M := q; END_METHOD
ACTION Act: y := x * 2 + z; END_ACTION
END_FUNCTION_BLOCK
FUNCTION_BLOCK FI
VAR_IN_OUT io : INT; END_VAR
ACTION Inc: io := io + 1; END_ACTION
END_FUNCTION_BLOCK
FUNCTION_BLOCK FD EXTENDS FB
VAR g : FB; END_VAR
METHOD PUBLIC Go : INT THIS^.g.Act(x := 5); Go := g.y; END_METHOD
END_FUNCTION_BLOCK
TYPE S : STRUCT f : FB; af : ARRAY[0..1] OF FB; i : FI; END_STRUCT END_TYPE
FUNCTION_BLOCK H
VAR s : S; d : FD; END_VAR
PROPERTY PUBLIC P : REFERENCE TO FB GET P REF= s.f; END_GET END_PROPERTY
END_FUNCTION_BLOCK
FUNCTION Nx : INT VAR_IN_OUT k : INT; END_VAR Nx := k; k := k + 1; END_FUNCTION
VAR_GLOBAL gs : S; END_VAR
`;
const ACTION_PROGRAM = "PROGRAM Oth VAR f : FB; h : H; END_VAR END_PROGRAM\n";

const main = (variables: string, body: string): string => `PROGRAM Main
VAR r : ARRAY[0..5] OF DINT; ${variables} END_VAR
${body}
END_PROGRAM
`;

const ACTION_RUN: Array<[string, string, string, string]> = [
  [
    "a member",
    "s : S; t : INT := 10;",
    `s.f.Act(x := 3); r[0] := s.f.y; s.f.Act(x := 4, y => r[1]); s.f.Act(5, 2); r[2] := s.f.y;
s.i.Inc(io := t); r[3] := t;`,
    "7 9 12 11 0 0",
  ],
  [
    "an array element, its index evaluated once",
    "a : ARRAY[0..1] OF FB; k : INT;",
    `a[Nx(k)].Act(x := 3); r[0] := a[0].y; r[1] := k; a[k].Act(x := 4, y => r[2]); r[3] := a[1].y;`,
    "7 1 9 9 0 0",
  ],
  [
    "EN and ENO",
    "s : S; b : BOOL := TRUE;",
    `s.f.Act(EN := FALSE, x := 3, ENO => b); r[0] := s.f.y; r[1] := BOOL_TO_INT(b);
s.f.Act(EN := TRUE, x := 3, ENO => b, y => r[2]); r[3] := BOOL_TO_INT(b);`,
    "0 0 7 1 0 0",
  ],
  [
    "pointers and references",
    "s : S; p : POINTER TO FB; q : REFERENCE TO S; ps : POINTER TO S;",
    `p := ADR(s.f); q REF= s; ps := ADR(s); p^.Act(x := 3); r[0] := s.f.y; q.f.Act(x := 4); r[1] := s.f.y;
ps^.af[1].Act(x := 5); r[2] := s.af[1].y;`,
    "7 9 11 0 0 0",
  ],
  [
    "call results, a PROPERTY and an inherited ACTION",
    "h : H;",
    `h.s.f.Me().Act(x := 3); r[0] := h.s.f.y; h.P.Act(x := 4); r[1] := h.s.f.y;
h.d.Act(x := 5); r[2] := h.d.y; r[3] := h.d.Go();`,
    "7 9 11 11 0 0",
  ],
  [
    "globals and another PROGRAM",
    "",
    `gs.f.Act(x := 3); r[0] := gs.f.y; gs.af[1].Act(x := 4); r[1] := gs.af[1].y;
Oth.f.Act(x := 5); r[2] := Oth.f.y; Oth.h.s.f.Act(x := 6); r[3] := Oth.h.s.f.y;`,
    "7 9 11 13 0 0",
  ],
];

const ACTION_REFUSED: Array<[string, string]> = [
  ["s.f.Act(xx := 3);", "FB has no input or output named XX"],
  ["a[0].Act(xx := 3);", "FB has no input or output named XX"],
  ["s.f.Act(yy => t);", "FB has no input or output named YY"],
  ["s.f.Act(1, 2, 3);", "ACTION 'Act' of 'FB' takes 2 arguments, got 3"],
  ["s.f.Act(x := 'ab');", "Cannot assign STRING to INT"],
  ["s.f.Act(y => st);", "Cannot assign INT to STRING"],
  ["s.f.Act(y := 3);", "'y' is a VAR_OUTPUT: capture it with '=>'"],
  [
    "s.i.Inc(io := 5);",
    "VAR_IN_OUT 'io' must be bound to a variable, not a literal",
  ],
  ["s.f.M(x := 3);", "Method 'M' of 'FB' has no parameter named 'x'"],
];

const PROPERTIES = `FUNCTION_BLOCK Inner
VAR_INPUT x : INT; END_VAR
VAR_OUTPUT y : INT; END_VAR
y := x * 2;
END_FUNCTION_BLOCK
TYPE SI : STRUCT c : Inner; END_STRUCT END_TYPE
INTERFACE IM PROPERTY pc : REFERENCE TO Inner GET END_GET END_PROPERTY END_INTERFACE
FUNCTION_BLOCK Middle IMPLEMENTS IM
VAR PUBLIC i : Inner; s : SI; n : INT; END_VAR
PROPERTY PUBLIC pc : REFERENCE TO Inner GET pc REF= i; n := n + 1; END_GET END_PROPERTY
PROPERTY PUBLIC Sr : REFERENCE TO SI GET Sr REF= s; END_GET END_PROPERTY
METHOD PUBLIC Me : REFERENCE TO Middle Me REF= THIS^; END_METHOD
METHOD PUBLIC Go : INT Me().pc(x := 9); THIS^.Me().pc(x := i.y); Go := i.y; END_METHOD
END_FUNCTION_BLOCK
TYPE RM : REFERENCE TO Middle; END_TYPE
TYPE AM : Middle; END_TYPE
TYPE LM : ARRAY[0..1] OF AM; END_TYPE
FUNCTION_BLOCK FM
VAR PUBLIC m1 : Middle; la : LM; calls : INT; END_VAR
METHOD PUBLIC M : REFERENCE TO Middle VAR_INPUT q : INT; END_VAR M REF= m1; calls := calls + 1; END_METHOD
METHOD PUBLIC Al : RM Al REF= m1; END_METHOD
METHOD PUBLIC Aa : REFERENCE TO LM Aa REF= la; END_METHOD
METHOD PUBLIC It : IM It := m1; END_METHOD
METHOD PUBLIC Pt : POINTER TO Middle Pt := ADR(m1); END_METHOD
METHOD PUBLIC V : Middle V := m1; END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK FN EXTENDS FM
METHOD PUBLIC Z : INT SUPER^.M().pc(x := 3); Z := m1.i.y; END_METHOD
END_FUNCTION_BLOCK
VAR_GLOBAL gm : Middle; END_VAR
FUNCTION FR : REFERENCE TO Middle FR REF= gm; END_FUNCTION
`;

const PROPERTY_RUN: Array<[string, string, string, string]> = [
  [
    "a METHOD's result, each accessor run once",
    "f : FM;",
    "f.M(q := 1).pc(x := 3); r[0] := f.m1.i.y; r[1] := f.calls; r[2] := f.m1.n;",
    "6 1 1 0 0 0",
  ],
  [
    "a FUNCTION's, an INTERFACE and a POINTER TO result, an alias of a REFERENCE TO",
    "f : FM;",
    `FR().pc(x := 3); r[0] := gm.i.y; f.It().pc(x := 4); r[1] := f.m1.i.y;
f.Pt()^.pc(x := 5); r[2] := f.m1.i.y; f.Al().pc(x := 6); r[3] := f.m1.i.y;
f.Aa()[1].pc(x := 7); r[4] := f.la[1].i.y;`,
    "6 8 10 12 14 0",
  ],
  [
    "a STRUCT behind the PROPERTY, a longer chain and an element",
    "f : FM; a : ARRAY[0..1] OF FM;",
    `f.M().Sr.c(x := 3); r[0] := f.m1.s.c.y; f.M().Me().pc(x := 4, y => r[1]);
a[1].M().pc(x := 5); r[2] := a[1].m1.i.y;`,
    "6 8 10 0 0 0",
  ],
  [
    "a METHOD of the own block, THIS and SUPER",
    "f : FN;",
    "r[0] := f.m1.Go(); r[1] := f.Z();",
    "36 6 0 0 0 0",
  ],
];

const PROPERTY_REFUSED: Array<[string, string]> = [
  ["f.M().pc(xx := 3);", "INNER has no input or output named XX"],
  ["f.M().pq(x := 3);", "Function block 'Middle' has no method 'PQ'"],
  [
    "f.M().i(x := 3);",
    "'F.M().I' is a member of a call result, not a method; assign the result to a variable first",
  ],
  [
    "f.V().pc(x := 3);",
    "A call result cannot be bound to a reference: it is a temporary value; assign the result to a variable first",
  ],
];

const messages = (source: string, features = FEATURES): string[] =>
  compile(source, { features }).errors.map((e) => e.message);

describe("ACTION arguments through a member chain", () => {
  it.each(ACTION_REFUSED)("refuses %s", (body, message) => {
    expect(
      messages(
        ACTIONS +
          main("s : S; a : ARRAY[0..1] OF FB; t : INT; st : STRING;", body),
      ),
    ).toEqual([message]);
  });

  it("refuses them without the feature action_arguments", () => {
    expect(
      messages(ACTIONS + main("s : S;", "s.f.Act(x := 3);"), [
        ...FEATURES,
        "-action_arguments",
      ]),
    ).toEqual(["Method 'Act' of 'FB' has no parameter named 'x'"]);
  });
});

describe("a block behind a PROPERTY of a call's result", () => {
  it.each(PROPERTY_REFUSED)("refuses %s", (body, message) => {
    expect(messages(PROPERTIES + main("f : FM;", body))).toEqual([message]);
  });

  it("refuses the call without the feature call_result_access", () => {
    const source = PROPERTIES.replace(/^METHOD PUBLIC Go.*$/m, "").replace(
      /^METHOD PUBLIC Z.*$/m,
      "",
    );
    expect(
      messages(source + main("f : FM;", "f.M().pc(x := 3);"), [
        ...FEATURES,
        "-call_result_access",
      ]),
    ).toEqual([
      "Member access on a call result needs the feature call_result_access; assign the result to a variable first",
    ]);
  });
});

describe.skipIf(!hasGpp)("calls through a member chain, built and run", () => {
  let tempDir: string;
  let pchPath: string;
  beforeAll(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-chained-"));
    pchPath = createPCH(tempDir);
  });
  afterAll(() => fs.rmSync(tempDir, { recursive: true, force: true }));

  let built = 0;
  const run = (source: string, libraries: StlibArchive[] = []): string => {
    const result = compile(source, {
      headerFileName: "generated.hpp",
      features: FEATURES,
      libraries,
    });
    expect(result.errors.map((e) => e.message)).toEqual([]);
    return compileAndRunStandalone({
      tempDir,
      pchPath,
      headerCode: result.headerCode,
      cppCode: result.cppCode,
      testName: `chained_${built++}`,
      mainCode: `#include <iostream>
int main() {
  strucpp::Program_MAIN p; p.run();
  for (int k = 0; k < 6; k++) std::cout << (long long)p.R[k] << " ";
}`,
    });
  };
  const library = (source: string): StlibArchive => {
    const lib = compileStlib([{ source, fileName: "lib.st" }], {
      name: "chained",
      version: "1.0.0",
      namespace: "chained",
      features: FEATURES,
    });
    expect(lib.errors).toEqual([]);
    return JSON.parse(JSON.stringify(lib.archive)) as StlibArchive;
  };

  it.each(ACTION_RUN)("ACTION of %s", (_name, variables, body, expected) => {
    expect(run(ACTIONS + ACTION_PROGRAM + main(variables, body))).toBe(
      expected,
    );
  });

  it("ACTION of a library block", () => {
    const [, variables, body, expected] = ACTION_RUN[0]!;
    expect(run(main(variables, body), [library(ACTIONS)])).toBe(expected);
  });

  it.each(PROPERTY_RUN)(
    "block behind a PROPERTY of %s",
    (_name, variables, body, expected) => {
      expect(run(PROPERTIES + main(variables, body))).toBe(expected);
    },
  );

  it.each(PROPERTY_RUN)(
    "block behind a PROPERTY of %s, from a library",
    (_name, variables, body, expected) => {
      expect(run(main(variables, body), [library(PROPERTIES)])).toBe(expected);
    },
  );

  it("block behind a PROPERTY of a qualified library FUNCTION's result", () => {
    const body = "chained.FR().pc(x := 3); r[0] := gm.i.y;";
    expect(run(main("", body), [library(PROPERTIES)])).toBe("6 0 0 0 0 0");
  });

  it("block behind a PROPERTY of a call's result in a test file", () => {
    const { stdout, exitCode } = runE2ETestPipeline({
      sourceST: PROPERTIES + main("", ";"),
      testST: `TEST 'chained PROPERTY'
VAR f : FM; o : INT; END_VAR
f.M().pc(x := 3, y => o); ASSERT_EQ(o, 6);
FR().pc(x := 4); ASSERT_EQ(gm.i.y, 8);
END_TEST`,
      isTestBuild: true,
      tempDirPrefix: "strucpp-chained-p-",
      compileOptions: { features: FEATURES },
      passSourceAst: true,
      testFeatures: FEATURES,
    });
    expect(stdout).toContain("1 test, 1 passed, 0 failed");
    expect(exitCode).toBe(0);
  });

  it("ACTION in a test file", () => {
    const { stdout, exitCode } = runE2ETestPipeline({
      sourceST: ACTIONS + main("", ";"),
      testST: `TEST 'chained ACTION'
VAR s : S; a : ARRAY[0..1] OF FB; o : INT; END_VAR
s.f.Act(x := 3); ASSERT_EQ(s.f.y, 7);
a[1].Act(x := 4, y => o); ASSERT_EQ(o, 9);
s.f.Me().Act(x := 5); ASSERT_EQ(s.f.y, 11);
END_TEST`,
      isTestBuild: true,
      tempDirPrefix: "strucpp-chained-t-",
      compileOptions: { features: FEATURES },
      passSourceAst: true,
      testFeatures: FEATURES,
    });
    expect(stdout).toContain("1 test, 1 passed, 0 failed");
    expect(exitCode).toBe(0);
  });
});
