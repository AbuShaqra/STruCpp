// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * The checks of the IEC 61131-3 Table 35 date and time functions, `NS.E#M`
 * literals, the FB_init store guard, the unbound VAR_OUTPUT ARRAY[*]
 * warning, and the global creation order (soft store edges, FB_init reads
 * placing an instance after the PROGRAM instances).
 */
import { describe, it, expect } from "vitest";
import { compile, type CompileOptions } from "../../src/index.js";
import { orderAllGlobals } from "../../src/semantic/global-order.js";
import { parse } from "../../src/frontend/parser.js";

const diags = (
  source: string,
  options: Partial<CompileOptions> = {},
): { errors: string[]; warnings: string[] } => {
  const r = compile(source, { headerFileName: "generated.hpp", ...options });
  return {
    errors: r.errors.map((e) => `${e.line}: ${e.message}`),
    warnings: r.warnings.map((e) => `${e.line}: ${e.message}`),
  };
};

describe("Table 35 ADD and SUB of dates and times", () => {
  const SRC = `PROGRAM P
VAR td : TOD; t : TIME; d : DATE; dt : DT; ltd : LTOD; r : TOD; x : TIME; i : INT; lr : LTOD; END_VAR
r := ADD_TOD_TIME(t, t);
r := ADD_TOD_TIME(ltd, t);
x := SUB_DT_DT(dt);
d := ADD(d, t);
x := SUB(t, i);
r := ADD_TOD_TIME(td, T#1s, T#2s);
r := ADD(td, t);
x := SUB(IN1 := dt, IN2 := dt);
lr := ADD_LTOD_LTIME(td, t);
lr := ADD(ltd, t);
END_PROGRAM
`;
  for (const mode of [{}, { strict: true }, { dialect: "iec-3" }] as const) {
    it(`checks each row's arguments (${JSON.stringify(mode)})`, () => {
      expect(diags(SRC, mode).errors).toEqual([
        "3: Argument 'IN1' of 'ADD_TOD_TIME' expects TOD, got TIME",
        "4: Argument 'IN1' of 'ADD_TOD_TIME' expects TOD, got LTOD",
        "5: 'SUB_DT_DT' takes two inputs, IN1 : DT and IN2 : DT (IEC 61131-3 Table 35)",
        "6: 'ADD' has no IEC 61131-3 Table 35 row for DATE and TIME; with a date or time it takes TIME + TIME, TOD + TIME or DT + TIME (or their long forms)",
        "7: 'SUB' has no IEC 61131-3 Table 35 row for TIME and INT; with a date or time it takes TIME - TIME, DATE - DATE, TOD - TIME, TOD - TOD, DT - TIME or DT - DT (or their long forms)",
        "8: 'ADD_TOD_TIME' takes two inputs, IN1 : TOD and IN2 : TIME (IEC 61131-3 Table 35)",
      ]);
    });
  }

  it("--strict types ADD and SUB of dates and times by their Table 35 result", () => {
    const d = diags(
      `PROGRAM P
VAR o1 : TOD; o2 : TOD; d1 : DATE; d2 : DATE; t : TIME; l : LINT; END_VAR
l := TIME_TO_LINT(SUB(o1, o2));
l := TIME_TO_LINT(SUB(d1, d2));
t := MAX(SUB(o1, o2), T#1s);
END_PROGRAM
`,
      { strict: true },
    );
    expect(d.errors).toEqual([]);
  });

  it("a FUNCTION of the sources named like a typed name is that FUNCTION", () => {
    expect(
      diags(`FUNCTION SUB_DT_DT : INT
VAR_INPUT a : INT; END_VAR
SUB_DT_DT := a;
END_FUNCTION
PROGRAM P
VAR i : INT; END_VAR
i := SUB_DT_DT(3);
END_PROGRAM
`).errors,
    ).toEqual([]);
  });
});

describe("NS.E#Member", () => {
  it("is refused without library_namespaces, and names a non-namespace qualifier", () => {
    expect(
      diags(`TYPE ST : STRUCT a : INT; END_STRUCT END_TYPE
TYPE XE : (LA, LC); END_TYPE
PROGRAM P
VAR s : ST; f : XE; END_VAR
f := s.XE#LC;
END_PROGRAM
`).errors,
    ).toEqual([
      "5: STRUCT 'ST' has no member 'XE'",
      "5: 'XE#LC' is qualified by 's', which is not a library namespace",
    ]);
  });

  it("parses as a qualified typed literal", () => {
    const r = parse(
      "PROGRAM P\nVAR f : INT; END_VAR\nf := LB.XE#LC;\nEND_PROGRAM\n",
    );
    expect(r.errors).toEqual([]);
  });
});

