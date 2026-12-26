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
import {
  TWINCAT_PROFILE,
  TWINCAT_WITHOUT_LIBRARIES,
} from "../support/twincat-profile.js";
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

/** `prefix` goes before the library's name in the name of its file, and so of its global list. */
const alone = (sources: string[], options: Options, prefix = ""): Built => {
  const built: Built = { archives: [], errors: [], warnings: [] };
  sources.forEach((source, i) => {
    const name = `L${"ABC"[i]!}`;
    const r = compileStlib([{ source, fileName: `${prefix}${name}.st` }], {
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

const group = (sources: string[], options: Options, prefix = ""): Built => {
  const name = (i: number): string => `L${"ABC"[i]!}`;
  const r = compileLibraries(
    {
      libraries: sources.map((_, i) => ({
        name: name(i),
        files: [`${prefix}${name(i)}.st`],
      })),
    },
    sources.map((source, i) => ({
      library: name(i),
      fileName: `${prefix}${name(i)}.st`,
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
    // LEFT is a FUNCTION of the library the profile loads
    const options = TWINCAT_WITHOUT_LIBRARIES;
    const { archives } = alone([NAMES_A], options);
    expect(
      errorsOf(`PROGRAM Main ${body} END_PROGRAM`, archives, options),
    ).toEqual([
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

/** LA's INTERNAL names, which LB or the standard declares openly. */
const CLASH_A = `FUNCTION INTERNAL LIMIT : INT VAR_INPUT a : INT; END_VAR LIMIT := a + 100; END_FUNCTION
FUNCTION INTERNAL F_X : INT VAR_INPUT a : INT; END_VAR F_X := 1; END_FUNCTION
TYPE INTERNAL T_S : STRUCT a : INT; END_STRUCT; END_TYPE
TYPE INTERNAL E_I : (red := 1, pink := 3) INT; END_TYPE
FUNCTION_BLOCK INTERNAL FB_X VAR_OUTPUT o : INT := 7; END_VAR END_FUNCTION_BLOCK
FUNCTION F_LA : INT VAR s : T_S; x : FB_X; END_VAR s.a := F_X(1); F_LA := s.a + LIMIT(red) + x.o; END_FUNCTION
`;
const CLASH_B = `FUNCTION F_X : INT VAR_INPUT a : INT; END_VAR F_X := 2; END_FUNCTION
TYPE T_S : STRUCT b : INT; END_STRUCT; END_TYPE
TYPE E_O : (red := 10, green := 12) INT; END_TYPE
FUNCTION_BLOCK FB_X VAR_OUTPUT o : INT := 70; END_VAR END_FUNCTION_BLOCK
`;

describe.each(BUILDS)(
  "a bare name beside another library's INTERNAL one, libraries built %s",
  (_, build) => {
    let tempDir = "";
    let pchPath = "";
    beforeAll(() => {
      if (!hasGpp) return;
      tempDir = fs.mkdtempSync(
        path.join(os.tmpdir(), "strucpp-internal-bare-"),
      );
      pchPath = createPCH(tempDir);
    });
    afterAll(() => {
      if (tempDir) fs.rmSync(tempDir, { recursive: true, force: true });
    });
    let count = 0;
    /** What F_LA and F_LC of a program over `sources` return. */
    const run = (built: Built): string => {
      expect(built.errors).toEqual([]);
      const r = compile(
        "PROGRAM MAIN VAR a, c : INT; END_VAR a := F_LA(); c := F_LC(); END_PROGRAM",
        {
          headerFileName: "generated.hpp",
          libraries: built.archives,
          ...TWINCAT_PROFILE,
        },
      );
      expect(r.errors.map((e) => e.message)).toEqual([]);
      return compileAndRunStandalone({
        tempDir,
        pchPath,
        headerCode: r.headerCode,
        cppCode: r.cppCode,
        mainCode: `#include <iostream>
int main() { strucpp::Program_MAIN m; m.run(); std::cout << +m.A.get() << " " << +m.C.get(); }`,
        testName: `bare${count++}`,
      }).trim();
    };
    const three = (body: string, before = ""): Built =>
      build(
        [CLASH_A, CLASH_B, `${before}FUNCTION F_LC : INT ${body} END_FUNCTION`],
        TWINCAT_PROFILE,
      );

    it.skipIf(!hasGpp)(
      "means the open one",
      () => {
        const built = three(
          "VAR s : T_S; x : FB_X; END_VAR s.b := F_X(1); F_LC := s.b + LIMIT(1, 9, 3) + x.o + red;",
        );
        expect(internal(built.warnings)).toEqual([]);
        expect(run(built)).toBe("109 85");
      },
      120000,
    );

    it.skipIf(!hasGpp)(
      "does so where NS.X names the INTERNAL one too",
      () => {
        const built = three(
          "VAR s : T_S; i : LA.T_S; x : FB_X; y : LA.FB_X; END_VAR s.b := F_X(1); i.a := LA.F_X(1); " +
            "F_LC := s.b + i.a + LIMIT(1, 9, 3) + LA.LIMIT(0) + x.o + y.o;",
        );
        expect(internal(built.warnings)).toEqual([
          uses("FUNCTION 'F_X'", "LC"),
          uses("FUNCTION 'LIMIT'", "LC"),
          uses("FUNCTION_BLOCK 'FB_X'", "LC"),
          uses("TYPE 'T_S'", "LC"),
        ]);
        expect(run(built)).toBe("109 183");
      },
      120000,
    );

    it.skipIf(!hasGpp)(
      "does so for a value beside another of the INTERNAL enumeration",
      () => {
        const built = three(
          "VAR n : INT := red; END_VAR CASE n OF red: n := n + 1; END_CASE; F_LC := n + pink + green + red;",
        );
        expect(internal(built.warnings)).toEqual([
          "Library 'LC' uses value 'pink' of INTERNAL TYPE 'E_I' of library 'LA', which is open to 'LA' only",
        ]);
        expect(run(built)).toBe("109 36");
      },
      120000,
    );

    it.skipIf(!hasGpp)(
      "means the library's own first",
      () => {
        const own =
          "TYPE E_C : (red := 40, pink := 50) INT; END_TYPE FUNCTION F_X : INT F_X := 5; END_FUNCTION ";
        const built = build(
          [
            CLASH_A,
            "FUNCTION F_LB : INT F_LB := 1; END_FUNCTION",
            `${own}FUNCTION F_LC : INT VAR e : E_C := pink; red1 : INT; END_VAR red1 := red; F_LC := red1 + e + F_X(); END_FUNCTION`,
          ],
          TWINCAT_PROFILE,
        );
        expect(internal(built.warnings)).toEqual([]);
        expect(run(built)).toBe("109 95");
      },
      120000,
    );

    it.skipIf(!hasGpp)(
      "gives a shared value its meaning in every position",
      () => {
        const body =
          "VAR CONSTANT k : INT := red; END_VAR VAR arr : ARRAY[0..red] OF INT; two : ARRAY[0..k] OF INT; s : T_C; e : E_O := red; r : INT; END_VAR " +
          "CASE e OF red: r := 100; green: r := 200; END_CASE; IF red = e THEN r := r + 1; END_IF; " +
          "F_LC := r + k + s.a + TO_INT(SIZEOF(arr) + SIZEOF(two)) + MAX(red, 2);";
        const built = three(
          body,
          "TYPE T_C : STRUCT a : INT := red; z : E_O := red; END_STRUCT; END_TYPE ",
        );
        expect(internal(built.warnings)).toEqual([]);
        expect(run(built)).toBe("109 175");
      },
      120000,
    );

    const ENUM = "TYPE INTERNAL E_S : (red := 1, blue := 2) INT; END_TYPE ";
    const TYPES =
      "TYPE INTERNAL T_S : STRUCT a : INT := 3; END_STRUCT; END_TYPE " + ENUM;
    const OPEN =
      "TYPE T_S : STRUCT a : INT := 300; END_STRUCT; END_TYPE TYPE E_S : (red := 5, blue := 2) INT; END_TYPE ";
    const F = (name: string, body: string): string =>
      `FUNCTION ${name} : INT ${body} END_FUNCTION`;
    const own = (name: string): string =>
      F(name, `VAR s : T_S; e : E_S := red; END_VAR ${name} := s.a * 10 + e;`);
    const E_O = "TYPE E_O : (red := 10, blue := 20) INT; END_TYPE ";
    const BLOCK =
      "FUNCTION_BLOCK FB_A VAR_INPUT i : E_S; END_VAR VAR_OUTPUT e : E_S := blue; END_VAR IF i = red THEN e := red; END_IF END_FUNCTION_BLOCK ";
    const SHARED =
      "VAR_GLOBAL red : INT := 10; END_VAR VAR_GLOBAL CONSTANT tan1 : INT := 5; END_VAR ";
    const READS = (name: string): string =>
      F(
        name,
        `VAR arr : ARRAY[0..tan1] OF INT; END_VAR ${name} := red + TO_INT(SIZEOF(arr));`,
      );
    const LISTS = ["GVL", "l0", "l1", "l2", "a", "b", "c"];
    const USES = (name: string): string =>
      F(
        name,
        `VAR bb : ARRAY[0..cst] OF INT; ${LISTS.map((l) => `${l} : INT;`).join(" ")} END_VAR
arr[1] := 4; st.f := 5; tmr(i := 6); FOR red := 0 TO 2 DO st.f := st.f + 1; END_FOR
${name} := arr[1] * 1000 + st.f * 10 + tmr.q + tmr.M(k := 3) * 10 + UPPER_BOUND(bb, 1);`,
      );
    const E_S_OPEN = "TYPE E_S : (red := 10, blue := 20) INT; END_TYPE ";
    const BOUND = (name: string): string =>
      F(
        name,
        `VAR CONSTANT k : INT := blue; END_VAR VAR arr : ARRAY[0..k] OF INT; END_VAR ${name} := k * 10 + UPPER_BOUND(arr, 1);`,
      );
    // Each library's own function returns the first and last number
    it.skipIf(!hasGpp).each([
      [
        "a value of an enumeration declared alike in two libraries",
        [
          ENUM + F("F_LA", "F_LA := red;"),
          E_O + F("F_LB", "F_LB := red;"),
          ENUM + F("F_LC", "F_LC := red;"),
        ],
        "1 1",
      ],
      [
        "the open one last",
        [
          ENUM + F("F_LA", "F_LA := red;"),
          ENUM + F("F_LB", "F_LB := red;"),
          E_O + F("F_LC", "F_LC := red;"),
        ],
        "1 10",
      ],
      [
        "types declared alike in two libraries",
        [TYPES + own("F_LA"), OPEN + own("F_LB"), TYPES + own("F_LC")],
        "31 31",
      ],
      [
        "the expected type of an INTERNAL enumeration",
        [
          ENUM + BLOCK + F("F_LA", "F_LA := red;"),
          E_O,
          F(
            "F_LC",
            "VAR f : FB_A; END_VAR f(i := red); IF f.e = red THEN F_LC := 1; ELSE F_LC := 2; END_IF CASE f.e OF red: F_LC := F_LC + 10; END_CASE",
          ),
        ],
        "1 11",
      ],
      [
        "a global named like an INTERNAL value",
        [
          "TYPE INTERNAL E_A : (red := 1, tan1 := 3) INT; END_TYPE " +
            F("F_LA", "F_LA := red + tan1;"),
          SHARED + READS("F_LB"),
          READS("F_LC"),
        ],
        "4 22",
      ],
      [
        "a global of each kind of use, its list named like a local",
        [
          "TYPE INTERNAL E_A : (red := 1, arr := 2, st := 3, tmr := 4, cst := 5) INT; END_TYPE " +
            F("F_LA", "F_LA := red + arr + st + tmr + cst;"),
          "TYPE T_Q : STRUCT f : INT; END_STRUCT; END_TYPE FUNCTION_BLOCK FB_B VAR_INPUT i : INT; END_VAR VAR_OUTPUT q : INT; END_VAR METHOD M : INT VAR_INPUT k : INT; END_VAR M := k * 2; END_METHOD q := i + 1; END_FUNCTION_BLOCK " +
            "VAR_GLOBAL red : INT; arr : ARRAY[0..3] OF INT; st : T_Q; tmr : FB_B; END_VAR VAR_GLOBAL CONSTANT cst : INT := 6; END_VAR " +
            USES("F_LB"),
          USES("F_LC"),
        ],
        "15 4153",
      ],
      [
        "a global a FOR loop only counts with",
        [
          F("F_LA", "F_LA := 1;"),
          "VAR_GLOBAL cnt : INT; END_VAR " +
            F("F_LB", "FOR cnt := 0 TO 2 DO F_LB := F_LB + 1; END_FOR"),
          F("F_LC", "FOR cnt := 0 TO 3 DO F_LC := F_LC + 1; END_FOR"),
        ],
        "1 4",
      ],
      [
        "a global named by its library's namespace",
        [
          "TYPE INTERNAL E_A : (red := 1) INT; END_TYPE " +
            F("F_LA", "F_LA := red;"),
          "VAR_GLOBAL red : INT := 10; END_VAR " + F("F_LB", "F_LB := red;"),
          F("F_LC", "LB.red := LB.red + 1; F_LC := LB.red;"),
        ],
        "1 11",
      ],
      [
        "a VAR_EXTERNAL of such a global",
        [
          "TYPE INTERNAL E_A : (red := 1) INT; END_TYPE " +
            F("F_LA", "F_LA := red;"),
          "VAR_GLOBAL red : INT := 10; END_VAR " + F("F_LB", "F_LB := red;"),
          "FUNCTION_BLOCK FB_C VAR_EXTERNAL red : INT; END_VAR VAR_OUTPUT q : INT; END_VAR red := red + 2; q := red; END_FUNCTION_BLOCK " +
            F("F_LC", "VAR x : FB_C; END_VAR x(); F_LC := x.q;"),
        ],
        "1 12",
      ],
      [
        "its own value named like a global of another library",
        [
          F("F_LA", "F_LA := red;") + " VAR_GLOBAL red : INT := 10; END_VAR",
          F("F_LB", "F_LB := 0;"),
          "TYPE INTERNAL E_A : (red := 1) INT; END_TYPE " +
            F(
              "F_LC",
              "VAR e : E_A := red; END_VAR F_LC := red * 10 + e; IF e = red THEN F_LC := F_LC + 100; END_IF",
            ),
        ],
        "10 111",
      ],
      [
        "its own value in a label, a default, a list and a STRUCT value, beside a loaded global",
        [
          F("F_LA", "F_LA := red;") + " VAR_GLOBAL red : INT := 100; END_VAR",
          F("F_LB", "F_LB := 0;"),
          "TYPE E_C : (red := 3, blue := 4) INT; END_TYPE TYPE T_C : STRUCT x : INT := red; END_STRUCT; END_TYPE " +
            F(
              "F_LC",
              "VAR t : T_C; a : ARRAY[0..1] OF INT := [red, 5]; u : T_C := (x := blue); END_VAR CASE t.x OF red: F_LC := t.x * 100 + a[0] * 10 + u.x; END_CASE",
            ),
        ],
        "100 334",
      ],
      [
        "a loaded constant by its library in a bound and a length, beside its own value",
        [
          F("F_LA", "F_LA := cst;") +
            " VAR_GLOBAL CONSTANT cst : INT := 5; END_VAR",
          F("F_LB", "F_LB := 0;"),
          "TYPE INTERNAL E_C : (cst := 9, zz := 3) INT; END_TYPE " +
            F(
              "F_LC",
              "VAR b : ARRAY[0..LA.cst] OF INT; s : STRING(LA.cst); c : ARRAY[0..E_C.cst] OF INT; END_VAR F_LC := UPPER_BOUND(b, 1) * 100 + UDINT_TO_INT(SIZEOF(s)) * 10 + UPPER_BOUND(c, 1);",
            ),
        ],
        "5 569",
      ],
      [
        "a loaded global by its list, beside its own value",
        [
          F("F_LA", "F_LA := red;") + " VAR_GLOBAL red : INT := 10; END_VAR",
          F("F_LB", "F_LB := 0;"),
          "TYPE E_C : (red := 3, blue := 4) INT; END_TYPE " +
            F("F_LC", "F_LC := E_C#red + LA.red + LA.LA.red;"),
        ],
        "10 23",
      ],
      [
        "its own value beside a VAR_EXTERNAL of a block and one derived from it",
        [
          F("F_LA", "F_LA := 1;") + " VAR_GLOBAL red : INT := 100; END_VAR",
          F("F_LB", "F_LB := 0;"),
          "TYPE E_C : (red := 3, blue := 4) INT; END_TYPE FUNCTION_BLOCK FB_X VAR_EXTERNAL red : INT; END_VAR VAR_OUTPUT q : INT; END_VAR red := red + 1; q := red; END_FUNCTION_BLOCK " +
            "FUNCTION_BLOCK FB_Y EXTENDS FB_X METHOD PUBLIC N : INT N := red; END_METHOD END_FUNCTION_BLOCK " +
            F(
              "F_LC",
              "VAR y : FB_Y; x : FB_X; END_VAR x(); F_LC := red * 1000 + y.N();",
            ),
        ],
        "1 3101",
      ],
      [
        "a VAR_EXTERNAL beside an open enumeration's value",
        [
          "TYPE E_A : (red, blue); END_TYPE " + F("F_LA", "F_LA := 5;"),
          "VAR_GLOBAL red : INT := 10; END_VAR " + F("F_LB", "F_LB := 0;"),
          F(
            "F_LC",
            "VAR_EXTERNAL red : INT; END_VAR red := red + 1; F_LC := red;",
          ),
        ],
        "5 11",
      ],
      [
        "an open enumeration's value where one is expected, beside a global",
        [
          "TYPE E_A : (red, blue); END_TYPE " + F("F_LA", "F_LA := 5;"),
          "VAR_GLOBAL red : INT := 10; END_VAR " + F("F_LB", "F_LB := red;"),
          F(
            "F_LC",
            "VAR e : E_A := blue; END_VAR IF e <> red THEN F_LC := 3; END_IF",
          ),
        ],
        "5 3",
      ],
      [
        "an alias of an open enumeration in a bound",
        [
          ENUM + F("F_LA", "F_LA := red;"),
          E_S_OPEN + "TYPE E_AL : E_S; END_TYPE " + F("F_LB", "F_LB := red;"),
          ENUM +
            F(
              "F_LC",
              "VAR b : ARRAY[0..E_AL.blue] OF INT; END_VAR F_LC := UPPER_BOUND(b, 1) * 10 + red;",
            ),
        ],
        "1 201",
      ],
      [
        "a copy's value as a bound, an open enumeration of the name first",
        [
          E_S_OPEN + F("F_LA", "F_LA := red;"),
          ENUM + BOUND("F_LB"),
          ENUM + BOUND("F_LC"),
        ],
        "10 22",
      ],
    ])(
      "%s",
      (_name, sources, expected) => {
        const built = build(sources, TWINCAT_PROFILE);
        expect(internal(built.warnings)).toEqual([]);
        expect(run(built)).toBe(expected);
      },
      120000,
    );

    it.skipIf(!hasGpp)(
      "keeps a global and an INTERNAL value apart without global lists",
      () => {
        const built = build(
          [
            "TYPE INTERNAL E_A : (red, blue); END_TYPE " +
              F("F_LA", "F_LA := 1;"),
            "VAR_GLOBAL red : INT := 10; END_VAR " + F("F_LB", "F_LB := red;"),
            F("F_LC", "F_LC := red + 1;"),
          ],
          {},
        );
        expect(run(built)).toBe("1 11");
      },
      120000,
    );

    it("refuses to write its own value, not another library's global of the name", () => {
      const { errors } = build(
        [
          F("F_LA", "F_LA := red;") + " VAR_GLOBAL red : INT := 100; END_VAR",
          F("F_LB", "F_LB := 0;"),
          "TYPE E_C : (red := 3, blue := 4) INT; END_TYPE " +
            F("F_LC", "red := 5; F_LC := red;"),
        ],
        TWINCAT_PROFILE,
      );
      expect(errors.join()).toContain("cannot be assigned");
    });

    it("refuses a name a value and a global of two libraries share, without global lists", () => {
      const { errors } = build(
        [
          "TYPE E_A : (red, blue); END_TYPE " + F("F_LA", "F_LA := 1;"),
          "VAR_GLOBAL red : INT := 10; END_VAR " + F("F_LB", "F_LB := 0;"),
          F("F_LC", "F_LC := red;"),
        ],
        {},
      );
      expect(errors.join()).toContain("is both a value of enumeration");
    });

    it("needs the namespaces for a global qualified by its library", () => {
      const { errors } = build(
        [
          "TYPE INTERNAL E_A : (red, blue); END_TYPE " +
            F("F_LA", "F_LA := 1;"),
          "VAR_GLOBAL red : INT := 10; END_VAR " + F("F_LB", "F_LB := 0;"),
          F("F_LC", "F_LC := LB.red;"),
        ],
        {},
      );
      expect(errors.join()).toContain("needs the feature");
    });

    it("reads values through a library's own alias of another library's enumeration", () => {
      const built = build(
        [
          "TYPE E_T : (red := 3, blue := 4) INT; END_TYPE " +
            F("F_LA", "F_LA := E_T.blue;"),
          "TYPE E_2 : E_T; END_TYPE " + F("F_LB", "F_LB := E_2.blue;"),
          "TYPE E_3 : E_2; END_TYPE " +
            F(
              "F_LC",
              "VAR CONSTANT c : INT := E_3.blue; END_VAR VAR k : INT := E_2.blue; m : INT := E_3#red; " +
                "a : ARRAY[0..E_3.blue] OF INT; b : ARRAY[0..E_2#red] OF INT; d : ARRAY[0..c] OF INT; END_VAR " +
                "F_LC := k + m * 10 + UPPER_BOUND(a, 1) * 100 + UPPER_BOUND(b, 1) * 1000 + UPPER_BOUND(d, 1) * 5000;",
            ),
        ],
        TWINCAT_PROFILE,
      );
      expect(built.errors).toEqual([]);
      if (hasGpp) expect(run(built)).toBe("4 23434");
    }, 120000);

    it("reaches a list through its library past a local of the list's name", () => {
      const built = build(
        [
          F("F_LA", "F_LA := 1;"),
          "FUNCTION_BLOCK FB_T VAR_INPUT i : INT; END_VAR VAR_OUTPUT q : INT; END_VAR q := q + i; END_FUNCTION_BLOCK " +
            "VAR_GLOBAL red : INT := 10; f : FB_T; ar : ARRAY[0..2] OF INT; END_VAR VAR_GLOBAL CONSTANT cst : INT := 4; END_VAR " +
            F("F_LB", "F_LB := red;"),
          F(
            "F_LC",
            "VAR GVL_LB : ARRAY[0..2] OF INT; red : INT := 1; x : ARRAY[0..LB.GVL_LB.cst] OF INT; END_VAR " +
              "LB.GVL_LB.f(i := 5); LB.GVL_LB.ar[1] := 7; LB.GVL_LB.red := LB.GVL_LB.red + 1; " +
              "F_LC := LB.GVL_LB.red + GVL_LB[0] + red + LB.GVL_LB.f.q * 100 + LB.GVL_LB.ar[1] * 1000 + UPPER_BOUND(x, 1) * 5000;",
          ),
        ],
        TWINCAT_PROFILE,
        "GVL_",
      );
      expect(built.errors).toEqual([]);
      if (hasGpp) expect(run(built)).toBe("1 27512");
    }, 120000);

    it.each([
      [
        "a list through its library past a global of the list's name",
        [
          "TYPE ST_X : STRUCT red : INT := 500; END_STRUCT END_TYPE VAR_GLOBAL GVL_LB : ST_X; END_VAR " +
            F("F_LA", "F_LA := GVL_LB.red;"),
          "VAR_GLOBAL red : INT := 10; END_VAR " + F("F_LB", "F_LB := red;"),
          F("F_LC", "F_LC := LB.GVL_LB.red;"),
        ],
        "500 10",
      ],
      [
        "a library's names in the ACTIONs of a block, inside it and outside",
        [
          F("F_LA", "F_LA := 1;"),
          "VAR_GLOBAL red : INT := 10; END_VAR " + F("F_LB", "F_LB := red;"),
          "FUNCTION_BLOCK FB_C VAR n : INT; END_VAR ACTION A1 LB.red := LB.red + 1; END_ACTION END_FUNCTION_BLOCK " +
            "ACTION FB_C.A2 n := LB.F_LB(); END_ACTION " +
            F(
              "F_LC",
              "VAR x : FB_C; END_VAR x.A1(); x.A2(); F_LC := LB.GVL_LB.red * 100 + x.n;",
            ),
        ],
        "1 1111",
      ],
      [
        "its own global by a leading dot, beside another's INTERNAL value",
        [
          "VAR_GLOBAL red : INT := 100; END_VAR " +
            F("F_LA", "VAR red : INT := 7; END_VAR F_LA := red + .red;"),
          F("F_LB", "F_LB := 1;"),
          "TYPE INTERNAL E_C : (red := 3) INT; END_TYPE " +
            F("F_LC", "F_LC := red;"),
        ],
        "107 3",
      ],
      [
        "a block in a STRUCT global of another library",
        [
          F("F_LA", "F_LA := 1;"),
          "FUNCTION_BLOCK FB_T VAR_INPUT i : INT; END_VAR VAR_OUTPUT q : INT; END_VAR q := q + i; END_FUNCTION_BLOCK " +
            "TYPE ST_T : STRUCT t : FB_T; END_STRUCT END_TYPE TYPE ST_U : STRUCT w : ST_T; END_STRUCT END_TYPE " +
            "VAR_GLOBAL s : ST_T; u : ST_U; END_VAR",
          F(
            "F_LC",
            "VAR n : INT; END_VAR LB.s.t(i := 2, q => n); LB.u.w.t(i := 3); F_LC := n * 10 + LB.u.w.t.q;",
          ),
        ],
        "1 23",
      ],
      [
        "an enumeration by its library that another declares too",
        [
          "TYPE E_1 : (lo := 11, blue := 14) INT; END_TYPE " +
            F("F_LA", "F_LA := E_1.blue;"),
          "TYPE E_1 : (lo := 1, blue := 4) INT; END_TYPE",
          "TYPE E_A : LA.E_1; END_TYPE TYPE E_B : LB.E_1; END_TYPE " +
            F(
              "F_LC",
              "VAR a : ARRAY[0..E_A.blue] OF INT; b : ARRAY[0..E_B.blue] OF INT; c : ARRAY[0..LA.E_1.lo] OF INT; END_VAR " +
                "F_LC := UPPER_BOUND(a, 1) * 1000 + UPPER_BOUND(b, 1) * 100 + UPPER_BOUND(c, 1);",
            ),
        ],
        "14 14411",
      ],
    ])(
      "reaches %s",
      (_, sources, result) => {
        const built = build(sources, TWINCAT_PROFILE, "GVL_");
        expect(built.errors).toEqual([]);
        if (hasGpp) expect(run(built)).toBe(result);
      },
      120000,
    );

    it("takes no bound from an alias that two libraries declare apart", () => {
      const E = (n: number): string =>
        `TYPE E_S : (red := ${n}, blue := ${n * 2}) INT; END_TYPE TYPE E_AL : E_S; END_TYPE `;
      const built = build(
        [
          E(1) + F("F_LA", "F_LA := 1;"),
          E(10) + F("F_LB", "F_LB := 1;"),
          F(
            "F_LC",
            "VAR b : ARRAY[0..E_AL.blue] OF INT; END_VAR F_LC := UPPER_BOUND(b, 1);",
          ),
        ],
        TWINCAT_PROFILE,
      );
      if (built.errors.length > 0) {
        expect(built.errors.join()).toContain("is not a constant");
      } else if (hasGpp) expect(run(built)).toBe("1 2");
    }, 120000);

    it("warns of a variable named like a value of its own or an open enumeration only", () => {
      const { warnings } = build(
        [
          "TYPE INTERNAL E_A : (red := 1) INT; END_TYPE " +
            F("F_LA", "VAR red : INT; END_VAR F_LA := red;"),
          F("F_LB", "VAR red : INT; END_VAR F_LB := red;"),
          F("F_LC", "F_LC := 1;"),
        ],
        TWINCAT_PROFILE,
      );
      expect(
        warnings.filter((w) => w.includes("names both the variable")).length,
      ).toBe(1);
    });

    it("still tells of one that no open declaration has", () => {
      expect(
        internal(
          build(
            [
              CLASH_A,
              "FUNCTION F_LB : INT F_LB := 1; END_FUNCTION",
              "FUNCTION F_LC : INT VAR s : T_S; END_VAR F_LC := s.a + F_X(1) + pink; END_FUNCTION",
            ],
            TWINCAT_PROFILE,
          ).warnings,
        ),
      ).toEqual([
        uses("FUNCTION 'F_X'", "LC"),
        uses("TYPE 'T_S'", "LC"),
        "Library 'LC' uses value 'pink' of INTERNAL TYPE 'E_I' of library 'LA', which is open to 'LA' only",
      ]);
    });
  },
);

describe("a group with a global of its own beside a loaded library's of the name", () => {
  let tempDir: string;
  beforeAll(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-two-globals-"));
  });
  afterAll(() => fs.rmSync(tempDir, { recursive: true, force: true }));

  const LOADED =
    "VAR_GLOBAL red : INT := 10; END_VAR FUNCTION F_LB : INT red := red + 1; F_LB := red; END_FUNCTION";
  const OWN =
    "VAR_GLOBAL red : INT := 100; END_VAR FUNCTION F_LD : INT red := red + 1; F_LD := red; END_FUNCTION";
  const beside = (a: string, c: string, d = OWN): Built => {
    const sources = { LA: a, LC: c, LD: d };
    const loaded = compileStlib([{ source: LOADED, fileName: "LB.st" }], {
      name: "LB",
      version: "1.0.0",
      namespace: "lb",
      stNamespace: "LB",
      ...TWINCAT_PROFILE,
    });
    expect(loaded.errors).toEqual([]);
    const b = reloaded(loaded.archive);
    const r = compileLibraries(
      {
        libraries: Object.keys(sources).map((name) => ({
          name,
          files: [`${name}.st`],
        })),
      },
      Object.entries(sources).map(([library, source]) => ({
        library,
        fileName: `${library}.st`,
        source,
      })),
      { ...TWINCAT_PROFILE, dependencies: [b] },
    );
    return {
      archives: [b, ...r.archives.map(reloaded)],
      errors: r.errors.map((e) => e.message),
      warnings: [],
    };
  };

  it.each([
    ["an open value", "", "E_C.red"],
    ["an INTERNAL value", " INTERNAL", "red"],
  ])(
    "tells both apart by their libraries, beside %s",
    (_, access, value) => {
      const built = beside(
        "FUNCTION F_LA : INT LD.red := LD.red + 1; F_LA := LB.red + LD.red; END_FUNCTION",
        `TYPE${access} E_C : (red := 3, blue := 4) INT; END_TYPE FUNCTION F_LC : INT LB.red := LB.red + 1; LD.red := LD.red + 1; F_LC := ${value} + LB.red + LD.red; END_FUNCTION`,
      );
      expect(built.errors).toEqual([]);
      if (!hasGpp) return;
      const r = compile(
        "PROGRAM MAIN VAR a, b, c, d : INT; END_VAR a := F_LA(); b := F_LB(); c := F_LC(); d := F_LD(); END_PROGRAM",
        {
          headerFileName: "generated.hpp",
          libraries: built.archives,
          ...TWINCAT_PROFILE,
        },
      );
      expect(r.errors.map((e) => e.message)).toEqual([]);
      expect(
        compileAndRunStandalone({
          tempDir,
          pchPath: createPCH(tempDir),
          headerCode: r.headerCode,
          cppCode: r.cppCode,
          mainCode: `#include <iostream>
int main() { strucpp::Program_MAIN m; m.run(); std::cout << +m.A.get() << " " << +m.B.get() << " " << +m.C.get() << " " << +m.D.get(); }`,
          testName: `two${access.trim()}`,
        }).trim(),
      ).toBe("111 11 117 103");
    },
    120000,
  );

  it("takes a VAR_EXTERNAL for the library's own global", () => {
    const { errors } = beside(
      "FUNCTION F_LA : INT F_LA := LB.red + LD.red; END_FUNCTION",
      "TYPE E_C : (red := 3, blue := 4) INT; END_TYPE FUNCTION F_LC : INT F_LC := red; END_FUNCTION",
      "VAR_GLOBAL red : INT := 100; END_VAR FUNCTION F_LD : INT VAR_EXTERNAL red : INT; END_VAR red := red + 1; F_LD := red; END_FUNCTION",
    );
    expect(errors).toEqual([]);
  });

  it("refuses a bare name that may be either", () => {
    const { errors } = beside(
      "FUNCTION F_LA : INT F_LA := red; END_FUNCTION",
      "TYPE E_C : (red := 3, blue := 4) INT; END_TYPE FUNCTION F_LC : INT F_LC := 1; END_FUNCTION",
    );
    expect(errors.join()).toContain("red");
  });
});

describe("libraries of a group that share names, in each order", () => {
  let tempDir: string;
  beforeAll(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-group-order-"));
  });
  afterAll(() => fs.rmSync(tempDir, { recursive: true, force: true }));

  type Sources = Record<string, string>;
  let count = 0;
  /** What `call` gives with `loaded` compiled first, the libraries of `order` as one group. */
  const valueIn = (
    sources: Sources,
    loaded: string,
    order: string,
    call: string,
    files: Sources = {},
  ): string | undefined => {
    const fileOf = (name: string): string =>
      files[name] === undefined ? `G${name}.st` : `${name}/${files[name]}`;
    const dependencies =
      loaded === ""
        ? []
        : [
            reloaded(
              compileStlib(
                [{ source: sources[loaded]!, fileName: fileOf(loaded) }],
                {
                  name: loaded,
                  version: "1.0.0",
                  namespace: loaded.toLowerCase(),
                  stNamespace: loaded,
                  ...TWINCAT_PROFILE,
                },
              ).archive,
            ),
          ];
    const names = order.split(" ");
    const r = compileLibraries(
      { libraries: names.map((name) => ({ name, files: [fileOf(name)] })) },
      names.map((library) => ({
        library,
        fileName: fileOf(library),
        source: sources[library]!,
      })),
      { ...TWINCAT_PROFILE, dependencies },
    );
    expect(r.errors.map((e) => e.message)).toEqual([]);
    if (!hasGpp) return undefined;
    const program = compile(
      `PROGRAM MAIN VAR c : INT; END_VAR c := ${call}; END_PROGRAM`,
      {
        headerFileName: "generated.hpp",
        libraries: [...dependencies, ...r.archives.map(reloaded)],
        ...TWINCAT_PROFILE,
      },
    );
    expect(program.errors.map((e) => e.message)).toEqual([]);
    return compileAndRunStandalone({
      tempDir,
      pchPath: createPCH(tempDir),
      headerCode: program.headerCode,
      cppCode: program.cppCode,
      mainCode: `#include <iostream>
int main() { strucpp::Program_MAIN m; m.run(); std::cout << +m.C.get(); }`,
      testName: `order${count++}`,
    }).trim();
  };

  // x: 3 + 11 * 10; y: 11 + 12
  it.each([
    ["", "LA LB LC"],
    ["", "LC LB LA"],
    ["", "LC LA LB"],
    ["LB", "LA LC"],
    ["LB", "LC LA"],
  ])(
    "settles a VAR_EXTERNAL of a base in another library: loaded '%s', group '%s'",
    (loaded, order) => {
      const sources = {
        LA: "FUNCTION_BLOCK FB_A VAR_EXTERNAL red : INT; END_VAR METHOD M : INT red := red + 1; M := red; END_METHOD END_FUNCTION_BLOCK",
        LB: "VAR_GLOBAL red : INT := 10; END_VAR FUNCTION F_LB : INT F_LB := red; END_FUNCTION",
        LC:
          "TYPE E_C : (red := 3, blue := 9) INT; END_TYPE " +
          "FUNCTION_BLOCK FB_C EXTENDS FB_A METHOD N : INT N := red + M() * 10; END_METHOD END_FUNCTION_BLOCK " +
          "FUNCTION_BLOCK FB_D EXTENDS FB_A VAR_EXTERNAL red : INT; END_VAR METHOD N : INT N := red + SUPER^.M(); END_METHOD END_FUNCTION_BLOCK " +
          "FUNCTION F_LC : INT VAR x : FB_C; y : FB_D; END_VAR F_LC := x.N() * 100 + y.N(); END_FUNCTION",
      };
      expect(valueIn(sources, loaded, order, "F_LC()") ?? "11323").toBe(
        "11323",
      );
    },
    120000,
  );

  const FB =
    "FUNCTION_BLOCK FB_T VAR_INPUT i : INT; END_VAR VAR_OUTPUT q : INT; END_VAR q := q + i; END_FUNCTION_BLOCK ";
  const SHARED: Sources = {
    LB:
      FB +
      "VAR_GLOBAL red : INT := 10; f : FB_T; END_VAR VAR_GLOBAL CONSTANT cst : INT := 3; END_VAR",
    LD:
      "VAR_GLOBAL red : INT := 100; f : FB_T; END_VAR VAR_GLOBAL CONSTANT cst : INT := 6; END_VAR " +
      "FUNCTION F_LD : INT VAR red : INT := 7; END_VAR F_LD := red + .red; END_FUNCTION",
  };
  const USE =
    "LD.GLD.f(i := 5, q => n); F_LC := LD.GLD.red * 10 + LD.GLD.cst * 100 + n; END_FUNCTION";
  const HIDING: [string, Sources][] = [
    [
      "local",
      {
        LA: "FUNCTION F_LA : INT F_LA := 1; END_FUNCTION",
        LC:
          "FUNCTION F_LC : INT VAR GLD : INT; n : INT; x : ARRAY[0..LD.GLD.cst] OF INT; END_VAR " +
          USE,
      },
    ],
    [
      "global",
      {
        LA:
          "TYPE ST_X : STRUCT red : INT := 1; cst : INT := 2; END_STRUCT END_TYPE " +
          "VAR_GLOBAL GLD : ST_X; END_VAR",
        LC: "FUNCTION F_LC : INT VAR n : INT; END_VAR " + USE,
      },
    ],
  ];
  it.each(
    HIDING.flatMap(([hiding, more]) =>
      [
        ["LB", "LD LC LA"],
        ["", "LB LD LA LC"],
        ["", "LC LA LD LB"],
      ].map(
        ([loaded, order]) =>
          [hiding, loaded!, order!, { ...SHARED, ...more }] as const,
      ),
    ),
  )(
    "reaches a list past a %s of its name: loaded '%s', group '%s'",
    (_, loaded, order, sources) => {
      expect(valueIn(sources, loaded, order, "F_LC() + F_LD()") ?? "1712").toBe(
        "1712",
      );
    },
    120000,
  );

  it.each([
    ["LB", "LD LC"],
    ["", "LB LD LC"],
    ["", "LC LD LB"],
  ])(
    "takes a library's global before its list of the name: loaded '%s', group '%s'",
    (loaded, order) => {
      const sources = {
        // The shared `red` alone has the group rename
        LB: FB + "VAR_GLOBAL red : INT := 1; END_VAR",
        LD:
          "TYPE ST_T : STRUCT v : INT := 6; t : FB_T; END_STRUCT END_TYPE " +
          "VAR_GLOBAL GLD : ST_T; v : INT := 70; red : INT := 2; END_VAR " +
          "FUNCTION F_LD : INT F_LD := LD.GLD.v + GLD.v; END_FUNCTION",
        LC: "FUNCTION F_LC : INT LD.GLD.t(i := 5); F_LC := LD.GLD.v * 100 + LD.GLD.t.q * 10 + LD.red; END_FUNCTION",
      };
      expect(
        valueIn(sources, loaded, order, "F_LC() * 10 + F_LD()") ?? "6532",
      ).toBe("6532");
    },
    120000,
  );

  it.each([
    ["LB", "LC"],
    ["", "LB LC"],
  ])(
    "links a global named like a standard function: loaded '%s', group '%s'",
    (loaded, order) => {
      const sources = {
        LB: FB + "VAR_GLOBAL shr : INT := 2; len : FB_T; END_VAR",
        LC: "FUNCTION F_LC : INT VAR p : POINTER TO INT; END_VAR p := ADR(LB.shr); LB.len(i := 5); F_LC := LB.shr * 100 + p^ * 10 + LB.len.q; END_FUNCTION",
      };
      expect(valueIn(sources, loaded, order, "F_LC()") ?? "225").toBe("225");
    },
    120000,
  );

  it.each([
    ["LB", "LC LA"],
    ["LB", "LA LC"],
    ["", "LB LA LC"],
  ])(
    "keeps a global `shr` apart from another library's `shr_` and a local's: loaded '%s', group '%s'",
    (loaded, order) => {
      const sources = {
        LB: "VAR_GLOBAL shr : INT := 1; END_VAR FUNCTION F_LB : INT VAR shr_ : INT := 5; END_VAR F_LB := shr * 10 + shr_; END_FUNCTION",
        LA: "VAR_GLOBAL shr_ : INT := 2; END_VAR FUNCTION F_LA : INT F_LA := shr_ * 10 + LB.shr; END_FUNCTION",
        LC: "FUNCTION F_LC : INT VAR shr_ : INT := 7; END_VAR F_LC := LB.shr * 100 + LA.shr_ * 10 + shr_; END_FUNCTION",
      };
      expect(
        valueIn(sources, loaded, order, "F_LC() * 100 + F_LA() + F_LB() * 2") ??
          "12751",
      ).toBe("12751");
    },
    120000,
  );

  it.each([
    ["LB", "LC"],
    ["", "LC LB"],
  ])(
    "names a global one way in every block of a unit: loaded '%s', group '%s'",
    (loaded, order) => {
      const sources = {
        LB: "VAR_GLOBAL shr : INT := 1; END_VAR VAR_GLOBAL CONSTANT rol : INT := 2; END_VAR",
        // Only F_1 has the variables the C++ names SHR_ and ROL_ would meet
        LC:
          "TYPE T_A : ARRAY[0..LB.rol] OF INT; END_TYPE " +
          "FUNCTION F_0 : INT VAR x : ARRAY[0..LB.rol] OF INT; t : T_A; END_VAR F_0 := UPPER_BOUND(x, 1) + UPPER_BOUND(t, 1) + LB.shr; END_FUNCTION " +
          "FUNCTION F_1 : INT VAR shr_ : INT := 5; rol_ : INT := 6; x : ARRAY[0..LB.rol] OF INT; END_VAR F_1 := UPPER_BOUND(x, 1) + shr_ + shr + LB.shr; END_FUNCTION " +
          "FUNCTION F_2 : INT VAR_EXTERNAL shr : INT; END_VAR VAR shr_ : INT := 7; END_VAR F_2 := shr + shr_; END_FUNCTION " +
          "FUNCTION F_LC : INT F_LC := F_0() * 100 + F_1() * 10 + F_2(); END_FUNCTION",
      };
      expect(valueIn(sources, loaded, order, "F_LC()") ?? "598").toBe("598");
    },
    120000,
  );

  it.each([
    ["VAR_GLOBAL shr_ : INT := 700; END_VAR", "", "11"],
    ["", "VAR shr_ : INT := 700; END_VAR", "11"],
    ["", "VAR_EXTERNAL shr : INT; END_VAR VAR shr_ : INT; END_VAR", "11"],
  ])(
    "reads a library's `shr` bare and qualified in a program: %s %s",
    (globals, locals, value) => {
      const library = reloaded(
        compileStlib(
          [
            {
              source: "VAR_GLOBAL shr : INT := 1; END_VAR",
              fileName: "GLB.st",
            },
          ],
          {
            name: "LB",
            version: "1.0.0",
            namespace: "lb",
            stNamespace: "LB",
            ...TWINCAT_PROFILE,
          },
        ).archive,
      );
      const program = compile(
        `${globals} FUNCTION F_P : INT F_P := LB.shr; END_FUNCTION PROGRAM MAIN VAR c : INT; END_VAR ${locals} c := LB.shr * 5 + shr * 5 + F_P(); END_PROGRAM`,
        {
          headerFileName: "generated.hpp",
          libraries: [library],
          ...TWINCAT_PROFILE,
        },
      );
      expect(program.errors.map((e) => e.message)).toEqual([]);
      if (!hasGpp) return;
      expect(
        compileAndRunStandalone({
          tempDir,
          pchPath: createPCH(tempDir),
          headerCode: program.headerCode,
          cppCode: program.cppCode,
          mainCode: `#include <iostream>
int main() { strucpp::Program_MAIN m; m.run(); std::cout << +m.C.get(); }`,
          testName: `order${count++}`,
        }).trim(),
      ).toBe(value);
    },
    120000,
  );

  it("calls the standard SHR in a library beside a loaded global `shr`", () => {
    const options = { version: "1.0.0", ...TWINCAT_PROFILE };
    const lb = reloaded(
      compileStlib(
        [{ source: "VAR_GLOBAL shr : INT := 1; END_VAR", fileName: "GLB.st" }],
        { name: "LB", namespace: "lb", stNamespace: "LB", ...options },
      ).archive,
    );
    const lc = compileStlib(
      [
        {
          source:
            "FUNCTION F_LC : INT VAR shr_ : INT := 5; END_VAR F_LC := WORD_TO_INT(SHR(WORD#16, 2)) * 100 + shr_ * 10 + LB.shr; END_FUNCTION",
          fileName: "GLC.st",
        },
      ],
      {
        name: "LC",
        namespace: "lc",
        stNamespace: "LC",
        dependencies: [lb],
        ...options,
      },
    );
    expect(lc.errors.map((e) => e.message)).toEqual([]);
    if (!hasGpp) return;
    const program = compile(
      "PROGRAM MAIN VAR c : INT; END_VAR c := F_LC(); END_PROGRAM",
      {
        headerFileName: "generated.hpp",
        libraries: [lb, reloaded(lc.archive)],
        ...TWINCAT_PROFILE,
      },
    );
    expect(program.errors.map((e) => e.message)).toEqual([]);
    expect(
      compileAndRunStandalone({
        tempDir,
        pchPath: createPCH(tempDir),
        headerCode: program.headerCode,
        cppCode: program.cppCode,
        mainCode: `#include <iostream>
int main() { strucpp::Program_MAIN m; m.run(); std::cout << +m.C.get(); }`,
        testName: `order${count++}`,
      }).trim(),
    ).toBe("451");
  }, 120000);

  it("refuses `LB.shr` where both of its C++ names are variables", () => {
    const lb = compileStlib(
      [{ source: "VAR_GLOBAL shr : INT := 1; END_VAR", fileName: "GLB.st" }],
      {
        name: "LB",
        version: "1.0.0",
        namespace: "lb",
        stNamespace: "LB",
        ...TWINCAT_PROFILE,
      },
    ).archive;
    const r = compile(
      "PROGRAM MAIN VAR c, shr_, shr__lb : INT; END_VAR c := LB.shr; END_PROGRAM",
      { libraries: [reloaded(lb)], ...TWINCAT_PROFILE },
    );
    expect(r.errors[0]?.message).toMatch(
      /'shr__lb' is the name the compiler gives/,
    );
  });

  it.each([
    ["LB", "LC"],
    ["", "LB LC"],
    ["", "LC LB"],
  ])(
    "calls a block of a struct behind a REFERENCE TO: loaded '%s', group '%s'",
    (loaded, order) => {
      const sources = {
        LB:
          FB +
          "TYPE ST_T : STRUCT t : FB_T; END_STRUCT END_TYPE TYPE ST_V EXTENDS ST_T : STRUCT z : INT; END_STRUCT END_TYPE " +
          "VAR_GLOBAL s : ST_V; rs : REFERENCE TO ST_V REF= s; END_VAR",
        LC: "FUNCTION F_LC : INT LB.rs.t(i := 4); F_LC := LB.s.t.q; END_FUNCTION",
      };
      expect(valueIn(sources, loaded, order, "F_LC()") ?? "4").toBe("4");
    },
    120000,
  );

  it.each([
    ["LB", "LC"],
    ["", "LB LC"],
    ["", "LC LB"],
  ])(
    "calls an instance named like a standard function: loaded '%s', group '%s'",
    (loaded, order) => {
      const sources = {
        LB: FB + "VAR_GLOBAL sel : FB_T; END_VAR",
        LC: "FUNCTION F_LC : INT LB.sel(i := 1); sel(i := 2); F_LC := LB.sel.q; END_FUNCTION",
      };
      const value = valueIn(sources, loaded, order, "F_LC()");
      expect(value ?? "3").toBe("3");
    },
    120000,
  );

  it.each(["LB", ""])(
    "calls such an instance beside a variable of its C++ name: loaded '%s'",
    (loaded) => {
      const sources = {
        LB:
          FB +
          "TYPE T_FB : FB_T; END_TYPE VAR_GLOBAL sel : FB_T; mux : T_FB; END_VAR",
        LC: "FUNCTION F_LC : INT VAR sel_, mux_ : INT := 5; END_VAR sel(i := 2); mux(i := 3); F_LC := sel.q + mux.q * 10 + sel_ * 100; END_FUNCTION",
      };
      const order = loaded === "" ? "LC LB" : "LC";
      expect(valueIn(sources, loaded, order, "F_LC()") ?? "532").toBe("532");
    },
    120000,
  );

  it("keeps a standard function's call beside an instance of its name refused, as TwinCAT does", () => {
    const r = compile(
      FB +
        "VAR_GLOBAL len : FB_T; END_VAR PROGRAM MAIN VAR c : INT; END_VAR len(i := 1); c := LEN('abc'); END_PROGRAM",
      { ...TWINCAT_PROFILE },
    );
    expect(r.errors[0]?.message).toBe(
      "'LEN' is a FUNCTION_BLOCK instance: its call has no value",
    );
  });

  it.each([
    ["LB", "LD LC"],
    ["LB", "LC LD"],
    ["", "LB LD LC"],
  ])(
    "reads `LD.v` past a local v, a list and a global d: loaded '%s', group '%s'",
    (loaded, order) => {
      const lib = (v: number): string =>
        `VAR_GLOBAL d : ST_T; v : INT := ${v}; END_VAR `;
      // The list has the file's name
      const sources = {
        LB: "TYPE ST_T : STRUCT w : INT := 6; END_STRUCT END_TYPE " + lib(30),
        LD:
          lib(70) +
          "FUNCTION F_LD : INT VAR v : INT := 1; END_VAR F_LD := LD.v + v; END_FUNCTION",
        LC: "FUNCTION F_LC : INT VAR v : INT := 1; END_VAR F_LC := LD.v * 100 + F_LD() + v; END_FUNCTION",
      };
      expect(
        valueIn(sources, loaded, order, "F_LC()", { LD: "d.st" }) ?? "7072",
      ).toBe("7072");
    },
    120000,
  );

  // lb.red 11, ld.red 100
  it.each([
    ["LB", "LD LC", "", "LB.ld.red"],
    ["", "LB LD LC", "", "LB.ld.red"],
    ["", "LC LD LB", "", "LB.ld.red"],
    ["LB", "LD LC", " ld : INT := 4;", "LB.red"],
    ["", "LB LD LC", " ld : INT := 4;", "LB.red"],
    ["", "LC LD LB", " ld : INT := 4;", "LB.red"],
  ])(
    "tells apart two lists named like a library: loaded '%s', group '%s', beside '%s'",
    (loaded, order, global, red) => {
      const sources = {
        LB: `VAR_GLOBAL red : INT := 11;${global} END_VAR`,
        LD: "VAR_GLOBAL red : INT := 100; END_VAR FUNCTION F_LD : INT F_LD := LD.red + LD.ld.red + ld.red; END_FUNCTION",
        LC: `FUNCTION F_LC : INT F_LC := ${red} * 1000 + LD.red + LD.ld.red + F_LD(); END_FUNCTION`,
      };
      expect(
        valueIn(sources, loaded, order, "F_LC()", {
          LB: "ld.st",
          LD: "LD.st",
        }) ?? "11500",
      ).toBe("11500");
    },
    120000,
  );

  // The WORD ld of LB beside a library LD: its bits, and LD's own names
  it.each([
    ["LB", "LD LC"],
    ["LD", "LC LB"],
    ["", "LC LD LB"],
  ])(
    "reads bits of a global named like a library: loaded '%s', group '%s'",
    (loaded, order) => {
      const sources = {
        LB: "VAR_GLOBAL ld : WORD := 16#0A; END_VAR",
        LD: "VAR_GLOBAL red : INT := 7; END_VAR",
        LC: "FUNCTION F_LC : INT F_LC := LD.red * 100 + BOOL_TO_INT(ld.0) * 10 + BOOL_TO_INT(ld.3); END_FUNCTION",
      };
      const call =
        "F_LC() + LD.red * 100 + BOOL_TO_INT(ld.0) * 10 + BOOL_TO_INT(ld.3)";
      expect(valueIn(sources, loaded, order, call) ?? "1402").toBe("1402");
    },
    120000,
  );

  // LB's STRUCT ld: its members first, LD's names past it, and in LD its own list
  it.each(
    [
      ["LB", "LD LC"],
      ["", "LC LD LB"],
      ["", "LB LD LC"],
    ].flatMap(([loaded, order]) => [
      [loaded!, order!, "ld.st", "F_LD()", "230"],
      [loaded!, order!, "k.st", "ld.red + ld.k * 10 + ld.x * 100", "3087"],
    ]),
  )(
    "reads a STRUCT global ld, a library LD and its list: loaded '%s', group '%s', file %s, %s",
    (loaded, order, file, value, expected) => {
      const own =
        file === "ld.st"
          ? " FUNCTION F_LD : INT F_LD := ld.red + LD.ld.red + LD.ld.x; END_FUNCTION"
          : "";
      const sources = {
        LB: "TYPE ST_L : STRUCT red : INT := 7; k : INT := 8; END_STRUCT END_TYPE VAR_GLOBAL ld : ST_L; END_VAR",
        LD: `VAR_GLOBAL red : INT := 100; x : INT := 30; END_VAR${own}`,
        LC: `FUNCTION F_LC : INT F_LC := ${value}; END_FUNCTION`,
      };
      expect(
        valueIn(sources, loaded, order, "F_LC()", { LD: file }) ?? expected,
      ).toBe(expected);
    },
    120000,
  );

  const PAIR =
    "TYPE ST_P : STRUCT red : INT := 7; k : INT := 8; END_STRUCT END_TYPE ";
  it.each(
    (
      [
        [
          "an inherited member",
          "TYPE ST_B : STRUCT red : INT := 7; END_STRUCT END_TYPE TYPE ST_L EXTENDS ST_B : STRUCT k : INT := 8; END_STRUCT END_TYPE VAR_GLOBAL ld : ST_L; END_VAR",
          "ld.red + ld.k * 10 + ld.x * 100",
          "3087",
        ],
        [
          "an alias",
          `${PAIR}TYPE ST_L : ST_P; END_TYPE VAR_GLOBAL ld : ST_L; END_VAR`,
          "ld.red + ld.k * 10 + ld.x * 100",
          "3087",
        ],
        [
          "a block",
          "FUNCTION_BLOCK FB_L VAR_OUTPUT red : INT := 7; k : INT := 8; END_VAR END_FUNCTION_BLOCK VAR_GLOBAL ld : FB_L; END_VAR",
          "ld.red + ld.k * 10 + ld.x * 100",
          "3087",
        ],
        [
          "a member named like a FUNCTION",
          "TYPE ST_L : STRUCT F_LD : INT := 4; END_STRUCT END_TYPE VAR_GLOBAL ld : ST_L; END_VAR",
          "LD.F_LD()",
          "9",
        ],
        [
          "the own list",
          `${PAIR}VAR_GLOBAL ld : ST_P; END_VAR`,
          "ld.red + LD.x",
          "31",
        ],
      ] as const
    ).flatMap(([what, lb, value, expected]) =>
      (
        [
          ["LB", "LD LC"],
          ["", "LC LD LB"],
        ] as const
      ).map(([loaded, order]) => ({
        what,
        lb,
        value,
        expected,
        loaded,
        order,
      })),
    ),
  )(
    "reads $what of a global ld beside a library LD: loaded '$loaded', group '$order'",
    ({ what, lb, value, expected, loaded, order }) => {
      const list = what === "the own list";
      const sources = {
        LB: lb,
        LD: "VAR_GLOBAL red : INT := 100; x : INT := 30; END_VAR FUNCTION F_LD : INT F_LD := 9; END_FUNCTION",
        LC: `${list ? "VAR_GLOBAL red : INT := 1; END_VAR " : ""}FUNCTION F_LC : INT F_LC := ${value}; END_FUNCTION`,
      };
      expect(
        valueIn(
          sources,
          loaded,
          order,
          "F_LC()",
          list ? { LC: "ld.st" } : {},
        ) ?? expected,
      ).toBe(expected);
    },
    120000,
  );

  it.each(
    (
      [
        [
          "a VAR of the block",
          "FUNCTION_BLOCK FB_L VAR w : INT := 3; END_VAR END_FUNCTION_BLOCK VAR_GLOBAL ld : FB_L; END_VAR",
          "LD.w",
          "40",
        ],
        [
          "a PRIVATE METHOD of the block",
          "FUNCTION_BLOCK FB_L METHOD PRIVATE M : INT M := 70; END_METHOD END_FUNCTION_BLOCK VAR_GLOBAL ld : FB_L; END_VAR",
          "LD.M()",
          "9",
        ],
        [
          "no member of an interface",
          "INTERFACE I_L METHOD Z : INT END_METHOD END_INTERFACE VAR_GLOBAL ld : I_L; END_VAR",
          "LD.M() + LD.w",
          "49",
        ],
        [
          "no element of an array",
          "TYPE T_A : ARRAY[0..1] OF INT; END_TYPE VAR_GLOBAL ld : T_A; END_VAR",
          "LD.w + ld[1]",
          "40",
        ],
        [
          "no member of a pointer",
          "VAR_GLOBAL n : INT := 7; ld : POINTER TO INT := ADR(n); END_VAR",
          "LD.w + ld^",
          "47",
        ],
      ] as const
    ).flatMap(([what, lb, value, expected]) =>
      (
        [
          ["", "LB LD LC"],
          ["LB", "LD LC"],
        ] as const
      ).map(([loaded, group]) => ({
        what,
        lb,
        value,
        expected,
        loaded,
        group,
      })),
    ),
  )(
    "takes LD's name where the global ld has $what: loaded '$loaded', group '$group'",
    ({ lb, value, expected, loaded, group }) => {
      const sources = {
        LB: lb,
        LD: "VAR_GLOBAL w : INT := 40; END_VAR FUNCTION M : INT M := 9; END_FUNCTION",
        LC: `FUNCTION F_LC : INT F_LC := ${value}; END_FUNCTION`,
      };
      expect(valueIn(sources, loaded, group, "F_LC()") ?? expected).toBe(
        expected,
      );
    },
    120000,
  );

  it.each(
    (
      [
        [
          "a GET INTERNAL",
          {
            LB: "FUNCTION_BLOCK FB_L PROPERTY PRIVATE pp : INT GET INTERNAL pp := 80; END_GET END_PROPERTY END_FUNCTION_BLOCK VAR_GLOBAL ld : FB_L; END_VAR",
            LD: "VAR_GLOBAL pp : INT := 4; END_VAR",
            LC: "FUNCTION F_LC : INT F_LC := ld.pp; END_FUNCTION",
          },
          "80",
          [
            ["LB", "LD LC"],
            ["", "LC LD LB"],
          ],
        ],
        [
          "a member of another library's type",
          {
            LE: "TYPE ST_P : STRUCT e : INT := 80; END_STRUCT END_TYPE",
            LB: `${PAIR}VAR_GLOBAL ld : LE.ST_P; END_VAR`,
            LD: "VAR_GLOBAL e : INT := 50; END_VAR",
            LC: "FUNCTION F_LC : INT F_LC := ld.e; END_FUNCTION",
          },
          "80",
          [
            ["LE", "LB LD LC"],
            ["", "LB LE LD LC"],
          ],
        ],
        [
          "LD's enumeration value beside two globals",
          {
            LE: "TYPE ST_P : STRUCT e : INT := 80; END_STRUCT END_TYPE VAR_GLOBAL ld : ST_P; END_VAR",
            LB: "TYPE T_W : WORD; END_TYPE VAR_GLOBAL ld : T_W; END_VAR",
            LD: "TYPE E_D : (e0, e1, e2); END_TYPE",
            LC: "FUNCTION F_LC : INT F_LC := TO_INT(LD.e1); END_FUNCTION",
          },
          "1",
          [
            ["LE", "LB LD LC"],
            ["", "LB LE LD LC"],
            ["", "LC LD LE LB"],
          ],
        ],
      ] as const
    ).flatMap(([what, sources, expected, orders]) =>
      orders.map(([loaded, group]) => ({
        what,
        sources,
        expected,
        loaded,
        group,
      })),
    ),
  )(
    "reads $what: loaded '$loaded', group '$group'",
    ({ sources, expected, loaded, group }) => {
      expect(valueIn(sources, loaded, group, "F_LC()") ?? expected).toBe(
        expected,
      );
    },
    120000,
  );

  it.each(["LB LE LD LC", "LC LD LE LB"])(
    "takes LD's names beside two libraries' globals ld in group '%s'",
    (group) => {
      const sources = {
        LB: `${PAIR}VAR_GLOBAL ld : ST_P; END_VAR`,
        LE: "TYPE ST_P : STRUCT e : INT := 80; END_STRUCT END_TYPE VAR_GLOBAL ld : ST_P; END_VAR",
        LD: "VAR_GLOBAL x : INT := 30; END_VAR FUNCTION F_LD : INT F_LD := 9; END_FUNCTION",
        LC: "FUNCTION F_LC : INT F_LC := LD.x + LD.F_LD(); END_FUNCTION",
      };
      expect(valueIn(sources, "", group, "F_LC()") ?? "39").toBe("39");
    },
    120000,
  );

  it("reaches a library's list past a program's list of the library's name", () => {
    const lib = compileStlib(
      [
        {
          source: "VAR_GLOBAL red : INT := 100; END_VAR",
          fileName: "ld.st",
        },
      ],
      { name: "LD", version: "1.0.0", namespace: "ld", ...TWINCAT_PROFILE },
    );
    const r = compile(
      "VAR_GLOBAL red : INT := 7; END_VAR PROGRAM MAIN VAR a, b : INT; END_VAR a := LD.ld.red; b := ld.red; END_PROGRAM",
      { ...TWINCAT_PROFILE, libraries: [lib.archive], fileName: "ld.st" },
    );
    expect(r.errors.map((e) => e.message)).toEqual([]);
    expect(r.cppCode).toMatch(/A = RED__LD;\s*B = RED;/);
  });

  // The step of a FOR that is written out is a name of LD too
  it.each([
    ["LB", "LD LC", "LD.red"],
    ["", "LB LD LC", "LD.red"],
    ["LB", "LD LC", "s.v"],
  ])(
    "steps a FOR by `LD.st` beside a global ld: loaded '%s', group '%s', over %s",
    (loaded, order, target) => {
      const sources = {
        LB: "VAR_GLOBAL ld : WORD; END_VAR",
        LD: "TYPE ST_T : STRUCT v : INT; END_STRUCT END_TYPE VAR_GLOBAL red : INT; st : INT := -1; ends : INT := 4; END_VAR",
        LC: `FUNCTION F_LC : INT VAR n : INT; s : LD.ST_T; END_VAR FOR ${target} := LD.ends TO 1 BY LD.st DO n := n + 100; END_FOR F_LC := n; END_FUNCTION`,
      };
      expect(valueIn(sources, loaded, order, "F_LC()") ?? "400").toBe("400");
    },
    120000,
  );

  // A block of another library named like the runtime's function
  it.each([
    ["LB", "LC"],
    ["", "LB LC"],
    ["", "LC LB"],
  ])(
    "calls MAX and SEL beside a block max and a type sel: loaded '%s', group '%s'",
    (loaded, order) => {
      const sources = {
        LB: "TYPE sel : (x1, x2); END_TYPE FUNCTION_BLOCK max VAR_OUTPUT q : INT := 3; END_VAR END_FUNCTION_BLOCK VAR_GLOBAL gm : max; END_VAR FUNCTION F_LB : INT gm(); F_LB := gm.q; END_FUNCTION",
        LC: "FUNCTION F_LC : INT F_LC := MAX(1, 2) * 10 + SEL(TRUE, 1, 2); END_FUNCTION",
      };
      expect(valueIn(sources, loaded, order, "F_LC() + F_LB()") ?? "25").toBe(
        "25",
      );
    },
    120000,
  );

  // A constant named like a member is no bit of the global ld
  it.each([
    ["LB", "LD LC"],
    ["", "LC LD LB"],
  ])(
    "reads `LD.x` beside a global ld of another library: loaded '%s', group '%s'",
    (loaded, order) => {
      const sources = {
        LB: "VAR_GLOBAL ld : INT := 6; END_VAR VAR_GLOBAL CONSTANT red : INT := 1; END_VAR",
        LD: "VAR_GLOBAL red : INT := 100; END_VAR VAR_GLOBAL CONSTANT cst : INT := 2; END_VAR TYPE E_L : (e1 := 4, e2 := 9); END_TYPE",
        LC: "FUNCTION F_LC : INT LD.red := LD.red + 1; F_LC := LD.red * 100 + LD.cst * 10 + LD.e2; END_FUNCTION",
      };
      expect(valueIn(sources, loaded, order, "F_LC()") ?? "10129").toBe(
        "10129",
      );
    },
    120000,
  );

  // An alias or a subrange of an integer has bits as the integer does
  it.each(
    ["T_W", "T_R"].flatMap((type) => [
      [type, "LB", "LD LC"],
      [type, "", "LC LD LB"],
    ]),
  )(
    "reads and steps `LD.x` beside a global ld : %s: loaded '%s', group '%s'",
    (type, loaded, order) => {
      const sources = {
        LB: `TYPE T_W : WORD; T_R : INT(0..100); END_TYPE VAR_GLOBAL ld : ${type}; END_VAR VAR_GLOBAL CONSTANT red : T_R := 1; END_VAR`,
        LD: "VAR_GLOBAL red : INT := 100; END_VAR VAR_GLOBAL CONSTANT cst : INT := 2; END_VAR",
        LC: "FUNCTION F_LC : INT VAR n : INT; END_VAR n := LD.red; FOR LD.red := 1 TO LD.cst + 1 DO n := n + LD.red; END_FOR F_LC := n * 10 + LD.red; END_FUNCTION",
      };
      expect(valueIn(sources, loaded, order, "F_LC()") ?? "1064").toBe("1064");
    },
    120000,
  );

  // Only a value can be taken for a bit, and only of a global that has bits
  it.each([
    ["WORD", 2],
    ["STRING", 0],
  ])("warns of `LD.x` beside a global ld : %s %i times", (type, count) => {
    const libraryOf = (name: string, source: string, deps: StlibArchive[]) => {
      const r = compileStlib([{ source, fileName: `${name}.st` }], {
        name,
        version: "1.0.0",
        namespace: name.toLowerCase(),
        stNamespace: name,
        dependencies: deps,
        ...TWINCAT_PROFILE,
      });
      expect(r.errors.map((e) => e.message)).toEqual([]);
      return r;
    };
    const names = ["cst", "e2", "f", "st_l", "f_ld"];
    const lb = libraryOf(
      "LB",
      `VAR_GLOBAL ld : ${type}; END_VAR VAR_GLOBAL CONSTANT ${names.map((n) => `${n} : INT := 1;`).join(" ")} END_VAR`,
      [],
    ).archive;
    const ld = libraryOf(
      "LD",
      `${FB}VAR_GLOBAL f : FB_T; END_VAR VAR_GLOBAL CONSTANT cst : INT := 2; END_VAR TYPE E_L : (e1 := 4, e2 := 9); END_TYPE
TYPE ST_L : STRUCT v : INT; END_STRUCT END_TYPE FUNCTION F_LD : INT F_LD := 1; END_FUNCTION`,
      [],
    ).archive;
    const lc = libraryOf(
      "LC",
      "FUNCTION F_LC : INT VAR s : LD.ST_L; END_VAR LD.f(i := 2); F_LC := LD.f.q + LD.F_LD() + s.v + LD.cst + LD.e2; END_FUNCTION",
      [lb, ld],
    );
    expect(
      lc.warnings.filter((w) => w.message.includes("not a bit of")),
    ).toHaveLength(count);
  });

  it.each([
    ["LB", "LC", "FB_T"],
    ["", "LC LB", "FB_T"],
    ["LB", "LC", "REFERENCE TO FB_T REF= f0"],
  ])(
    "links an instance only called by namespace: loaded '%s', group '%s', %s",
    (loaded, order, type) => {
      const sources = {
        LB: `${FB}VAR_GLOBAL f0 : FB_T; sel : ${type}; END_VAR`,
        LC: "FUNCTION F_LC : INT LB.sel(i := 1); F_LC := 5; END_FUNCTION",
      };
      expect(valueIn(sources, loaded, order, "F_LC()") ?? "5").toBe("5");
    },
    120000,
  );

  it.each(["LB", ""])(
    "calls a REFERENCE TO an instance named like a standard function: loaded '%s'",
    (loaded) => {
      const sources = {
        LB:
          FB + "VAR_GLOBAL f0 : FB_T; mux : REFERENCE TO FB_T REF= f0; END_VAR",
        LC: "FUNCTION F_LC : INT mux(i := 1); LB.mux(i := 2); F_LC := f0.q * 10 + mux.q; END_FUNCTION",
      };
      const order = loaded === "" ? "LC LB" : "LC";
      expect(valueIn(sources, loaded, order, "F_LC()") ?? "33").toBe("33");
    },
    120000,
  );

  it("refuses a variable of the name a library's declaration takes", () => {
    const lb = compileStlib(
      [{ source: "VAR_GLOBAL red : INT := 1; END_VAR", fileName: "GLB.st" }],
      {
        name: "LB",
        version: "1.0.0",
        namespace: "lb",
        stNamespace: "LB",
        ...TWINCAT_PROFILE,
      },
    ).archive;
    const messages = (name: string): string[] =>
      compile(
        `PROGRAM MAIN VAR ${name} : INT; END_VAR ${name} := red; END_PROGRAM`,
        { libraries: [reloaded(lb)], ...TWINCAT_PROFILE },
      ).errors.map((e) => e.message);
    expect(messages("red__lb")).toEqual([
      "'red__lb' is the name the compiler gives the 'red' of library LB; rename the variable: a name may not contain two consecutive underscores",
    ]);
    expect(messages("blue__lb")).toEqual([]);
    expect(messages("red__lc")).toEqual([]);
  });
});
