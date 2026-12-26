// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * Rules for the members of a FUNCTION_BLOCK and an INTERFACE: what a block
 * may declare, redeclare and call of its base, in every set and under iec-3.
 */
import { describe, expect, it } from "vitest";
import * as fs from "fs";
import * as path from "path";
import { nodeDialectIO } from "../../src/node/dialect-io.js";
import { compile, compileStlib } from "../../src/index.js";
import type { DialectProfile } from "../../src/dialect.js";
import { analyzeTestFile } from "../../src/semantic/analyzer.js";
import { parseTestFile } from "../../src/testing/test-parser.js";
import { loadStlibArchive } from "../../src/library/library-loader.js";
import { discoverStlibs } from "../../src/node/library-loader.js";
import type { StlibArchive } from "../../src/library/library-manifest.js";

const TWINCAT = JSON.parse(
  fs.readFileSync(
    new URL("../../dialects/twincat3.json", import.meta.url),
    "utf-8",
  ),
) as DialectProfile;

const TIMERS = discoverStlibs(path.resolve(__dirname, "../../libs"));

type Options = NonNullable<Parameters<typeof compile>[1]>;
const IEC: Options = { dialect: "iec-3" };
const TC: Options = { dialectIO: nodeDialectIO, dialect: TWINCAT };
const ALL: Array<[string, Options]> = [
  ["default", {}],
  ["TwinCAT", TC],
  ["iec-3", IEC],
];
const VENDOR = ALL.slice(0, 2);

const errorsOf = (source: string, options: Options = {}): string[] =>
  compile(source, options).errors.map((e) => e.message);
const warningsOf = (source: string, options: Options = {}): string[] => {
  const result = compile(source, options);
  expect(result.errors).toEqual([]);
  return result.warnings.map((w) => w.message);
};
const main = (vars: string, body = ""): string =>
  `PROGRAM Main\nVAR ${vars} END_VAR\n${body}\nEND_PROGRAM\n`;

/** A library of `source`, as a program loads it. */
const library = (source: string): StlibArchive => {
  const lib = compileStlib([{ source, fileName: "lib.st" }], {
    name: "ooprules",
    version: "1.0.0",
    namespace: "ooprules",
  });
  expect(lib.errors).toEqual([]);
  return loadStlibArchive(
    JSON.parse(JSON.stringify(lib.archive)) as StlibArchive,
  );
};

describe.each(ALL)("SUPER() (%s)", (_name, options) => {
  const derived = (body: string, members = ""): string =>
    `FUNCTION_BLOCK FA
VAR_OUTPUT o : INT; END_VAR
o := o + 5;
END_FUNCTION_BLOCK
FUNCTION_BLOCK FB EXTENDS FA
VAR_INPUT a : BOOL; END_VAR
VAR i : INT; END_VAR
${members}
${body}
END_FUNCTION_BLOCK
${main("x : FB;", "x();")}`;

  it.each([
    "SUPER();",
    "IF a THEN SUPER(); END_IF;",
    "IF a THEN SUPER(); ELSIF i = 1 THEN SUPER(); ELSE SUPER(); END_IF;",
    "CASE i OF 1: SUPER(); 2: SUPER(); ELSE SUPER(); END_CASE;",
    "IF a THEN SUPER(); RETURN; END_IF; SUPER();",
  ])("is accepted where it runs once: %s", (body) => {
    expect(errorsOf(derived(body), options)).toEqual([]);
  });

  it.each([
    "SUPER(); SUPER();",
    "IF a THEN SUPER(); END_IF; SUPER();",
    "CASE i OF 1: SUPER(); END_CASE; IF a THEN SUPER(); END_IF;",
  ])("is refused where it runs twice: %s", (body) => {
    expect(errorsOf(derived(body), options)).toEqual([
      "SUPER() is called twice in the body of FUNCTION_BLOCK 'FB'; the base's body runs once in a call",
    ]);
  });

  it.each([
    "FOR i := 1 TO 3 DO SUPER(); END_FOR;",
    "WHILE a DO SUPER(); END_WHILE;",
    "REPEAT IF a THEN SUPER(); END_IF; UNTIL a END_REPEAT;",
  ])("is refused in a loop: %s", (body) => {
    expect(errorsOf(derived(body), options)).toEqual([
      "SUPER() is not allowed in a loop: the base's body runs once in a call of FUNCTION_BLOCK 'FB'",
    ]);
  });

  it("is refused in a METHOD", () => {
    expect(
      errorsOf(derived("", "METHOD PUBLIC M\nSUPER();\nEND_METHOD"), options),
    ).toEqual([
      "SUPER() is allowed in the body of FUNCTION_BLOCK 'FB' only, not in its METHOD 'M'",
    ]);
  });
});

describe.each(VENDOR)("SUPER() in vendor members (%s)", (_name, options) => {
  const derived = (members: string): string =>
    `FUNCTION_BLOCK FA
END_FUNCTION_BLOCK
FUNCTION_BLOCK FB EXTENDS FA
${members}
END_FUNCTION_BLOCK
${main("x : FB;")}`;

  it("is refused in an ACTION and a PROPERTY", () => {
    expect(
      errorsOf(derived("ACTION Act:\nSUPER();\nEND_ACTION"), options),
    ).toEqual([
      "SUPER() is allowed in the body of FUNCTION_BLOCK 'FB' only, not in its ACTION 'Act'",
    ]);
    expect(
      errorsOf(
        derived(
          "PROPERTY P : INT\nGET\nVAR k : INT; END_VAR\nSUPER();\nP := 1;\nEND_GET\nEND_PROPERTY",
        ),
        options,
      ),
    ).toEqual([
      "SUPER() is allowed in the body of FUNCTION_BLOCK 'FB' only, not in its PROPERTY 'P'",
    ]);
  });

  it("leaves SUPER^() as it is", () => {
    expect(
      errorsOf(derived("METHOD M\nSUPER^();\nEND_METHOD"), options),
    ).toEqual([]);
  });
});

