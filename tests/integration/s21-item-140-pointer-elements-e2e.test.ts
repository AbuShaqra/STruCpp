// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * E2E (S21 item 140): pointer elements and string characters bound to
 * variables, outputs and references; pointer element FB calls; TIME into
 * LTIME outputs; shared pointer __DELETE and STRING field outputs.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile } from "../../src/index.js";
import { hasGpp, createPCH, compileAndRunStandalone } from "./test-helpers.js";

const FEATURES = [
  "pointer_to",
  "reference_to",
  "ref_assign",
  "dynamic_memory",
  "fb_init",
  "struct_extends",
];

describe.skipIf(!hasGpp)(
  "S21 item 140: pointer elements, built and run",
  () => {
    let tempDir: string;
    let pchPath: string;
    let n = 0;
    beforeAll(() => {
      tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-s21-140-"));
      pchPath = createPCH(tempDir);
    });
    afterAll(() => fs.rmSync(tempDir, { recursive: true, force: true }));

    const run = (
      source: string,
      names: string[],
      options: { flags?: string[]; config?: boolean; count?: number } = {},
    ): string => {
      const result = compile(source, {
        headerFileName: "generated.hpp",
        features: FEATURES,
      });
      expect(result.errors).toEqual([]);
      const count = options.count ?? names.length;
      const printed = Array.from(
        { length: count },
        (_, i) =>
          `static_cast<long long>(${options.config ? "cfg.INST." : "p."}${names[i]})`,
      );
      const mainCode = `#include <iostream>
int main() {
    ${options.config ? "static strucpp::Configuration_CFG cfg; cfg.INST.run();" : "strucpp::Program_MAIN p; p.run();"}
    std::cout << ${printed.join(' << " " << ')} << std::endl;
    return 0;
}
`;
      return compileAndRunStandalone({
        tempDir,
        pchPath,
        headerCode: result.headerCode,
        cppCode: result.cppCode,
        testName: `s21_140_${++n}`,
        extraFlags: options.flags ?? [],
        mainCode,
      });
    };

    it("binds pointer elements to in-outs, outputs, references and ADD", () => {
      const out = run(
        `FUNCTION F_IO : INT
VAR_IN_OUT x : INT; END_VAR
x := x + 1; F_IO := x;
END_FUNCTION
FUNCTION F_OUT : INT
VAR_OUTPUT o : INT; END_VAR
o := 7; F_OUT := 1;
END_FUNCTION
FUNCTION_BLOCK FB
VAR_IN_OUT x : INT; END_VAR
x := x + 2;
END_FUNCTION_BLOCK
FUNCTION F_REF : INT
VAR_INPUT x : REFERENCE TO INT; END_VAR
x := x + 3; F_REF := x;
END_FUNCTION
PROGRAM Main
VAR a : ARRAY[0..2] OF INT; p : POINTER TO INT; b : ARRAY[0..2] OF INT; q : POINTER TO INT;
  r : REF_TO INT; i : INT := 2; f : FB; OUT : ARRAY[0..9] OF INT; END_VAR
a[1] := 5; p := ADR(a); OUT[0] := F_IO(p[1]);
q := ADR(b); F_OUT(o => q[1]); OUT[1] := b[1];
r := REF(p[1]); r^ := 9; OUT[2] := a[1];
r REF= p[1]; r^ := r^ + 1; OUT[3] := a[1];
OUT[4] := ADD(p[1], i);
f(x := p[1]); OUT[5] := a[1];
OUT[6] := F_REF(x := p[1]);
END_PROGRAM
`,
        ["OUT[0]", "OUT[1]", "OUT[2]", "OUT[3]", "OUT[4]", "OUT[5]", "OUT[6]"],
      );
      expect(out).toBe("6 7 9 10 12 12 15");
    });

    it("binds THIS and SUPER member elements through the same annotations", () => {
      const out = run(
        `TYPE MS : STRING[4]; END_TYPE
FUNCTION F_IO : INT
VAR_IN_OUT x : INT; END_VAR
x := x + 1; F_IO := x;
END_FUNCTION
FUNCTION F_OUT : INT
VAR_OUTPUT o : INT; END_VAR
o := 7; F_OUT := 1;
END_FUNCTION
FUNCTION FC : INT
VAR_OUTPUT c : CHAR; END_VAR
c := 'Z'; FC := 1;
END_FUNCTION
FUNCTION FREF : INT
VAR_INPUT c : REFERENCE TO CHAR; END_VAR
c := 'Y'; FREF := 1;
END_FUNCTION
FUNCTION_BLOCK Base
VAR p : POINTER TO INT; arr : ARRAY[0..2] OF INT; ms : MS; r : REF_TO CHAR; END_VAR
END_FUNCTION_BLOCK
FUNCTION_BLOCK FB EXTENDS Base
VAR OUT : ARRAY[0..9] OF INT; END_VAR
METHOD M : INT
p := ADR(arr);
arr[1] := 5;
OUT[0] := F_IO(x := THIS.p[1]); OUT[1] := arr[1];
OUT[2] := F_OUT(o => THIS.p[2]); OUT[3] := arr[2];
THIS.ms := 'abcd';
THIS.ms[2] := 'Q';
OUT[4] := FC(c => THIS.ms[2]); OUT[5] := CHAR_TO_INT(THIS.ms[2]);
OUT[6] := FREF(c := THIS.ms[3]); OUT[7] := CHAR_TO_INT(THIS.ms[3]);
THIS.r REF= THIS.ms[4]; THIS.r^ := 'W'; OUT[8] := CHAR_TO_INT(THIS.ms[4]);
OUT[9] := F_IO(x := SUPER.p[1]);
M := OUT[0];
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main
VAR inst : FB; END_VAR
inst.M();
END_PROGRAM
`,
        Array.from({ length: 10 }, (_, i) => `INST.OUT[${i}]`),
      );
      expect(out).toBe("6 6 1 7 1 90 1 89 87 7");
    });

    it("binds THIS and SUPER dereferenced pointer members to in-outs", () => {
      const out = run(
        `FUNCTION F_IO : INT
VAR_IN_OUT x : INT; END_VAR
x := x + 1; F_IO := x;
END_FUNCTION
FUNCTION_BLOCK IncFB
VAR_IN_OUT x : INT; END_VAR
x := x + 5;
END_FUNCTION_BLOCK
FUNCTION_BLOCK Base
VAR p : POINTER TO INT; arr : ARRAY[0..1] OF INT; END_VAR
END_FUNCTION_BLOCK
FUNCTION_BLOCK FB EXTENDS Base
VAR f : IncFB; OUT : ARRAY[0..9] OF INT; END_VAR
METHOD M : INT
p := ADR(arr);
arr[0] := 10;
OUT[0] := F_IO(x := THIS.p^); OUT[1] := arr[0];
OUT[2] := F_IO(x := SUPER.p^); OUT[3] := arr[0];
f(x := THIS.p^); OUT[4] := arr[0];
f(x := SUPER.p^); OUT[5] := arr[0];
OUT[6] := F_IO(x := p^); OUT[7] := arr[0];
M := OUT[0];
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main
VAR inst : FB; END_VAR
inst.M();
END_PROGRAM
`,
        Array.from({ length: 8 }, (_, i) => `INST.OUT[${i}]`),
      );
      expect(out).toBe("11 11 12 12 17 22 23 23");
    });

    it("indexes pointer and alias strings, captures CHAR elements, and calls a block through a pointer", () => {
      const out = run(
        `TYPE MS : STRING[4]; END_TYPE
TYPE PS : POINTER TO STRING; END_TYPE
TYPE PMS : POINTER TO MS; END_TYPE
TYPE PF : POINTER TO FB; END_TYPE
FUNCTION FC : INT
VAR_OUTPUT c : CHAR; END_VAR
c := 'Z'; FC := 1;
END_FUNCTION
FUNCTION FREF : INT
VAR_INPUT c : REFERENCE TO CHAR; END_VAR
c := 'Y'; FREF := 1;
END_FUNCTION
FUNCTION_BLOCK FB
VAR_INPUT i : INT; END_VAR
VAR_OUTPUT o : INT; END_VAR
o := i + 1;
END_FUNCTION_BLOCK
PROGRAM Main
VAR s : STRING := 'abcd'; s2 : STRING := 'abcd'; ps : POINTER TO STRING; ms : MS; ms2 : MS;
  pms : POINTER TO MS; psa : PS; pmsa : PMS; c : CHAR; r : REF_TO CHAR;
  fbs : ARRAY[0..1] OF FB; pf : POINTER TO FB; pfa : PF; OUT : ARRAY[0..9] OF INT; END_VAR
ps := ADR(s); pms := ADR(ms); ms := 'wxyz';
ps^[2] := 'Q'; pms^[3] := 'Z'; ms[1] := 'M';
OUT[0] := FC(c => s[2]); c := s[2]; OUT[1] := CHAR_TO_INT(c);
OUT[2] := FREF(c := s[3]); c := s[3]; OUT[3] := CHAR_TO_INT(c);
r REF= s[4]; r^ := 'W'; c := s[4]; OUT[4] := CHAR_TO_INT(c);
c := pms^[3]; OUT[5] := CHAR_TO_INT(c);
pf := ADR(fbs); pf[1](i := 3); OUT[6] := pf[1].o;
psa := ADR(s2); pmsa := ADR(ms2); ms2 := 'wxyz';
psa^[2] := 'A'; pmsa^[3] := 'Q';
c := s2[2]; OUT[7] := CHAR_TO_INT(c);
c := ms2[3]; OUT[8] := CHAR_TO_INT(c);
pfa := ADR(fbs); pfa[1](i := 5); OUT[9] := pfa[1].o;
END_PROGRAM
`,
        Array.from({ length: 10 }, (_, i) => `OUT[${i}]`),
      );
      expect(out).toBe("1 90 1 89 87 90 4 65 81 6");
    });

    it("captures enum and TIME outputs into pointer elements and LTIME variables", () => {
      const out = run(
        `TYPE E : (A, B, C); END_TYPE
TYPE EA : E; END_TYPE
FUNCTION FE : INT
VAR_OUTPUT e : E; END_VAR
e := E#B; FE := 1;
END_FUNCTION
FUNCTION FEA : INT
VAR_OUTPUT e : EA; END_VAR
e := E#B; FEA := 1;
END_FUNCTION
FUNCTION FT : INT
VAR_OUTPUT lt : LTIME; END_VAR
lt := LTIME#2S; FT := 1;
END_FUNCTION
FUNCTION FTIME : INT
VAR_OUTPUT t : TIME; END_VAR
t := T#3S; FTIME := 1;
END_FUNCTION
PROGRAM Main
VAR es : ARRAY[0..1] OF E; pe : POINTER TO E; eas : ARRAY[0..1] OF EA; pea : POINTER TO EA;
  a : ARRAY[0..1] OF LTIME; p : POINTER TO LTIME;
  b : ARRAY[0..1] OF LTIME; q : POINTER TO LTIME; lt : LTIME;
  OUT : ARRAY[0..9] OF LINT; END_VAR
pe := ADR(es); OUT[0] := FE(e => pe[1]); OUT[1] := TO_INT(es[1]);
pea := ADR(eas); OUT[8] := FEA(e => pea[1]); OUT[9] := TO_INT(eas[1]);
p := ADR(a); OUT[2] := FT(lt => p[1]); OUT[3] := LTIME_TO_LINT(a[1]);
q := ADR(b); OUT[4] := FTIME(t => q[1]); OUT[5] := LTIME_TO_LINT(b[1]);
OUT[6] := FTIME(t => lt); OUT[7] := LTIME_TO_LINT(lt);
END_PROGRAM
`,
        Array.from({ length: 10 }, (_, i) => `OUT[${i}]`),
      );
      expect(out).toBe("1 1 1 2000000000 1 3000000000 1 3000000000 1 1");
    });

    it.each([
      ["plain", []],
      ["threaded", ["-DSTRUCPP_THREADED", "-pthread"]],
    ])(
      "handles shared pointer globals, __DELETE and STRING fields (%s)",
      (_name, flags) => {
        const source = `TYPE ST : STRUCT s : STRING; n : INT; END_STRUCT END_TYPE
FUNCTION F_IO : INT
VAR_IN_OUT x : INT; END_VAR
x := x + 1; F_IO := x;
END_FUNCTION
FUNCTION F_OUT : INT
VAR_OUTPUT o : INT; END_VAR
o := 7; F_OUT := 1;
END_FUNCTION
FUNCTION F_REF : INT
VAR_INPUT x : REFERENCE TO INT; END_VAR
x := x + 1; F_REF := x;
END_FUNCTION
FUNCTION FS : INT
VAR_INPUT s : STRING[5]; END_VAR
VAR_OUTPUT o : STRING[5]; END_VAR
o := s; FS := 1;
END_FUNCTION
PROGRAM Main
VAR_EXTERNAL gp : POINTER TO INT; gps : POINTER TO ST; END_VAR
VAR arr : ARRAY[0..3] OF INT := [4,5,6,7]; st : ST; OUT : ARRAY[0..9] OF INT; END_VAR
gp := ADR(arr);
OUT[0] := F_IO(x := gp[1]); OUT[1] := arr[1];
OUT[2] := F_OUT(o => gp[2]); OUT[3] := arr[2];
gps := ADR(st); OUT[4] := FS(s := 'abc', o => gps^.s); OUT[5] := LEN(st.s); OUT[6] := CHAR_TO_INT(st.s[1]);
gp := __NEW(INT, 4); __DELETE(gp); IF gp = 0 THEN OUT[7] := 1; END_IF
gp := ADR(arr); OUT[8] := F_REF(x := gp[1]); OUT[9] := arr[1];
END_PROGRAM
CONFIGURATION Cfg
VAR_GLOBAL gp : POINTER TO INT; gps : POINTER TO ST; END_VAR
RESOURCE R ON PLC
TASK T(INTERVAL := T#10ms, PRIORITY := 1);
PROGRAM inst WITH T : Main;
END_RESOURCE
END_CONFIGURATION
`;
        const out = run(
          source,
          Array.from({ length: 10 }, (_, i) => `OUT[${i}]`),
          { flags, config: true, count: 10 },
        );
        expect(out).toBe("6 6 1 7 1 3 97 1 7 7");
      },
    );

    it.each([
      ["plain", []],
      ["threaded", ["-DSTRUCPP_THREADED", "-pthread"]],
    ])(
      "handles shared string elements, struct fields and nested deletes (%s)",
      (_name, flags) => {
        const source = `TYPE ST2 : STRUCT s : STRING[5]; n : INT; p : POINTER TO INT; END_STRUCT END_TYPE
FUNCTION FSC : INT
VAR_OUTPUT c : CHAR; END_VAR
c := 'Z'; FSC := 1;
END_FUNCTION
FUNCTION FSS : INT
VAR_INPUT s : STRING[5]; END_VAR
VAR_OUTPUT o : STRING[5]; END_VAR
o := s; FSS := 1;
END_FUNCTION
PROGRAM Main
VAR_EXTERNAL gs : STRING[20]; gps : POINTER TO ST2; gp : POINTER TO INT; gst : ST2; END_VAR
VAR stv : ST2; ap : ARRAY[0..1] OF POINTER TO INT; OUT : ARRAY[0..9] OF INT; END_VAR
gs := 'abcdefgh';
OUT[0] := FSC(c => gs[2]); OUT[1] := CHAR_TO_INT(gs[2]);
gps := ADR(stv);
OUT[2] := FSS(s := 'abc', o => gps[0].s); OUT[3] := LEN(gps[0].s);
OUT[4] := FSC(c => gps[0].s[2]); OUT[5] := CHAR_TO_INT(gps[0].s[2]);
gp := __NEW(INT, 4); __DELETE((gp)); IF gp = 0 THEN OUT[6] := 1; END_IF
gst.p := __NEW(INT, 4); __DELETE(gst.p); IF gst.p = 0 THEN OUT[7] := 1; END_IF
ap[0] := __NEW(INT, 4); __DELETE(ap[0]); IF ap[0] = 0 THEN OUT[8] := 1; END_IF
ap[1] := __NEW(INT, 4); __DELETE(ap[1]); IF ap[1] = 0 THEN OUT[9] := 1; END_IF
END_PROGRAM
CONFIGURATION Cfg
VAR_GLOBAL gs : STRING[20]; gps : POINTER TO ST2; gp : POINTER TO INT; gst : ST2; END_VAR
RESOURCE R ON PLC
TASK T(INTERVAL := T#10ms, PRIORITY := 1);
PROGRAM inst WITH T : Main;
END_RESOURCE
END_CONFIGURATION
`;
        const out = run(
          source,
          Array.from({ length: 10 }, (_, i) => `OUT[${i}]`),
          { flags, config: true, count: 10 },
        );
        expect(out).toBe("1 90 1 3 1 90 1 1 1 1");
      },
    );
  },
);
