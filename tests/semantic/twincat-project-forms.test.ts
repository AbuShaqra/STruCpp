// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * Declaration forms of TwinCAT projects: which profile takes them, and what
 * stays refused in both.
 */
import * as fs from "fs";
import { describe, expect, it } from "vitest";
import { compile } from "../../src/index.js";

const FEATURES = (
  JSON.parse(
    fs.readFileSync(
      new URL("../../dialects/twincat3.json", import.meta.url),
      "utf8",
    ),
  ) as { features: string[] }
).features.map((f) => `+${f.replace(/^\+/, "")}`);

const twincat = (source: string): string[] =>
  compile(source, { features: FEATURES }).errors.map((e) => e.message);
const iec = (source: string): string[] =>
  compile(source, { dialect: "iec-3" }).errors.map((e) => e.message);

const main = (vars: string, body: string): string =>
  `PROGRAM Main\nVAR ${vars} END_VAR\n${body}\nEND_PROGRAM\n`;

describe("an ACTION redeclared in a derived block (action_override)", () => {
  const blocks = (derived: string): string =>
    `FUNCTION_BLOCK FA
VAR n : INT; END_VAR
METHOD ME
n := 1;
END_METHOD
ACTION AC: n := 2; END_ACTION
END_FUNCTION_BLOCK
FUNCTION_BLOCK FD EXTENDS FA
${derived}
END_FUNCTION_BLOCK
${main("d : FD;", "d();")}`;

  it.each([
    [
      "ACTION AC: n := 3; END_ACTION",
      "ACTION AC of FA cannot be overridden by an ACTION of FD",
    ],
    [
      "METHOD AC\nn := 3;\nEND_METHOD",
      "ACTION AC of FA cannot be overridden by a METHOD of FD",
    ],
    [
      "ACTION ME: n := 3; END_ACTION",
      "ACTION ME has the same name as a METHOD of FD",
    ],
  ])("%s", (derived, message) => {
    expect(twincat(blocks(derived))).toEqual([]);
    expect(iec(blocks(derived))).toContain(message);
    expect(
      compile(blocks(derived), {
        features: [...FEATURES, "-action_override"],
      }).errors.map((e) => e.message),
    ).toContain(message);
  });

  it("refuses a METHOD with a result or parameters", () => {
    expect(twincat(blocks("METHOD AC : INT\nAC := 3;\nEND_METHOD"))).toEqual([
      "ACTION AC of FA cannot be overridden by a METHOD of FD",
    ]);
  });
});

describe("VAR_INPUT and VAR_OUTPUT in an accessor (accessor_parameters)", () => {
  it.each(["VAR_INPUT", "VAR_OUTPUT"])("%s", (kind) => {
    const source = `FUNCTION_BLOCK FA
PROPERTY P : INT
GET
${kind} t : INT := 3; END_VAR
P := t;
END_GET
END_PROPERTY
END_FUNCTION_BLOCK
`;
    const message = `A property accessor declares only VAR, VAR_TEMP or VAR_INST variables, not ${kind} (GET of 'P'); ${kind} needs the feature accessor_parameters`;
    expect(twincat(source)).toEqual([]);
    expect(iec(source)).toContain(message);
    expect(compile(source).errors.map((e) => e.message)).toContain(message);
  });
});

describe("ON and WITH as names (contextual_keyword_names)", () => {
  const source = `TYPE E_L : (OFF := 0, ON := 1, WITH := 5); END_TYPE
FUNCTION_BLOCK FA
METHOD With : BOOL
With := TRUE;
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main
VAR e : E_L := ON; f : FA; b : BOOL; END_VAR
e := E_L#WITH; b := f.With();
END_PROGRAM
CONFIGURATION C RESOURCE R ON PLC TASK T(INTERVAL := T#1ms, PRIORITY := 1); PROGRAM P WITH T : Main; END_RESOURCE END_CONFIGURATION
`;
  it("are names in TwinCAT and refused in iec-3", () => {
    expect(twincat(source)).toEqual([]);
    expect(iec(source)).toEqual(
      expect.arrayContaining([
        "Keyword 'ON' used as a name needs the feature contextual_keyword_names",
        "Keyword 'WITH' used as a name needs the feature contextual_keyword_names",
      ]),
    );
  });
});

describe("what the query operators and __ISVALIDREF refuse", () => {
  const LIB = `INTERFACE IA EXTENDS __SYSTEM.IQueryInterface END_INTERFACE
FUNCTION_BLOCK FA IMPLEMENTS IA
VAR s : INT; END_VAR
PROPERTY PO : IA
GET
PO := THIS^;
END_GET
END_PROPERTY
END_FUNCTION_BLOCK
FUNCTION_BLOCK FZ
END_FUNCTION_BLOCK
`;
  it.each([
    [
      "__QUERYINTERFACE(z, i)",
      "The source 'FZ' of __QUERYINTERFACE implements no interface that EXTENDS __SYSTEM.IQueryInterface",
    ],
    ["__QUERYINTERFACE(nope, i)", "Undeclared variable 'nope'"],
    [
      "__ISVALIDREF(a.PO)",
      "__ISVALIDREF needs a REFERENCE TO variable; 'a.PO' is declared IA",
    ],
    [
      "__QUERYPOINTER(p, p)",
      "__QUERYPOINTER needs an interface variable or a FUNCTION_BLOCK instance as its source",
    ],
  ])("%s", (call, message) => {
    expect(
      twincat(
        LIB +
          main(
            "a : FA; z : FZ; i : IA; p : POINTER TO FA; b : BOOL;",
            `b := ${call};`,
          ),
      ),
    ).toEqual([message]);
  });
});

