// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * TYPEs and INTERFACEs two libraries declare identically are one type, in a
 * group compile and against a loaded archive; different ones stay apart. A
 * METHOD or PROPERTY matches its interface through aliases.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import {
  compile,
  compileLibraries,
  compileStlib,
  loadStlibFromString,
} from "../../src/index.js";
import type { StlibArchive } from "../../src/library/library-manifest.js";
import { hasGpp, createPCH, compileAndRunStandalone } from "./test-helpers.js";

const features = ["+library_namespaces", "+property"];
/** An alias and its type in a signature are one type. */
const aliased = [...features, "+differing_signatures"];

const group = (libraries: Record<string, string>) => {
  const names = Object.keys(libraries);
  return compileLibraries(
    {
      libraries: names.map((name) => ({ name, files: [`${name}.st`] })),
    },
    names.map((library) => ({
      library,
      fileName: `${library}.st`,
      source: libraries[library]!,
    })),
    { features },
  );
};

const single = (name: string, source: string, dependencies: StlibArchive[]) =>
  compileStlib([{ fileName: `${name}.st`, source }], {
    name,
    version: "1.0.0",
    namespace: name.toLowerCase(),
    dependencies,
    features,
  });

const messages = (r: { errors: Array<{ message: string }> }): string[] =>
  r.errors.map((e) => e.message);

const reload = (archives: readonly StlibArchive[]): StlibArchive[] =>
  archives.map((a) => loadStlibFromString(JSON.stringify(a)));

const ST = "TYPE ST : STRUCT a : INT; END_STRUCT END_TYPE\n";
const HR = "TYPE HR : DINT; END_TYPE\n";

const EN = "TYPE EN : (E1, E2 := 5); END_TYPE\n";

const SHARED = {
  LA: `${ST}${HR}${EN}INTERFACE IU
METHOD M : HR
END_METHOD
END_INTERFACE
FUNCTION FA : ST
FA.a := 7;
END_FUNCTION
`,
  LB: `${ST}${HR}${EN}INTERFACE IU
METHOD M : HR
END_METHOD
END_INTERFACE
FUNCTION FB1 : INT
VAR_INPUT s : ST; END_VAR
FB1 := s.a + 1;
END_FUNCTION
FUNCTION_BLOCK FBU IMPLEMENTS LA.IU
METHOD M : HR
M := 5;
END_METHOD
END_FUNCTION_BLOCK
`,
  LC: `FUNCTION FC : INT
FC := LB.FB1(LA.FA());
END_FUNCTION
`,
};

