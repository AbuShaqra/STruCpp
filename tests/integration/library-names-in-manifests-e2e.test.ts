// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * The names a library's manifest records when two libraries, or a library and
 * the program, declare one name; bundled blocks a group's member replaces;
 * FB_init arguments that several calls take; access to global instances.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile, compileLibraries } from "../../src/index.js";
import { compileStlib } from "../../src/library/library-compiler.js";
import { loadStlibArchive } from "../../src/library/library-loader.js";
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
      new URL("../../dialects/twincat3.json", import.meta.url),
      "utf8",
    ),
  ) as { features: string[] }
).features.map((f) => `+${f.replace(/^\+/, "")}`);

const loaded = (archive: StlibArchive): StlibArchive =>
  loadStlibArchive(JSON.parse(JSON.stringify(archive)) as StlibArchive);

const lib = (
  name: string,
  source: string,
  dependencies: StlibArchive[] = [],
): StlibArchive => {
  const built = compileStlib([{ fileName: `${name}.st`, source }], {
    name,
    version: "1.0.0",
    namespace: name.toLowerCase(),
    stNamespace: name,
    dependencies,
    features: FEATURES,
  });
  expect(built.errors).toEqual([]);
  return loaded(built.archive);
};

const compiledGroup = (
  libraries: Record<string, string>,
  dependencies: StlibArchive[] = [],
) =>
  compileLibraries(
    {
      libraries: Object.keys(libraries).map((name) => ({
        name,
        version: "1.0.0",
        namespace: name.toLowerCase(),
        stNamespace: name,
        files: [`${name}.st`],
      })),
    },
    Object.entries(libraries).map(([library, source]) => ({
      library,
      fileName: `${library}.st`,
      source,
    })),
    { features: FEATURES, dependencies },
  );

const group = (
  libraries: Record<string, string>,
  dependencies: StlibArchive[] = [],
): StlibArchive[] => {
  const { archives, errors } = compiledGroup(libraries, dependencies);
  expect(errors).toEqual([]);
  return archives.map(loaded);
};

const REAL_SH = `TYPE SH : STRUCT a : REAL := 7.0; END_STRUCT END_TYPE
`;
const FQ = (value: number): string =>
  `FUNCTION_BLOCK FQ VAR_OUTPUT q : INT := ${value}; END_VAR END_FUNCTION_BLOCK
`;
const PROGRAM_SH = `TYPE SH : STRUCT zz : INT := 9; END_STRUCT END_TYPE
`;
const main = (declarations: string, body: string): string =>
  `PROGRAM Main VAR r : ARRAY[0..7] OF DINT; ${declarations} END_VAR ${body} END_PROGRAM
`;

/** LA, and LB compiled against it. */
const pair = (la: string, lb: string): StlibArchive[] => {
  const first = lib("LA", la);
  return [first, lib("LB", lb, [first])];
};
const reversed = (archives: StlibArchive[]): StlibArchive[] =>
  [...archives].reverse();

const COUNTED = `VAR_GLOBAL cnt : INT; gv : INT := 13; ga : ARRAY[0..3] OF INT := [10, 11, 12, 13]; END_VAR
FUNCTION Nx : INT cnt := cnt + 1; Nx := cnt; END_FUNCTION
FUNCTION Rx : REFERENCE TO INT cnt := cnt + 1; Rx REF= gv; END_FUNCTION
`;
/** B2 EXTENDS B1, both FB_inits taking `k`, B2's also `j`. */
const chained = (type: string, value: string): string =>
  `FUNCTION_BLOCK B1 VAR_OUTPUT q : INT; END_VAR METHOD FB_init : BOOL VAR_INPUT bInitRetains : BOOL; bInCopyCode : BOOL; k : ${type}; END_VAR q := ${value}; END_METHOD END_FUNCTION_BLOCK
FUNCTION_BLOCK B2 EXTENDS B1 VAR_OUTPUT w : INT; z : INT; END_VAR METHOD FB_init : BOOL VAR_INPUT bInitRetains : BOOL; bInCopyCode : BOOL; j : INT; k : ${type}; END_VAR w := ${value}; z := j; END_METHOD END_FUNCTION_BLOCK
`;

/** Types whose defaults follow from `v`. */
const TYPES = (v: number): string =>
  `TYPE AL : INT := ${v}; END_TYPE TYPE AR : ARRAY[0..1] OF INT := [${v}, ${v + 1}]; END_TYPE TYPE EE : (e1 := ${v}, e2) INT := e2; END_TYPE TYPE SS : STRUCT a : INT; END_STRUCT END_TYPE TYPE S2 : SS := (a := ${v}); END_TYPE
`;

