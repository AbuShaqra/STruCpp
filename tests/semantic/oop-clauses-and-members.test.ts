// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * SUPER without a base, members declared twice, the signature of an OVERRIDE,
 * the METHODs an ABSTRACT block owes an INTERFACE, and what EXTENDS and
 * IMPLEMENTS may name, a TYPE alias included.
 */
import { describe, expect, it } from "vitest";
import * as fs from "fs";
import { compile, compileStlib } from "../../src/index.js";
import { loadStlibArchive } from "../../src/library/library-loader.js";
import type { StlibArchive } from "../../src/library/library-manifest.js";

const TWINCAT = (
  JSON.parse(
    fs.readFileSync(
      new URL("../../dialects/twincat3.json", import.meta.url),
      "utf8",
    ),
  ) as { features: string[] }
).features.map((f) => `+${f.replace(/^\+/, "")}`);

type Options = NonNullable<Parameters<typeof compile>[1]>;
const IN_TWINCAT: Options = { features: TWINCAT };
const SETS: Array<[string, Options]> = [
  ["default", {}],
  ["TwinCAT", IN_TWINCAT],
  ["iec-3", { dialect: "iec-3" }],
];

const errorsOf = (source: string, options: Options = {}): string[] =>
  compile(source, { headerFileName: "g.hpp", ...options }).errors.map(
    (e) => e.message,
  );

const buildLibrary = (source: string): ReturnType<typeof compileStlib> =>
  compileStlib([{ fileName: "lib.st", source }], {
    name: "OOPLIB",
    version: "1.0.0",
    namespace: "OOPLIB",
  });
const libraryErrors = (source: string): string[] =>
  buildLibrary(source).errors.map((e) => e.message);
const libraryOf = (source: string): StlibArchive => {
  const built = buildLibrary(source);
  expect(built.errors).toEqual([]);
  return loadStlibArchive(
    JSON.parse(JSON.stringify(built.archive)) as StlibArchive,
  );
};

const program = (variables: string, body = ""): string => `PROGRAM Main
VAR ${variables} r : INT; END_VAR
${body === "" ? "r := 1;" : body}
END_PROGRAM
`;

describe("SUPER in a block without a base", () => {
  const block = (members: string): string =>
    `FUNCTION_BLOCK FA
VAR v : INT := 9; END_VAR
${members}
END_FUNCTION_BLOCK
`;
  const USES: Array<[string, string]> = [
    ["a METHOD call", "METHOD PUBLIC G : INT\nG := SUPER.G();\nEND_METHOD"],
    ["a value", "METHOD PUBLIC G : INT\nG := SUPER.v;\nEND_METHOD"],
    ["a target", "METHOD PUBLIC G : INT\nSUPER.v := 1;\nEND_METHOD"],
    ["the body", "v := SUPER.G();"],
  ];
  const message = "SUPER has no base here: FUNCTION_BLOCK 'FA' extends nothing";
  for (const [set, options] of SETS) {
    it.each(USES)(`${set}: refuses it in %s`, (_, members) => {
      expect(errorsOf(block(members) + program("x : FA;"), options)).toEqual([
        message,
      ]);
    });
  }

  it("refuses it in a PROPERTY, an ACTION, a call of the body and a library", () => {
    for (const members of [
      "PROPERTY P : INT\nGET\nP := SUPER^.P;\nEND_GET\nEND_PROPERTY",
      "v := 1;\nACTION AC\nv := SUPER.G();\nEND_ACTION",
      "SUPER^();",
    ]) {
      expect(errorsOf(block(members) + program("x : FA;"), IN_TWINCAT)).toEqual(
        [message],
      );
    }
    expect(libraryErrors(block(USES[0]![1]))).toEqual([message]);
  });

  it("accepts it in a derived block", () => {
    expect(
      errorsOf(
        `${block("METHOD PUBLIC G : INT\nG := v;\nEND_METHOD")}FUNCTION_BLOCK FB EXTENDS FA
METHOD PUBLIC OVERRIDE G : INT
G := SUPER.G() + SUPER.v;
END_METHOD
END_FUNCTION_BLOCK
${program("x : FB;", "r := x.G();")}`,
      ),
    ).toEqual([]);
  });
});

