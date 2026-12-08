// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * E2E: two libraries declaring the same FUNCTION, FUNCTION_BLOCK (with a
 * METHOD and a block EXTENDS it in the library) and TYPEs (STRUCT, enumeration,
 * subrange), each named through its namespace (feature library_namespaces).
 * Each library's own calls reach its own declarations; a bare name is the
 * first library's. Libraries compiled from sources in process and loaded from
 * `.stlib` files. g++ and run; each body returns values of its own library.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile, compileStlib } from "../../src/index.js";
import {
  discoverStlibs,
  loadStlibFromFile,
} from "../../src/node/library-loader.js";
import { loadStlibArchive } from "../../src/library/library-loader.js";
import type { StlibArchive } from "../../src/library/library-manifest.js";
import { hasGpp, createPCH, compileAndRunStandalone } from "./test-helpers.js";

const BUNDLED = discoverStlibs("libs");

/** A library `name` whose declarations give values scaled by `k`. */
function librarySource(name: string, k: number): string {
  return `TYPE ST_X : STRUCT a : INT := ${k}; END_STRUCT; END_TYPE
TYPE E_X : (RED := ${k}, GREEN := ${k + 1}); END_TYPE
TYPE R_X : INT(0..${k * 10}); END_TYPE
FUNCTION_BLOCK FB_X
VAR_INPUT i : INT := ${k}; END_VAR
VAR_OUTPUT o : INT; END_VAR
o := i + ${k * 100};
END_FUNCTION_BLOCK
FUNCTION_BLOCK FB_D EXTENDS FB_X
METHOD M : INT M := o + ${k * 1000}; END_METHOD
SUPER^();
END_FUNCTION_BLOCK
FUNCTION F_X : INT
VAR_INPUT i : INT; j : INT := ${k}; END_VAR
F_X := i + j * 10;
END_FUNCTION
FUNCTION G_${name} : INT
VAR_INPUT i : INT; END_VAR
VAR s : ST_X; e : E_X := E_X#GREEN; r : R_X := ${k}; d : FB_D; END_VAR
d();
G_${name} := F_X(i) + s.a + SEL(e = E_X#GREEN, 0, 7) + r + d.M();
END_FUNCTION
`;
}

function library(name: string, k: number): StlibArchive {
  const r = compileStlib(
    [{ source: librarySource(name, k), fileName: `${name}.st` }],
    {
      name,
      version: "1.0.0",
      namespace: "strucpp",
      stNamespace: name,
      dependencies: BUNDLED,
    },
  );
  expect(r.errors).toEqual([]);
  return loadStlibArchive(JSON.parse(JSON.stringify(r.archive)));
}

const PROGRAM = `FUNCTION_BLOCK U EXTENDS LB.FB_X
METHOD Twice : INT Twice := o * 2; END_METHOD
SUPER^();
END_FUNCTION_BLOCK
PROGRAM Main
VAR a : LA.FB_D; b : LB.FB_D; u : U; sa : LA.ST_X; sb : LB.ST_X;
  ea : LA.E_X := LA.E_X#GREEN; eb : LB.E_X := LB.E_X#GREEN; rb : LB.R_X;
  o1 : INT; o2 : INT; o3 : INT; o4 : INT; o5 : INT; o6 : INT; o7 : INT;
  o8 : INT; o9 : INT; o10 : INT; o11 : INT; END_VAR
a(); b(); u();
o1 := a.M(); o2 := b.M();
o3 := LA.F_X(1); o4 := LB.F_X(1, 3); o5 := F_X(1);
o6 := sa.a * 10 + sb.a;
IF ea = LA.E_X#GREEN THEN o7 := 1; END_IF;
IF eb = LB.E_X#GREEN THEN o7 := o7 + 10; END_IF;
rb := 15; o8 := rb;
o9 := LA.G_LA(1); o10 := LB.G_LB(1);
o11 := u.Twice();
END_PROGRAM
`;

const NAMES = [
  "O1",
  "O2",
  "O3",
  "O4",
  "O5",
  "O6",
  "O7",
  "O8",
  "O9",
  "O10",
  "O11",
];

/**
 * LA: a.M() = 1+100+1000, LA.F_X(1) = 1+10, bare F_X(1) = LA's, sa.a = 1,
 * G_LA(1) = 11+1+7+1+1101. LB: b.M() = 2+200+2000, LB.F_X(1, 3) = 31,
 * sb.a = 2, G_LB(1) = 21+2+7+2+2202, U (EXTENDS LB.FB_X) = (2+200)*2.
 */
const EXPECTED = "1101 2202 11 31 11 12 11 15 1121 2234 404";