const CASES: Array<[string, () => StlibArchive[], string, string]> = [
  [
    "a member of the dependency's type, the program declaring the name",
    () =>
      pair(
        REAL_SH,
        "TYPE SH : STRUCT a : INT; x : LA.SH; END_STRUCT END_TYPE\n",
      ),
    PROGRAM_SH +
      main(
        "s : LB.SH; u : SH;",
        "r[0] := REAL_TO_INT(s.x.a / 2 * 2); r[1] := u.zz;",
      ),
    "7 9",
  ],
  [
    "a STRUCT that extends the dependency's of its own name",
    () =>
      pair(
        REAL_SH,
        "TYPE SH EXTENDS LA.SH : STRUCT b : INT := 6; END_STRUCT END_TYPE FUNCTION FW : INT VAR s : SH; t : LA.SH; END_VAR s.a := 2.0; t := s; FW := REAL_TO_INT(t.a) * 10 + s.b; END_FUNCTION\n",
      ),
    PROGRAM_SH +
      main(
        "s : LB.SH; t : LA.SH;",
        "t := s; r[0] := REAL_TO_INT(t.a) * 10 + s.b; r[1] := LB.FW();",
      ),
    "76 26",
  ],
  [
    "a dependency loaded after the library that needs it",
    () =>
      reversed(
        pair(
          REAL_SH,
          "TYPE SH : STRUCT a : INT; END_STRUCT END_TYPE FUNCTION_BLOCK XX VAR_OUTPUT t : LA.SH; END_VAR END_FUNCTION_BLOCK\n",
        ),
      ),
    main("x : XX;", "r[0] := REAL_TO_INT(x.t.a / 2 * 2);"),
    "7",
  ],
  [
    "a third library over both, each with the name",
    () => {
      const [la, lb] = pair(
        REAL_SH,
        "TYPE SH : STRUCT b : INT := 6; x : LA.SH; END_STRUCT END_TYPE\n",
      );
      const lc = lib(
        "LC",
        "TYPE SH : STRUCT x : LA.SH; y : LB.SH; END_STRUCT END_TYPE\n",
        [la!, lb!],
      );
      return [la!, lb!, lc];
    },
    PROGRAM_SH + main("s : LC.SH;", "r[0] := REAL_TO_INT(s.x.a) * 10 + s.y.b;"),
    "76",
  ],
  [
    "a group's METHOD that takes the other member's block",
    () =>
      group({
        LA: FQ(7),
        LB: `${FQ(8)}FUNCTION_BLOCK FI METHOD M : INT VAR_INPUT f : LA.FQ; END_VAR M := f.q; END_METHOD END_FUNCTION_BLOCK\n`,
      }),
    FQ(80) +
      main("i : FI; h : LA.FQ; k : LB.FQ;", "r[0] := i.M(h) * 10 + k.q;"),
    "78",
  ],
  [
    "a bare name of the first library beside the qualified one",
    () =>
      group({
        LA: `${FQ(7)}TYPE SS : STRUCT a : INT := 4; END_STRUCT; EE : (e1 := 5, e2) END_TYPE FUNCTION FA : INT VAR_IN_OUT y : ARRAY[*] OF SS; END_VAR FA := y[0].a; END_FUNCTION\n`,
        LB: `${FQ(8)}TYPE SS : STRUCT b : INT := 6; END_STRUCT; EE : (f1 := 8, f2) END_TYPE\n`,
      }),
    main(
      "h : LA.FQ; f : FQ; q : REFERENCE TO FQ; ar : ARRAY[0..1] OF SS; e : LA.EE := EE.e2; p : POINTER TO LA.FQ; s : LB.SS;",
      "q REF= h; h := f; p := ADR(f); r[0] := q.q; r[1] := FA(ar); r[2] := e; r[3] := p^.q; r[4] := s.b;",
    ),
    "7 4 6 7 6",
  ],
  [
    "the name inside a STRING default",
    () => [
      lib(
        "LA",
        "TYPE SH : STRUCT a : INT := 4; END_STRUCT END_TYPE FUNCTION FA : INT VAR_INPUT x : SH; s : STRING := '$'SH$' SH'; END_VAR FA := LEN(s); END_FUNCTION\n",
      ),
    ],
    PROGRAM_SH + main("s : LA.SH;", "r[0] := FA(x := s);"),
    "7",
  ],
  [
    "a library's enumeration in bounds and lengths",
    () => [lib("LA", "TYPE SH : (z0 := 2, z1 := 5) END_TYPE\n")],
    PROGRAM_SH +
      main(
        "c : ARRAY[0..LA.SH.z1] OF INT; d : STRING(LA.SH.z1); e : INT(0..LA.SH.z1);",
        "d := 'abcdefgh'; e := 3; r[0] := SIZEOF(c); r[1] := LEN(d); r[2] := e;",
      ),
    "12 5 3",
  ],
  [
    "a dependency's declaration in the program's own sources",
    () => [
      pair(
        "TYPE SH : STRUCT a : INT := 7; END_STRUCT END_TYPE\n",
        "FUNCTION F1 : INT VAR s : SH; END_VAR F1 := s.a; END_FUNCTION\n",
      )[1]!,
    ],
    "TYPE SH : STRUCT a : INT := 7; END_STRUCT END_TYPE\n" +
      main("", "r[0] := F1();"),
    "7",
  ],
  [
    "FB_init arguments that both blocks of a chain take",
    () => [],
    COUNTED +
      chained("ARRAY[0..1] OF INT", "k[0] + k[1]") +
      main(
        "i : INT := 3; h : B2(j := 0, k := [i, 2]); h2 : B2(j := Nx(), k := [Nx(), 5]);",
        "r[0] := h.q; r[1] := h.w; r[2] := h2.q; r[3] := h2.w; r[4] := h2.z; r[5] := cnt;",
      ),
    "5 5 7 7 1 2",
  ],
  [
    "an FB_init argument with a call in its subscript, and a returned REFERENCE",
    () => [],
    COUNTED +
      chained("INT", "k") +
      main(
        "h : B2(j := Nx(), k := ga[Nx()]); h2 : B2(j := 0, k := Rx());",
        "r[0] := h.q; r[1] := h.w; r[2] := h.z; r[3] := h2.q; r[4] := h2.w; r[5] := cnt;",
      ),
    "12 12 1 13 13 3",
  ],
  [
    "two libraries' types with defaults of their own, named bare and as LB.X",
    () => group({ LA: TYPES(2), LB: TYPES(4) }),
    main(
      "a : AL; b : LB.AL; c : AR; d : LB.AR; e : EE; f : LB.EE; g : S2; h : LB.S2;",
      "r[0] := a; r[1] := b; r[2] := c[1]; r[3] := d[1]; r[4] := e; r[5] := f; r[6] := g.a; r[7] := h.a;",
    ),
    "2 4 3 5 3 5 2 4",
  ],
  [
    "two libraries' subranges and sizes of one name",
    () =>
      group({
        LA: "TYPE SR : INT(3..9); END_TYPE TYPE SH : STRUCT a : INT; b : INT; END_STRUCT END_TYPE\n",
        LB: "TYPE SR : INT(30..90); END_TYPE TYPE SH : STRUCT b : INT; END_STRUCT END_TYPE\n",
      }),
    "TYPE T : STRUCT w : SR; v : LB.SR; END_STRUCT END_TYPE\n" +
      main(
        "t : T; b : ARRAY[1..SIZEOF(SH)] OF INT; c : ARRAY[1..SIZEOF(LB.SH)] OF INT;",
        "r[0] := t.w; r[1] := t.v; r[2] := SIZEOF(b); r[3] := SIZEOF(c);",
      ),
    "3 30 8 4",
  ],
  [
    "an enumeration value named like two libraries' type",
    () => [
      lib("LA", "TYPE EE : (e1 := 5) INT; END_TYPE\n"),
      lib("LB", "TYPE EE : (f1 := 8) INT; END_TYPE\n"),
    ],
    "TYPE Mode : (Off, EE := 4) INT; END_TYPE\n" +
      main("m : Mode;", "m := EE; r[0] := m; IF m = EE THEN r[1] := 1; END_IF"),
    "4 1",
  ],
  [
    "a PROPERTY as an FB_init argument two blocks take: one GET",
    () => [],
    COUNTED +
      chained("INT", "k") +
      "FUNCTION_BLOCK FP PROPERTY Pr : INT GET Pr := Nx(); END_GET END_PROPERTY END_FUNCTION_BLOCK\nVAR_GLOBAL gp : FP; END_VAR\n" +
      main(
        "h : B2(j := 0, k := gp.Pr);",
        "r[0] := h.q; r[1] := h.w; r[2] := cnt;",
      ),
    "1 1 1",
  ],
];