describe("a member declared twice", () => {
  const METHODS = `METHOD PUBLIC P : INT
P := 1;
END_METHOD
METHOD PUBLIC p : INT
p := 2;
END_METHOD
`;
  const PROTOTYPES = `INTERFACE I
METHOD M : INT
END_METHOD
METHOD M : INT
END_METHOD
END_INTERFACE
`;
  for (const [set, options] of SETS) {
    it(`${set}: refuses a second METHOD in a block and an INTERFACE`, () => {
      const errors = errorsOf(
        `FUNCTION_BLOCK FA\n${METHODS}END_FUNCTION_BLOCK\n${PROTOTYPES}${program("x : FA; i : I;")}`,
        options,
      );
      expect(errors).toHaveLength(2);
      expect(errors).toContain("METHOD 'M' is defined twice in INTERFACE 'I'");
      expect(
        errors.some((e) =>
          /^METHOD '[Pp]' is defined twice in FUNCTION_BLOCK 'FA'$/.test(e),
        ),
      ).toBe(true);
    });
  }

  it("refuses a second PROPERTY, a PROGRAM's second METHOD and a library's", () => {
    const get = (body: string): string =>
      `PROPERTY P : INT\nGET\n${body}\nEND_GET\nEND_PROPERTY\n`;
    expect(
      errorsOf(
        `FUNCTION_BLOCK FA\n${get("P := 1;").repeat(2)}END_FUNCTION_BLOCK\n${program("x : FA;")}`,
        IN_TWINCAT,
      ),
    ).toEqual(["PROPERTY 'P' is defined twice in FUNCTION_BLOCK 'FA'"]);
    expect(
      errorsOf(
        `INTERFACE I\n${get("").repeat(2)}END_INTERFACE\n${program("i : I;")}`,
        IN_TWINCAT,
      ),
    ).toEqual(["PROPERTY 'P' is defined twice in INTERFACE 'I'"]);
    expect(
      errorsOf(
        `PROGRAM Main\nVAR r : INT; END_VAR\n${METHODS.replace(/p(?= :)/g, "P")}r := P();\nEND_PROGRAM\n`,
        IN_TWINCAT,
      ),
    ).toEqual(["METHOD 'P' is defined twice in PROGRAM 'Main'"]);
    expect(libraryErrors(PROTOTYPES)).toEqual([
      "METHOD 'M' is defined twice in INTERFACE 'I'",
    ]);
  });
});

