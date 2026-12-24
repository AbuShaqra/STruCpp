// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * Enumeration values named like a TYPE or block, aliases of another library's
 * type a library declares too, and library constants in iec-3 bounds.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile, compileStlib } from "../../src/index.js";
import type { StlibArchive } from "../../src/library/library-manifest.js";
import { compileAndRunStandalone, createPCH, hasGpp } from "./test-helpers.js";

const FEATURES = (
  JSON.parse(
    fs.readFileSync(
      path.resolve(__dirname, "../../dialects/twincat3.json"),
      "utf8",
    ),
  ) as { features: string[] }
).features.map((f) => `+${f.replace(/^\+/, "")}`);

const library = (
  name: string,
  source: string,
  dependencies: StlibArchive[] = [],
  features: string[] | undefined = FEATURES,
): StlibArchive => {
  const { archive, errors } = compileStlib([{ fileName: "l.st", source }], {
    name,
    version: "1.0.0",
    namespace: name.toLowerCase(),
    stNamespace: name,
    dependencies,
    ...(features !== undefined ? { features } : {}),
  });
  expect(errors).toEqual([]);
  return archive;
};

const NAMES = `TYPE E1 : (e0, e1); E2 : (b1, b2); S1 : STRUCT d : INT := e1; END_STRUCT END_TYPE
FUNCTION_BLOCK B1 VAR x : INT; END_VAR END_FUNCTION_BLOCK
`;

it.each([
  ["K1", "AND takes bit strings or BOOL (ANY_BIT"],
  ["K2", "AND takes bit strings or BOOL (ANY_BIT"],
  [
    "K3",
    "'AND' on the enumeration value 'K3' in a constant needs the feature enum_integer_ops",
  ],
  ["K4", undefined],
])("iec-3: a library's %s in ARRAY[0..K AND 4]", (name, message) => {
  const lib = library(
    "LK",
    "TYPE SR : INT(0..9); SA : SR; EA : (a0, a1, a2); WA : WORD; END_TYPE VAR_GLOBAL CONSTANT K1 : SR := 6; K2 : SA := 6; K3 : EA := EA#a2; K4 : WA := 6; END_VAR",
    [],
    undefined,
  );
  const { errors } = compile(
    `PROGRAM Main VAR a : ARRAY[0..${name} AND 4] OF INT; END_VAR a[0] := 1; END_PROGRAM`,
    { libraries: [lib], dialect: "iec-3" },
  );
  expect(errors).toHaveLength(message === undefined ? 0 : 1);
  if (message !== undefined) expect(errors[0]!.message).toContain(message);
});

it("an inline enumeration is named without a second article", () => {
  const { errors } = compile(
    "PROGRAM Main VAR e : (q0, q1); x : REFERENCE TO REAL; END_VAR x REF= e; END_PROGRAM",
    { features: FEATURES },
  );
  expect(errors.map((e) => e.message)).toEqual([
    "REFERENCE TO REAL cannot refer to the inline enumeration of 'Main.e' variable",
  ]);
});

