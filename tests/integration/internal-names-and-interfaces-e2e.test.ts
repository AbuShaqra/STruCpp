// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * A name that is INTERNAL in one library and open elsewhere means the open
 * one, and the access of the members of an INTERFACE.
 */
import { describe, expect, it } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import {
  compile,
  compileLibraries,
  compileStlib,
  type CompileOptions,
} from "../../src/index.js";
import type { StlibArchive } from "../../src/library/library-manifest.js";
import { loadStlibFromFile } from "../../src/node/library-loader.js";
import { TWINCAT_PROFILE } from "../support/twincat-profile.js";
import { compileAndRunStandalone, createPCH, hasGpp } from "./test-helpers.js";

const STANDARD_FB = loadStlibFromFile(
  path.resolve(__dirname, "../../libs/iec-standard-fb.stlib"),
);

const library = (
  name: string,
  source: string,
  dependencies: StlibArchive[] = [],
): { archive: StlibArchive; warnings: string[] } => {
  const r = compileStlib([{ source, fileName: `${name}.st` }], {
    name,
    version: "1.0.0",
    namespace: name,
    dependencies,
    ...TWINCAT_PROFILE,
  });
  expect(r.errors.map((e) => e.message)).toEqual([]);
  return {
    archive: r.archive,
    warnings: (r.warnings ?? []).map((w) => w.message),
  };
};

const compiled = (
  source: string,
  libraries: StlibArchive[] = [],
  options: Partial<CompileOptions> = TWINCAT_PROFILE,
): ReturnType<typeof compile> =>
  compile(source, { headerFileName: "generated.hpp", libraries, ...options });
const errors = (
  source: string,
  libraries: StlibArchive[] = [],
  options: Partial<CompileOptions> = TWINCAT_PROFILE,
): string[] =>
  compiled(source, libraries, options).errors.map((e) => e.message);

function run(
  source: string,
  print: string[],
  libraries: StlibArchive[] = [],
): string {
  const r = compiled(source, libraries);
  expect(r.errors.map((e) => e.message)).toEqual([]);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-internal-"));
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
  ${print.map((p) => `std::cout << +m.${p}.get() << " ";`).join("\n  ")}
}`,
      testName: "internal_names",
    }).trim();
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

const LIB_A = `FUNCTION INTERNAL LIMIT : INT VAR_INPUT a : INT; END_VAR LIMIT := a + 100; END_FUNCTION
FUNCTION_BLOCK INTERNAL TON VAR_INPUT z : INT; END_VAR VAR_OUTPUT o : INT; END_VAR o := z; END_FUNCTION_BLOCK
FUNCTION INTERNAL F_X : INT VAR_INPUT a : INT; END_VAR F_X := 1; END_FUNCTION
TYPE INTERNAL T_S : STRUCT a : INT; END_STRUCT; END_TYPE
TYPE INTERNAL E_I : (red := 1, blue := 2) INT; END_TYPE
FUNCTION_BLOCK FB_A
VAR_INPUT e : E_I := blue; END_VAR
VAR_OUTPUT r : INT; END_VAR
VAR t : TON; s : T_S; END_VAR
s.a := F_X(1); t(z := 5); r := t.o + LIMIT(s.a);
IF e = red THEN r := 0; END_IF
END_FUNCTION_BLOCK`;
const LIB_B = `FUNCTION F_X : INT VAR_INPUT a : INT; END_VAR F_X := 2; END_FUNCTION
TYPE T_S : STRUCT b : INT; END_STRUCT; END_TYPE
TYPE E_O : (red := 10, green := 12) INT; END_TYPE`;

describe.skipIf(!hasGpp)(
  "a name INTERNAL in one library, open elsewhere",
  () => {
    it("is the open one, and the library keeps its own", () => {
      const a = library("la", LIB_A).archive;
      const b = library("lb", LIB_B).archive;
      const program = `PROGRAM MAIN
