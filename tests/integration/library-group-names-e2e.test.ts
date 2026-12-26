// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * E2E: names two libraries share, or that the C++ names of one collide with
 * another's, in libraries compiled as one group and each alone.
 */
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { nodeDialectIO } from "../../src/node/dialect-io.js";
import { compile, compileLibraries, compileStlib } from "../../src/index.js";
import type { DialectProfile } from "../../src/dialect.js";
import { loadStlibArchive } from "../../src/library/library-loader.js";
import type { StlibArchive } from "../../src/library/library-manifest.js";
import { hasGpp, createPCH, compileAndRunStandalone } from "./test-helpers.js";

// A test builds and runs a program per build of the libraries
vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

interface DialectOptions {
  features?: string[];
  dialect?: string | DialectProfile;
}
const SETS = {
  default: {},
  namespaces: { features: ["+library_namespaces"] },
  twincat: {
    dialectIO: nodeDialectIO,
    dialect: JSON.parse(
      fs.readFileSync(
        new URL("../../dialects/twincat3.json", import.meta.url),
        "utf8",
      ),
    ) as DialectProfile,
  },
} satisfies Record<string, DialectOptions>;
type SetName = keyof typeof SETS;

const nameOf = (i: number): string => `L${"ABC"[i]!}`;
const reloaded = (archive: StlibArchive): StlibArchive =>
  loadStlibArchive(JSON.parse(JSON.stringify(archive)));

interface Built {
  archives: StlibArchive[];
  errors: string[];
}

const alone = (sources: readonly string[], options: DialectOptions): Built => {
  const archives: StlibArchive[] = [];
  const errors: string[] = [];
  sources.forEach((source, i) => {
    const name = nameOf(i);
    const r = compileStlib([{ source, fileName: `${name}.st` }], {
      name,
      version: "1.0.0",
      namespace: "strucpp",
      stNamespace: name,
      dependencies: [...archives],
      ...options,
    });
    errors.push(...r.errors.map((e) => e.message));
    archives.push(reloaded(r.archive));
  });
  return { archives, errors };
};

const group = (sources: readonly string[], options: DialectOptions): Built => {
  const file = (i: number): string => `${nameOf(i)}.st`;
  const r = compileLibraries(
    {
      libraries: sources.map((_, i) => ({ name: nameOf(i), files: [file(i)] })),
    },
    sources.map((source, i) => ({
      library: nameOf(i),
      fileName: file(i),
      source,
    })),
    options,
  );
  return {
    archives: r.archives.map(reloaded),
    errors: r.errors.map((e) => e.message),
  };
};

