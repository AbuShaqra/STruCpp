// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * INTERNAL declarations of a library: refused to a program, a warning to
 * another library with library_internal_access, in libraries compiled one by
 * one and as a group, and no limit on what an open declaration is made of.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile, compileLibraries, compileStlib } from "../../src/index.js";
import { loadStlibArchive } from "../../src/library/library-loader.js";
import type { StlibArchive } from "../../src/library/library-manifest.js";
import type { CompileOptions } from "../../src/types.js";
import { TWINCAT_PROFILE } from "../support/twincat-profile.js";
import { hasGpp, createPCH, compileAndRunStandalone } from "./test-helpers.js";

type Options = Pick<CompileOptions, "dialect" | "features" | "strict">;

const LIB_A = `FUNCTION INTERNAL F_Int : INT VAR_INPUT i : INT; END_VAR F_Int := i + 1; END_FUNCTION
FUNCTION F_Pub : INT VAR_INPUT i : INT; END_VAR F_Pub := F_Int(i) * 2; END_FUNCTION
TYPE INTERNAL ST_Int : STRUCT a : INT := 3; END_STRUCT; END_TYPE
TYPE INTERNAL E_Int : (e_a, e_b); END_TYPE
INTERFACE INTERNAL I_Int METHOD M : INT END_METHOD END_INTERFACE
FUNCTION_BLOCK INTERNAL FB_Int VAR_OUTPUT q : INT := 4; END_VAR END_FUNCTION_BLOCK
FUNCTION_BLOCK FB_Pub EXTENDS FB_Int VAR_INPUT s : ST_Int; e : E_Int; END_VAR VAR_OUTPUT f : FB_Int; END_VAR END_FUNCTION_BLOCK
`;
const LIB_B = `FUNCTION F_B : INT VAR_INPUT i : INT; END_VAR F_B := F_Int(i) + LA.F_Int(i); END_FUNCTION
FUNCTION_BLOCK FB_B EXTENDS FB_Int VAR_OUTPUT z : INT; s : ST_Int; END_VAR z := q + s.a; END_FUNCTION_BLOCK
`;
const refused = (what: string, from = ""): string =>
  `INTERNAL ${what} of library 'LA' cannot be used${from}: it is open to 'LA' only`;
const uses = (what: string, by = "LB", of = "LA"): string =>
  `Library '${by}' uses INTERNAL ${what} of library '${of}', which is open to '${of}' only`;

interface Built {
  archives: StlibArchive[];
  errors: string[];
  warnings: string[];
}
const reloaded = (archive: StlibArchive): StlibArchive =>
  loadStlibArchive(JSON.parse(JSON.stringify(archive)));

const alone = (sources: string[], options: Options): Built => {
  const built: Built = { archives: [], errors: [], warnings: [] };
  sources.forEach((source, i) => {
    const name = `L${"ABC"[i]!}`;
    const r = compileStlib([{ source, fileName: `${name}.st` }], {
      name,
      version: "1.0.0",
      namespace: name.toLowerCase(),
      stNamespace: name,
      dependencies: [...built.archives],
      ...options,
    });
    built.errors.push(...r.errors.map((e) => e.message));
    built.warnings.push(...(r.warnings ?? []).map((w) => w.message));
    built.archives.push(reloaded(r.archive));
  });
  return built;
};

const group = (sources: string[], options: Options): Built => {
  const name = (i: number): string => `L${"ABC"[i]!}`;
  const r = compileLibraries(
    {
      libraries: sources.map((_, i) => ({
        name: name(i),
        files: [`${name(i)}.st`],
      })),
    },
    sources.map((source, i) => ({
      library: name(i),
      fileName: `${name(i)}.st`,
      source,
    })),
    { ...options },
  );
  return {
    archives: r.archives.map(reloaded),
    errors: r.errors.map((e) => e.message),
    warnings: (r.warnings ?? []).map((w) => w.message),
  };
};

const BUILDS = [
  ["one by one", alone],
  ["as a group", group],
] as const;
const internal = (messages: string[]): string[] =>
  messages.filter((m) => m.includes("INTERNAL")).sort();
const errorsOf = (
  source: string,
  libraries: StlibArchive[],
  options: Options = TWINCAT_PROFILE,
): string[] =>
  compile(source, { ...options, libraries }).errors.map((e) => e.message);