const compiled = (
  source: string,
  libraries: StlibArchive[],
  options: Record<string, unknown> = { features: FEATURES },
) =>
  compile(source, {
    headerFileName: "generated.hpp",
    libraries,
    ...options,
  });
const errorsOf = (...args: Parameters<typeof compiled>): string[] =>
  compiled(...args).errors.map((e) => e.message);

describe.skipIf(!hasGpp)("names recorded in library manifests", () => {
  let pch = "";
  let dir = "";
  beforeAll(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-manifests-"));
    pch = createPCH(dir);
  });
  afterAll(() => {
    if (dir !== "") fs.rmSync(dir, { recursive: true, force: true });
  });

  it.each(CASES)("%s", (name, libraries, source, expected) => {
    const result = compiled(source, libraries());
    expect(result.errors).toEqual([]);
    const count = expected.split(" ").length;
    const output = compileAndRunStandalone({
      tempDir: dir,
      pchPath: pch,
      headerCode: result.headerCode,
      cppCode: result.cppCode,
      testName: name.replace(/\W+/g, "_").slice(0, 30),
      mainCode: `#include <iostream>
int main() {
  strucpp::Program_MAIN p;
  p.run();
  for (int i = 0; i < ${count}; i++) std::cout << (long long)p.R[i].get() << " ";
}
`,
    });
    expect(output).toBe(expected);
  });
});