describe.skipIf(!hasGpp)("names in a group of libraries — g++ e2e", () => {
  let tempDir: string;
  let pchPath: string;
  let count = 0;
  beforeAll(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-group-names-"));
    pchPath = createPCH(tempDir);
  });
  afterAll(() => fs.rmSync(tempDir, { recursive: true, force: true }));

  /** The LREAL output `o` a program leaves with `libraries`, or its errors. */
  const run = (
    vars: string,
    body: string,
    declarations: string,
    libraries: StlibArchive[],
    options: DialectOptions,
  ): string => {
    const r = compile(
      `${declarations}
PROGRAM Main
VAR ${vars} END_VAR
VAR_OUTPUT o : LREAL; END_VAR
${body}
END_PROGRAM
`,
      { ...options, libraries, headerFileName: "generated.hpp" },
    );
    if (!r.success) return r.errors.map((e) => e.message).join("; ");
    return compileAndRunStandalone({
      tempDir,
      pchPath,
      headerCode: r.headerCode,
      cppCode: r.cppCode,
      testName: `group_names_${++count}`,
      extraFlags: ["-O0"],
      mainCode: `#include <iostream>
int main() { static strucpp::Program_MAIN p; p.run(); std::cout.precision(12); std::cout << (double)p.O; return 0; }
`,
    });
  };

  /** What {@link run} gives with the libraries grouped and each alone. */
  const results = (
    set: SetName,
    sources: readonly string[],
    vars: string,
    body: string,
    declarations = "",
  ): string[] =>
    [group, alone].map((build) => {
      const options: DialectOptions = SETS[set];
      const { archives, errors } = build(sources, options);
      return errors.length > 0
        ? errors.join("; ")
        : run(vars, body, declarations, archives, options);
    });

  const BA = `FUNCTION_BLOCK Ba VAR_OUTPUT v_ : INT := 1; END_VAR
METHOD PUBLIC Q : INT Q := v_; END_METHOD END_FUNCTION_BLOCK`;
  const V = `TYPE V : STRUCT q : INT := 7; END_STRUCT; END_TYPE
`;
  const BB = `FUNCTION_BLOCK Bb EXTENDS Ba VAR_OUTPUT v : V; END_VAR
METHOD PUBLIC M : INT M := v.q * 10 + v_; END_METHOD END_FUNCTION_BLOCK
`;

  it("a member renamed for its type is apart from another library's 'v_'", () => {
    const body = "o := b.M() * 10000 + (b.v.q * 10 + b.v_) * 10 + b.Q();";
    expect(results("default", [BA, V + BB], "b : Bb;", body)).toEqual([
      "710711",
      "710711",
    ]);
    expect(results("twincat", [BA, V + BB], "b : Bb;", body)).toEqual([
      "710711",
      "710711",
    ]);
    // The derived block in the program, its outputs captured
    expect(
      results(
        "default",
        [BA],
        "b : Bb; i : INT; x : V;",
        "b(v_ => i, v => x); o := b.M() * 100 + i + x.q;",
        V + BB,
      ),
    ).toEqual(["7108", "7108"]);
  });

  it("'v__' of a base or of a block derived further is apart too", () => {
    expect(
      results(
        "default",
        [
          BA.replace("END_VAR", "v__ : INT := 2; END_VAR"),
          V + BB.replace("+ v_", "+ v_ + v__"),
        ],
        "b : Bb;",
        "o := b.M();",
      ),
    ).toEqual(["73", "73"]);
    expect(
      results(
        "default",
        [BA, V + BB],
        "b : Bc;",
        "o := b.N();",
        `FUNCTION_BLOCK Bc EXTENDS Bb VAR_OUTPUT v__ : INT := 5; END_VAR
METHOD PUBLIC N : INT N := v.q * 100 + v_ * 10 + v__; END_METHOD END_FUNCTION_BLOCK`,
      ),
    ).toEqual(["715", "715"]);
  });

  it.each([
    ["a parameter", "VAR_INPUT v : V; END_VAR", "b.M(v := w)"],
    ["a local variable", "VAR v : V; END_VAR", "b.M()"],
    ["a VAR_INST variable", "VAR_INST v : V; END_VAR", "b.M()"],
  ])("%s of a METHOD does not hide the inherited 'v_'", (_, block, call) => {
    expect(
      results(
        "twincat",
        [
          BA,
          `${V}FUNCTION_BLOCK Bb EXTENDS Ba
METHOD PUBLIC M : INT ${block} M := v.q * 10 + v_; END_METHOD END_FUNCTION_BLOCK`,
        ],
        "b : Bb; w : V;",
        `o := ${call};`,
      ),
    ).toEqual(["71", "71"]);
  });

  it("a member renamed for its type is apart from an inherited METHOD 'v_'", () => {
    expect(
      results(
        "default",
        [
          "FUNCTION_BLOCK Ba METHOD PUBLIC v_ : INT v_ := 1; END_METHOD END_FUNCTION_BLOCK",
          V + BB.replace("+ v_", "+ v_()"),
        ],
        "b : Bb;",
        "o := b.M();",
      ),
    ).toEqual(["71", "71"]);
  });

  const STRUCT_I = `TYPE I : STRUCT q : INT := 3; END_STRUCT; END_TYPE
`;
  it.each([
    ["a STRUCT's field", "TYPE S : STRUCT k : I; END_STRUCT; END_TYPE"],
    [
      "a block's variable",
      "FUNCTION_BLOCK S VAR_OUTPUT k : I; END_VAR END_FUNCTION_BLOCK",
    ],
    [
      "a field of an alias",
      "TYPE J : I; END_TYPE TYPE S : STRUCT k : J; END_STRUCT; END_TYPE",
    ],
  ])("%s starts from its own library's type of a shared name", (_, s) => {
    for (const set of ["namespaces", "twincat"] as const) {
      expect(
        results(
          set,
          [STRUCT_I + s, "TYPE I : INT := 5; END_TYPE"],
          "s : S; i : LB.I;",
          "o := s.k.q * 10 + i;",
        ),
      ).toEqual(["35", "35"]);
      expect(
        results(
          set,
          ["TYPE I : INT := 5; END_TYPE", STRUCT_I + s],
          "s : S; i : LA.I;",
          "o := s.k.q * 10 + i;",
        ),
      ).toEqual(["35", "35"]);
    }
  });

  const FB1 =
    "FUNCTION_BLOCK FB1 VAR_OUTPUT q : INT := 7; END_VAR END_FUNCTION_BLOCK";
  it.each([
    ["a block", FB1, "fb1 : FB1;", "fb1.q"],
    [
      "a STRUCT",
      "TYPE FB1 : STRUCT q : INT := 7; END_STRUCT; END_TYPE",
      "fb1 : FB1;",
      "fb1.q",
    ],
    ["an alias", "TYPE FB1 : INT := 7; END_TYPE", "fb1 : FB1;", "fb1"],
    ["an ARRAY of a block", FB1, "fb1 : ARRAY[0..1] OF FB1;", "fb1[1].q"],
    [
      "a STRUCT beside a plain global, measured",
      "TYPE FB1 : STRUCT a, b : LINT; END_STRUCT; END_TYPE",
      "fb1 : INT;",
      "5 + UDINT_TO_INT(SIZEOF(fb1))",
    ],
  ])(
    "a global named like another library's type: %s",
    (_, type, decl, read) => {
      for (const set of ["namespaces", "twincat"] as const) {
        expect(
          results(
            set,
            [
              type,
              `VAR_GLOBAL ${decl} END_VAR
FUNCTION G : INT G := ${read}; END_FUNCTION`,
            ],
            "",
            "o := G();",
          ),
        ).toEqual(["7", "7"]);
      }
    },
  );

  it("a block may extend another library's block beside a global of its name", () => {
    expect(
      results(
        "namespaces",
        [
          FB1,
          `VAR_GLOBAL fb1 : INT := 3; END_VAR
FUNCTION_BLOCK D EXTENDS FB1 METHOD PUBLIC M : INT M := q * 10 + LB.fb1; END_METHOD END_FUNCTION_BLOCK`,
        ],
        "d : D;",
        "o := d.M();",
      ),
    ).toEqual(["73", "73"]);
  });

  const G = "VAR_GLOBAL g : INT := 1; END_VAR";
  const inBlock = (block: string, method: string): string =>
    `FUNCTION_BLOCK B ${block}
METHOD PUBLIC Fb : INT ${method} Fb := LA.g * 10 + g; END_METHOD END_FUNCTION_BLOCK`;
  it.each([
    [
      "a FUNCTION's variable",
      "FUNCTION Fb : INT VAR g : INT := 5; END_VAR Fb := LA.g * 10 + g; END_FUNCTION",
      "",
      "Fb()",
    ],
    [
      "a block's variable",
      inBlock("VAR g : INT := 5; END_VAR", ""),
      "b : B;",
      "b.Fb()",
    ],
    [
      "a METHOD's variable",
      inBlock("", "VAR g : INT := 5; END_VAR"),
      "b : B;",
      "b.Fb()",
    ],
    [
      "an inherited variable",
      `FUNCTION_BLOCK B0 VAR g : INT := 5; END_VAR END_FUNCTION_BLOCK
${inBlock("", "").replace("B ", "B EXTENDS B0 ")}`,
      "b : B;",
      "b.Fb()",
    ],
  ])("'LA.g' is the library's global past %s", (_, source, vars, call) => {
    for (const set of ["namespaces", "twincat"] as const) {
      expect(results(set, [G, source], vars, `o := ${call};`)).toEqual([
        "15",
        "15",
      ]);
    }
  });

  it("every use of a global that 'LA.g' reaches past a variable is that one global", () => {
    for (const set of ["namespaces", "twincat"] as const) {
      expect(
        results(
          set,
          [
            `${G}
FUNCTION Fa : INT VAR g : INT := 5; END_VAR Fa := LA.g * 10 + g; END_FUNCTION`,
            `FUNCTION Fb : INT VAR g : INT := 5; END_VAR LA.g := LA.g + 1; Fb := LA.g * 10 + g; END_FUNCTION
FUNCTION Fc : INT Fc := g + 1; END_FUNCTION
FUNCTION Fd : INT VAR_EXTERNAL g : INT; END_VAR Fd := g + 2; END_FUNCTION`,
          ],
          "",
          "o := Fb() * 100 + Fc() * 10 + Fd(); g := g + 2; o := o * 100 + Fa();",
        ),
      ).toEqual(["253445", "253445"]);
    }
  });

  it("a FUNCTION and an enumeration are reached past a variable too", () => {
    for (const set of ["namespaces", "twincat"] as const) {
      expect(
        results(
          set,
          [
            `FUNCTION f : INT VAR_INPUT x : INT; END_VAR f := x + 1; END_FUNCTION
TYPE E : (A1, B1 := 4); END_TYPE`,
            `FUNCTION Fb : INT VAR f : INT := 5; e : INT := 2; y : LA.E := LA.E.B1; END_VAR
Fb := LA.f(3) * 10 + f; IF y = LA.E.B1 THEN Fb := Fb + e; END_IF END_FUNCTION`,
          ],
          "",
          "o := Fb() * 10 + f(2);",
        ),
      ).toEqual(["473", "473"]);
    }
  });

  it("an inherited variable hides a global whose C++ name is not its own", () => {
    for (const set of ["default", "twincat"] as const) {
      expect(
        results(
          set,
          [
            `VAR_GLOBAL sqrt : INT := 1; END_VAR
FUNCTION_BLOCK B0 VAR sqrt : INT := 5; END_VAR END_FUNCTION_BLOCK
FUNCTION_BLOCK B EXTENDS B0 METHOD PUBLIC M : INT sqrt := sqrt + 1; M := sqrt; END_METHOD END_FUNCTION_BLOCK`,
          ],
          "b : B;",
          "o := b.M() * 10 + sqrt;",
        ),
      ).toEqual(["61", "61"]);
    }
  });

  it("two libraries' globals named like a standard FUNCTION stand side by side", () => {
    for (const set of ["namespaces", "twincat"] as const) {
      expect(
        results(
          set,
          [
            "VAR_GLOBAL Sqrt : INT := 1; END_VAR",
            `VAR_GLOBAL Sqrt : INT := 2; END_VAR
FUNCTION Fb : INT Fb := LA.Sqrt * 10 + Sqrt; END_FUNCTION`,
          ],
          "",
          "o := Fb() * 100 + LA.Sqrt * 10 + LB.Sqrt;",
        ),
      ).toEqual(["1212", "1212"]);
    }
  });

  it("two libraries built apart keep their globals named like a standard FUNCTION", () => {
    for (const set of ["namespaces", "twincat"] as const) {
      const options: DialectOptions = SETS[set];
      const built = [1, 2].map((k) => {
        const name = nameOf(k - 1);
        const r = compileStlib(
          [
            {
              source: `VAR_GLOBAL Sqrt : INT := ${k}; END_VAR
FUNCTION F${k} : INT F${k} := Sqrt; END_FUNCTION`,
              fileName: `${name}.st`,
            },
          ],
          {
            name,
            version: "1.0.0",
            namespace: "strucpp",
            stNamespace: name,
            ...options,
          },
        );
        expect(r.errors).toEqual([]);
        return reloaded(r.archive);
      });
      for (const libraries of [built, [...built].reverse()]) {
        expect(run("", "o := F1() * 10 + F2();", "", libraries, options)).toBe(
          "12",
        );
        expect(
          run(
            "",
            "o := F1() * 1000 + F2() * 100 + LA.Sqrt * 10 + LB.Sqrt;",
            "",
            libraries,
            options,
          ),
        ).toBe("1212");
      }
    }
  });
});
