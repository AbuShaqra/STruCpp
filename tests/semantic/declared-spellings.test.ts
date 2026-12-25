// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * Messages name a declared name as it is declared (`Fb_Motor`, not
 * `FB_MOTOR`); a name not declared at all, in an undeclared-variable or
 * no-member message, as written where it is reported. Elementary types,
 * keywords, names with no library source and names declared in two spellings
 * are left.
 */
import { describe, it, expect } from "vitest";
import { compile, analyze } from "../../src/index.js";
import { discoverStlibs } from "../../src/node/library-loader.js";
import {
  respellDiagnostics,
  withDeclaredSpelling,
} from "../../src/semantic/declared-spellings.js";

const messages = (src: string, opts = {}): string[] => {
  const r = compile(src, opts);
  return [...r.errors, ...r.warnings].map((e) => e.message);
};

describe("names in messages as declared", () => {
  const SOURCE = `FUNCTION_BLOCK Fb_Motor
VAR PROTECTED nCount : INT; END_VAR
METHOD FB_exit : BOOL
VAR_INPUT bInCopyCode : BOOL; END_VAR
FB_exit := TRUE;
END_METHOD
nCount := nCount + 1;
END_FUNCTION_BLOCK
PROGRAM Main
VAR myFb : Fb_Motor; END_VAR
myFb();
myFb.nCnt := 1;
undeclaredVar := 3;
myFb.nCount := 2;
END_PROGRAM
`;

  it("re-spells the analyzer's and the type checker's names", () => {
    expect(messages(SOURCE)).toEqual([
      "Function block 'Fb_Motor' has no member 'nCnt'",
      "'nCount' is an internal variable of FUNCTION_BLOCK 'Fb_Motor' and cannot be accessed from outside",
      "Undeclared variable 'undeclaredVar'",
      "FB_exit of 'Fb_Motor' is never called: an instance is not torn down",
    ]);
  });

  it("does the same in analyze()", () => {
    const r = analyze(SOURCE);
    expect(r.errors.map((e) => e.message)).toContain(
      "Undeclared variable 'undeclaredVar'",
    );
  });

  it("re-spells a name in a parse error", () => {
    const r = compile(
      `PROGRAM Main\nVAR r2 : INT; END_VAR\nr2 r2;\nEND_PROGRAM\n`,
    );
    expect(r.errors.map((e) => e.message).join("\n")).toContain(
      "identifier `r2`",
    );
  });

  it("reads an undefined type's name where it is written, over a variable of that name", () => {
    const r = compile(`PROGRAM Main
VAR pedState : PedState; END_VAR
END_PROGRAM
`);
    expect(r.errors.map((e) => e.message)).toEqual([
      "Undefined type 'PedState' in PROGRAM 'Main'",
    ]);
  });

  it("leaves a name declared in two spellings as it is", () => {
    const r = messages(`VAR_GLOBAL CNT : INT; END_VAR
PROGRAM Main
VAR cnt : INT; q : Missing; END_VAR
cnt.x := 1;
END_PROGRAM
`);
    expect(r.join("\n")).not.toMatch(/'cnt'|'Cnt'/);
  });

  it("leaves elementary type names, keywords and library names", () => {
    const spellings = new Map<string, string | null>([["MOTOR", "Motor"]]);
    expect(withDeclaredSpelling("'INT' and 'MOTOR.SPEED'", spellings)).toBe(
      "'INT' and 'Motor.SPEED'",
    );
    expect(withDeclaredSpelling("in 'A[MOTOR].MOTOR'", spellings)).toBe(
      "in 'A[MOTOR].Motor'",
    );
    const r = messages(
      `PROGRAM Main
VAR ton : INT; t : TON; END_VAR
t.Nope := 1;
END_PROGRAM
`,
      { libraries: discoverStlibs("libs") },
    );
    expect(r.join("\n")).toContain("'TON'");
  });
});