describe("wording", () => {
  it("names a structure initializer given as an FB_init argument", () => {
    const source = (args: string): string => `
TYPE ST : STRUCT a : INT; b : INT; END_STRUCT END_TYPE
FUNCTION_BLOCK FA
VAR s : ST; END_VAR
METHOD PUBLIC FB_init : BOOL
VAR_INPUT bInitRetains : BOOL; bInCopyCode : BOOL; t : ST; END_VAR
s := t;
END_METHOD
END_FUNCTION_BLOCK
${main(`k : ST := (a := 1); x1 : FA(${args});`)}`;
    expect(errorsOf(source("t := (a := 3, b := 4)"), TC)).toEqual([
      "FB_init argument 't' cannot be a structure initializer '(NAME := value, ...)': pass a variable or constant of the STRUCT that has the values.",
    ]);
    expect(errorsOf(source("(a := 3, b := 4)"), TC)[0]).toMatch(
      /^(An FB_init argument|FB_init argument 't') cannot be a structure/,
    );
    expect(errorsOf(source("t := k"), TC)).toEqual([]);
  });

  const PROP = `
TYPE ST : STRUCT a : INT; END_STRUCT END_TYPE
FUNCTION_BLOCK FA
VAR v : INT := 7; w : ST; END_VAR
PROPERTY PUBLIC P : INT
GET
P := v;
END_GET
SET
v := P;
END_SET
END_PROPERTY
PROPERTY PUBLIC Q : ST
GET
Q := w;
END_GET
END_PROPERTY
METHOD PUBLIC M : INT
M := F(P);
END_METHOD
END_FUNCTION_BLOCK
FUNCTION F : INT
VAR_IN_OUT i : INT; END_VAR
i := i + 1;
END_FUNCTION
FUNCTION_BLOCK FC
VAR_IN_OUT i : INT; END_VAR
END_FUNCTION_BLOCK
`;
  const value =
    "VAR_IN_OUT 'i' must be bound to a variable, not the value of PROPERTY 'P': its getter returns a copy";
  it("names the VAR_IN_OUT a PROPERTY is given to", () => {
    expect(errorsOf(PROP + main("y : FA; r : INT;", "r := F(y.P);"))).toEqual([
      value,
      value,
    ]);
    expect(errorsOf(PROP + main("y : FA; c : FC;", "c(i := y.P);"))).toEqual([
      value,
      value,
    ]);
    expect(errorsOf(PROP + main("y : FA; r : INT;", "r := F(y.Q.a);"))).toEqual(
      [
        "VAR_IN_OUT 'i' must be bound to a variable, not a member of the value of PROPERTY 'Q': its getter returns a copy",
        value,
      ],
    );
  });

  it.each(ALL)("spells SUPER as written (%s)", (_name, options) => {
    const source = (call: string): string => `
FUNCTION_BLOCK ABSTRACT FA
METHOD PUBLIC ABSTRACT M : INT
END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK FB EXTENDS FA
METHOD PUBLIC OVERRIDE M : INT
M := ${call};
END_METHOD
END_FUNCTION_BLOCK
${main("y : FB;")}`;
    expect(errorsOf(source("SUPER.M()"), options)).toEqual([
      "SUPER.M has nothing to run: 'M' is ABSTRACT in 'FA'",
    ]);
    if (options === IEC) return;
    expect(errorsOf(source("SUPER^.M()"), options)).toEqual([
      "SUPER^.M has nothing to run: 'M' is ABSTRACT in 'FA'",
    ]);
  });
});

describe.each(ALL)("a member an INTERFACE declares (%s)", (_name, options) => {
  const source = (access: string, itf = "I"): string => `
INTERFACE I
METHOD M : INT
END_METHOD
END_INTERFACE
INTERFACE J EXTENDS I
END_INTERFACE
FUNCTION_BLOCK FA IMPLEMENTS ${itf}
METHOD ${access} M : INT
M := 1;
END_METHOD
METHOD ${access} Other : INT
Other := 1;
END_METHOD
END_FUNCTION_BLOCK
${main("y : FA; q : I; r : INT;", "q := y; r := q.M();")}`;

  it.each(["PRIVATE", "PROTECTED"])("is not %s", (access) => {
    const message = `Method 'M' of FUNCTION_BLOCK 'FA' is ${access}, but INTERFACE 'I' declares it, whose members are PUBLIC`;
    expect(errorsOf(source(access), options)).toEqual([message]);
    expect(errorsOf(source(access, "J"), options)).toEqual([message]);
  });

  it("is PUBLIC", () => {
    expect(errorsOf(source("PUBLIC"), options)).toEqual([]);
  });
});

it("refuses a PRIVATE PROPERTY for an INTERFACE's", () => {
  const source = (access: string): string => `
INTERFACE I
PROPERTY P : INT
GET
END_GET
END_PROPERTY
END_INTERFACE
FUNCTION_BLOCK FA IMPLEMENTS I
PROPERTY ${access} P : INT
GET
P := 1;
END_GET
END_PROPERTY
END_FUNCTION_BLOCK
${main("y : FA;")}`;
  expect(errorsOf(source("PRIVATE"), TC)).toEqual([
    "FUNCTION_BLOCK 'FA' implements 'I' but its property 'P' is PRIVATE, an interface's is PUBLIC",
  ]);
  expect(errorsOf(source("PUBLIC"), TC)).toEqual([]);
});