describe("the FB_init store guard", () => {
  const FB = (
    init: string,
    members = "",
  ): string => `TYPE RefInt : REFERENCE TO INT; END_TYPE
FUNCTION_BLOCK FB_A
VAR_OUTPUT m : INT := 1; END_VAR
VAR p : POINTER TO INT := ADR(m); k : INT; s : STRING := 'ab'; ${members} END_VAR
METHOD FB_init : BOOL
VAR_INPUT bInitRetains : BOOL; bInCopyCode : BOOL; END_VAR
${init}
END_METHOD
END_FUNCTION_BLOCK
VAR_GLOBAL ga : FB_A; gv : INT := ga.m; END_VAR
PROGRAM P
END_PROGRAM
`;
  const opts = {
    features: ["+fb_init", "+pointer_to", "+reference_to", "+ref_assign"],
  };
  const refused =
    "The initial value of global 'gv' reads 'ga' before its FB_init runs (right after the globals created with it); assign 'gv' in a program instead";

  it("a standard function of values stores no member", () => {
    expect(
      diags(FB("k := ABS(-5) + LEN(s) + MAX(1, 2);"), opts).errors,
    ).toEqual([]);
  });

  it("a METHOD or ACTION of the block named like a standard function may store a member", () => {
    for (const [callee, also] of [
      [
        "METHOD CONCAT : STRING\nVAR_INPUT a : STRING; b : STRING; END_VAR\nm := 9; CONCAT := a;\nEND_METHOD",
        [],
      ],
      // An ACTION has no value either (S20 item 42): the C++ build failed
      [
        "ACTION CONCAT:\nm := 9;\nEND_ACTION",
        [
          "ACTION 'CONCAT' of 'FB_A' takes 0 arguments, got 2",
          "ACTION 'CONCAT' returns no value: call it as a statement",
        ],
      ],
    ] as const) {
      const source = FB("s := CONCAT('a', 'b');").replace(
        "END_FUNCTION_BLOCK",
        `${callee}\nEND_FUNCTION_BLOCK`,
      );
      expect(
        diags(source, opts)
          .errors.map((e) => e.replace(/^\d+: /, ""))
          .sort(),
      ).toEqual([refused, ...also].sort());
    }
  });

  it("a REFERENCE local declared through a TYPE alias may store any member", () => {
    expect(
      diags(FB("VAR r : RefInt := REF(p^); END_VAR\nr := 7;"), opts).errors,
    ).toEqual([`11: ${refused}`]);
  });
});

describe("an unbound FUNCTION VAR_OUTPUT ARRAY[*]", () => {
  const SRC = `FUNCTION FO : INT
VAR_INPUT n : INT; END_VAR
VAR_OUTPUT o : ARRAY[*] OF INT; END_VAR
o[0] := 5;
FO := 1;
END_FUNCTION
FUNCTION FC : INT
VAR_INPUT n : INT; END_VAR
VAR_OUTPUT o : ARRAY[*] OF INT; END_VAR
IF n > 0 THEN o[0] := 5; END_IF;
FC := 1;
END_FUNCTION
PROGRAM P
VAR a : ARRAY[0..2] OF INT; x : INT; END_VAR
x := FO(n := 1, o => a);
x := FO(n := 1);
x := FC(n := 0);
END_PROGRAM
`;
  const message =
    "16: 'FO' always stores into its VAR_OUTPUT ARRAY[*] 'o', which this call leaves unbound: the store faults at run time; bind it to an array with an output capture";
  it("warns where the store always runs", () => {
    const d = diags(SRC);
    expect(d.errors).toEqual([]);
    expect(d.warnings).toEqual([message]);
  });
  it("does not fire where the store is not certain", () => {
    const F = `FUNCTION FS : INT
VAR_INPUT c : BOOL; END_VAR
VAR_OUTPUT a : ARRAY[*] OF INT; END_VAR
BODY
FS := 1;
END_FUNCTION
PROGRAM P
VAR arr : ARRAY[0..3] OF INT; r : INT; END_VAR
CALL;
END_PROGRAM
`;
    for (const [body, call] of [
      ["a[0] := 5;", "r := FS(TRUE, arr)"],
      ["a[0] := 5;", "r := FS(EN := FALSE, c := TRUE)"],
      ["IF c THEN RETURN; END_IF;\na[0] := 5;", "r := FS(c := TRUE)"],
    ]) {
      for (const mode of [{}, { strict: true }, { dialect: "iec-3" }]) {
        const d = diags(F.replace("BODY", body!).replace("CALL", call!), mode);
        expect(d.errors).toEqual([]);
        expect(d.warnings).toEqual([]);
      }
    }
  });

  it("is an error under --strict and iec-3", () => {
    expect(diags(SRC, { strict: true }).errors).toEqual([message]);
    expect(diags(SRC, { dialect: "iec-3" }).errors).toEqual([message]);
  });
});