describe("names in messages: what is not re-spelled", () => {
  it("leaves the members of a library block and the parameters of a standard function", () => {
    const r = compile(
      `FUNCTION_BLOCK Fb_Q
VAR_INPUT q : BOOL; et : INT; In : BOOL; END_VAR
END_FUNCTION_BLOCK
PROGRAM Main
VAR t : TON; i : INT; END_VAR
t.Q := TRUE;
i := LEN(5);
END_PROGRAM
`,
      { libraries: discoverStlibs("libs") },
    );
    expect(r.errors.map((e) => e.message)).toEqual([
      "'Q' is a VAR_OUTPUT of FUNCTION_BLOCK 'TON'; from outside it can be read, not written",
      "Argument 'IN' of 'LEN' expects ANY_STRING, got INT",
    ]);
  });

  it("leaves the body of a typed literal", () => {
    const r = compile(`FUNCTION_BLOCK Motor
VAR_INPUT Speed : INT; END_VAR
END_FUNCTION_BLOCK
PROGRAM Main
VAR c : CHAR := CHAR#'MOTOR'; END_VAR
END_PROGRAM
`);
    expect(r.errors.map((e) => e.message)).toEqual([
      "A CHAR literal holds exactly one character; CHAR#'MOTOR' holds 5",
    ]);
  });

  it("takes a parse error's identifier from the source at its position", () => {
    const r = compile(
      `PROGRAM Main\nVAR Foo : INT; END_VAR\nFoo := 1 FOO;\nEND_PROGRAM\n`,
    );
    for (const e of r.errors) {
      if (e.message.includes("identifier `")) {
        expect(e.message).toContain("identifier `FOO`");
      }
    }
  });

  it("takes time in proportion to the diagnostics", () => {
    const n = 40000;
    const lines: string[] = [];
    for (let i = 0; i < n; i++)
      lines.push(`x${i} := undeclared_Thing${i} + 1;`);
    const diags = lines.map((_l, i) => ({
      message: `Undeclared variable 'UNDECLARED_THING${i}'`,
      line: i + 1,
      column: 7,
      file: "f.st",
      severity: "error" as const,
    }));
    const start = performance.now();
    respellDiagnostics(
      diags,
      { spellings: () => new Map(), isLibraryMember: () => false },
      new Map([["f.st", lines.join("\n")]]),
    );
    expect(performance.now() - start).toBeLessThan(5000);
    expect(diags[n - 1]!.message).toBe(
      `Undeclared variable 'undeclared_Thing${n - 1}'`,
    );
  });
});

describe("names in messages: parse errors on one long line", () => {
  it("reads each echo in one pass over the line", () => {
    const parts: string[] = [];
    for (let i = 0; i < 20000; i++) parts.push(`x${i} := Foo${i} Bar${i};`);
    const src = parts.join(" ");
    const diags = parts.map((_p, i) => ({
      message: `Expected \`Semicolon\`, found identifier \`BAR${i}\`. after identifier \`NOPE${i}\``,
      line: 1,
      column: src.length,
      file: "f.st",
      severity: "error" as const,
    }));
    const start = performance.now();
    respellDiagnostics(
      diags,
      { spellings: () => new Map(), isLibraryMember: () => false },
      new Map([["f.st", src]]),
    );
    expect(performance.now() - start).toBeLessThan(5000);
    expect(diags[19999]!.message).toBe(
      "Expected `Semicolon`, found identifier `Bar19999`. after identifier `NOPE19999`",
    );
  });

  it("echoes the token at the position as written", () => {
    const r = compile(
      `PROGRAM Main VAR x : INT; Aa : INT; Bb : INT; END_VAR x := Aa Bb; END_PROGRAM`,
    );
    expect(r.errors.map((e) => e.message)).toContain(
      "Expected `;`, found identifier `Bb`.",
    );
  });
});