describe("identical declarations of several libraries", () => {
  it("are one type in a group, exported by each library", () => {
    const r = group(SHARED);
    expect(messages(r)).toEqual([]);
    const lb = r.archives.find((a) => a.manifest.name === "LB")!;
    const st = lb.manifest.types.find((t) => t.name === "ST");
    expect(st?.reexportedFrom).toBe("LA");
    expect(lb.manifest.interfaces?.map((i) => i.reexportedFrom)).toEqual([
      "LA",
    ]);
    // Its own copy of the C++, for a program without LA
    expect(lb.chunks.find((c) => c.name === "ST__LA")?.copyOf).toBe("LA");
    expect(lb.dependencies.map((d) => d.name)).toContain("LA");
  });

  it("stay apart when they differ, named with their library in a message", () => {
    const r = group({
      LA: `${ST}FUNCTION FA : ST\nFA.a := 1;\nEND_FUNCTION\n`,
      LB: "TYPE ST : STRUCT b : INT; END_STRUCT END_TYPE\nFUNCTION FB1 : INT\nVAR_INPUT s : ST; END_VAR\nFB1 := s.b;\nEND_FUNCTION\n",
      LC: SHARED.LC,
    });
    expect(messages(r)).toEqual([
      expect.stringMatching(
        /Cannot assign LA\.ST to parameter 's' of type LB\.ST/,
      ),
    ]);
  });

  it("differ when a type they name differs", () => {
    const outer = "TYPE OU : STRUCT i : IN1; END_STRUCT END_TYPE\n";
    const r = group({
      LA: `TYPE IN1 : INT; END_TYPE\n${outer}FUNCTION FA : OU\nFA.i := 1;\nEND_FUNCTION\n`,
      LB: `TYPE IN1 : DINT; END_TYPE\n${outer}FUNCTION FB1 : INT\nVAR_INPUT s : OU; END_VAR\nFB1 := 1;\nEND_FUNCTION\n`,
      LC: SHARED.LC,
    });
    expect(messages(r)).toEqual([
      expect.stringMatching(
        /Cannot assign LA\.OU to parameter 's' of type LB\.OU/,
      ),
    ]);
  });

  it("are the dependency's when a library is compiled against its archive", () => {
    const la = single("LA", SHARED.LA, []).archive;
    const lb = single("LB", SHARED.LB, [la]);
    expect(messages(lb)).toEqual([]);
    expect(
      lb.archive.manifest.types.map((t) => [t.name, t.reexportedFrom]),
    ).toEqual([
      ["ST", "LA"],
      ["HR", "LA"],
      ["EN", "LA"],
    ]);
  });

  it("a library keeps its own type beside a dependency's of another shape", () => {
    // MID is a runtime name, so each is emitted under a C++ name of its own
    const ld = single(
      "LD",
      "TYPE MID : STRUCT a : INT; END_STRUCT END_TYPE\nFUNCTION_BLOCK FBD\nVAR_INPUT i : MID; END_VAR\nEND_FUNCTION_BLOCK\n",
      [],
    ).archive;
    const own =
      "TYPE MID : STRUCT b : INT; END_STRUCT END_TYPE\nFUNCTION FE : INT\nVAR m : MID; d : FBD; END_VAR\nFE := m.b;\nEND_FUNCTION\n";
    const le = single("LE", own, [ld]);
    expect(messages(le)).toEqual([]);
    const cppNames = [ld, le.archive].map(
      (a) => a.manifest.types.find((t) => t.name === "MID")?.cppName,
    );
    expect(new Set(cppNames).size).toBe(2);
    const program = compile(
      `${own}PROGRAM Main\nVAR i : INT; END_VAR\ni := FE();\nEND_PROGRAM\n`,
      { libraries: [ld], features },
    );
    expect(messages(program)).toEqual([
      expect.stringMatching(/^'MID' is declared here and also by library 'LD'/),
    ]);
  });
});

describe("a bare name two siblings of a group declare", () => {
  const user =
    "FUNCTION FC : INT\nVAR s : ST; END_VAR\nFC := 1;\nEND_FUNCTION\n";
  const ambiguous = (r: { warnings: Array<{ message: string }> }): string[] =>
    r.warnings
      .map((w) => w.message)
      .filter((m) => m.includes("'ST' is ambiguous"));

  it("takes the first library's and warns when they differ", () => {
    const r = group({
      LA: ST,
      LB: "TYPE ST : STRUCT b : INT; END_STRUCT END_TYPE\n",
      LC: user,
    });
    expect(messages(r)).toEqual([]);
    expect(ambiguous(r)).toHaveLength(1);
  });

  it("does not warn for identical declarations, nor in a library declaring it", () => {
    expect(ambiguous(group({ LA: ST, LB: ST, LC: user }))).toEqual([]);
    expect(
      ambiguous(
        group({
          LA: ST,
          LB: `TYPE ST : STRUCT b : INT; END_STRUCT END_TYPE\n${user}`,
        }),
      ),
    ).toEqual([]);
  });
});

/** An interface and a block writing one type as `wanted` and `own`. */
const signature = (wanted: string, own: string): string => `${HR}
TYPE T80 : STRING(80); END_TYPE
TYPE SR : INT(0..9); END_TYPE
INTERFACE IA
METHOD M : ${wanted}
VAR_INPUT x : ${wanted}; y : DINT; END_VAR
END_METHOD
PROPERTY P : ${wanted}
GET
END_GET
SET
END_SET
END_PROPERTY
END_INTERFACE
FUNCTION_BLOCK FBA IMPLEMENTS IA
VAR v : ${own}; END_VAR
METHOD M : ${own}
VAR_INPUT x : ${own}; y : DINT; END_VAR
M := x;
END_METHOD
PROPERTY P : ${own}
GET
P := v;
END_GET
SET
v := P;
END_SET
END_PROPERTY
END_FUNCTION_BLOCK
`;