describe("the signature of an OVERRIDE", () => {
  const base = (sections: string, result = ""): string => `FUNCTION_BLOCK FA
METHOD PUBLIC M${result}
${sections}
END_METHOD
END_FUNCTION_BLOCK
`;
  const derived = (
    sections: string,
    result = "",
  ): string => `FUNCTION_BLOCK FB EXTENDS FA
METHOD PUBLIC OVERRIDE M${result}
${sections}
END_METHOD
END_FUNCTION_BLOCK
${program("x : FB;")}`;
  const DIFFERENT: Array<[string, string, string, string, string]> = [
    [
      "an output's type",
      "VAR_OUTPUT o : INT; END_VAR",
      "VAR_OUTPUT o : DINT; END_VAR",
      "VAR_OUTPUT INT",
      "VAR_OUTPUT DINT",
    ],
    [
      "an in/out's type",
      "VAR_IN_OUT o : INT; END_VAR",
      "VAR_IN_OUT o : DINT; END_VAR",
      "VAR_IN_OUT INT",
      "VAR_IN_OUT DINT",
    ],
    [
      "one output more",
      "VAR_OUTPUT o : INT; END_VAR",
      "VAR_OUTPUT o, p : INT; END_VAR",
      "VAR_OUTPUT INT",
      "VAR_OUTPUT INT, VAR_OUTPUT INT",
    ],
    [
      "an output made an in/out",
      "VAR_OUTPUT o : INT; END_VAR",
      "VAR_IN_OUT o : INT; END_VAR",
      "VAR_OUTPUT INT",
      "VAR_IN_OUT INT",
    ],
    [
      "the order",
      "VAR_INPUT a : INT; END_VAR VAR_IN_OUT o : INT; END_VAR",
      "VAR_IN_OUT o : INT; END_VAR VAR_INPUT a : INT; END_VAR",
      "INT, VAR_IN_OUT INT",
      "VAR_IN_OUT INT, INT",
    ],
  ];
  for (const [set, options] of SETS) {
    it.each(DIFFERENT)(
      `${set}: refuses another one: %s`,
      (_, from, to, want, got) => {
        const errors = [
          `Method 'M' in 'FB' has different signature than parent method in 'FA'. Expected: (${want}) : void, got: (${got}) : void.`,
        ];
        expect(errorsOf(base(from) + derived(to), options)).toEqual(errors);
        expect(
          errorsOf(derived(to), {
            ...options,
            libraries: [libraryOf(base(from))],
          }),
        ).toEqual(errors);
      },
    );
  }

  it("refuses another name and another result type", () => {
    expect(
      errorsOf(
        base("VAR_INPUT a : INT; END_VAR") +
          derived("VAR_INPUT b : INT; END_VAR"),
      ),
    ).toEqual([
      "Parameter 1 'b' of method 'M' in 'FB' is named 'a' in the method of 'FA' it overrides",
    ]);
    expect(
      errorsOf(base("M := 1;", " : INT") + derived("M := 1;", " : DINT")),
    ).toEqual([
      "Method 'M' in 'FB' has different signature than parent method in 'FA'. Expected: (void) : INT, got: (void) : DINT.",
    ]);
  });

  it("accepts the same one", () => {
    const same =
      "VAR_INPUT a : INT; END_VAR VAR_OUTPUT o : INT; END_VAR VAR_IN_OUT io : DINT; END_VAR";
    expect(errorsOf(base(same) + derived(same))).toEqual([]);
  });
});

const ITF = `INTERFACE I
METHOD M : INT
END_METHOD
END_INTERFACE
`;