describe("names in messages: unquoted type names and cycle paths", () => {
  it("re-spells the types of 'Cannot assign X to Y'", () => {
    const r = compile(`TYPE
  St_Point : STRUCT x : INT; END_STRUCT;
  St_Other : STRUCT y : INT; END_STRUCT;
  E_Mode : (Idle, Run);
END_TYPE
FUNCTION_BLOCK Fb_Motor
VAR_INPUT p : St_Point; END_VAR
END_FUNCTION_BLOCK
PROGRAM Main
VAR pt : St_Point; ot : St_Other; i : INT; m : Fb_Motor; e : E_Mode; r : REAL; END_VAR
i := pt;
ot := pt;
m(p := ot);
r := e;
END_PROGRAM
`);
    expect(r.errors.map((e) => e.message)).toEqual([
      "Cannot assign St_Point to INT",
      "Cannot assign St_Point to St_Other",
      "Cannot assign St_Other to parameter 'p' of type St_Point",
      "Cannot assign E_Mode to REAL",
    ]);
  });

  it("re-spells a cycle's path", () => {
    const r = compile(`VAR_GLOBAL
  gA : INT := gB;
  gB : INT := gA;
END_VAR
PROGRAM Main
VAR x : INT; END_VAR
x := gA;
END_PROGRAM
`);
    expect(r.errors.map((e) => e.message)).toEqual([
      "The initial values of the globals 'gA' and 'gB' depend on each other (gA -> gB -> gA)",
    ]);
    const s = compile(
      `TYPE St_A EXTENDS St_B : STRUCT x : INT; END_STRUCT; END_TYPE
TYPE St_B EXTENDS St_A : STRUCT y : INT; END_STRUCT; END_TYPE
PROGRAM Main
END_PROGRAM
`,
      { features: ["struct_extends"] },
    );
    expect(s.errors.map((e) => e.message)).toContain(
      "Circular EXTENDS in STRUCT 'St_A': St_A EXTENDS St_B EXTENDS St_A",
    );
  });

  it("names a type as declared beside a variable of another spelling", () => {
    const TYPES = `TYPE Ee : (q1, q2); END_TYPE
TYPE Ss : STRUCT n : INT; END_STRUCT; Tt : STRUCT n : INT; END_STRUCT; END_TYPE
INTERFACE Itf METHOD m : INT END_METHOD END_INTERFACE
FUNCTION_BLOCK Fb IMPLEMENTS Itf
METHOD m : INT END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main
VAR ee : Ee; x : Ee; ss : Ss; tt : Tt; itf : Itf; fb : Fb; i : INT; END_VAR
`;
    const body = [
      [
        "ee := x.q1;",
        "A variable of the enumeration 'Ee' has no member 'q1': write Ee#q1 for the value",
      ],
      ["i := ee.zz;", "'zz' is not a value of enumeration Ee"],
      ["i := ss.zz;", "STRUCT 'Ss' has no member 'zz'"],
      ["i := itf.zz;", "Interface 'Itf' has no member 'zz'"],
      ["itf.nope();", "Interface 'Itf' has no method 'nope'"],
      ["i := fb.zz;", "Function block 'Fb' has no member 'zz'"],
      ["fb.nope();", "Function block 'Fb' has no method 'nope'"],
      ["ss := tt;", "Cannot assign Tt to Ss"],
    ];
    const r = compile(
      `${TYPES}${body.map(([line]) => line).join("\n")}\nEND_PROGRAM\n`,
    );
    expect(
      [...r.errors].sort((a, b) => a.line - b.line).map((e) => e.message),
    ).toEqual(body.map(([, message]) => message));
  });

  it("keeps the upper-cased type name where the type is declared so", () => {
    const r = compile(`TYPE E : (q1, q2); END_TYPE
PROGRAM Main VAR e : E; x : E; END_VAR
e := x.q1;
END_PROGRAM`);
    expect(r.errors.map((m) => m.message)).toEqual([
      "A variable of the enumeration 'E' has no member 'q1': write E#q1 for the value",
    ]);
  });

  it("leaves a variable declared in two spellings, a quoted text and a typed literal", () => {
    const r = compile(`TYPE St_P : STRUCT x : INT; END_STRUCT; END_TYPE
FUNCTION_BLOCK FB_X
VAR st_p : INT; END_VAR
END_FUNCTION_BLOCK
PROGRAM Main
VAR pt : St_P; i : INT; END_VAR
i := pt;
END_PROGRAM
`);
    expect(r.errors.map((e) => e.message)).toEqual([
      "Cannot assign St_P to INT",
    ]);
    const spellings = new Map<string, string | null>([["MOTOR", "Motor"]]);
    const d = [
      {
        message: "Cannot assign 'MOTOR' to MOTOR#A: MOTOR",
        line: 1,
        column: 1,
        severity: "error" as const,
      },
    ];
    respellDiagnostics(d, {
      spellings: () => spellings,
      isLibraryMember: () => false,
    });
    expect(d[0]!.message).toBe("Cannot assign 'Motor' to MOTOR#A: MOTOR");
  });
});