describe.each(ALL)("an ABSTRACT METHOD (%s)", (_name, options) => {
  const source = (access: string, body: string): string => `
FUNCTION_BLOCK ABSTRACT FA
METHOD ${access} ABSTRACT M : INT
VAR_INPUT a : INT; END_VAR
${body}
END_METHOD
END_FUNCTION_BLOCK
${main("p : REF_TO FA;")}`;

  it("has no statements and is not PRIVATE", () => {
    expect(errorsOf(source("PUBLIC", ""), options)).toEqual([]);
    expect(errorsOf(source("PROTECTED", ""), options)).toEqual([]);
    expect(errorsOf(source("PUBLIC", "M := 3;"), options)).toEqual([
      "Method 'M' in 'FA' is ABSTRACT and has statements: a derived block gives it its body.",
    ]);
    expect(errorsOf(source("PRIVATE", ""), options)).toEqual([
      "Method 'M' in 'FA' cannot be both ABSTRACT and PRIVATE: no derived block could provide it.",
    ]);
  });
});

describe.each(VENDOR)("a PROPERTY of a block (%s)", (_name, options) => {
  const source = (head: string, accessors: string): string => `
FUNCTION_BLOCK ABSTRACT FA
PROPERTY ${head} : INT
${accessors}
END_PROPERTY
END_FUNCTION_BLOCK
${main("p : REF_TO FA;")}`;

  it("has no statements when ABSTRACT, and is not PRIVATE then", () => {
    expect(errorsOf(source("ABSTRACT P", "GET\nEND_GET"), options)).toEqual([]);
    expect(
      errorsOf(source("ABSTRACT P", "GET\nP := 1;\nEND_GET"), options),
    ).toEqual([
      "Property 'P' in 'FA' is ABSTRACT and has statements: a derived block gives it its body.",
    ]);
    expect(
      errorsOf(source("PRIVATE ABSTRACT P", "GET\nEND_GET"), options),
    ).toEqual([
      "Property 'P' in 'FA' cannot be both ABSTRACT and PRIVATE: no derived block could provide it.",
    ]);
  });

  it("has an accessor", () => {
    expect(errorsOf(source("P", ""), options)).toEqual([
      "Property 'P' in FUNCTION_BLOCK 'FA' declares no accessor: declare GET and/or SET",
    ]);
  });
});

describe.each(ALL)("an INTERFACE (%s)", (_name, options) => {
  const itf = (vars: string): string => `
INTERFACE I
METHOD M : INT
${vars}
END_METHOD
END_INTERFACE
${main("q : I;")}`;

  it.each(["VAR", "VAR_TEMP", "VAR_EXTERNAL"])(
    "has no %s in a prototype",
    (section) => {
      expect(errorsOf(itf(`${section} a : INT; END_VAR`), options)).toContain(
        `Method 'M' in INTERFACE 'I' has a ${section} section: a prototype declares VAR_INPUT, VAR_OUTPUT and VAR_IN_OUT only`,
      );
    },
  );

  it("has parameters in a prototype", () => {
    expect(
      errorsOf(
        itf(
          "VAR_INPUT a : INT; END_VAR VAR_OUTPUT b : INT; END_VAR VAR_IN_OUT c : INT; END_VAR",
        ),
        options,
      ),
    ).toEqual([]);
  });

  it("named twice in a list is a warning", () => {
    const source = (list: string): string => `
INTERFACE I
METHOD M : INT
END_METHOD
END_INTERFACE
INTERFACE K
END_INTERFACE
INTERFACE J EXTENDS ${list}
END_INTERFACE
FUNCTION_BLOCK FA IMPLEMENTS ${list}
METHOD PUBLIC M : INT
M := 1;
END_METHOD
END_FUNCTION_BLOCK
${main("y : FA;")}`;
    const twice = (what: string): RegExp => new RegExp(`${what}.* twice in`);
    const warnings = warningsOf(source("I, i"), options);
    expect(warnings.filter((w) => twice("INTERFACE 'J'").test(w))).toHaveLength(
      1,
    );
    expect(
      warnings.filter((w) => twice("FUNCTION_BLOCK 'FA'").test(w)),
    ).toHaveLength(1);
    expect(
      warningsOf(source("I, K"), options).filter((w) => /twice/.test(w)),
    ).toEqual([]);
  });
});

