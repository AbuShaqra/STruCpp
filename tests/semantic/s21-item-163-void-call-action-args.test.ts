// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * S21 item 163: a value-less METHOD with a VAR_OUTPUT used as an expression,
 * and named arguments bound to an ACTION, in the default TwinCAT/CODESYS
 * flavour; refused under iec-3 and --strict.
 */
import { describe, it, expect } from "vitest";
import { compile, compileStlib } from "../../src/index.js";
import { loadStlibArchive } from "../../src/library/library-loader.js";

const METHOD_SOURCE = `TYPE E : INT (A := 0, B := 1); END_TYPE
FUNCTION_BLOCK FB
METHOD GetState
VAR_OUTPUT o : E; END_VAR
o := E#B;
END_METHOD
METHOD GetPair
VAR_OUTPUT a : INT; b : WORD; END_VAR
a := 10; b := 7;
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main
VAR fb : FB; e : E; i : INT; ok : BOOL; END_VAR
ok := fb.GetState() = E#B;
e := fb.GetState();
i := fb.GetPair();
i := fb.GetPair(a => i);
END_PROGRAM
`;

const ACTION_SOURCE = `FUNCTION_BLOCK FB
VAR_INPUT x : INT; END_VAR
VAR_OUTPUT y : INT; END_VAR
ACTION Act
y := x + 1;
END_ACTION
END_FUNCTION_BLOCK
PROGRAM Main
VAR fb : FB; a : INT; END_VAR
fb.Act(x := 5, y => a);
END_PROGRAM
`;