describe("a test file naming a library's declaration the program hides", () => {
  const PROGRAM =
    "TYPE SH : STRUCT c : INT := 1; END_STRUCT END_TYPE\n" +
    main("s : SH;", "r[0] := s.c;");
  const TEST =
    "TEST 'x'\nVAR s : SH; u : LB.SH; END_VAR\nASSERT_EQ(s.c, 1);\nASSERT_EQ(u.b, 6);\nEND_TEST\n";
  const LA = `${REAL_SH}`;
  const LB = "TYPE SH : STRUCT b : INT := 6; END_STRUCT END_TYPE\n";
  const run = (libraries: StlibArchive[], program = PROGRAM): string =>
    runE2ETestPipeline({
      sourceST: program,
      testST: TEST,
      isTestBuild: true,
      passSourceAst: true,
      testFeatures: FEATURES,
      compileOptions: { features: FEATURES, libraries },
    }).stdout;

  it.skipIf(!hasGpp)("takes one its archive names apart", () => {
    expect(run(group({ LA, LB }))).toContain("1 passed");
  });

  it.skipIf(!hasGpp)("takes one the program's sources name too", () => {
    expect(
      run(
        [lib("LB", LB)],
        `${PROGRAM}FUNCTION FN : INT VAR u : LB.SH; END_VAR FN := u.b; END_FUNCTION\n`,
      ),
    ).toContain("1 passed");
  });

  it("refuses one the program's C++ does not hold", () => {
    expect(() => run([lib("LB", LB)])).toThrow(
      "a test file can name it only where the program's sources write 'LB.SH' too",
    );
  });
});