describe.each(BUILDS)(
  "INTERNAL declarations, libraries built %s",
  (_, build) => {
    it.each([
      ["VAR a : FB_Int; END_VAR ;", "FUNCTION_BLOCK 'FB_Int'"],
      ["VAR a : POINTER TO FB_Int; END_VAR ;", "FUNCTION_BLOCK 'FB_Int'"],
      ["VAR a : ARRAY[0..1] OF ST_Int; END_VAR ;", "TYPE 'ST_Int'"],
      ["VAR a : LA.ST_Int; END_VAR ;", "TYPE 'ST_Int'"],
      ["VAR a : I_Int; END_VAR ;", "INTERFACE 'I_Int'"],
      ["VAR n : INT; END_VAR n := F_Int(1);", "FUNCTION 'F_Int'"],
      ["VAR n : INT; END_VAR n := LA.F_Int(1);", "FUNCTION 'F_Int'"],
      ["VAR n : INT; END_VAR n := E_Int.e_b;", "TYPE 'E_Int'"],
      [
        "VAR u : UDINT; END_VAR u := SIZEOF(FB_Int);",
        "FUNCTION_BLOCK 'FB_Int'",
      ],
    ])("are refused to a program: %s", (body, what) => {
      const { archives, errors } = build([LIB_A], TWINCAT_PROFILE);
      expect(errors).toEqual([]);
      const source = `PROGRAM Main ${body} END_PROGRAM`;
      expect(errorsOf(source, archives)).toEqual([refused(what)]);
    });

    it("are refused as a base and as an INTERFACE", () => {
      const { archives } = build([LIB_A], TWINCAT_PROFILE);
      expect(
        errorsOf(
          "FUNCTION_BLOCK X EXTENDS FB_Int END_FUNCTION_BLOCK FUNCTION_BLOCK Y IMPLEMENTS I_Int METHOD PUBLIC M : INT END_METHOD END_FUNCTION_BLOCK",
          archives,
        ),
      ).toEqual([
        refused("FUNCTION_BLOCK 'FB_Int'"),
        refused("INTERFACE 'I_Int'"),
      ]);
    });

    it("give way to a name of the program", () => {
      const { archives } = build([LIB_A], TWINCAT_PROFILE);
      expect(
        errorsOf(
          "FUNCTION F_Int : INT F_Int := 1; END_FUNCTION PROGRAM Main VAR ST_Int, e_a : INT; END_VAR ST_Int := F_Int() + e_a; END_PROGRAM",
          archives,
        ),
      ).toEqual([]);
    });

    it("are a warning to another library, an error without the feature", () => {
      const used = [
        uses("FUNCTION 'F_Int'"),
        uses("FUNCTION 'F_Int'"),
        uses("FUNCTION_BLOCK 'FB_Int'"),
        uses("TYPE 'ST_Int'"),
      ];
      const built = build([LIB_A, LIB_B], TWINCAT_PROFILE);
      expect(built.errors).toEqual([]);
      expect(internal(built.warnings)).toEqual(used);
      for (const options of [
        { ...TWINCAT_PROFILE, features: ["-library_internal_access"] },
        { ...TWINCAT_PROFILE, strict: true },
      ]) {
        expect(internal(build([LIB_A, LIB_B], options).errors)).toEqual(used);
      }
    });

    it("are refused under iec-3", () => {
      const built = build(
        [
          "FUNCTION INTERNAL F_Int : INT F_Int := 1; END_FUNCTION",
          "FUNCTION F_B : INT F_B := F_Int(); END_FUNCTION",
        ],
        { dialect: "iec-3" },
      );
      expect(internal(built.errors)).toEqual([uses("FUNCTION 'F_Int'")]);
    });

    describe.skipIf(!hasGpp)("at run time", () => {
      let tempDir: string;
      let pchPath: string;
      beforeAll(() => {
        tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-internal-"));
        pchPath = createPCH(tempDir);
      });
      afterAll(() => fs.rmSync(tempDir, { recursive: true, force: true }));

      it("a program uses blocks made of INTERNAL ones", () => {
        const { archives } = build([LIB_A, LIB_B], TWINCAT_PROFILE);
        const r = compile(
          `PROGRAM Main VAR a : FB_Pub; b : FB_B; r1, r2, r3, r4 : INT; END_VAR
b(); r1 := F_Pub(1); r2 := a.q + a.f.q + a.s.a; r3 := F_B(1); r4 := b.z; END_PROGRAM`,
          {
            ...TWINCAT_PROFILE,
            libraries: archives,
            headerFileName: "generated.hpp",
          },
        );
        expect(r.errors).toEqual([]);
        const stdout = compileAndRunStandalone({
          tempDir,
          pchPath,
          headerCode: r.headerCode,
          cppCode: r.cppCode,
          testName: "internal",
          mainCode: `#include <iostream>
int main() { strucpp::Program_MAIN p; p.run();
std::cout << p.R1.get() << " " << p.R2.get() << " " << p.R3.get() << " " << p.R4.get(); }`,
        });
        expect(stdout.trim()).toBe("4 11 4 7");
      });
    });
  },
);