describe.each(VENDOR)("one name for two members (%s)", (_name, options) => {
  const MEMBER: Record<string, string> = {
    METHOD: "METHOD PUBLIC X : INT\nX := 3;\nEND_METHOD",
    PRIVATE_METHOD: "METHOD PRIVATE X : INT\nX := 3;\nEND_METHOD",
    PROPERTY: "PROPERTY X : INT\nGET\nX := 2;\nEND_GET\nEND_PROPERTY",
    PRIVATE_PROPERTY:
      "PROPERTY PRIVATE X : INT\nGET\nX := 2;\nEND_GET\nEND_PROPERTY",
    ACTION: "ACTION X:\n;\nEND_ACTION",
    VAR: "VAR X : INT; END_VAR",
  };
  const derived = (base: string, own: string): string =>
    `FUNCTION_BLOCK FA
${MEMBER[base]}
END_FUNCTION_BLOCK
FUNCTION_BLOCK FB EXTENDS FA
${MEMBER[own]}
END_FUNCTION_BLOCK
${main("y : FB;")}`;

  it("is refused in a block", () => {
    expect(
      errorsOf(
        `FUNCTION_BLOCK FA
${MEMBER.PROPERTY}
${MEMBER.METHOD}
END_FUNCTION_BLOCK
${main("y : FA;")}`,
        options,
      ),
    ).toEqual([
      "FUNCTION_BLOCK 'FA' has both METHOD 'X' and PROPERTY 'X'; rename one of them",
    ]);
  });

  // method_under_property makes it a warning
  it.each(["METHOD", "ACTION"])(
    "is refused or a warning for a base's PROPERTY and a %s",
    (own) => {
      const source = derived("PROPERTY", own);
      const what = `${own} 'X' of FUNCTION_BLOCK 'FB' has the name of PROPERTY 'X' it inherits from 'FA'`;
      if (options === TC) {
        expect(errorsOf(source, options)).toEqual([]);
        expect(warningsOf(source, options)).toContain(
          `${what}, which hides it, so it cannot be called; rename one of them`,
        );
      } else {
        expect(errorsOf(source, options)).toEqual([
          `${what}; rename one of them`,
        ]);
      }
    },
  );

  // property_over_method makes it a warning
  const hides = options === TC;
  const over = (name: string): string =>
    `PROPERTY '${name}' of FUNCTION_BLOCK 'FB' has the name of METHOD '${name}' it inherits from 'FA'${hides ? ", which it hides" : ""}; rename one of them`;

  it("is refused or a warning for a base's METHOD and a PROPERTY", () => {
    const source = derived("METHOD", "PROPERTY");
    expect(errorsOf(source, options)).toEqual(hides ? [] : [over("X")]);
    if (hides) expect(warningsOf(source, options)).toContain(over("X"));
  });

  it("is accepted for a base's PRIVATE member", () => {
    expect(errorsOf(derived("PRIVATE_PROPERTY", "METHOD"), options)).toEqual(
      [],
    );
    expect(errorsOf(derived("PRIVATE_METHOD", "PROPERTY"), options)).toEqual(
      [],
    );
  });

  it("is refused for a PROPERTY and a variable of the base", () => {
    expect(errorsOf(derived("VAR", "PROPERTY"), options)).toEqual([
      "PROPERTY 'X' of FUNCTION_BLOCK 'FB' has the name of a variable it inherits from 'FA', which it hides; rename one of them",
    ]);
  });

  it("is a warning for a METHOD and a variable, and a variable and a member", () => {
    expect(warningsOf(derived("VAR", "METHOD"), options)).toContain(
      "METHOD 'X' of FUNCTION_BLOCK 'FB' has the name of a variable it inherits from 'FA', which it hides; rename one of them",
    );
    for (const base of ["METHOD", "PROPERTY"]) {
      expect(warningsOf(derived(base, "VAR"), options)).toContain(
        `'X' of FUNCTION_BLOCK 'FB' has the name of ${base} 'X' it inherits from 'FA', which it hides; rename one of them`,
      );
    }
  });

  it("is refused for a library block's members", () => {
    const lib = library(
      "FUNCTION_BLOCK FA\nVAR_INPUT X : INT; END_VAR\nMETHOD PUBLIC Y : INT\nY := 1;\nEND_METHOD\nEND_FUNCTION_BLOCK\n",
    );
    const own = (name: string): string =>
      `FUNCTION_BLOCK FB EXTENDS FA
${MEMBER.PROPERTY!.replaceAll("X", name)}
END_FUNCTION_BLOCK
${main("y : FB;")}`;
    const with_ = { ...options, libraries: [lib] };
    expect(errorsOf(own("X"), with_)).toEqual([
      "PROPERTY 'X' of FUNCTION_BLOCK 'FB' has the name of a variable it inherits from 'FA', which it hides; rename one of them",
    ]);
    expect(errorsOf(own("Y"), with_)).toEqual(hides ? [] : [over("Y")]);
    if (hides) expect(warningsOf(own("Y"), with_)).toContain(over("Y"));
  });
});