describe("libraries that share names", () => {
  it("lets a group's TON replace the bundled one for its siblings", () => {
    const libsDir = new URL("../../libs/", import.meta.url);
    const bundled = loaded(
      JSON.parse(
        fs.readFileSync(new URL("iec-standard-fb.stlib", libsDir), "utf8"),
      ) as StlibArchive,
    );
    const archives = group(
      {
        LA: "FUNCTION_BLOCK VT VAR t : TON; END_VAR VAR_OUTPUT o : BOOL; END_VAR t(IN := TRUE, PT := T#0s); o := t.Q; END_FUNCTION_BLOCK\n",
        LB: "FUNCTION_BLOCK TON VAR_INPUT IN : BOOL; PT : TIME; END_VAR VAR_OUTPUT Q : BOOL; ET : TIME; mine : INT := 5; END_VAR mine := mine + 1; END_FUNCTION_BLOCK\n",
      },
      [bundled],
    );
    const result = compiled(main("v : VT; t : TON;", "v(); r[0] := t.mine;"), [
      bundled,
      ...archives,
    ]);
    expect(result.errors).toEqual([]);
    expect(result.headerCode).toContain("class TON {");
    expect(result.headerCode).toContain("MINE");
    expect(result.headerCode).not.toContain("TON__LB");
  });

  it("uses a sibling's declaration without library_namespaces", () => {
    const la = lib(
      "LA",
      "TYPE SH : STRUCT a : INT := 4; END_STRUCT END_TYPE\n",
    );
    const { archives, errors } = compileLibraries(
      {
        libraries: ["LB", "LC"].map((name) => ({
          name,
          version: "1.0.0",
          namespace: name.toLowerCase(),
          files: [`${name}.st`],
        })),
      },
      [
        {
          library: "LB",
          fileName: "LB.st",
          source: "TYPE SH : STRUCT a : INT := 6; END_STRUCT END_TYPE\n",
        },
        {
          library: "LC",
          fileName: "LC.st",
          source:
            "FUNCTION FC : INT VAR s : SH; END_VAR FC := s.a; END_FUNCTION\n",
        },
      ],
      { dependencies: [la] },
    );
    expect(errors).toEqual([]);
    expect(
      errorsOf(main("", "r[0] := FC();"), archives.map(loaded), {
        dialect: "iec-3",
      }),
    ).toEqual([]);
  });

  it("names a dependency that a library's global instance needs", () => {
    const [, lb] = pair(
      "FUNCTION FA : INT FA := 3; END_FUNCTION\n",
      `FUNCTION_BLOCK B1 VAR_OUTPUT q : INT; END_VAR METHOD FB_init : BOOL VAR_INPUT bInitRetains : BOOL; bInCopyCode : BOOL; k : INT; END_VAR q := k + FA(); END_METHOD END_FUNCTION_BLOCK
VAR_GLOBAL gb : B1(k := 2); END_VAR
FUNCTION FX : INT FX := 1; END_FUNCTION
`,
    );
    expect(errorsOf(main("", "r[0] := FX();"), [lb!])).toEqual([
      "Library 'LB', which this program uses, needs 'FA' of library 'LA', which is not loaded: load 'LA' too",
    ]);
  });

  it("shows two libraries' types of one name as NS.X", () => {
    const archives = group({
      LA: "TYPE SS : STRUCT a : INT; END_STRUCT END_TYPE\n",
      LB: "TYPE SS : STRUCT b : INT; END_STRUCT END_TYPE\n",
    });
    expect(
      errorsOf(main("a : LA.SS; b : LB.SS;", "a := b;"), archives),
    ).toEqual(["Cannot assign LB.SS to LA.SS"]);
  });

  it("warns of INTERNAL members in a file of global variables only", () => {
    const { errors, warnings } = compileLibraries(
      {
        libraries: ["LA", "LB"].map((name) => ({
          name,
          version: "1.0.0",
          namespace: name.toLowerCase(),
          stNamespace: name,
          files: [`${name}.st`],
        })),
      },
      [
        {
          library: "LA",
          fileName: "LA.st",
          source:
            "FUNCTION_BLOCK FI PROPERTY INTERNAL Pr : INT GET Pr := 4; END_GET END_PROPERTY END_FUNCTION_BLOCK VAR_GLOBAL x : FI; END_VAR\n",
        },
        {
          library: "LB",
          fileName: "LB.st",
          source: "VAR_GLOBAL y : INT := x.Pr; END_VAR\n",
        },
      ],
      { features: FEATURES },
    );
    expect(errors).toEqual([]);
    expect(warnings.map((w) => w.message)).toEqual([
      "Cannot access INTERNAL property 'Pr' of 'FI' from library 'LB': it is open to library 'LA' only.",
    ]);
  });
});

describe("methods of a global instance", () => {
  const BLOCK =
    "FUNCTION_BLOCK FI METHOD PRIVATE MA : INT MA := 3; END_METHOD METHOD PROTECTED MB : INT MB := 3; END_METHOD METHOD MC : INT MC := MA() + MB(); END_METHOD END_FUNCTION_BLOCK\nVAR_GLOBAL ga : FI; END_VAR\n";

  it("refuses PRIVATE and PROTECTED ones", () => {
    expect(errorsOf(BLOCK + main("", "r[0] := ga.MA(); ga.MB();"), [])).toEqual(
      [
        "Cannot call PRIVATE method 'MA' of 'FI' from outside 'FI'.",
        "Cannot call PROTECTED method 'MB' of 'FI' from 'PROGRAM'.",
      ],
    );
  });

  it("takes an inherited variable of the name first", () => {
    const source = `${BLOCK}FUNCTION_BLOCK FO METHOD MA : INT MA := 1; END_METHOD END_FUNCTION_BLOCK
FUNCTION_BLOCK FY VAR ga : FO; END_VAR END_FUNCTION_BLOCK
FUNCTION_BLOCK FZ EXTENDS FY VAR_OUTPUT o : INT; END_VAR o := ga.MA(); END_FUNCTION_BLOCK
`;
    expect(
      errorsOf(source + main("z : FZ;", "z(); r[0] := ga.MC();"), []),
    ).toEqual([]);
  });
});