describe("global creation order", () => {
  const WRITE = (store: string, locals = ""): string => `FUNCTION SetIt : INT
VAR_IN_OUT io : INT; END_VAR
io := 9; SetIt := 0;
END_FUNCTION
FUNCTION W : INT
${locals}
VAR_EXTERNAL gs : INT; gr : INT; END_VAR
${store}
END_FUNCTION
FUNCTION R : INT
VAR_EXTERNAL gs : INT; END_VAR
R := gs;
END_FUNCTION
VAR_GLOBAL
  gs : INT := 1;
  gw : INT := W();
  gr : INT := R();
END_VAR
PROGRAM P
END_PROGRAM
`;
  const order = (source: string, features: string[] = []): string[] => {
    const r = compile(source, { headerFileName: "generated.hpp", features });
    expect(r.errors).toEqual([]);
    return orderAllGlobals(r.ast!).order.map((i) => i.name.toUpperCase());
  };

  it("a store through an in/out, a pointer or a reference orders a later reader after it", () => {
    for (const [store, locals] of [
      ["W := SetIt(gs);", ""],
      ["p := ADR(gs); p^ := 9; W := 0;", "VAR p : POINTER TO INT; END_VAR"],
      ["r REF= gs; r := 9; W := 0;", "VAR r : REFERENCE TO INT; END_VAR"],
    ]) {
      expect(
        order(WRITE(store!, locals), [
          "+pointer_to",
          "+reference_to",
          "+ref_assign",
        ]),
      ).toEqual(["GS", "GW", "GR"]);
    }
  });

  it("store edges are soft: one that would close a cycle is dropped, with no error", () => {
    expect(order(WRITE("W := SetIt(gs) + gr;"))).toEqual(["GS", "GR", "GW"]);
  });

  it("an instance whose FB_init reads a global created after a PROGRAM instance is created after it", () => {
    const source = `PROGRAM Setup
VAR_OUTPUT o : INT := 7; END_VAR
o := o + 1;
END_PROGRAM
FUNCTION F : INT
Setup();
F := Setup.o;
END_FUNCTION
FUNCTION_BLOCK FBG
VAR_OUTPUT v : INT; END_VAR
VAR_EXTERNAL gy : INT; END_VAR
METHOD FB_init : BOOL
VAR_INPUT bInitRetains : BOOL; bInCopyCode : BOOL; END_VAR
v := gy * 10;
END_METHOD
END_FUNCTION_BLOCK
VAR_GLOBAL gfb : FBG; gy : INT := F(); gz : INT := gfb.v; END_VAR
PROGRAM P
END_PROGRAM
`;
    const r = compile(source, {
      headerFileName: "generated.hpp",
      features: ["+fb_init", "+program_methods"],
    });
    // gz reads gfb before its FB_init (now in the same, late, segment)
    expect(r.errors.map((e) => e.message)).toEqual([
      "The initial value of global 'gz' reads 'gfb' before its FB_init runs (right after the globals created with it); assign 'gz' in a program instead",
    ]);
    const ok = compile(source.replace(" gz : INT := gfb.v;", ""), {
      headerFileName: "generated.hpp",
      features: ["+fb_init", "+program_methods"],
    });
    expect(ok.errors).toEqual([]);
    expect([...orderAllGlobals(ok.ast!).programUsers].sort()).toEqual([
      "GFB",
      "GY",
    ]);
  });
});