describe.skipIf(!hasGpp)("two libraries declaring one name — e2e", () => {
  let tempDir: string;
  let pchPath: string;
  let n = 0;
  beforeAll(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-s20i92-"));
    pchPath = createPCH(tempDir);
  });
  afterAll(() => fs.rmSync(tempDir, { recursive: true, force: true }));

  const run = (source: string, libraries: StlibArchive[]): string => {
    const result = compile(source, {
      headerFileName: "generated.hpp",
      libraries: [...BUNDLED, ...libraries],
      features: ["+library_namespaces"],
    });
    expect(result.errors.map((e) => e.message)).toEqual([]);
    return compileAndRunStandalone({
      tempDir,
      pchPath,
      headerCode: result.headerCode,
      cppCode: result.cppCode,
      testName: `s20i92_${++n}`,
      mainCode: `#include <iostream>
int main() {
    static strucpp::Program_MAIN p;
    p.run();
    std::cout << ${NAMES.map((m) => `(long long)p.${m}`).join(` << " " << `)} << std::endl;
    return 0;
}
`,
    });
  };

  it("builds both libraries' declarations, compiled from sources", () => {
    expect(run(PROGRAM, [library("LA", 1), library("LB", 2)])).toBe(EXPECTED);
  });

  it("builds both libraries' declarations, loaded from .stlib files", () => {
    for (const [name, k] of [
      ["LA", 1],
      ["LB", 2],
    ] as const) {
      const dir = path.join(tempDir, name);
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(
        path.join(dir, `${name}.stlib`),
        JSON.stringify(library(name, k)),
      );
    }
    const libs = [
      loadStlibFromFile(path.join(tempDir, "LA", "LA.stlib")),
      loadStlibFromFile(path.join(tempDir, "LB", "LB.stlib")),
    ];
    expect(run(PROGRAM, libs)).toBe(EXPECTED);
  });

  it("builds a library function calling its own declaration beside the other library's", () => {
    const out = compileAndRunStandalone({
      tempDir,
      pchPath,
      ...(() => {
        const r = compile(
          `PROGRAM Main
VAR r : INT; q : INT; END_VAR
r := LB.G_LB(1);
q := LA.F_X(1);
END_PROGRAM
`,
          {
            headerFileName: "generated.hpp",
            libraries: [...BUNDLED, library("LA", 1), library("LB", 2)],
            features: ["+library_namespaces"],
          },
        );
        expect(r.errors.map((e) => e.message)).toEqual([]);
        return { headerCode: r.headerCode, cppCode: r.cppCode };
      })(),
      testName: `s20i92_${++n}`,
      mainCode: `#include <iostream>
int main() {
    static strucpp::Program_MAIN p;
    p.run();
    std::cout << (long long)p.R << " " << (long long)p.Q << std::endl;
    return 0;
}
`,
    });
    expect(out).toBe("2234 11");
  });

  it("builds a library block's member FB_init of its own renamed block (review of item 92)", () => {
    const fbX = (k: number): string => `FUNCTION_BLOCK FB_X
VAR_OUTPUT q : INT; END_VAR
VAR v : INT; END_VAR
METHOD FB_init : BOOL
VAR_INPUT bInitRetains : BOOL; bInCopyCode : BOOL; s : INT; END_VAR
v := s * ${k}; FB_init := TRUE;
END_METHOD
q := v;
END_FUNCTION_BLOCK
`;
    const fbY = `FUNCTION_BLOCK FB_Y
VAR_OUTPUT q : INT; END_VAR
VAR inst : FB_X(s := 3); END_VAR
inst(); q := inst.q;
END_FUNCTION_BLOCK
`;
    const initLib = (name: string, source: string): StlibArchive => {
      const r = compileStlib([{ source, fileName: `${name}.st` }], {
        name,
        version: "1.0.0",
        namespace: "strucpp",
        stNamespace: name,
        dependencies: BUNDLED,
        features: ["+fb_init"],
      });
      expect(r.errors).toEqual([]);
      return loadStlibArchive(JSON.parse(JSON.stringify(r.archive)));
    };
    const LA = initLib("LA", fbX(1));
    const LB = initLib("LB", fbX(100) + fbY);
    let code = "";
    const build = (source: string, libraries: StlibArchive[]): string => {
      const r = compile(source, {
        headerFileName: "generated.hpp",
        libraries: [...BUNDLED, ...libraries],
        features: ["+library_namespaces", "+fb_init"],
      });
      expect(r.errors.map((e) => e.message)).toEqual([]);
      code = r.headerCode + r.cppCode;
      return compileAndRunStandalone({
        tempDir,
        pchPath,
        headerCode: r.headerCode,
        cppCode: r.cppCode,
        testName: `s20i92_${++n}`,
        mainCode: `#include <iostream>
int main() {
    static strucpp::Program_MAIN p;
    p.run();
    std::cout << (long long)p.C << std::endl;
    return 0;
}
`,
      });
    };
    // As LB alone builds it: the member's FB_init names its class, renamed
    const alone = build(
      `PROGRAM Main VAR y : LB.FB_Y; C : INT; END_VAR y(); C := y.q; END_PROGRAM`,
      [LB],
    );
    const both = build(
      `PROGRAM Main VAR ia : LA.FB_X; ib : LB.FB_X; y : LB.FB_Y; C : INT; END_VAR
ia(); ib(); y(); C := y.q; END_PROGRAM`,
      [LA, LB],
    );
    // LB's member keeps its FB_init naming LB's renamed class
    expect(code).toContain("INST.FB_X__LB::FB_INIT(false, false, 3)");
    // Both print 0, not 300: FB_init of a library block's members never runs
    // from a program (pre-existing, fork follow-up item 97); compare only.
    expect(both).toBe(alone);
  });
});