describe("a signature matching its interface through an alias", () => {
  it.each([
    ["HR", "DINT"],
    ["DINT", "HR"],
    ["T80", "STRING(80)"],
  ])("accepts %s for %s", (wanted, own) => {
    expect(
      messages(compile(signature(wanted, own), { features: aliased })),
    ).toEqual([]);
    expect(messages(compile(signature(wanted, own), { features }))).not.toEqual(
      [],
    );
  });

  it.each([
    ["HR", "DWORD"],
    ["T80", "STRING(255)"],
    ["SR", "INT"],
  ])("refuses %s for %s", (wanted, own) => {
    const found = messages(compile(signature(wanted, own), { features }));
    expect(found.some((m) => m.includes("does not match interface"))).toBe(
      true,
    );
    expect(found.some((m) => m.startsWith("Property 'P'"))).toBe(true);
  });

  it("refuses an alias of a by-reference parameter", () => {
    const source = `${HR}INTERFACE IA
METHOD M
VAR_IN_OUT x : HR; END_VAR
END_METHOD
END_INTERFACE
FUNCTION_BLOCK FBA IMPLEMENTS IA
METHOD M
VAR_IN_OUT x : DINT; END_VAR
END_METHOD
END_FUNCTION_BLOCK
`;
    expect(messages(compile(source, { features }))).toEqual([
      expect.stringContaining("parameter 1 'x' is DINT"),
    ]);
  });

  it("refuses a block between two compiled interfaces that write it differently", () => {
    const la = single(
      "LA",
      `${HR}INTERFACE IA\nMETHOD M : HR\nEND_METHOD\nEND_INTERFACE\n`,
      [],
    ).archive;
    const lb = single(
      "LB",
      "INTERFACE IB\nMETHOD M : DINT\nEND_METHOD\nEND_INTERFACE\n",
      [],
    ).archive;
    const r = compile(
      "FUNCTION_BLOCK FBA IMPLEMENTS IA, IB\nMETHOD M : DINT\nM := 1;\nEND_METHOD\nEND_FUNCTION_BLOCK\n",
      { libraries: [la, lb], features: aliased },
    );
    expect(messages(r)).toEqual([
      expect.stringContaining("one C++ method cannot be both"),
    ]);
  });
});