describe("the INTERFACE METHODs of an ABSTRACT block", () => {
  const abstract = (members: string): string =>
    `${ITF}FUNCTION_BLOCK ABSTRACT FA IMPLEMENTS I\n${members}END_FUNCTION_BLOCK\n`;
  const message =
    "FUNCTION_BLOCK 'FA' implements 'I' but does not provide method 'M'; declare it ABSTRACT or give it a body";
  for (const [set, options] of SETS) {
    it(`${set}: refuses the block that leaves one open`, () => {
      expect(
        errorsOf(
          `${abstract("")}FUNCTION_BLOCK FB EXTENDS FA\nEND_FUNCTION_BLOCK\n${program("x : FB;")}`,
          options,
        ),
      ).toEqual([message]);
    });
  }

  it("refuses it in a library", () => {
    expect(libraryErrors(abstract(""))).toEqual([message]);
  });

  it("names a PROPERTY it leaves open, which only a library's block may leave to a derived one", () => {
    const block = (clause: string): string => `INTERFACE K
PROPERTY P : INT
GET END_GET
END_PROPERTY
END_INTERFACE
FUNCTION_BLOCK ABSTRACT FA${clause}
END_FUNCTION_BLOCK
FUNCTION_BLOCK ABSTRACT FM EXTENDS FA
END_FUNCTION_BLOCK
`;
    const derived = (member: string): string =>
      `FUNCTION_BLOCK FB EXTENDS FM\n${member}END_FUNCTION_BLOCK\n${program("x : FB; k : K;", "k := x; r := k.P;")}`;
    const missing = [
      "FUNCTION_BLOCK 'FB' implements 'K' but does not provide property 'P'.",
    ];
    const given =
      "PROPERTY PUBLIC P : INT\nGET\nP := 1;\nEND_GET\nEND_PROPERTY\n";
    for (const member of ["", given]) {
      expect(
        errorsOf(block(" IMPLEMENTS K") + derived(member), IN_TWINCAT),
      ).toEqual([
        "FUNCTION_BLOCK 'FA' implements 'K' but does not provide property 'P'; declare it ABSTRACT or give it a body",
      ]);
    }
    // An archive built before this was refused
    const built = compileStlib([{ fileName: "lib.st", source: block("") }], {
      name: "OOPLIB",
      version: "1.0.0",
      namespace: "OOPLIB",
      features: TWINCAT,
    });
    expect(built.errors).toEqual([]);
    const archive = JSON.parse(JSON.stringify(built.archive)) as StlibArchive;
    for (const fb of archive.manifest.functionBlocks) {
      if (fb.name.toUpperCase() === "FA") fb.implements = ["K"];
    }
    const libraries = [loadStlibArchive(archive)];
    expect(errorsOf(derived(""), { ...IN_TWINCAT, libraries })).toEqual(
      missing,
    );
    expect(errorsOf(derived(given), { ...IN_TWINCAT, libraries })).toEqual([]);
  });

  it("takes an ABSTRACT METHOD and asks the derived block for it", () => {
    const declared = abstract("METHOD PUBLIC ABSTRACT M : INT\nEND_METHOD\n");
    expect(
      errorsOf(
        `${declared}FUNCTION_BLOCK FB EXTENDS FA
METHOD PUBLIC OVERRIDE M : INT
M := 4;
END_METHOD
END_FUNCTION_BLOCK
${program("x : FB; i : I;", "i := x; r := i.M();")}`,
      ),
    ).toEqual([]);
    expect(
      errorsOf(
        `${declared}FUNCTION_BLOCK FB EXTENDS FA\nEND_FUNCTION_BLOCK\n${program("x : FB;")}`,
      ),
    ).toEqual([
      "FUNCTION_BLOCK 'FB' does not provide the ABSTRACT method 'M' of 'FA'; declare 'FB' ABSTRACT or give it one",
    ]);
  });
});

describe("what EXTENDS and IMPLEMENTS name", () => {
  const OTHERS = `INTERFACE I
END_INTERFACE
TYPE S : STRUCT a : INT; END_STRUCT END_TYPE
TYPE E : (e1, e2); END_TYPE
TYPE TS : S; END_TYPE
TYPE RB : REF_TO FB; END_TYPE
FUNCTION_BLOCK FB
END_FUNCTION_BLOCK
`;
  const BASES: Array<[string, string]> = [
    ["I", "an INTERFACE"],
    ["S", "a STRUCT"],
    ["TS", "a TYPE"],
    ["E", "a TYPE"],
    ["RB", "a TYPE"],
    ["INT", "an elementary type"],
    ["Main", "a PROGRAM"],
  ];
  for (const [set, options] of SETS) {
    // No PROGRAM can use the block that extends it: a warning in TwinCAT's set
    const bases = BASES.filter(([n]) => n !== "Main" || set !== "TwinCAT");
    it.each(bases)(`${set}: refuses %s as a block's base`, (name, what) => {
      expect(
        errorsOf(
          `${OTHERS}FUNCTION_BLOCK FA EXTENDS ${name}\nEND_FUNCTION_BLOCK\n${program(name === "Main" ? "" : "x : FA;")}`,
          options,
        ).filter((e) => !e.includes("REF_TO")),
      ).toContain(
        `FUNCTION_BLOCK 'FA' cannot extend '${name}', ${what}: the base must be a FUNCTION_BLOCK`,
      );
    });

    it(`${set}: refuses anything but an INTERFACE as an INTERFACE's base or implemented`, () => {
      for (const [name, what] of [
        ["FB", "a FUNCTION_BLOCK"],
        ["S", "a STRUCT"],
        ["E", "a TYPE"],
      ]) {
        expect(
          errorsOf(
            `${OTHERS}INTERFACE J EXTENDS ${name}\nEND_INTERFACE\nFUNCTION_BLOCK FA IMPLEMENTS ${name}\nEND_FUNCTION_BLOCK\n${program("x : FA; j1 : J;")}`,
            options,
          ).sort(),
        ).toEqual([
          `FUNCTION_BLOCK 'FA' cannot implement '${name}', ${what}: only an INTERFACE is implemented`,
          `INTERFACE 'J' cannot extend '${name}', ${what}: the base must be an INTERFACE`,
        ]);
      }
    });
  }

  it("refuses a library's INTERFACE, STRUCT and block in the wrong clause", () => {
    const libraries = [libraryOf(OTHERS)];
    for (const [clause, message] of [
      [
        "EXTENDS I",
        "extend 'I', an INTERFACE: the base must be a FUNCTION_BLOCK",
      ],
      ["EXTENDS S", "extend 'S', a STRUCT: the base must be a FUNCTION_BLOCK"],
      [
        "IMPLEMENTS FB",
        "implement 'FB', a FUNCTION_BLOCK: only an INTERFACE is implemented",
      ],
    ]) {
      expect(
        errorsOf(
          `FUNCTION_BLOCK FA ${clause}\nEND_FUNCTION_BLOCK\n${program("x : FA;")}`,
          { libraries },
        ),
      ).toEqual([`FUNCTION_BLOCK 'FA' cannot ${message}`]);
    }
  });
});