describe("S21 item 163: value-less method results and ACTION named arguments", () => {
  it("uses the first VAR_OUTPUT of a value-less METHOD as its expression value", () => {
    const r = compile(METHOD_SOURCE, { headerFileName: "generated.hpp" });
    expect(r.errors.map((e) => e.message)).toEqual([]);
    expect(r.cppCode).toContain("__output_ret_");
    expect(r.cppCode).toContain("GETSTATE");
    expect(r.cppCode).toContain("GETPAIR");
  });

  it("refuses the method expression under iec-3 and --strict", () => {
    for (const options of [{ dialect: "iec-3" as const }, { strict: true }]) {
      const r = compile(METHOD_SOURCE, {
        headerFileName: "generated.hpp",
        ...options,
      });
      const messages = r.errors.map((e) => e.message);
      expect(messages, JSON.stringify(options)).toContain(
        "METHOD 'GetState' returns no value: call it as a statement",
      );
    }
  });

  it("binds named inputs and outputs of the block to an ACTION call", () => {
    const r = compile(ACTION_SOURCE, { headerFileName: "generated.hpp" });
    expect(r.errors.map((e) => e.message)).toEqual([]);
    expect(r.cppCode).toContain("__act_");
    expect(r.cppCode).toContain(".X = 5;");
    expect(r.cppCode).toContain(".ACT();");
    expect(r.cppCode).toContain("A = __act_");
  });

  it("refuses unknown ACTION arguments under iec-3 and --strict", () => {
    for (const options of [{ dialect: "iec-3" as const }, { strict: true }]) {
      const r = compile(ACTION_SOURCE, {
        headerFileName: "generated.hpp",
        ...options,
      });
      expect(
        r.errors.map((e) => e.message),
        JSON.stringify(options),
      ).toContain("Method 'Act' of 'FB' has no parameter named 'x'");
    }
    const bad = compile(ACTION_SOURCE.replace("x := 5, y => a", "zz := 5"), {
      headerFileName: "generated.hpp",
    });
    expect(bad.errors.map((e) => e.message)).toEqual([
      "FB has no input or output named ZZ",
    ]);
  });

  it("binds positional and VAR_IN_OUT ACTION arguments", () => {
    const positional = compile(ACTION_SOURCE.replace("x := 5, y => a", "5"), {
      headerFileName: "generated.hpp",
    });
    expect(positional.errors.map((e) => e.message)).toEqual([]);
    expect(positional.cppCode).toContain(".X = 5;");
    for (const options of [{ dialect: "iec-3" as const }, { strict: true }]) {
      const r = compile(ACTION_SOURCE.replace("x := 5, y => a", "5"), {
        headerFileName: "generated.hpp",
        ...options,
      });
      expect(
        r.errors.map((e) => e.message),
        JSON.stringify(options),
      ).toContain("ACTION 'Act' of 'FB' takes 0 arguments, got 1");
    }
    const extra = compile(ACTION_SOURCE.replace("x := 5, y => a", "1, 2"), {
      headerFileName: "generated.hpp",
    });
    expect(extra.errors.map((e) => e.message)).toEqual([
      "ACTION 'Act' of 'FB' takes 1 argument, got 2",
    ]);
    const inout = compile(
      `FUNCTION_BLOCK FB VAR_IN_OUT io : INT; END_VAR
ACTION Act: io := io + 1; END_ACTION
END_FUNCTION_BLOCK
PROGRAM Main VAR fb : FB; a : INT := 4; END_VAR fb.Act(io := a); END_PROGRAM`,
      { headerFileName: "generated.hpp" },
    );
    expect(inout.errors.map((e) => e.message)).toEqual([]);
    expect(inout.cppCode).toContain(".IO.bind(");
  });

  it("runs a bare ACTION call inside its owner and guards EN := FALSE", () => {
    const bare = compile(
      `FUNCTION_BLOCK FB VAR_INPUT x : INT; END_VAR VAR_OUTPUT y : INT; END_VAR
ACTION Act: y := x + 1; END_ACTION
METHOD M : INT
Act(x := 5, y => y);
M := y;
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main VAR fb : FB; i : INT; END_VAR i := fb.M(); END_PROGRAM`,
      { headerFileName: "generated.hpp" },
    );
    expect(bare.errors.map((e) => e.message)).toEqual([]);
    expect(bare.cppCode).toContain("__act_");
    expect(bare.cppCode).toContain(".X = 5;");
    const gated = compile(
      `FUNCTION_BLOCK FB VAR_INPUT x : INT; END_VAR VAR_OUTPUT y : INT; END_VAR
ACTION Act: y := x; END_ACTION
END_FUNCTION_BLOCK
PROGRAM Main VAR fb : FB; ok : BOOL; END_VAR
fb.Act(x := 5, EN := FALSE, ENO => ok);
END_PROGRAM`,
      { headerFileName: "generated.hpp" },
    );
    expect(gated.errors.map((e) => e.message)).toEqual([]);
    expect(gated.cppCode).toContain("if (");
    expect(gated.cppCode).toContain("__act_");
  });

  it("keeps nested omitted outputs from using the outer call's result temp", () => {
    const r = compile(
      `FUNCTION_BLOCK FB
METHOD Outer
VAR_INPUT z : INT; END_VAR
VAR_OUTPUT a : INT; b : INT; END_VAR
a := 1; b := z;
END_METHOD
METHOD Inner : INT
VAR_OUTPUT a : WORD; END_VAR
a := 2; Inner := 3;
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main VAR fb : FB; x : INT; END_VAR
x := fb.Outer(z := fb.Inner());
END_PROGRAM`,
      { headerFileName: "generated.hpp" },
    );
    expect(r.errors.map((e) => e.message)).toEqual([]);
    expect(r.cppCode).not.toMatch(/INNER\(__output_ret_/);
  });

  it("validates mixed positional and named ACTION arguments", () => {
    const mixed = compile(
      `FUNCTION_BLOCK FB VAR_INPUT x : INT; END_VAR
ACTION Act: x := x; END_ACTION
END_FUNCTION_BLOCK
PROGRAM Main VAR fb : FB; END_VAR
fb.Act(x := 5, 6);
END_PROGRAM`,
      { headerFileName: "generated.hpp" },
    );
    expect(mixed.errors.map((e) => e.message)).toEqual([
      "ACTION 'Act' of 'FB' takes 0 arguments, got 1",
    ]);
  });

  it("validates PROGRAM ACTION pins and input types in the default flavour", () => {
    const r = compile(
      `PROGRAM PRG
VAR_INPUT x : INT; END_VAR
VAR_OUTPUT y : INT; END_VAR
ACTION Act: y := x; END_ACTION
END_PROGRAM
PROGRAM Main VAR i : INT; END_VAR
PRG.Act(zz := 5);
PRG.Act(zz => i);
PRG.Act('s');
PRG.Act(x := 's');
END_PROGRAM`,
      { headerFileName: "generated.hpp", features: ["program_methods"] },
    );
    expect(r.errors.map((e) => e.message)).toEqual([
      "PRG has no input or output named ZZ",
      "PRG has no input or output named ZZ",
      "Cannot assign STRING to INT",
      "Cannot assign STRING to INT",
    ]);
  });

  it("validates bare ACTION input types and refuses PROGRAM VAR_IN_OUT pins", () => {
    const bare = compile(
      `FUNCTION_BLOCK FB VAR_INPUT x : INT; END_VAR
ACTION Act: x := x; END_ACTION
METHOD M : INT
Act('s');
Act(x := 's');
M := x;
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main VAR fb : FB; i : INT; END_VAR i := fb.M(); END_PROGRAM`,
      { headerFileName: "generated.hpp" },
    );
    expect(bare.errors.map((e) => e.message)).toEqual([
      "Cannot assign STRING to INT",
      "Cannot assign STRING to INT",
    ]);
    const inout = compile(
      `PROGRAM PRG VAR_INPUT x : INT; END_VAR VAR_IN_OUT io : INT; END_VAR
ACTION Act: io := io + 1; END_ACTION
END_PROGRAM
PROGRAM Main VAR a : INT; END_VAR
PRG.Act(io := a);
PRG.Act(x := 5, io := a);
PRG.Act(5, a);
END_PROGRAM`,
      { headerFileName: "generated.hpp", features: ["program_methods"] },
    );
    expect(inout.errors.map((e) => e.message)).toEqual([
      "PROGRAM 'PRG' VAR_IN_OUT 'io' cannot be bound by an ACTION call",
      "PROGRAM 'PRG' VAR_IN_OUT 'io' cannot be bound by an ACTION call",
      "PROGRAM 'PRG' VAR_IN_OUT 'io' cannot be bound by an ACTION call",
    ]);
  });

  it("unbinds a stack-rooted ARRAY[*] in-out after an ACTION call", () => {
    const r = compile(
      `FUNCTION_BLOCK FB
VAR_IN_OUT a : ARRAY[*] OF INT; END_VAR
ACTION Act: a[0] := 1; END_ACTION
METHOD M : INT
VAR arr : ARRAY[0..2] OF INT; END_VAR
Act(arr);
M := arr[0];
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main VAR fb : FB; i : INT; END_VAR i := fb.M(); END_PROGRAM`,
      { headerFileName: "generated.hpp" },
    );
    expect(r.errors.map((e) => e.message)).toEqual([]);
    expect(r.cppCode).toContain("decltype(");
    expect(r.cppCode).toContain("= decltype(__act_");
  });

  it("supports an ACTION of a compiled library block", () => {
    const lib = compileStlib(
      [
        {
          source: `FUNCTION_BLOCK LFB
VAR_INPUT x : INT; END_VAR
VAR_OUTPUT y : INT; END_VAR
ACTION Act
y := x + 1;
END_ACTION
END_FUNCTION_BLOCK`,
          fileName: "lib.st",
        },
      ],
      { name: "L", version: "1.0.0", namespace: "L" },
    );
    expect(lib.errors).toEqual([]);
    expect(
      lib.archive.manifest.functionBlocks?.[0]?.methods?.[0]?.fromAction,
    ).toBe(true);
    const archive = loadStlibArchive(JSON.parse(JSON.stringify(lib.archive)));
    const r = compile(
      `PROGRAM Main VAR fb : L.LFB; a : INT; END_VAR fb.Act(x := 5, y => a); END_PROGRAM`,
      {
        headerFileName: "generated.hpp",
        libraries: [archive],
        features: ["library_namespaces"],
      },
    );
    expect(r.errors.map((e) => e.message)).toEqual([]);
    expect(r.cppCode).toContain(".ACT();");
  });
});