describe("positional init arguments (fb_init)", () => {
  const block = `FUNCTION_BLOCK FB
METHOD FB_init : BOOL
VAR_INPUT bInitRetains : BOOL; bInCopyCode : BOOL; a : INT; b : INT; END_VAR
END_METHOD
END_FUNCTION_BLOCK
`;
  it("are taken in the order of FB_init's inputs", () => {
    expect(
      twincat(block + main("x : FB(1, 2); y : FB(1, b := 2);", "")),
    ).toEqual([]);
    expect(iec(block + main("x : FB(1, 2);", ""))).not.toEqual([]);
  });
  it("refuses too many, and one after a named argument", () => {
    expect(twincat(block + main("x : FB(1, 2, 3);", ""))[0]).toContain(
      "Too many init arguments",
    );
    expect(twincat(block + main("x : FB(a := 1, 2);", ""))[0]).toContain(
      "A positional init argument cannot follow a named one",
    );
  });
});

describe("REFERENCE TO a string of another length (string_reference_lengths)", () => {
  const source = `FUNCTION F : INT
VAR_INPUT t : REFERENCE TO STRING(80); END_VAR
F := LEN(t);
END_FUNCTION
PROGRAM Main
VAR a : STRING(255); w : WSTRING(5); i : INT; r : REFERENCE TO STRING(20); q : REFERENCE TO WSTRING; END_VAR
i := F(a); r REF= a; q REF= w;
END_PROGRAM
`;
  const message =
    "REFERENCE TO STRING(80) cannot refer to a STRING(255) variable";
  it("is accepted for TwinCAT and refused elsewhere", () => {
    expect(twincat(source)).toEqual([]);
    expect(iec(source)).toContain(message);
    expect(compile(source).errors.map((e) => e.message)).toContain(message);
  });

  it("still refuses a WSTRING for a STRING", () => {
    expect(twincat(source.replace("r REF= a", "r REF= w"))).toEqual([
      "REFERENCE TO STRING(20) cannot refer to a WSTRING(5) variable",
    ]);
  });
});

describe("init argument lists for each array element (fb_init)", () => {
  const source = (type: string): string => `FUNCTION_BLOCK FA
VAR a : INT; END_VAR
METHOD FB_init : BOOL
VAR_INPUT bInitRetains : BOOL; bInCopyCode : BOOL; ia : INT; END_VAR
a := ia;
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main
VAR v : ${type}; END_VAR
END_PROGRAM
`;
  it("takes one list for each element, or one for an instance", () => {
    expect(twincat(source("ARRAY[0..1] OF FA[(1), (ia := 2)]"))).toEqual([]);
    expect(
      twincat(source("ARRAY[0..1, 0..1] OF FA[(1), (2), (3), (4)]")),
    ).toEqual([]);
    expect(twincat(source("ARRAY[0..1] OF FA[(1), ()]"))).toEqual([]);
    expect(twincat(source("FA[(1)]"))).toEqual([]);
  });

  it("refuses another number of lists, and errors inside one", () => {
    expect(twincat(source("ARRAY[0..2] OF FA[(1), (2)]"))).toEqual([
      "'v' has 3 instances but 2 lists of init arguments",
    ]);
    expect(twincat(source("FA[(1), (2)]"))).toEqual([
      "'v' has 1 instance but 2 lists of init arguments",
    ]);
    expect(twincat(source("ARRAY[0..1] OF FA[(1), (2, 3)]"))).toEqual([
      "Too many init arguments: FB_init takes 1",
    ]);
    expect(twincat(source("ARRAY[0..1] OF FA[(1), ('a')]"))).toHaveLength(1);
  });

  it("needs the feature", () => {
    expect(iec(source("ARRAY[0..1] OF FA[(1), (2)]"))).toContain(
      "The init argument list of 'v' needs the feature fb_init",
    );
  });
});

describe("a string literal for a REFERENCE TO STRING input (literal_references)", () => {
  const source = (literal: string, type: string): string => `FUNCTION F : INT
VAR_INPUT t : REFERENCE TO ${type}; END_VAR
F := 1;
END_FUNCTION
PROGRAM Main
VAR i : INT; END_VAR
i := F(${literal});
END_PROGRAM
`;
  const message =
    "REFERENCE TO input 't' needs a variable to refer to, not an expression";
  it("is accepted for TwinCAT and refused elsewhere", () => {
    expect(twincat(source("'abc'", "STRING"))).toEqual([]);
    expect(iec(source("'abc'", "STRING"))).toContain(message);
    expect(
      compile(source("'abc'", "STRING")).errors.map((e) => e.message),
    ).toEqual([message]);
  });

  it("still refuses another kind of literal", () => {
    expect(twincat(source('"abc"', "STRING"))).toEqual([message]);
    expect(twincat(source("3", "INT"))).toEqual([message]);
  });
});
