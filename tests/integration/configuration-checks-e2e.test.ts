// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * E2E: configurations, resources, program instances and the globals they
 * share build with g++ and give the values IEC 61131-3 requires.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile } from "../../src/index.js";
import type { CompileOptions } from "../../src/types.js";
import {
  hasGpp,
  createPCH,
  compileAndRunStandalone,
  compileWithGpp,
} from "./test-helpers.js";

const configuration = (
  globals: string,
  instances = "PROGRAM ia WITH T1 : PA;",
): string => `CONFIGURATION Cfg
${globals === "" ? "" : `VAR_GLOBAL ${globals} END_VAR`}
RESOURCE R ON PLC
TASK T1(INTERVAL := T#10ms, PRIORITY := 1);
${instances}
END_RESOURCE
END_CONFIGURATION
`;

const program = (declarations: string, body: string): string =>
  `PROGRAM PA\n${declarations}\n${body}\nEND_PROGRAM\n`;

const COUNTER = program("VAR n : INT; END_VAR", "n := n + 1;");

describe.skipIf(!hasGpp)("configurations — g++ e2e", () => {
  let tempDir: string;
  let pchPath: string;
  beforeAll(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-config-"));
    pchPath = createPCH(tempDir);
  });
  afterAll(() => fs.rmSync(tempDir, { recursive: true, force: true }));

  const build = (
    source: string,
    options: Partial<CompileOptions> = {},
  ): ReturnType<typeof compile> => {
    const result = compile(source, {
      headerFileName: "generated.hpp",
      ...options,
    });
    expect(result.errors).toEqual([]);
    return result;
  };
  let count = 0;
  /** The output of `statements`, run with the configuration `cfg`; the debug table builds too. */
  const run = (
    source: string,
    statements: string,
    options: Partial<CompileOptions> = {},
    config = "CFG",
  ): string => {
    const result = build(source, options);
    const testName = `config_${count++}`;
    const stdout = compileAndRunStandalone({
      tempDir,
      pchPath,
      headerCode: result.headerCode,
      cppCode: result.cppCode,
      testName,
      mainCode: `#include <iostream>
int main() {
  static strucpp::Configuration_${config} cfg;
  (void)cfg;
  ${statements}
  return 0;
}`,
    });
    expect(
      compileWithGpp({
        tempDir,
        pchPath,
        headerCode: result.headerCode,
        cppCode: result.debugTableCpp!,
        testName: `${testName}_debug`,
      }),
    ).toEqual({ success: true });
    return stdout;
  };

  describe("a METHOD and a VAR_EXTERNAL", () => {
    const block = (methods: string, declarations = ""): string =>
      `FUNCTION_BLOCK FB\n${declarations}\n${methods}\nEND_FUNCTION_BLOCK\n`;

    it("reads and writes the global through the METHOD's own VAR_EXTERNAL", () => {
      const source = `TYPE S1 : STRUCT a : INT; b : ARRAY[0..2] OF INT; END_STRUCT; END_TYPE
${block(`METHOD PUBLIC M : INT
VAR_EXTERNAL c : INT; s : S1; t : STRING; END_VAR
VAR l : INT := c; END_VAR
c := c + 1; s.a := s.a + 2; s.b[1] := 7; t := CONCAT(t, 'x');
M := l * 10 + c;
END_METHOD`)}${program("VAR f : FB; n : INT; END_VAR", "n := f.M();")}${configuration("c : INT := 4; s : S1; t : STRING := 'a';")}`;
      expect(
        run(
          source,
          `cfg.IA.run(); cfg.IA.run();
  std::cout << cfg.IA.N.get() << " " << strucpp::C.read().get() << " " << strucpp::S.value.A.get()
            << " " << strucpp::S.value.B[1].get() << " " << strucpp::T.value.get().c_str();`,
        ),
      ).toBe("56 6 4 7 axx");
    });

    it("keeps a block member that a METHOD's VAR_EXTERNAL hides", () => {
      const source = `${block(
        `METHOD PUBLIC M : INT
VAR_EXTERNAL c : INT; END_VAR
c := c + 1; M := c;
END_METHOD
METHOD PUBLIC N : INT
N := c;
END_METHOD`,
        "VAR c : INT := 1; END_VAR",
      )}${program("VAR f : FB; n : INT; m : INT; END_VAR", "n := f.M(); m := f.N();")}${configuration("c : INT := 4;")}`;
      expect(
        run(
          source,
          `cfg.IA.run(); std::cout << cfg.IA.N.get() << " " << cfg.IA.M.get();`,
        ),
      ).toBe("5 1");
    });

    it.each([
      ["VAR c : INT := 9; END_VAR", "f.M()"],
      ["VAR_INPUT c : INT; END_VAR", "f.M(c := 9)"],
      ["VAR_INST c : INT := 9; END_VAR", "f.M()"],
    ])("lets a METHOD's %s hide the block's VAR_EXTERNAL", (own, call) => {
      const source = `${block(
        `METHOD PUBLIC M : INT
${own}
c := c + 1; M := c;
END_METHOD
METHOD PUBLIC N : INT
N := c;
END_METHOD`,
        "VAR_EXTERNAL c : INT; END_VAR",
      )}${program("VAR f : FB; n : INT; m : INT; END_VAR", `n := ${call}; m := f.N();`)}${configuration("c : INT := 4;")}`;
      expect(
        run(
          source,
          `cfg.IA.run(); std::cout << cfg.IA.N.get() << " " << cfg.IA.M.get();`,
        ),
      ).toBe("10 4");
    });

    it("works in a PROGRAM's METHOD", () => {
      const source = `${program(
        "METHOD M : INT\nVAR_EXTERNAL c : INT; END_VAR\nc := c + 1; M := c;\nEND_METHOD\nVAR n : INT; END_VAR",
        "n := M();",
      )}${configuration("c : INT := 4;")}`;
      expect(
        run(source, `cfg.IA.run(); std::cout << cfg.IA.N.get();`, {
          features: ["+program_methods"],
        }),
      ).toBe("5");
    });
  });

  describe("program instances", () => {
    it("runs one instance name in two RESOURCEs", () => {
      const source = `${COUNTER}CONFIGURATION Cfg
RESOURCE R1 ON PLC
TASK T1(INTERVAL := T#10ms, PRIORITY := 1);
PROGRAM ia WITH T1 : PA;
PROGRAM R1__ia WITH T1 : PA;
END_RESOURCE
RESOURCE R2 ON PLC
TASK T1(INTERVAL := T#10ms, PRIORITY := 1);
PROGRAM ia WITH T1 : PA;
END_RESOURCE
END_CONFIGURATION
`;
      expect(
        run(
          source,
          `auto* r = cfg.get_resources();
  r[1].tasks[0].programs[0]->run(); r[1].tasks[0].programs[0]->run(); r[0].tasks[0].programs[0]->run();
  std::cout << cfg.R1__IA_.N.get() << cfg.R1__IA.N.get() << cfg.R2__IA.N.get();`,
        ),
      ).toBe("102");
      const paths = build(source).debugMap?.leaves.map((l) => l.path);
      expect(paths).toEqual(["R1.IA.N", "R1__IA.N", "R2.IA.N"]);
    });

    it("tells an instance from a global of its name", () => {
      const source = `${program("VAR_EXTERNAL ib : INT; END_VAR", "ib := ib + 1;")}PROGRAM PB
VAR n : INT; END_VAR
n := 7;
END_PROGRAM
${configuration("ib : INT := 2;", "PROGRAM ia WITH T1 : PA; PROGRAM ib WITH T1 : PB;")}`;
      expect(
        run(
          source,
          `cfg.IA.run(); cfg.IB.run();
  std::cout << strucpp::IB.read().get() << cfg.IB.N.get();`,
        ),
      ).toBe("37");
    });

    it("gives a RESOURCE without a TASK a default one of the lowest priority", () => {
      const source = `${COUNTER}CONFIGURATION Cfg
RESOURCE R1 ON PLC
PROGRAM ia : PA;
PROGRAM ib : PA;
END_RESOURCE
RESOURCE R2 ON PLC
END_RESOURCE
END_CONFIGURATION
`;
      expect(build(source).warnings).toEqual([]);
      expect(
        run(
          source,
          `auto* r = cfg.get_resources();
  auto& t = r[0].tasks[0];
  for (size_t i = 0; i < t.program_count; ++i) t.programs[i]->run();
  std::cout << cfg.get_resource_count() << r[0].task_count << r[1].task_count << (r[1].tasks == nullptr)
            << " " << t.name << " " << t.priority << " " << cfg.IA.N.get() << cfg.IB.N.get();`,
        ),
      ).toBe("2101 DEFAULT 65535 11");
    });

    it("builds a CONFIGURATION without a RESOURCE", () => {
      expect(
        run(
          `${COUNTER}CONFIGURATION Cfg\nEND_CONFIGURATION\n`,
          `std::cout << cfg.get_resource_count() << (cfg.get_resources() == nullptr);`,
        ),
      ).toBe("01");
    });

    it("builds the debug table of the first of two CONFIGURATIONs", () => {
      const source = `${COUNTER}${configuration("", "PROGRAM ia WITH T1 : PA;")}${configuration("", "PROGRAM ib WITH T1 : PA;").replace("Cfg", "C2")}`;
      expect(run(source, `cfg.IA.run(); std::cout << cfg.IA.N.get();`)).toBe(
        "1",
      );
      expect(build(source).debugMap?.leaves.map((l) => l.path)).toEqual([
        "IA.N",
      ]);
    });

    it.each([
      ["VAR p : PB; END_VAR", "p(a := 3); n := p.o;"],
      ["VAR p : ARRAY[0..1] OF PB; END_VAR", "p[1](a := 3); n := p[1].o;"],
      ["VAR f : FB; END_VAR", "f(); n := f.n;"],
    ])("gives a variable of a PROGRAM type its globals: %s", (own, body) => {
      const source = `PROGRAM PB
VAR_INPUT a : INT; END_VAR
VAR_OUTPUT o : INT; END_VAR
VAR_EXTERNAL c : INT; END_VAR
VAR i : INT := c; END_VAR
o := a + c * 10 + i * 100;
END_PROGRAM
FUNCTION_BLOCK FB
VAR p : PB; n : INT; END_VAR
p(a := 3); n := p.o;
END_FUNCTION_BLOCK
${program(`VAR n : INT; END_VAR\n${own}`, body)}${configuration("c : INT := 4;")}`;
      expect(run(source, `cfg.IA.run(); std::cout << cfg.IA.N.get();`)).toBe(
        "443",
      );
    });
  });

  it("binds a located VAR CONSTANT of a PROGRAM to its storage", () => {
    const source = `${program("VAR CONSTANT k AT %MW21 : INT := 3; END_VAR\nVAR n : INT; END_VAR", "n := k;")}${configuration("")}`;
    expect(
      run(
        source,
        `cfg.IA.run(); std::cout << cfg.IA.N.get();
  *static_cast<int16_t*>(strucpp::locatedVars[0].pointer) = 8;
  cfg.IA.run(); std::cout << cfg.IA.N.get();`,
      ),
    ).toBe("38");
  });

  describe("variables named like a runtime type", () => {
    it("builds members, locals, parameters, fields, METHODs and globals", () => {
      const source = `TYPE SS : STRUCT IEC_INT : INT; r : ARRAY[0..1] OF INT; END_STRUCT; END_TYPE
FUNCTION F : INT
VAR_INPUT IEC_INT : INT; b : INT; END_VAR
VAR IEC_BOOL : BOOL; q : BOOL; END_VAR
q := IEC_BOOL; F := IEC_INT * 10 + b;
END_FUNCTION
FUNCTION_BLOCK FB
VAR_INPUT IEC_INT : INT; END_VAR
VAR_OUTPUT IEC_BOOL : BOOL; END_VAR
VAR a : ARRAY[0..1] OF INT; q : BOOL; END_VAR
METHOD PUBLIC M : INT
VAR_INPUT IEC_REF_TO : INT; END_VAR
VAR_EXTERNAL IEC_WORD : INT; END_VAR
VAR w : WORD; r : REF_TO INT; END_VAR
IEC_WORD := IEC_WORD + 1; r := REF(a[0]); M := IEC_REF_TO + IEC_WORD;
END_METHOD
METHOD PUBLIC IEC_DINT : DINT
IEC_DINT := 5;
END_METHOD
a[1] := IEC_INT; IEC_BOOL := a[1] > 2; q := IEC_BOOL;
END_FUNCTION_BLOCK
${program(
  `VAR IEC_INT : INT; IEC_STRING : INT; t : STRING; fb1 : FB; s : SS := (IEC_INT := 6); d : DINT; o : BOOL; n : ARRAY[0..3] OF INT; END_VAR
VAR_EXTERNAL IEC_WORD : INT; END_VAR
VAR w : WORD; k : INT := IEC_WORD; END_VAR`,
  `IEC_INT := 3; IEC_STRING := 4; fb1(IEC_INT := IEC_INT, IEC_BOOL => o);
n[0] := F(IEC_INT := 1, b := 2); n[1] := fb1.M(IEC_REF_TO := 30); n[2] := s.IEC_INT; n[3] := IEC_WORD + k; d := fb1.IEC_DINT();`,
)}${configuration("IEC_WORD : INT := 2; IEC_STRING : INT;")}`;
      const main = `cfg.IA.run();
  for (int i = 0; i < 4; ++i) std::cout << cfg.IA.N[i].get() << " ";
  std::cout << cfg.IA.O.get() << " " << cfg.IA.D.get();`;
      expect(run(source, main)).toBe("12 33 6 5 1 5");
    });
  });

  describe("a REAL constant in the list of an integer ARRAY", () => {
    it("is stored as the scalar initial value is", () => {
      const source = `TYPE AI : INT; END_TYPE
TYPE SR : INT(0..5); END_TYPE
TYPE S2 : STRUCT b : ARRAY[0..1] OF INT := [1.5, 2]; END_STRUCT; END_TYPE
TYPE AA : ARRAY[0..1] OF INT := [1.5, 2]; END_TYPE
FUNCTION F : INT
VAR_INPUT x : ARRAY[0..1] OF INT; END_VAR
F := x[0];
END_FUNCTION
${program(
  `VAR n : ARRAY[0..12] OF INT; i : INT := 1.5;
a : ARRAY[0..1] OF INT := [1.5, 2]; b : ARRAY[0..1] OF INT := [-1.5, 2]; c : ARRAY[0..1] OF AI := [(1.5), 2];
d : ARRAY[0..1] OF SR := [1.5, 2]; e : S2; f : AA; g : S2 := (b := [1.5 + 1.0, 2]); h : ARRAY[0..1, 0..1] OF INT := [1.5, 2, 3, 4];
j : ARRAY[0..1] OF BYTE := [1.5, 2]; k : ARRAY[0..1] OF INT; r : ARRAY[0..1] OF REAL := [1.5, 2]; END_VAR`,
  `n[0] := i; n[1] := a[0]; n[2] := b[0]; n[3] := c[0]; n[4] := d[0]; n[5] := e.b[0]; n[6] := f[0]; n[7] := g.b[0];
n[8] := h[0, 0]; n[9] := BYTE_TO_INT(j[0]); k := [1.5, 2]; n[10] := k[0]; n[11] := F([2.5, 1]); n[12] := REAL_TO_INT(r[0] * 10.0);`,
)}${configuration("")}`;
      expect(
        run(
          source,
          `cfg.IA.run();
  for (int i = 0; i <= 12; ++i) std::cout << cfg.IA.N[i].get() << " ";`,
        ),
      ).toBe("1 1 -1 1 1 1 1 2 1 1 1 2 15");
    });

    it("is refused under strict", () => {
      const source = program(
        "VAR a : ARRAY[0..1] OF INT := [1.5, 2]; END_VAR",
        ";",
      );
      expect(
        compile(source, { strict: true }).errors.map((e) => e.message),
      ).toEqual([
        "Implicit conversion from REAL to INT is not allowed; use REAL_TO_INT",
      ]);
    });
  });
});