describe.skipIf(!hasGpp)("run", () => {
  let dir = "";
  let pch = "";
  let id = 0;
  beforeAll(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-names-"));
    pch = createPCH(dir);
  });
  afterAll(() => {
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const run = (
    before: string,
    vars: string,
    body: string,
    libraries: StlibArchive[],
  ): string => {
    const result = compile(
      `${before}PROGRAM Main VAR r : ARRAY[0..3] OF DINT; ${vars} END_VAR ${body} END_PROGRAM`,
      { features: FEATURES, headerFileName: "generated.hpp", libraries },
    );
    expect(result.errors.map((e) => e.message)).toEqual([]);
    return compileAndRunStandalone({
      tempDir: dir,
      pchPath: pch,
      headerCode: result.headerCode,
      cppCode: result.cppCode,
      testName: `t${id++}`,
      mainCode: `#include <iostream>\nint main() { strucpp::Program_MAIN p; p.run(); for (int i = 0; i < 4; i++) std::cout << (long long)p.R[i].get() << " "; }\n`,
    }).trim();
  };

  it.each(["sources", "library"])(
    "values named like types of the %s",
    (from) => {
      const inLibrary = from === "library";
      const libraries = inLibrary ? [library("LK", NAMES)] : [];
      const before = inLibrary ? "" : NAMES;
      expect(
        run(
          before,
          "i : INT := e1; k : ARRAY[0..1] OF INT := [e1, e0]; e : E1 := e1; f : E2; s : S1; o : B1;",
          "f := b1; o(); r[0] := i + k[0] + s.d; i := e1; IF e = e1 THEN r[1] := i; END_IF CASE e OF e1: r[2] := 5; END_CASE IF f = b1 AND SIZEOF(E1) > 0 THEN r[3] := 6; END_IF",
          libraries,
        ),
      ).toBe("3 1 5 6");
      // A variable of the name hides the value
      expect(
        run(
          before,
          "b1 : INT := 4; E1 : INT := 5;",
          "r[0] := b1 + E1;",
          libraries,
        ),
      ).toBe("9 0 0 0");
    },
  );

  it("a member of the block or its base hides a value of the name", () => {
    const blocks =
      "FUNCTION_BLOCK FB VAR b1 : INT := 7; END_VAR END_FUNCTION_BLOCK\n";
    const derived =
      "FUNCTION_BLOCK FC EXTENDS FB METHOD PUBLIC N : INT N := b1; END_METHOD END_FUNCTION_BLOCK\n";
    for (const [before, libraries] of [
      [NAMES + blocks + derived, []],
      [NAMES + derived, [library("LK", blocks)]],
    ] as const) {
      expect(run(before, "o : FC;", "r[0] := o.N();", [...libraries])).toBe(
        "7 0 0 0",
      );
    }
  });

  it("a value a library's enumeration has too is its target's", () => {
    expect(
      run(
        `TYPE E2 : (b1 := 3, b2); END_TYPE
FUNCTION_BLOCK B1 VAR x : INT; END_VAR END_FUNCTION_BLOCK
`,
        "e : L2; g : E2; a : ARRAY[0..4] OF INT;",
        "e := b1; r[0] := e; IF e = b1 THEN r[1] := 1; END_IF g := b1; r[2] := g; r[3] := SIZEOF(a[b2]);",
        [library("LA", "TYPE L2 : (b0, b1); END_TYPE")],
      ),
    ).toBe("1 1 3 2");
  });

  it("a constant's type is that of the library declaring it", () => {
    const lx = library("LX", "TYPE TZ : BYTE; END_TYPE");
    const ly = library(
      "LY",
      "TYPE TZ : WORD; END_TYPE VAR_GLOBAL CONSTANT C2 : TZ := 16#F0F0; END_VAR",
    );
    for (const libraries of [
      [lx, ly],
      [ly, lx],
    ]) {
      expect(
        run(
          "",
          "a : ARRAY[0..(NOT C2) AND 16#FFFF] OF SINT; b : ARRAY[0..NOT C2] OF SINT;",
          "r[0] := SIZEOF(a); r[1] := SIZEOF(b);",
          libraries,
        ),
      ).toBe("3856 3856 0 0");
    }
  });

  it("an alias of another library's type the library declares too", () => {
    const la = library(
      "LA",
      "TYPE EA : (a0, a1, a2); ST : STRUCT p : INT; END_STRUCT END_TYPE",
    );
    const lb = library(
      "LB",
      "TYPE EA : (z0, z1); AX : LA.EA; ST : STRUCT q : DINT; END_STRUCT AS1 : LA.ST; AY : AS1; AO : ST; END_TYPE",
      [la],
    );
    for (const libraries of [
      [la, lb],
      [lb, la],
    ]) {
      expect(
        run(
          "",
          "v : AX; w : LB.EA := LB.EA.z1; s : AS1; t : AY; o : AO; x : LA.ST;",
          "v := LA.EA.a2; r[0] := TO_INT(v); r[1] := TO_INT(w); s.p := 3; x := s; t := x; o.q := 4; r[2] := t.p; r[3] := o.q;",
          libraries,
        ),
      ).toBe("2 1 3 4");
    }
  });
});
