// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * Rules for the members of a FUNCTION_BLOCK and an INTERFACE: what a block
 * may declare, redeclare and call of its base, in every set and under iec-3.
 */
import { describe, expect, it } from "vitest";
import * as fs from "fs";
import * as path from "path";
import { compile, compileStlib } from "../../src/index.js";
import type { DialectProfile } from "../../src/dialect.js";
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
const TC: Options = { dialect: TWINCAT };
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
    "Property 'P' of FUNCTION_BLOCK 'FA' is PRIVATE, but INTERFACE 'I' declares it, whose members are PUBLIC",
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
      "Method 'M' in 'FA' cannot be both ABSTRACT and PRIVATE: no derived block can give it a body.",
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
      "Property 'P' in 'FA' cannot be both ABSTRACT and PRIVATE: no derived block can give it a body.",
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

  it.each([
    ["PROPERTY", "METHOD"],
    ["METHOD", "PROPERTY"],
    ["PROPERTY", "ACTION"],
  ])("is refused for a base's %s and a %s", (base, own) => {
    expect(errorsOf(derived(base, own), options)).toEqual([
      `${own} 'X' of FUNCTION_BLOCK 'FB' has the name of ${base} 'X' it inherits from 'FA'; rename one of them`,
    ]);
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
    expect(errorsOf(own("Y"), with_)).toEqual([
      "PROPERTY 'Y' of FUNCTION_BLOCK 'FB' has the name of METHOD 'Y' it inherits from 'FA'; rename one of them",
    ]);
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
  const withTimers: Options = { ...options, libraries: TIMERS };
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
    expect(errorsOf(source(body), withTimers)).toEqual([]);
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