describe.each(ALL)("positional arguments of a block (%s)", (_name, options) => {
  const source = (body: string): string => `
TYPE S1 : STRUCT f : FB; END_STRUCT END_TYPE
FUNCTION_BLOCK BASE
VAR_INPUT a : INT; END_VAR
END_FUNCTION_BLOCK
FUNCTION_BLOCK FB EXTENDS BASE
VAR_IN_OUT b : INT; END_VAR
VAR_OUTPUT o : INT; END_VAR
END_FUNCTION_BLOCK
FUNCTION_BLOCK NONE
END_FUNCTION_BLOCK
FUNCTION_BLOCK HOLDER
VAR_OUTPUT f : BASE; END_VAR
VAR n : INT; END_VAR
THIS.f(${body.startsWith("THIS") ? "1, 2" : "1"});
END_FUNCTION_BLOCK
${main(
  "z : FB; n0 : NONE; t : TON; r : INT; s : S1; k : ARRAY[0..1] OF BASE; h : HOLDER; p : REF_TO BASE;",
  body.replace(/^THIS.*/, ""),
)}`;
  // The TwinCAT set refuses them all: no-positional-block-arguments.test.ts
  const withTimers: Options = {
    ...options,
    libraries: TIMERS,
    features: ["-no_positional_block_arguments"],
  };
  const refusal = (name: string, takes: number, got: number): string =>
    `FUNCTION_BLOCK '${name}' takes ${takes} argument${takes === 1 ? "" : "s"}, got ${got}`;

  it.each([
    "z(1, r);",
    "z(a := 1, r);",
    "z(1, b := r, o => r);",
    "t(TRUE, T#1s);",
    "n0();",
    "k[0](1);",
    "p^(1);",
    "s.f(1, r);",
  ])("as many as it has inputs: %s", (body) => {
    const mixed = options === IEC && /\(a := 1, r|\(1, b := r/.test(body);
    expect(errorsOf(source(body), withTimers)).toEqual(
      mixed
        ? [
            "The call of 'FB' mixes named and positional arguments: IEC 61131-3 Ed. 3 allows one form in a call",
          ]
        : [],
    );
  });

  it.each([
    ["z(1, r, 3);", "FB", 2, 3],
    ["z(a := 1, r, 3);", "FB", 2, 3],
    ["z(1, r, 3, o => r);", "FB", 2, 3],
    ["n0(1);", "NONE", 0, 1],
    ["t(TRUE, T#1s, 3);", "TON", 2, 3],
    ["k[0](1, 2);", "BASE", 1, 2],
    ["p^(1, 2);", "BASE", 1, 2],
    ["s.f(1, r, 3);", "FB", 2, 3],
    ["h.f(1, 2);", "BASE", 1, 2],
    ["THIS.f(1, 2);", "BASE", 1, 2],
  ] as const)("not more: %s", (body, name, takes, got) => {
    expect(errorsOf(source(body), withTimers)).toEqual([
      refusal(name, takes, got),
    ]);
  });
});

const redeclared = (
  base: string,
  own: string,
  [baseVars, ownVars] = ["", ""],
): string => `
FUNCTION_BLOCK FA
METHOD ${base} M : INT
${baseVars}
M := 1;
END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK FB EXTENDS FA
METHOD ${own} M : INT
${ownVars}
M := 2;
END_METHOD
END_FUNCTION_BLOCK
${main("y : FB;")}`;

describe.each(ALL)("the parameters of an OVERRIDE (%s)", (_name, options) => {
  const vars = (base: string, own: string): string =>
    redeclared("PUBLIC", "PUBLIC OVERRIDE", [base, own]);
  const input = "VAR_INPUT a : INT; END_VAR";
  const mismatch = (want: string, got: string): string =>
    `Method 'M' in 'FB' has different signature than parent method in 'FA'. Expected: (${want}) : INT, got: (${got}) : INT.`;

  it("are the base's", () => {
    const all = `${input} VAR_OUTPUT b : INT; END_VAR VAR_IN_OUT c : REAL; END_VAR`;
    expect(errorsOf(vars(all, all), options)).toEqual([]);
    expect(errorsOf(vars(all, all.toLowerCase()), options)).toEqual([]);
  });

  it.each([
    ["VAR_IN_OUT a : INT; END_VAR", "VAR_IN_OUT INT"],
    ["VAR_OUTPUT a : INT; END_VAR", "VAR_OUTPUT INT"],
    [`${input} VAR_OUTPUT b : REAL; END_VAR`, "INT, VAR_OUTPUT REAL"],
    ["", "void"],
  ])("have their kind: %s", (own, got) => {
    expect(errorsOf(vars(input, own), options)).toEqual([mismatch("INT", got)]);
  });

  it("have their names", () => {
    expect(
      errorsOf(vars(input, "VAR_INPUT bb : INT; END_VAR"), options),
    ).toEqual([
      "Parameter 1 'bb' of method 'M' in 'FB' is named 'a' in the method of 'FA' it overrides",
    ]);
  });
});

describe.each(VENDOR)("a METHOD without OVERRIDE (%s)", (_name, options) => {
  const other =
    "Method 'M' of FUNCTION_BLOCK 'FB' has other parameters than the one it redeclares";
  it("is a warning where its parameters are of another kind", () => {
    const vars = (base: string, own: string): string[] =>
      warningsOf(
        redeclared("", "", [
          `${base} a : INT; END_VAR`,
          `${own} a : INT; END_VAR`,
        ]),
        options,
      );
    expect(vars("VAR_INPUT", "VAR_IN_OUT")).toContain(
      `${other}: a call through the base block runs the base's`,
    );
    expect(vars("VAR_OUTPUT", "VAR_IN_OUT")).toContain(other);
    expect(vars("VAR_INPUT", "VAR_INPUT")).toEqual([]);
  });
});

describe("the access specifier of an OVERRIDE", () => {
  const message = (own: string, base: string): string =>
    `Method 'M' of FUNCTION_BLOCK 'FB' is ${own}, the one of 'FA' it overrides is ${base}: give both the same access specifier`;

  it("is a warning in the vendor sets and an error under iec-3", () => {
    const source = redeclared("PUBLIC", "PRIVATE OVERRIDE");
    for (const [, options] of VENDOR) {
      expect(warningsOf(source, options)).toContain(
        message("PRIVATE", "PUBLIC"),
      );
    }
    expect(errorsOf(source, IEC)).toEqual([message("PRIVATE", "PUBLIC")]);
    for (const [, options] of ALL) {
      expect(
        warningsOf(redeclared("PROTECTED", "PROTECTED OVERRIDE"), options),
      ).toEqual([]);
    }
  });

  // As XAE 4026.22 and 4024.79: C0286, but PRIVATE over PUBLIC passes
  it.each([
    ["PUBLIC", "INTERNAL"],
    ["PUBLIC", "PROTECTED"],
    ["PROTECTED", "PUBLIC"],
    ["PROTECTED", "PRIVATE"],
    ["PROTECTED", "INTERNAL"],
    ["INTERNAL", "PUBLIC"],
    ["INTERNAL", "PRIVATE"],
    ["INTERNAL", "PROTECTED"],
  ])("holds without OVERRIDE: %s replaced by %s", (base, own) => {
    const source = redeclared(base, own);
    expect(errorsOf(source, TC)).toEqual([message(own, base)]);
    expect(errorsOf(source, {})).toEqual([]);
    expect(warningsOf(source, {})).toContain(message(own, base));
  });

  it("is a warning for PRIVATE over PUBLIC and none where it is the same", () => {
    expect(errorsOf(redeclared("PUBLIC", "PRIVATE"), TC)).toEqual([]);
    expect(warningsOf(redeclared("PUBLIC", "PRIVATE"), TC)).toContain(
      message("PRIVATE", "PUBLIC"),
    );
    for (const same of ["PUBLIC", "PROTECTED", "INTERNAL"]) {
      expect(errorsOf(redeclared(same, same), TC)).toEqual([]);
      expect(warningsOf(redeclared(same, same), TC)).toEqual([]);
    }
    expect(errorsOf(redeclared("PROTECTED", ""), TC)).toEqual([
      message("PUBLIC", "PROTECTED"),
    ]);
  });

  it("is a warning against a library's METHOD, whose archive may lack it", () => {
    const lib = library(
      "FUNCTION_BLOCK FA\nMETHOD M : INT\nM := 1;\nEND_METHOD\nEND_FUNCTION_BLOCK\n",
    );
    const source = `FUNCTION_BLOCK FB EXTENDS FA\nMETHOD PROTECTED M : INT\nM := 2;\nEND_METHOD\nEND_FUNCTION_BLOCK\n${main("y : FB;")}`;
    const options = { ...TC, libraries: [lib] };
    expect(errorsOf(source, options)).toEqual([]);
    expect(warningsOf(source, options)).toContain(
      message("PROTECTED", "PUBLIC"),
    );
  });

  it("is PUBLIC when left out, and PROTECTED under iec-3", () => {
    for (const [, options] of VENDOR) {
      expect(warningsOf(redeclared("PUBLIC", "OVERRIDE"), options)).toEqual([]);
    }
    expect(errorsOf(redeclared("PUBLIC", "OVERRIDE"), IEC)).toEqual([
      message(
        "PROTECTED (it has no access specifier, which IEC 61131-3 reads as PROTECTED)",
        "PUBLIC",
      ),
    ]);
    expect(errorsOf(redeclared("", "OVERRIDE"), IEC)).toEqual([]);
  });

  it.each(ALL)("cannot reach a PRIVATE METHOD (%s)", (_name, options) => {
    expect(errorsOf(redeclared("PRIVATE", "PUBLIC OVERRIDE"), options)).toEqual(
      [
        "Method 'M' of FUNCTION_BLOCK 'FB' cannot override the one of 'FA', which is PRIVATE to it",
      ],
    );
    expect(errorsOf(redeclared("PRIVATE", "PUBLIC"), options)).toEqual([]);
  });

  it("cannot reach a PRIVATE FB_init", () => {
    const init = (head: string): string =>
      `METHOD ${head} FB_init : BOOL\nVAR_INPUT bInitRetains, bInCopyCode : BOOL; END_VAR\nEND_METHOD`;
    const source = (own: string): string =>
      `FUNCTION_BLOCK FA\n${init("PRIVATE")}\nEND_FUNCTION_BLOCK
FUNCTION_BLOCK FB EXTENDS FA\n${init(own)}\nEND_FUNCTION_BLOCK
${main("y : FB;")}`;
    expect(errorsOf(source("PUBLIC OVERRIDE"), TC)).toEqual([
      "Method 'FB_init' of FUNCTION_BLOCK 'FB' cannot override the one of 'FA', which is PRIVATE to it",
    ]);
    expect(errorsOf(source("PUBLIC"), TC)).toEqual([]);
  });

  it("of a PROPERTY is compared for the GET and SET both have", () => {
    const get = "GET P := 1; END_GET";
    const set = "SET v := P; END_SET";
    const source = (base: string, own: string): string =>
      `FUNCTION_BLOCK FA VAR v : INT; END_VAR PROPERTY PROTECTED P : INT ${base} END_PROPERTY END_FUNCTION_BLOCK
FUNCTION_BLOCK FB EXTENDS FA PROPERTY P : INT ${own} END_PROPERTY END_FUNCTION_BLOCK
${main("y : FB;")}`;
    expect(errorsOf(source(set, get), TC)).toEqual([]);
    for (const base of [get, `${get} ${set}`]) {
      expect(errorsOf(source(base, get), TC)).toEqual([
        "Property 'P' of FUNCTION_BLOCK 'FB' is PUBLIC, the one of 'FA' it overrides is PROTECTED: give both the same access specifier",
      ]);
    }
  });

  const chain = (...properties: string[]): string =>
    `${properties
      .map(
        (p, i) =>
          `FUNCTION_BLOCK F${i}${i === 0 ? "" : ` EXTENDS F${i - 1}`} ${p} END_PROPERTY END_FUNCTION_BLOCK`,
      )
      .join("\n")}\n${main(`y : F${properties.length - 1};`)}`;
  const GET = "GET P := 1; END_GET";
  const SET = "SET END_SET";

  it("of a PROPERTY is compared with the nearest GET and SET", () => {
    const other = (what: string, own: string, base: string): string =>
      `${what} is ${own}, the one of ${base}: give both the same access specifier`;
    // OVERRIDE on a PROPERTY that shares no accessor
    expect(
      errorsOf(
        chain(
          `PROPERTY PROTECTED P : INT ${SET}`,
          `PROPERTY OVERRIDE P : INT ${GET}`,
        ),
        TC,
      ),
    ).toEqual([]);
    // The SET comes from two levels above
    expect(
      errorsOf(
        chain(
          `PROPERTY PROTECTED P : INT ${SET}`,
          `PROPERTY P : INT ${GET}`,
          `PROPERTY P : INT ${GET} ${SET}`,
        ),
        TC,
      ),
    ).toEqual([
      other(
        "Property 'P' of FUNCTION_BLOCK 'F2'",
        "PUBLIC",
        "'F0' it overrides is PROTECTED",
      ),
    ]);
    // Only the block in the middle differs from its base
    expect(
      errorsOf(
        chain(
          `PROPERTY P : INT ${GET}`,
          "PROPERTY P : INT GET PROTECTED P := 1; END_GET",
          `PROPERTY PROTECTED P : INT ${GET}`,
        ),
        TC,
      ),
    ).toEqual([
      other(
        "GET of property 'P' of FUNCTION_BLOCK 'F1'",
        "PROTECTED",
        "'F0' it overrides is PUBLIC",
      ),
    ]);
  });

  it("cannot reach a PRIVATE PROPERTY by OVERRIDE without a shared accessor", () => {
    expect(
      errorsOf(
        chain(
          `PROPERTY PRIVATE P : INT ${SET}`,
          `PROPERTY OVERRIDE P : INT ${GET}`,
        ),
        TC,
      ),
    ).toEqual([
      "Property 'P' of FUNCTION_BLOCK 'F1' cannot override the one of 'F0', which is PRIVATE to it",
    ]);
  });

  it("is an error for a SET of the sources beside a GET of a library", () => {
    const lib = library(
      `FUNCTION_BLOCK FL PROPERTY P : INT ${GET} ${SET} END_PROPERTY END_FUNCTION_BLOCK\n`,
    );
    const source = `FUNCTION_BLOCK FM EXTENDS FL PROPERTY P : INT ${SET} END_PROPERTY END_FUNCTION_BLOCK
FUNCTION_BLOCK FB EXTENDS FM PROPERTY PROTECTED P : INT ${GET} ${SET} END_PROPERTY END_FUNCTION_BLOCK
${main("y : FB;")}`;
    expect(errorsOf(source, { ...TC, libraries: [lib] })).toEqual([
      "Property 'P' of FUNCTION_BLOCK 'FB' is PROTECTED, the one of 'FM' it overrides is PUBLIC: give both the same access specifier",
    ]);
  });

  it("is a warning for GET PRIVATE over a PUBLIC one", () => {
    const source = (base: string, own: string): string =>
      chain(
        `PROPERTY ${base} P : INT ${GET}`,
        `PROPERTY P : INT GET ${own} P := 1; END_GET`,
      );
    expect(errorsOf(source("", "PRIVATE"), TC)).toEqual([]);
    expect(warningsOf(source("", "PRIVATE"), TC)).toHaveLength(1);
    expect(errorsOf(source("PROTECTED", "PRIVATE"), TC)).toHaveLength(1);
    expect(errorsOf(source("PROTECTED", "PROTECTED"), TC)).toEqual([]);
  });

  it("is an error against a library's METHOD that is not PUBLIC", () => {
    const lib = library(
      "FUNCTION_BLOCK FA\nMETHOD PROTECTED M : INT\nM := 1;\nEND_METHOD\nEND_FUNCTION_BLOCK\n",
    );
    const source = `FUNCTION_BLOCK FB EXTENDS FA\nMETHOD M : INT\nM := 2;\nEND_METHOD\nEND_FUNCTION_BLOCK\n${main("y : FB;")}`;
    expect(errorsOf(source, { ...TC, libraries: [lib] })).toEqual([
      message("PUBLIC", "PROTECTED"),
    ]);
  });

  it.each(VENDOR)("holds for a PROPERTY (%s)", (_name, options) => {
    const prop = (head: string): string =>
      `PROPERTY ${head} P : INT\nGET\nP := 1;\nEND_GET\nEND_PROPERTY`;
    const source = (base: string, own: string): string =>
      `FUNCTION_BLOCK FA\n${base}\nEND_FUNCTION_BLOCK
FUNCTION_BLOCK FB EXTENDS FA\n${own}\nEND_FUNCTION_BLOCK
${main("y : FB;")}`;
    for (const head of ["PROTECTED OVERRIDE", "PROTECTED"]) {
      expect(
        (options === TC ? errorsOf : warningsOf)(
          source(prop("PUBLIC"), prop(head)),
          options,
        ),
      ).toContain(
        "Property 'P' of FUNCTION_BLOCK 'FB' is PROTECTED, the one of 'FA' it overrides is PUBLIC: give both the same access specifier",
      );
    }
    expect(
      errorsOf(source(prop("PRIVATE"), prop("OVERRIDE")), options),
    ).toEqual([
      "Property 'P' of FUNCTION_BLOCK 'FB' cannot override the one of 'FA', which is PRIVATE to it",
    ]);
    expect(errorsOf(source("", prop("OVERRIDE")), options)).toEqual([
      "Property 'P' in 'FB' is marked OVERRIDE but no property 'P' exists in parent 'FA'.",
    ]);
  });
});

describe("OVERRIDE left out", () => {
  const needed =
    "Method 'M' of FUNCTION_BLOCK 'FB' replaces the one it inherits from 'FA': IEC 61131-3 requires OVERRIDE";
  it("is an error under iec-3 only", () => {
    expect(errorsOf(redeclared("PUBLIC", "PUBLIC"), IEC)).toEqual([needed]);
    for (const [, options] of VENDOR) {
      expect(warningsOf(redeclared("PUBLIC", "PUBLIC"), options)).toEqual([]);
    }
  });

  it("is an error for a library's METHOD", () => {
    const lib = library(
      "FUNCTION_BLOCK FA\nMETHOD PUBLIC M : INT\nM := 1;\nEND_METHOD\nEND_FUNCTION_BLOCK\n",
    );
    const source = (head: string): string =>
      `FUNCTION_BLOCK FB EXTENDS FA\nMETHOD PUBLIC ${head} M : INT\nM := 2;\nEND_METHOD\nEND_FUNCTION_BLOCK\n${main("y : FB;")}`;
    const options = { ...IEC, libraries: [lib] };
    expect(errorsOf(source(""), options)).toEqual([needed]);
    expect(errorsOf(source("OVERRIDE"), options)).toEqual([]);
  });
});

describe("a METHOD without an access specifier", () => {
  const source = (access: string): string => `
FUNCTION_BLOCK FA
METHOD ${access} M : INT
M := 1;
END_METHOD
METHOD PUBLIC Own : INT
Own := M() + THIS.M();
END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK FB EXTENDS FA
METHOD PUBLIC Derived : INT
Derived := M();
END_METHOD
END_FUNCTION_BLOCK
TYPE S : STRUCT f : FA; END_STRUCT END_TYPE
${main(
  "y : FA; z : FB; s1 : S; i : INT;",
  "i := y.Own() + z.Derived();\ni := y.M();\ni := s1.f.M();",
)}`;
  const refusal =
    "Cannot call PROTECTED method 'M' of 'FA' from 'PROGRAM' (it has no access specifier, which IEC 61131-3 reads as PROTECTED).";

  it("is PROTECTED under iec-3 and PUBLIC elsewhere", () => {
    expect(errorsOf(source(""), IEC)).toEqual([refusal, refusal]);
    for (const [, options] of [...VENDOR, ["", { strict: true }] as const]) {
      expect(errorsOf(source(""), options)).toEqual([]);
    }
    expect(errorsOf(source("PUBLIC"), IEC)).toEqual([]);
  });

  it("does not provide an INTERFACE's METHOD under iec-3", () => {
    const itf = (access: string): string => `
INTERFACE I
METHOD M : INT
END_METHOD
END_INTERFACE
FUNCTION_BLOCK FA IMPLEMENTS I
METHOD ${access} M : INT
M := 1;
END_METHOD
END_FUNCTION_BLOCK
${main("y : FA; q : I; i : INT;", "q := y; i := q.M();")}`;
    expect(errorsOf(itf(""), IEC)).toEqual([
      "Method 'M' of FUNCTION_BLOCK 'FA' is PROTECTED (it has no access specifier, which IEC 61131-3 reads as PROTECTED), but INTERFACE 'I' declares it, whose members are PUBLIC",
    ]);
    expect(errorsOf(itf("PUBLIC"), IEC)).toEqual([]);
    expect(errorsOf(itf(""))).toEqual([]);
  });
});

it("counts a block's positional arguments in a test file", () => {
  const source = `FUNCTION_BLOCK BASE
VAR_INPUT a : INT; END_VAR
END_FUNCTION_BLOCK
FUNCTION_BLOCK FB EXTENDS BASE
VAR_IN_OUT b : INT; END_VAR
END_FUNCTION_BLOCK
`;
  const project = compile(source);
  expect(project.errors).toEqual([]);
  const errors = (call: string): string[] => {
    const file = parseTestFile(
      `TEST 't'\nVAR z : FB; r : INT; END_VAR\n${call}\nASSERT_TRUE(TRUE);\nEND_TEST\n`,
      "t.st",
    );
    expect(file.errors).toEqual([]);
    return analyzeTestFile(
      file.testFile!,
      project.symbolTables!,
      project.ast,
    ).errors.map((e) => e.message);
  };
  expect(errors("z(1, r);")).toEqual([]);
  expect(errors("z(1, r, 3);")).toEqual([
    "FUNCTION_BLOCK 'FB' takes 2 arguments, got 3",
  ]);
});

it("counts a METHOD's arguments, not those of a global of its name", () => {
  const source = (base: string): string => `
FUNCTION_BLOCK NONE
END_FUNCTION_BLOCK
VAR_GLOBAL gr : NONE; END_VAR
${base}
FUNCTION_BLOCK FB EXTENDS FA
VAR_OUTPUT w : INT; END_VAR
w := GR(3);
END_FUNCTION_BLOCK
${main("y : FB;", "y();")}`;
  const block =
    "FUNCTION_BLOCK FA\nMETHOD PUBLIC GR : INT\nVAR_INPUT k : INT; END_VAR\nGR := k;\nEND_METHOD\nEND_FUNCTION_BLOCK\n";
  expect(errorsOf(source(block))).toEqual([]);
  expect(errorsOf(source(""), { libraries: [library(block)] })).toEqual([]);
});