describe.skipIf(!hasGpp)("merged declarations and aliases — g++ e2e", () => {
  let tempDir = "";
  let pchPath = "";
  beforeAll(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-merged-decl-"));
    pchPath = createPCH(tempDir);
  });
  afterAll(() => {
    if (tempDir) fs.rmSync(tempDir, { recursive: true, force: true });
  });

  const run = (
    source: string,
    libraries: StlibArchive[],
    outputs: string[],
    testName: string,
  ): string => {
    const r = compile(source, {
      headerFileName: "generated.hpp",
      libraries,
      features: aliased,
    });
    expect(messages(r)).toEqual([]);
    return compileAndRunStandalone({
      tempDir,
      pchPath,
      headerCode: r.headerCode,
      cppCode: r.cppCode,
      testName,
      mainCode: `#include <iostream>
#include "generated.hpp"
int main() {
  strucpp::Program_MAIN p;
  p.run();
  std::cout << ${outputs.map((o) => `(long long)p.${o}.get()`).join(' << " " << ')};
  return 0;
}
`,
    }).trim();
  };

  const USER = `PROGRAM Main
VAR s : LA.ST; t : LB.ST; u : FBU; i : LB.IU; a, b, c : INT; h : DINT; e : LA.EN; END_VAR
s := LA.FA();
t := s;
a := LB.FB1(s);
b := LB.FB1(LA.FA());
c := t.a;
i := u;
h := i.M();
e := LB.EN.E2;
IF e = LA.EN.E2 AND e = LB.EN#E2 THEN h := h + 1; END_IF;
END_PROGRAM
`;

  it("a program uses either library's copy as one type, in any load order", () => {
    const { archives, ...rest } = group(SHARED);
    expect(messages(rest)).toEqual([]);
    const loaded = reload(archives);
    const values = ["A", "B", "C", "H"];
    expect(run(USER, loaded, values, "merged_forward")).toBe("8 8 7 6");
    expect(run(USER, [...loaded].reverse(), values, "merged_reverse")).toBe(
      "8 8 7 6",
    );
  });

  it("so does a program with libraries compiled one after the other", () => {
    const la = single("LA", SHARED.LA, []).archive;
    const lb = single("LB", SHARED.LB, [la]).archive;
    const values = ["A", "B", "C", "H"];
    expect(run(USER, reload([la, lb]), values, "merged_single")).toBe(
      "8 8 7 6",
    );
  });

  it("a library's copy is used where the declaring library is not loaded", () => {
    const both = group({
      LA: SHARED.LA,
      LB: `${ST}TYPE SX : STRUCT s : ST; END_STRUCT END_TYPE\nFUNCTION FB1 : INT\nVAR_INPUT s : ST; END_VAR\nVAR x : SX; END_VAR\nx.s := s;\nFB1 := x.s.a + 1;\nEND_FUNCTION\n`,
      LC: `${ST}FUNCTION FC : ST\nFC.a := 3;\nEND_FUNCTION\n`,
    });
    expect(messages(both)).toEqual([]);
    const [, lb, lc] = reload(both.archives) as [
      StlibArchive,
      StlibArchive,
      StlibArchive,
    ];
    const source =
      "PROGRAM Main\nVAR s : LB.ST; t : LC.ST; a, b : INT; END_VAR\nt := LC.FC();\ns := t;\na := LB.FB1(s);\nb := LB.FB1(t);\nEND_PROGRAM\n";
    expect(run(source, [lb, lc], ["A", "B"], "copy_alone")).toBe("4 4");
    expect(run(source, [lc, lb], ["A", "B"], "copy_reverse")).toBe("4 4");
  });

  it("runs methods and properties spelled otherwise than their interface", () => {
    const source = `${HR}TYPE T80 : STRING(80); END_TYPE
INTERFACE IA
METHOD M : HR
VAR_INPUT x : HR; y : DINT; s : T80; END_VAR
END_METHOD
PROPERTY P : DINT
GET
END_GET
SET
END_SET
END_PROPERTY
END_INTERFACE
FUNCTION_BLOCK FBA IMPLEMENTS IA
VAR v : HR; END_VAR
METHOD M : DINT
VAR_INPUT x, y : DINT; s : STRING(80); END_VAR
M := x * 10 + y + LEN(s);
END_METHOD
PROPERTY P : HR
GET
P := v;
END_GET
SET
v := P + 1;
END_SET
END_PROPERTY
END_FUNCTION_BLOCK
FUNCTION_BLOCK FBB EXTENDS FBA
METHOD M : DINT
VAR_INPUT x, y : DINT; s : STRING(80); END_VAR
M := x + y;
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main
VAR fa : FBA; fb2 : FBB; i : IA; a, b, c, d : DINT; END_VAR
i := fa;
a := i.M(x := 4, y := 2, s := 'abc');
i.P := 6;
b := i.P;
i := fb2;
c := i.M(4, 2, 'abc');
d := fa.M(1, 1, 'z');
END_PROGRAM
`;
    expect(run(source, [], ["A", "B", "C", "D"], "alias_signatures")).toBe(
      "45 7 6 12",
    );
  });

  it("implements a compiled library's interface written with an alias", () => {
    const la = single("LA", SHARED.LA, []).archive;
    const source = `FUNCTION_BLOCK FBA IMPLEMENTS IU
METHOD M : DINT
M := 9;
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main
VAR f : FBA; i : IU; a : DINT; END_VAR
i := f;
a := i.M();
END_PROGRAM
`;
    expect(run(source, reload([la]), ["A"], "alias_library_interface")).toBe(
      "9",
    );
  });
});