describe("an alias in EXTENDS and IMPLEMENTS", () => {
  const block = (head: string, member: string): string =>
    `FUNCTION_BLOCK ${head}\n${member}\nEND_METHOD\nEND_FUNCTION_BLOCK\n`;
  const M = "METHOD PUBLIC M : INT\nM := 1;";
  const ALIAS = "TYPE TA : FA; TB : TA; TI : I; END_TYPE\n";
  const CASES: Array<[string, string, string]> = [
    [
      "an ABSTRACT METHOD",
      `${block("ABSTRACT FA", "METHOD PUBLIC ABSTRACT M : INT")}FUNCTION_BLOCK FB EXTENDS TA\nEND_FUNCTION_BLOCK\n`,
      "FUNCTION_BLOCK 'FB' does not provide the ABSTRACT method 'M' of 'FA'; declare 'FB' ABSTRACT or give it one",
    ],
    [
      "a FINAL block",
      `${block("FINAL FA", M)}FUNCTION_BLOCK FB EXTENDS TA\nEND_FUNCTION_BLOCK\n`,
      "Cannot extend FINAL FUNCTION_BLOCK 'FA'.",
    ],
    [
      "a FINAL METHOD",
      block("FA", M.replace("PUBLIC", "PUBLIC FINAL")) +
        block("FB EXTENDS TB", M),
      "Cannot override FINAL method 'M' from 'FA'.",
    ],
    [
      "a PRIVATE METHOD",
      block("FA", M.replace("PUBLIC", "PRIVATE")) +
        block("FB EXTENDS TA", "METHOD PUBLIC G : INT\nG := SUPER.M();"),
      "Cannot call PRIVATE method 'M' of 'FA' from outside 'FA'.",
    ],
    [
      "an INTERFACE's METHOD",
      `${block("FA", M)}FUNCTION_BLOCK FB IMPLEMENTS TI\nEND_FUNCTION_BLOCK\n`,
      "FUNCTION_BLOCK 'FB' implements 'I' but does not provide method 'M'.",
    ],
    [
      "a circle",
      `${block("FA EXTENDS TB", M)}FUNCTION_BLOCK FB EXTENDS FA\nEND_FUNCTION_BLOCK\n`,
      "Circular EXTENDS in FUNCTION_BLOCK 'FA': FA EXTENDS FA",
    ],
  ];
  for (const [set, options] of SETS) {
    it.each(CASES)(`${set}: is followed to %s`, (_, blocks, message) => {
      expect(
        errorsOf(ITF + ALIAS + blocks + program("x : FB;"), options),
      ).toEqual([message]);
    });
  }
});