const MEMBERS_A = `FUNCTION_BLOCK FB_A
VAR v : INT := 1; END_VAR
METHOD INTERNAL M : INT M := 5; END_METHOD
METHOD PUBLIC Pub : INT Pub := M() + Q; END_METHOD
PROPERTY INTERNAL Q : INT GET Q := v; END_GET SET v := Q; END_SET END_PROPERTY
PROPERTY R : INT GET R := v; END_GET SET INTERNAL v := R; END_SET END_PROPERTY
END_FUNCTION_BLOCK
`;
const MEMBERS_B = `FUNCTION_BLOCK FB_B EXTENDS FB_A VAR_OUTPUT n : INT; END_VAR n := M() + SUPER^.M() + Q; R := 7; n := n + R; END_FUNCTION_BLOCK
FUNCTION F_B : INT VAR a : FB_A; END_VAR a.Q := 3; F_B := a.M() + a.Q; END_FUNCTION
`;
const METHOD_M = "call INTERNAL method 'M' of 'FB_A'";
const PROPERTY_Q = "access INTERNAL property 'Q' of 'FB_A'";
const SET_R = "access INTERNAL SET of property 'R' of 'FB_A'";
const closed = (what: string, from = ""): string =>
  `Cannot ${what}${from}: it is open to library 'LA' only.`;