VAR a : FB_A; t : TON; s : T_S; i, l, m, g : INT; q : BOOL; END_VAR
a(r => i); t(IN := TRUE, PT := T#5s); q := t.PT = T#5s; l := LIMIT(1, 9, 3); s.b := F_X(1); m := s.b; g := red;
END_PROGRAM`;
      for (const libs of [
        [STANDARD_FB, a, b],
        [b, a, STANDARD_FB],
      ]) {
        expect(run(program, ["I", "Q", "L", "M", "G"], libs)).toBe(
          "106 1 3 2 10",
        );
      }
    }, 120000);

    it("in a library that depends on it, and what NS.X names stays", () => {
      const a = library("la", LIB_A).archive;
      const c = library(
        "lc",
        `FUNCTION_BLOCK FB_C EXTENDS FB_A
VAR_OUTPUT k : INT; END_VAR
VAR a : FB_A; q : TON; END_VAR
a(); q(IN := TRUE); k := a.r + LIMIT(1, 5, 3);
END_FUNCTION_BLOCK`,
        [STANDARD_FB, a],
      );
      expect(c.warnings).toEqual([]);
      const d = library(
        "ld",
        `FUNCTION_BLOCK FB_D
VAR_OUTPUT k : INT; END_VAR
VAR a : la.TON; END_VAR
a(z := 9); k := a.o + la.LIMIT(1);
END_FUNCTION_BLOCK`,
        [STANDARD_FB, a],
      );
      expect(new Set(d.warnings.filter((w) => w.includes("INTERNAL")))).toEqual(
        new Set([
          "Library 'ld' uses INTERNAL FUNCTION_BLOCK 'TON' of library 'la', which is open to 'la' only",
          "Library 'ld' uses INTERNAL FUNCTION 'LIMIT' of library 'la', which is open to 'la' only",
        ]),
      );
      expect(
        run(
          "PROGRAM MAIN VAR c : FB_C; d : FB_D; i, j : INT; END_VAR c(k => i); d(k => j); END_PROGRAM",
          ["I", "J"],
          [STANDARD_FB, a, c.archive, d.archive],
        ),
      ).toBe("109 110");
    }, 120000);

    it("is refused where nothing else has it, and under NS.X", () => {
      const a = library("la", LIB_A).archive;
      const b = library("lb", LIB_B).archive;
      expect(
        errors("PROGRAM MAIN VAR s : T_S; END_VAR s.a := 1; END_PROGRAM", [a]),
      ).toEqual([
        "INTERNAL TYPE 'T_S' of library 'la' cannot be used: it is open to 'la' only",
      ]);
      expect(
        errors("PROGRAM MAIN VAR s : la.T_S; END_VAR s.a := 1; END_PROGRAM", [
          a,
          b,
        ]),
      ).toEqual([
        "INTERNAL TYPE 'T_S' of library 'la' cannot be used: it is open to 'la' only",
      ]);
    });

    it("a value leaves its name to another library's FUNCTION or global", () => {
      const v = library(
        "lv",
        `TYPE INTERNAL E_V : (Zv := 5, Ev := 6) INT; END_TYPE
FUNCTION F_V : INT VAR e : E_V := Ev; END_VAR F_V := e; END_FUNCTION`,
      ).archive;
      const w = library(
        "lw",
        `FUNCTION Zv : INT Zv := 500; END_FUNCTION
VAR_GLOBAL Ev : INT := 33; END_VAR`,
      ).archive;
      const program =
        "PROGRAM MAIN VAR a, b, c : INT; END_VAR a := Zv(); b := Ev; c := F_V(); END_PROGRAM";
      for (const libs of [
        [v, w],
        [w, v],
      ]) {
        expect(run(program, ["A", "B", "C"], libs)).toBe("500 33 6");
      }
    }, 120000);

    it("is not offered for a variable of the name of its value", () => {
      const a = library("la", LIB_A).archive;
      const r = compiled(
        "PROGRAM MAIN VAR blue, n : INT; END_VAR n := blue; END_PROGRAM",
        [a],
      );
      expect(r.errors).toEqual([]);
      expect(r.warnings.filter((w) => w.message.includes("E_I"))).toEqual([]);
    });
  },
);

const ITF = `INTERFACE I_B
METHOD PUBLIC Mb : INT END_METHOD
METHOD INTERNAL Mi : INT END_METHOD
METHOD INTERNAL : INT END_METHOD
PROPERTY INTERNAL Pi : INT GET END_GET SET END_SET END_PROPERTY
PROPERTY Pg : INT GET END_GET SET INTERNAL END_SET END_PROPERTY
END_INTERFACE
INTERFACE I_A EXTENDS I_B END_INTERFACE
FUNCTION_BLOCK FB_A IMPLEMENTS I_A
VAR v : INT; END_VAR
METHOD Mb : INT Mb := 1; END_METHOD
METHOD Mi : INT Mi := 4; END_METHOD
METHOD INTERNAL : INT INTERNAL := 5; END_METHOD
PROPERTY Pi : INT GET Pi := v; END_GET SET v := Pi; END_SET END_PROPERTY
PROPERTY Pg : INT GET Pg := v; END_GET SET v := Pg; END_SET END_PROPERTY
END_FUNCTION_BLOCK
FUNCTION F_LIB : INT
VAR_INPUT i : I_A; END_VAR
i.Pi := 6; i.Pg := i.Pi + 1; F_LIB := i.Mi() + i.Pg;
END_FUNCTION
`;
const user = (body: string): string => `PROGRAM MAIN
VAR a : FB_A; i : I_A; p : POINTER TO I_A; n, g : INT; END_VAR
i := a; p := ADR(i); ${body}
END_PROGRAM`;

it("an element of an unnamed ARRAY a PROPERTY returns has its members checked", () => {
  const source = (body: string): string => `FUNCTION_BLOCK FB
VAR_OUTPUT q : INT; END_VAR
PROPERTY PRIVATE P : INT GET P := 1; END_GET END_PROPERTY
PROPERTY W : INT GET W := 1; END_GET END_PROPERTY
END_FUNCTION_BLOCK
FUNCTION_BLOCK FB_H
VAR x : ARRAY[0..1] OF FB; y : ARRAY[0..1] OF POINTER TO FB; END_VAR
PROPERTY Ar : REFERENCE TO ARRAY[0..1] OF FB GET Ar REF= x; END_GET END_PROPERTY
PROPERTY Av : ARRAY[0..1] OF FB GET Av := x; END_GET END_PROPERTY
PROPERTY Ap : ARRAY[0..1] OF POINTER TO FB GET Ap := y; END_GET END_PROPERTY
END_FUNCTION_BLOCK
PROGRAM MAIN VAR h : FB_H; n : INT; END_VAR ${body} END_PROGRAM`;
  for (const at of ["h.Ar[0]", "h.Av[0]", "h.Ap[0]^"]) {
    expect(errors(source(`n := ${at}.q + ${at}.W;`)), at).toEqual([]);
    expect(errors(source(`n := ${at}.P;`)), at).toEqual([
      "Cannot access PRIVATE property 'P' of 'FB' from outside 'FB'.",
    ]);
    expect(errors(source(`n := ${at}.nope;`)), at).toEqual([
      "Function block 'FB' has no member 'nope'",
    ]);
  }
});

describe("the members of an INTERFACE", () => {
  it.skipIf(!hasGpp)(
    "INTERNAL ones work where they are declared",
    () => {
      const body = "n := i.Mb() + i.INTERNAL() + i.Pg; g := F_LIB(a);";
      expect(run(ITF + user(body), ["N", "G"])).toBe("6 11");
      expect(run(user(body), ["N", "G"], [library("im", ITF).archive])).toBe(
        "6 11",
      );
    },
    120000,
  );

  it("INTERNAL ones of a library are refused to a program", () => {
    const im = library("im", ITF).archive;
    const refused = (what: string, name: string): string =>
      `Cannot ${what} '${name}' of 'I_B': it is open to library 'im' only.`;
    for (const [body, message] of [
      ["n := i.Mi();", refused("call INTERNAL method", "Mi")],
      ["p^.Mi();", refused("call INTERNAL method", "Mi")],
      ["n := i.Pi;", refused("access INTERNAL property", "Pi")],
      ["i.Pi := 1;", refused("access INTERNAL property", "Pi")],
      ["i.Pg := 1;", refused("access INTERNAL property", "Pg")],
    ] as const) {
      expect(errors(user(body), [im]), body).toEqual([message]);
    }
    expect(errors(user("n := i.Pg + a.Mi();"), [im])).toEqual([]);
  });

  it("a library with INTERNAL ones works where the feature is off", () => {
    const im = library("im", ITF).archive;
    const source =
      "PROGRAM MAIN VAR a : FB_A; n : INT; END_VAR a(); n := a.Mi(); END_PROGRAM";
    expect(
      errors(source, [im], {
        ...TWINCAT_PROFILE,
        features: ["-interface_access_specifiers"],
      }),
    ).toEqual([]);
    expect(errors(source, [im], { dialect: "iec-3" })).toEqual([]);
  });

  it("a library that uses another's is warned", () => {
    const im = library("im", ITF).archive;
    expect(
      library(
        "lx",
        "FUNCTION F_L : INT VAR_INPUT i : I_A; END_VAR F_L := i.Mi(); END_FUNCTION",
        [im],
      ).warnings,
    ).toEqual([
      "Cannot call INTERNAL method 'Mi' of 'I_B' from library 'lx': it is open to library 'im' only.",
    ]);
  });

  const one = (member: string, own: string): string => `INTERFACE I
${member}
END_INTERFACE
FUNCTION_BLOCK FB IMPLEMENTS I
${own}
END_FUNCTION_BLOCK
PROGRAM MAIN VAR f : FB; END_VAR f(); END_PROGRAM`;
  const METHOD = "METHOD M : INT M := 1; END_METHOD";
  const PROPERTY = "PROPERTY P : INT GET P := 1; END_GET END_PROPERTY";

  it.each(["PRIVATE", "PROTECTED"])("are not %s", (access) => {
    const message = (what: string): string =>
      `${what} of INTERFACE 'I' is ${access}; a member of an INTERFACE is PUBLIC or INTERNAL`;
    expect(errors(one(`METHOD ${access} M : INT END_METHOD`, METHOD))).toEqual([
      message("Method 'M'"),
    ]);
    expect(
      errors(one(`METHOD ${access} M : INT END_METHOD`, METHOD), [], {
        dialect: "iec-3",
      }),
    ).toContain(message("Method 'M'"));
    expect(
      errors(
        one(`PROPERTY ${access} P : INT GET END_GET END_PROPERTY`, PROPERTY),
      ),
    ).toEqual([message("Property 'P'")]);
    expect(
      errors(
        one(`PROPERTY P : INT GET ${access} END_GET END_PROPERTY`, PROPERTY),
      ),
    ).toEqual([message("GET of property 'P'")]);
  });

  it("are PUBLIC in the block, not INTERNAL", () => {
    expect(
      errors(
        one(
          "METHOD M : INT END_METHOD",
          METHOD.replace("METHOD", "METHOD INTERNAL"),
        ),
      ),
    ).toEqual([
      "Method 'M' of FUNCTION_BLOCK 'FB' is INTERNAL, but INTERFACE 'I' declares it, whose members are PUBLIC",
    ]);
    expect(
      errors(
        one(
          "PROPERTY P : INT GET END_GET END_PROPERTY",
          PROPERTY.replace("PROPERTY", "PROPERTY INTERNAL"),
        ),
      ),
    ).toEqual([
      "FUNCTION_BLOCK 'FB' implements 'I' but its property 'P' is INTERNAL, an interface's is PUBLIC",
    ]);
  });

  describe("INTERNAL ones of a library's block", () => {
    const itf = (access: string): string => `INTERFACE I_A
METHOD ${access} M : INT END_METHOD
PROPERTY ${access} P : INT GET END_GET END_PROPERTY
END_INTERFACE`;
    const FB_A = `FUNCTION_BLOCK FB_A IMPLEMENTS I_A
METHOD INTERNAL M : INT M := 3; END_METHOD
PROPERTY INTERNAL P : INT GET P := 4; END_GET END_PROPERTY
END_FUNCTION_BLOCK
FUNCTION F_USE : INT VAR_INPUT i : I_A; END_VAR F_USE := i.M() * 10 + i.P; END_FUNCTION`;
    const M_WARNS =
      "Method 'M' of FUNCTION_BLOCK 'FB_A' is INTERNAL, but INTERFACE 'I_A' declares it, whose members are PUBLIC";
    const P_WARNS =
      "FUNCTION_BLOCK 'FB_A' implements 'I_A' but its property 'P' is INTERNAL, an interface's is PUBLIC";
    const USE =
      "PROGRAM MAIN VAR f : FB_A; n : INT; END_VAR n := F_USE(f); END_PROGRAM";
    const grouped = (
      source: string,
      options: Partial<CompileOptions> = TWINCAT_PROFILE,
    ): ReturnType<typeof compileLibraries> =>
      compileLibraries(
        { libraries: [{ name: "la", files: ["la.st"] }] },
        [{ library: "la", fileName: "la.st", source }],
        options,
      );
    const refusals = (archive: StlibArchive): string[] =>
      errors(
        "PROGRAM MAIN VAR f : FB_A; n : INT; END_VAR n := f.M(); n := f.P; END_PROGRAM",
        [archive],
      ).sort();
    const REFUSED = [
      "Cannot access INTERNAL property 'P' of 'FB_A': it is open to library 'la' only.",
      "Cannot call INTERNAL method 'M' of 'FB_A': it is open to library 'la' only.",
    ];

    it.each([
      ["", [M_WARNS, P_WARNS]],
      ["INTERNAL", [M_WARNS]],
    ])(
      "are a warning, closed to a program (INTERFACE's: '%s')",
      (access, warned) => {
        const la = library("la", `${itf(access)}\n${FB_A}`);
        expect([...la.warnings].sort()).toEqual([...warned].sort());
        expect(refusals(la.archive)).toEqual(REFUSED);
        if (hasGpp) expect(run(USE, ["N"], [la.archive])).toBe("34");
      },
    );

    it("are a warning in a group too", () => {
      const r = grouped(`${itf("")}\n${FB_A}`);
      expect(r.errors.map((e) => e.message)).toEqual([]);
      expect((r.warnings ?? []).map((w) => w.message)).toEqual(
        expect.arrayContaining([M_WARNS, P_WARNS]),
      );
      const archive = r.archives[0]!;
      expect(refusals(archive)).toEqual(REFUSED);
      if (hasGpp) expect(run(USE, ["N"], [archive])).toBe("34");
    });

    it("are an error without library_internal_access and in a program", () => {
      const source = `${itf("")}\n${FB_A}`;
      const off = {
        ...TWINCAT_PROFILE,
        features: ["-library_internal_access"],
      };
      const r = compileStlib([{ source, fileName: "la.st" }], {
        name: "la",
        version: "1.0.0",
        namespace: "la",
        dependencies: [],
        ...off,
      });
      expect(r.errors.map((e) => e.message).sort()).toEqual(
        [M_WARNS, P_WARNS].sort(),
      );
      expect(errors(`${source}\n${USE}`).sort()).toEqual(
        [M_WARNS, P_WARNS].sort(),
      );
      // XAE 4026 takes a PROPERTY that is INTERNAL in both, not a METHOD
      expect(errors(`${itf("INTERNAL")}\n${FB_A}\n${USE}`)).toEqual([M_WARNS]);
    });

    const built = (
      source: string,
    ): { archive: StlibArchive; errors: string[]; warnings: string[] } => {
      const r = compileStlib([{ source, fileName: "la.st" }], {
        name: "la",
        version: "1.0.0",
        namespace: "la",
        dependencies: [],
        ...TWINCAT_PROFILE,
      });
      return {
        archive: r.archive,
        errors: r.errors.map((e) => e.message),
        warnings: (r.warnings ?? []).map((w) => w.message),
      };
    };
    const I_P =
      "INTERFACE I_A PROPERTY P : INT GET END_GET SET END_SET END_PROPERTY END_INTERFACE\n";
    const BODY = "GET P := v; END_GET SET v := P; END_SET END_PROPERTY";
    const CLOSED =
      "GET INTERNAL P := v; END_GET SET INTERNAL v := P; END_SET END_PROPERTY";

    it.each(["PRIVATE", "PROTECTED"])(
      "do not hide a %s one of the next INTERFACE",
      (access) => {
        const r =
          built(`INTERFACE I_A PROPERTY P : INT GET END_GET END_PROPERTY END_INTERFACE
INTERFACE I_B PROPERTY P : INT SET END_SET END_PROPERTY END_INTERFACE
FUNCTION_BLOCK FB_A IMPLEMENTS I_A, I_B VAR v : INT; END_VAR
PROPERTY P : INT GET INTERNAL P := v; END_GET SET ${access} v := P; END_SET END_PROPERTY
END_FUNCTION_BLOCK`);
        expect(r.errors).toEqual([
          `FUNCTION_BLOCK 'FB_A' implements 'I_B' but its SET of property 'P' is ${access}, an interface's is PUBLIC`,
        ]);
      },
    );

    it.each([
      `PROPERTY INTERNAL P : INT ${BODY}`,
      `PROPERTY P : INT ${CLOSED}`,
    ])("of an ABSTRACT block let a program extend it: %s", (property) => {
      const la =
        built(`${I_P}FUNCTION_BLOCK ABSTRACT FB_A IMPLEMENTS I_A VAR v : INT; END_VAR
${property}
END_FUNCTION_BLOCK
FUNCTION F_USE : INT VAR_INPUT i : I_A; END_VAR i.P := i.P + 7; F_USE := i.P; END_FUNCTION`);
      expect(la.errors).toEqual([]);
      const source =
        "FUNCTION_BLOCK FB_D EXTENDS FB_A END_FUNCTION_BLOCK PROGRAM MAIN VAR f : FB_D; n : INT; END_VAR n := F_USE(f); END_PROGRAM";
      expect(errors(source, [la.archive])).toEqual([]);
      if (hasGpp) expect(run(source, ["N"], [la.archive])).toBe("7");
    });

    it.each([
      `PROPERTY INTERNAL P : INT ${BODY}`,
      `PROPERTY P : INT ${CLOSED}`,
    ])("may be inherited in one library, as in TwinCAT: %s", (property) => {
      const r = built(`${I_P}FUNCTION_BLOCK FB_B VAR v : INT; END_VAR
${property}
END_FUNCTION_BLOCK
FUNCTION_BLOCK FB_D EXTENDS FB_B IMPLEMENTS I_A END_FUNCTION_BLOCK`);
      expect(r.errors).toEqual([]);
      expect(r.warnings).toEqual([]);
      expect(
        errors(
          "FUNCTION_BLOCK FB_E EXTENDS FB_B IMPLEMENTS I_A END_FUNCTION_BLOCK PROGRAM MAIN VAR f : FB_E; END_VAR f(); END_PROGRAM",
          [r.archive],
        ),
      ).toHaveLength(1);
    });

    it("are refused where a base of the INTERFACE declares a PUBLIC one", () => {
      expect(
        errors(`${I_P}INTERFACE I_B EXTENDS I_A PROPERTY INTERNAL P : INT GET END_GET SET END_SET END_PROPERTY END_INTERFACE
FUNCTION_BLOCK FB_A IMPLEMENTS I_B VAR v : INT; END_VAR PROPERTY INTERNAL P : INT ${BODY} END_FUNCTION_BLOCK
PROGRAM MAIN VAR f : FB_A; END_VAR f(); END_PROGRAM`),
      ).toEqual([
        "FUNCTION_BLOCK 'FB_A' implements 'I_B' but its property 'P' is INTERNAL, an interface's is PUBLIC",
      ]);
    });

    it.each(["PRIVATE", "PROTECTED"])(
      "leave a %s one below an ABSTRACT library base refused",
      (access) => {
        const la =
          built(`${I_P}FUNCTION_BLOCK ABSTRACT FB_T IMPLEMENTS I_A VAR v : INT; END_VAR
PROPERTY ABSTRACT P : INT GET END_GET SET END_SET END_PROPERTY END_FUNCTION_BLOCK
FUNCTION_BLOCK ABSTRACT FB_B EXTENDS FB_T PROPERTY ${access} P : INT ${BODY} END_FUNCTION_BLOCK`);
        expect(
          errors(
            "FUNCTION_BLOCK FB_D EXTENDS FB_B END_FUNCTION_BLOCK PROGRAM MAIN VAR f : FB_D; END_VAR f(); END_PROGRAM",
            [la.archive],
          ),
        ).toEqual([
          `FUNCTION_BLOCK 'FB_D' implements 'I_A' but its property 'P' is ${access}, an interface's is PUBLIC`,
        ]);
      },
    );

    it("do not hide the PRIVATE accessor beside an INTERNAL one", () => {
      const la = built(`FUNCTION_BLOCK FB_T VAR v : INT; END_VAR
PROPERTY P : INT GET PRIVATE P := v; END_GET SET INTERNAL v := P; END_SET END_PROPERTY END_FUNCTION_BLOCK`);
      const lb = compileStlib(
        [
          {
            source:
              "FUNCTION_BLOCK FB_B EXTENDS FB_T PROPERTY P : INT GET P := 1; END_GET SET END_SET END_PROPERTY END_FUNCTION_BLOCK",
            fileName: "lb.st",
          },
        ],
        {
          name: "lb",
          version: "1.0.0",
          namespace: "lb",
          dependencies: [la.archive],
          ...TWINCAT_PROFILE,
        },
      );
      expect(lb.errors.map((e) => e.message)).toEqual([
        "GET of property 'P' of FUNCTION_BLOCK 'FB_B' cannot override the one of 'FB_T', which is PRIVATE to it",
      ]);
    });

    it("do not hide a PRIVATE one between in a library", () => {
      const la = built(`FUNCTION_BLOCK FB_T
PROPERTY P : INT GET INTERNAL P := 1; END_GET END_PROPERTY END_FUNCTION_BLOCK`);
      const lb = compileStlib(
        [
          {
            source: `FUNCTION_BLOCK FB_M EXTENDS FB_T PROPERTY P : INT GET PRIVATE P := 1; END_GET END_PROPERTY END_FUNCTION_BLOCK
FUNCTION_BLOCK FB_B EXTENDS FB_M PROPERTY P : INT GET P := 1; END_GET END_PROPERTY END_FUNCTION_BLOCK`,
            fileName: "lb.st",
          },
        ],
        {
          name: "lb",
          version: "1.0.0",
          namespace: "lb",
          dependencies: [la.archive],
          ...TWINCAT_PROFILE,
        },
      );
      expect(lb.errors.map((e) => e.message)).toEqual([
        "GET of property 'P' of FUNCTION_BLOCK 'FB_B' cannot override the one of 'FB_M', which is PRIVATE to it",
      ]);
    });

    it("are told once below a PRIVATE one between", () => {
      const la = built(`FUNCTION_BLOCK FB_T VAR v : INT; END_VAR
PROPERTY P : INT SET INTERNAL v := P; END_SET END_PROPERTY END_FUNCTION_BLOCK`);
      const r = compile(
        `FUNCTION_BLOCK FB_M EXTENDS FB_T PROPERTY PRIVATE P : INT SET END_SET END_PROPERTY END_FUNCTION_BLOCK
FUNCTION_BLOCK FB_B EXTENDS FB_M PROPERTY P : INT SET PROTECTED END_SET END_PROPERTY END_FUNCTION_BLOCK
PROGRAM MAIN VAR f : FB_B; END_VAR f(); END_PROGRAM`,
        { ...TWINCAT_PROFILE, libraries: [la.archive] },
      );
      expect(r.errors.filter((e) => e.message.includes("'FB_B'"))).toHaveLength(
        1,
      );
    });

    it("of a derived block are a warning in a library", () => {
      const r =
        built(`${I_P}FUNCTION_BLOCK FB_T IMPLEMENTS I_A VAR v : INT; END_VAR
PROPERTY P : INT ${BODY} END_FUNCTION_BLOCK
FUNCTION_BLOCK FB_B EXTENDS FB_T PROPERTY INTERNAL P : INT ${BODY} END_FUNCTION_BLOCK`);
      expect(r.errors).toEqual([]);
      expect(r.warnings).toEqual([
        "Property 'P' of FUNCTION_BLOCK 'FB_B' is INTERNAL, the one of 'FB_T' it overrides is PUBLIC: give both the same access specifier",
      ]);
    });

    it("do not hide a PRIVATE one", () => {
      const r = compileStlib(
        [
          {
            source: `INTERFACE I_A
PROPERTY P : INT GET END_GET SET END_SET END_PROPERTY
END_INTERFACE
FUNCTION_BLOCK FB_A IMPLEMENTS I_A
PROPERTY P : INT GET INTERNAL P := 1; END_GET SET PRIVATE END_SET END_PROPERTY
END_FUNCTION_BLOCK`,
            fileName: "la.st",
          },
        ],
        {
          name: "la",
          version: "1.0.0",
          namespace: "la",
          dependencies: [],
          ...TWINCAT_PROFILE,
        },
      );
      expect(r.errors.map((e) => e.message)).toEqual([
        "FUNCTION_BLOCK 'FB_A' implements 'I_A' but its SET of property 'P' is PRIVATE, an interface's is PUBLIC",
      ]);
    });
  });

  it.each(["PUBLIC", "INTERNAL"])(
    "%s of a METHOD needs the feature",
    (access) => {
      const source = one(
        `METHOD ${access} M : INT END_METHOD`,
        METHOD.replace("METHOD", "METHOD PUBLIC"),
      );
      const message = `Access specifier ${access} of a METHOD in an INTERFACE needs the feature interface_access_specifiers (profiles: twincat3)`;
      expect(errors(source)).toEqual([]);
      expect(errors(source, [], { dialect: "iec-3" })).toEqual([
        message.replace(" (profiles: twincat3)", ""),
      ]);
      expect(
        errors(source, [], {
          ...TWINCAT_PROFILE,
          features: ["-interface_access_specifiers"],
        }),
      ).toEqual([message]);
    },
  );
});