describe.each(BUILDS)("INTERNAL members, libraries built %s", (_, build) => {
  it.each([
    ["n := a.M();", METHOD_M],
    ["n := h.a.M();", METHOD_M],
    ["n := a.Q;", PROPERTY_Q],
    ["a.Q := 1;", PROPERTY_Q],
    ["a.R := 1;", SET_R],
  ])("are refused to a program: %s", (body, what) => {
    const { archives, errors } = build([MEMBERS_A], TWINCAT_PROFILE);
    expect(errors).toEqual([]);
    const source = `TYPE ST_H : STRUCT a : FB_A; END_STRUCT; END_TYPE
PROGRAM Main VAR a : FB_A; h : ST_H; n : INT; END_VAR n := a.Pub() + a.R; ${body} END_PROGRAM`;
    expect(errorsOf(source, archives)).toEqual([closed(what)]);
  });

  it.each([
    ["n := M();", METHOD_M],
    ["n := THIS^.M();", METHOD_M],
    ["n := SUPER^.M();", METHOD_M],
    ["n := Q;", PROPERTY_Q],
    ["R := 1;", SET_R],
  ])("are refused to a program's derived block: %s", (body, what) => {
    const { archives } = build([MEMBERS_A], TWINCAT_PROFILE);
    const source = `FUNCTION_BLOCK FB_D EXTENDS FB_A VAR n : INT; END_VAR n := Pub(); ${body} END_FUNCTION_BLOCK`;
    expect(errorsOf(source, archives)).toEqual([closed(what)]);
  });

  it("leave open accessors and FB_init to a program's block", () => {
    const { archives } = build(
      [
        `FUNCTION_BLOCK FB_I VAR v : INT; END_VAR
METHOD INTERNAL FB_init : BOOL VAR_INPUT bInitRetains, bInCopyCode : BOOL; END_VAR v := 9; END_METHOD
PROPERTY INTERNAL P1 : INT GET PUBLIC P1 := v; END_GET SET v := P1; END_SET END_PROPERTY
END_FUNCTION_BLOCK`,
      ],
      TWINCAT_PROFILE,
    );
    expect(
      errorsOf(
        `FUNCTION_BLOCK FB_D EXTENDS FB_I VAR w : INT; END_VAR
METHOD FB_init : BOOL VAR_INPUT bInitRetains, bInCopyCode : BOOL; END_VAR w := 2; END_METHOD
PROPERTY P1 : INT GET PUBLIC P1 := 3; END_GET END_PROPERTY
END_FUNCTION_BLOCK`,
        archives,
      ),
    ).toEqual([]);
  });

  it.each(["SET", "SET INTERNAL"])("keep a program's %s out", (set) => {
    const { archives } = build([MEMBERS_A], TWINCAT_PROFILE);
    expect(
      errorsOf(
        `FUNCTION_BLOCK FB_D EXTENDS FB_A VAR z : INT; END_VAR PROPERTY R : INT ${set} z := R; END_SET END_PROPERTY END_FUNCTION_BLOCK`,
        archives,
      ),
    ).toEqual([
      "SET of property 'R' of FUNCTION_BLOCK 'FB_D' cannot override the one of 'FB_A', which is INTERNAL to library 'LA'",
    ]);
  });

  it.each([
    [
      "METHOD M : INT END_METHOD",
      "does not provide method 'M': the one it inherits is INTERNAL",
    ],
    [
      "PROPERTY Q : INT GET END_GET END_PROPERTY",
      "its property 'Q' is INTERNAL",
    ],
  ])("do not provide an INTERFACE of a program: %s", (member, why) => {
    const { archives } = build([MEMBERS_A], TWINCAT_PROFILE);
    const errors = errorsOf(
      `INTERFACE I_My ${member} END_INTERFACE FUNCTION_BLOCK FB_D EXTENDS FB_A IMPLEMENTS I_My END_FUNCTION_BLOCK`,
      archives,
    );
    expect(errors).toHaveLength(1);
    expect(errors[0]).toContain(why);
  });

  it("are not overridden by a program's block", () => {
    const { archives } = build([MEMBERS_A], TWINCAT_PROFILE);
    expect(
      errorsOf(
        "FUNCTION_BLOCK FB_D EXTENDS FB_A METHOD M : INT M := 1; END_METHOD END_FUNCTION_BLOCK",
        archives,
      ),
    ).toEqual([
      "Method 'M' of FUNCTION_BLOCK 'FB_D' cannot override the one of 'FB_A', which is INTERNAL to library 'LA'",
    ]);
  });

  it("are a warning to another library, an error without the feature", () => {
    const from = " from library 'LB'";
    const used = [METHOD_M, METHOD_M, METHOD_M, PROPERTY_Q, PROPERTY_Q]
      .concat(PROPERTY_Q, SET_R)
      .map((what) => closed(what, from))
      .sort();
    const built = build([MEMBERS_A, MEMBERS_B], TWINCAT_PROFILE);
    expect(built.errors).toEqual([]);
    expect(internal(built.warnings)).toEqual(used);
    const off = { ...TWINCAT_PROFILE, features: ["-library_internal_access"] };
    expect(internal(build([MEMBERS_A, MEMBERS_B], off).errors)).toEqual(used);
  });

  it.skipIf(!hasGpp)("run in the libraries that share them", () => {
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-internal-"));
    try {
      const { archives } = build([MEMBERS_A, MEMBERS_B], TWINCAT_PROFILE);
      const r = compile(
        "PROGRAM Main VAR p : FB_B; r1, r2 : INT; END_VAR p(); r1 := F_B(); r2 := p.n; END_PROGRAM",
        {
          ...TWINCAT_PROFILE,
          libraries: archives,
          headerFileName: "generated.hpp",
        },
      );
      expect(r.errors).toEqual([]);
      const stdout = compileAndRunStandalone({
        tempDir,
        pchPath: createPCH(tempDir),
        headerCode: r.headerCode,
        cppCode: r.cppCode,
        testName: "members",
        mainCode: `#include <iostream>
int main() { strucpp::Program_MAIN p; p.run(); std::cout << p.R1.get() << " " << p.R2.get(); }`,
      });
      expect(stdout.trim()).toBe("8 18");
    } finally {
      fs.rmSync(tempDir, { recursive: true, force: true });
    }
  });
});

describe("INTERNAL declarations of libraries that use each other", () => {
  it("build as a group", () => {
    const built = group(
      [
        "FUNCTION INTERNAL F_A : INT VAR_INPUT i : INT; END_VAR F_A := i; END_FUNCTION FUNCTION G_A : INT G_A := F_C(1); END_FUNCTION",
        "FUNCTION INTERNAL F_C : INT VAR_INPUT i : INT; END_VAR F_C := i; END_FUNCTION FUNCTION G_C : INT G_C := F_A(1); END_FUNCTION",
      ],
      TWINCAT_PROFILE,
    );
    expect(built.errors).toEqual([]);
    expect(internal(built.warnings)).toEqual([
      uses("FUNCTION 'F_C'", "LA", "LB"),
      uses("FUNCTION 'F_A'"),
    ]);
  });

  const NAMES_A = `FUNCTION INTERNAL Helper : INT Helper := 1; END_FUNCTION
TYPE INTERNAL E_Int : (e_a, e_b, LEFT, MAX, idle, run); END_TYPE
TYPE INTERNAL ST_Int : STRUCT a : INT; END_STRUCT; END_TYPE
TYPE E_Pub : (p_a, idle, run); END_TYPE`;
  const NAMES_B = `FUNCTION_BLOCK e_a VAR_INPUT i : INT; END_VAR END_FUNCTION_BLOCK
TYPE e_b : STRUCT z : INT; END_STRUCT; END_TYPE
TYPE E_PubB : (Helper, run, b_x); END_TYPE`;

  it.each([
    "VAR s : STRING; n : INT; END_VAR s := LEFT(s, 2); n := MAX(n, 3);",
    "VAR e : E_Pub; b : BOOL; END_VAR e := idle; b := e = run; CASE e OF idle: ; run: ; END_CASE;",
    "VAR f : e_a; END_VAR f(i := 1);",
    "VAR s : e_b; END_VAR s.z := 1;",
    "VAR e : E_PubB; END_VAR e := Helper; e := run;",
  ])("do not close another declaration of the name: %s", (body) => {
    const { archives, errors } = alone([NAMES_A, NAMES_B], TWINCAT_PROFILE);
    expect(errors).toEqual([]);
    expect(errorsOf(`PROGRAM Main ${body} END_PROGRAM`, archives)).toEqual([]);
  });

  it.each([
    [
      "VAR n : INT; END_VAR n := LA.e_b;",
      "value 'e_b' of INTERNAL TYPE 'E_Int'",
    ],
    [
      "VAR n : INT; END_VAR n := LEFT;",
      "value 'LEFT' of INTERNAL TYPE 'E_Int'",
    ],
    ["VAR ST_Int : ST_Int; END_VAR ST_Int.a := 1;", "INTERNAL TYPE 'ST_Int'"],
  ])("are refused where the name can only mean them: %s", (body, what) => {
    const { archives } = alone([NAMES_A], TWINCAT_PROFILE);
    expect(errorsOf(`PROGRAM Main ${body} END_PROGRAM`, archives)).toEqual([
      `${what} of library 'LA' cannot be used: it is open to 'LA' only`,
    ]);
  });

  it("do not make a name ambiguous", () => {
    const f = (access: string): string =>
      `FUNCTION ${access} F_X : INT F_X := 1; END_FUNCTION`;
    const { archives } = alone([f(""), f("INTERNAL")], TWINCAT_PROFILE);
    const r = compile(
      "PROGRAM Main VAR n : INT; END_VAR n := F_X(); END_PROGRAM",
      { ...TWINCAT_PROFILE, libraries: archives },
    );
    expect(r.errors).toEqual([]);
    expect(r.warnings.filter((w) => w.message.includes("F_X"))).toEqual([]);
  });

  it("leave the bare name to the open declaration of another library", () => {
    const { archives } = alone(
      [
        "FUNCTION INTERNAL F_X : INT F_X := 1; END_FUNCTION",
        "FUNCTION F_X : INT F_X := 2; END_FUNCTION",
      ],
      TWINCAT_PROFILE,
    );
    const call = (f: string): string[] =>
      errorsOf(
        `PROGRAM Main VAR n : INT; END_VAR n := ${f}(); END_PROGRAM`,
        archives,
      );
    expect(call("F_X")).toEqual([]);
    expect(call("LA.F_X")).toEqual([refused("FUNCTION 'F_X'")]);
    expect(call("LB.F_X")).toEqual([]);
  });
});
