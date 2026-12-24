// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * What a CONFIGURATION, RESOURCE and TASK may declare, which globals a program
 * instance reaches, locations (AT and direct addresses in bodies) and
 * VAR_EXTERNAL.
 */
import { describe, expect, it } from "vitest";
import { analyzeTestFile, compile, parseTestFile } from "../../src/index.js";
import { hasGpp, runE2ETestPipeline } from "./test-helpers.js";

const PROGRAM = `PROGRAM PA VAR a : INT; END_VAR a := 1; END_PROGRAM
`;
const RESOURCE = `RESOURCE R ON PLC
TASK T1(INTERVAL := T#10ms, PRIORITY := 1);
PROGRAM ia WITH T1 : PA;
END_RESOURCE
`;

/** Errors of `pous` in a CONFIGURATION that holds `globals` and one instance of PA. */
function errors(pous: string, globals = "", dialect?: "iec-3"): string[] {
  return compile(
    `${pous}
CONFIGURATION Cfg
${globals}
${RESOURCE}END_CONFIGURATION
`,
    dialect === undefined ? {} : { dialect },
  ).errors.map((e) => e.message);
}

describe("VAR_EXTERNAL and global of two ARRAY types", () => {
  it("names both types as written", () => {
    const global = "VAR_GLOBAL c : AA; END_VAR";
    const pou = (t: string): string => `TYPE AA : ARRAY[0..3] OF INT; END_TYPE
PROGRAM PA VAR_EXTERNAL c : ${t}; END_VAR END_PROGRAM`;
    expect(errors(pou("ARRAY[0..3] OF INT"), global)).toEqual([
      "Type mismatch for VAR_EXTERNAL 'c' in program 'PA': expected 'AA' but found 'ARRAY[0..3] OF INT'",
    ]);
    expect(errors(pou("AA"), global)).toEqual([]);
  });

  it("names them for a file-level global, a FUNCTION and a FUNCTION_BLOCK too", () => {
    for (const kind of ["FUNCTION F : INT", "FUNCTION_BLOCK F"]) {
      const end = `END_${kind.split(" ")[0]!}`;
      expect(
        compile(`TYPE AA : ARRAY[0..3] OF INT; END_TYPE
VAR_GLOBAL c : ARRAY[0..3] OF INT; END_VAR
${kind} VAR_EXTERNAL c : AA; END_VAR ${end}`).errors.map((e) => e.message),
      ).toEqual([
        expect.stringContaining("expected 'ARRAY[0..3] OF INT' but found 'AA'"),
      ]);
    }
  });
});

describe("what a CONFIGURATION, RESOURCE and TASK may declare", () => {
  it("refuses two TASKs or two RESOURCEs of one name", () => {
    const messages = compile(`${PROGRAM}CONFIGURATION Cfg
RESOURCE R ON PLC
TASK T1(INTERVAL := T#10ms, PRIORITY := 1);
TASK t1(INTERVAL := T#20ms, PRIORITY := 1);
PROGRAM ia WITH T1 : PA;
END_RESOURCE
RESOURCE r ON PLC
TASK T1(INTERVAL := T#10ms, PRIORITY := 1);
PROGRAM ib WITH T1 : PA;
END_RESOURCE
END_CONFIGURATION
`).errors.map((e) => `${e.line}: ${e.message}`);
    expect(messages).toEqual([
      "8: Duplicate RESOURCE declaration: 'Cfg' already has a RESOURCE 'R'",
      "5: Duplicate TASK declaration: 'Cfg.R' already has a TASK 'T1'",
    ]);
  });

  it("accepts one TASK name in two RESOURCEs", () => {
    expect(
      errors(
        PROGRAM,
        RESOURCE.replaceAll("RESOURCE R ", "RESOURCE R0 ").replace("ia", "ib"),
      ),
    ).toEqual([]);
  });

  it.each([
    "VAR",
    "VAR_INPUT",
    "VAR_OUTPUT",
    "VAR_IN_OUT",
    "VAR_TEMP",
    "VAR_EXTERNAL",
  ])("refuses a %s block in a CONFIGURATION", (block) => {
    expect(errors(PROGRAM, `${block} z : INT; END_VAR`)).toEqual([
      `CONFIGURATION 'Cfg' declares a ${block} block; a CONFIGURATION declares only VAR_GLOBAL`,
    ]);
  });

  it("refuses contradicting qualifiers on a CONFIGURATION or RESOURCE global", () => {
    for (const [qualifiers, message] of [
      ["CONSTANT RETAIN", "Variable cannot be both RETAIN and CONSTANT"],
      ["RETAIN NON_RETAIN", "Variable cannot be both RETAIN and NON_RETAIN"],
      [
        "CONSTANT NON_RETAIN",
        "Variable cannot be both CONSTANT and NON_RETAIN",
      ],
    ]) {
      const global = `VAR_GLOBAL ${qualifiers} g : INT := 4; END_VAR`;
      expect(errors(PROGRAM, global)).toEqual([message]);
      expect(
        compile(
          `${PROGRAM}CONFIGURATION Cfg ${RESOURCE.replace("PLC\n", `PLC ${global}\n`)}END_CONFIGURATION`,
        ).errors.map((e) => e.message),
      ).toEqual([message]);
    }
    for (const qualifier of ["CONSTANT", "RETAIN", "NON_RETAIN"]) {
      expect(
        errors(PROGRAM, `VAR_GLOBAL ${qualifier} g : INT := 4; END_VAR`),
      ).toEqual([]);
    }
  });

  it("says what IEC 61131-3 does with a program that has no task", () => {
    const { errors: refused, warnings } = compile(
      `${PROGRAM}CONFIGURATION Cfg ${RESOURCE.replace(" WITH T1", "")}END_CONFIGURATION`,
    );
    expect(refused).toEqual([]);
    expect(warnings.map((w) => w.message)).toEqual([
      "Program instance 'ia' has no task assignment, assigned to 'T1'; IEC 61131-3 runs it at the lowest priority instead, so name a task with WITH",
    ]);
  });
});

describe("a global of another RESOURCE", () => {
  const reach = (pous: string): string[] =>
    compile(`${pous}
CONFIGURATION Cfg
RESOURCE R1 ON PLC
VAR_GLOBAL q1 : INT; END_VAR
TASK T1(INTERVAL := T#10ms, PRIORITY := 1);
END_RESOURCE
RESOURCE R2 ON PLC
TASK T2(INTERVAL := T#10ms, PRIORITY := 1);
PROGRAM ia WITH T2 : PA;
END_RESOURCE
END_CONFIGURATION
`).errors.map((e) => e.message);
  const FN = `FUNCTION FN : INT VAR_EXTERNAL q1 : INT; END_VAR q1 := q1 + 1; FN := q1; END_FUNCTION
`;
  const REFUSED = [
    "Program instance 'ia' of RESOURCE 'R2' reaches 'q1', a global of RESOURCE 'R1', through FUNCTION 'FN'",
  ];

  it("is not reached through a FUNCTION the program calls", () => {
    expect(
      reach(`${FN}PROGRAM PA VAR a : INT; END_VAR a := FN(); END_PROGRAM`),
    ).toEqual(REFUSED);
    // In an initial value, through another FUNCTION, a METHOD and an ACTION
    expect(
      reach(`${FN}PROGRAM PA VAR a : INT := FN(); END_VAR END_PROGRAM`),
    ).toEqual(REFUSED);
    expect(
      reach(`${FN}FUNCTION FM : INT FM := FN(); END_FUNCTION
FUNCTION_BLOCK FB METHOD PUBLIC M : INT M := FM(); END_METHOD END_FUNCTION_BLOCK
PROGRAM PA VAR a : INT; f : FB; END_VAR a := f.M(); END_PROGRAM`),
    ).toEqual(REFUSED);
  });

  it("is refused only where the FUNCTION is called", () => {
    expect(
      reach(`${FN}PROGRAM PA VAR a : INT; END_VAR a := 1; END_PROGRAM`),
    ).toEqual([]);
    // A block instance of the FUNCTION's name hides it
    expect(
      reach(`${FN}FUNCTION_BLOCK FB END_FUNCTION_BLOCK
PROGRAM PA VAR FN : FB; END_VAR FN(); END_PROGRAM`),
    ).toEqual([]);
  });
});

describe("an initial value on a VAR_EXTERNAL", () => {
  const MESSAGE =
    "VAR_EXTERNAL 'c' cannot have an initial value: the VAR_GLOBAL it names has it";
  const VALUE = "VAR_EXTERNAL c : INT := 5; END_VAR";

  it("is refused in each POU, for each kind of global", () => {
    for (const pou of [
      `PROGRAM PA ${VALUE} END_PROGRAM`,
      `FUNCTION F : INT ${VALUE} F := c; END_FUNCTION ${PROGRAM}`,
      `FUNCTION_BLOCK F ${VALUE} END_FUNCTION_BLOCK ${PROGRAM}`,
      `PROGRAM PA ${VALUE.replace("EXTERNAL", "EXTERNAL CONSTANT")} END_PROGRAM`,
    ]) {
      expect(errors(pou, "VAR_GLOBAL c : INT := 4; END_VAR")).toEqual([
        MESSAGE,
      ]);
      expect(errors(`VAR_GLOBAL c : INT := 4; END_VAR ${pou}`)).toEqual([
        MESSAGE,
      ]);
    }
  });
});

describe("AT where it has no effect", () => {
  const PLACES =
    "Located variables can only be declared in PROGRAM or VAR_GLOBAL scope.";

  it("is refused in a FUNCTION, METHOD and PROPERTY, which the message names", () => {
    expect(
      errors(`FUNCTION F : INT VAR a AT %MW1 : INT; END_VAR F := a; END_FUNCTION
FUNCTION_BLOCK B
VAR w AT %MW5 : INT; END_VAR
METHOD M : INT VAR m1 AT %MW2 : INT; END_VAR M := m1; END_METHOD
PROPERTY P : INT GET VAR p1 AT %MW3 : INT; END_VAR P := p1; END_GET END_PROPERTY
END_FUNCTION_BLOCK
${PROGRAM}`).sort(),
    ).toEqual([
      `Located variable 'a' at %MW1 not allowed in FUNCTION 'F'. ${PLACES}`,
      `Located variable 'm1' at %MW2 not allowed in METHOD 'B.M'. ${PLACES}`,
      `Located variable 'p1' at %MW3 not allowed in PROPERTY 'B.P'. ${PLACES}`,
      `Located variable 'w' at %MW5 not allowed in FUNCTION_BLOCK 'B'. ${PLACES}`,
    ]);
  });

  it("is refused on a STRUCT or UNION field", () => {
    expect(
      errors(
        `TYPE S : STRUCT a AT %MW0 : INT; END_STRUCT; END_TYPE ${PROGRAM}`,
      ),
    ).toEqual([
      "Field 'a' of STRUCT 'S' cannot have a location ('AT %MW0'); locate a variable instead",
    ]);
    expect(
      errors(`TYPE S : STRUCT a AT %I* : INT; END_STRUCT; END_TYPE ${PROGRAM}`),
    ).toEqual([]);
  });

  it("takes a bit number only at a bit address", () => {
    const at = (address: string, type: string): string[] =>
      errors(`PROGRAM PA VAR a AT ${address} : ${type}; END_VAR END_PROGRAM`);
    expect(at("%IW2.5", "INT")).toEqual([
      "Invalid address format: %IW2.5; only a bit address (size X) has a bit number, one of size W has none",
    ]);
    expect(at("%IX1.2.3", "BOOL")).toEqual([
      "Invalid address format: %IX1.2.3; an address of more than a byte and a bit number is not supported",
    ]);
    expect(at("%IX2.5", "BOOL")).toEqual([]);
    expect(at("%I2.5", "BOOL")).toEqual([]);
  });

  it("names the size letter as it is beside a variable of that name", () => {
    expect(
      errors(
        "PROGRAM PA VAR d : INT; q AT %MD0 : INT; END_VAR d := q; END_PROGRAM",
      ),
    ).toEqual([
      "Type 'INT' is not compatible with address size D of '%MD0'. Expected one of: DWORD, DINT, UDINT, REAL",
    ]);
  });
});

const TESTED = `TYPE Pt : STRUCT x : INT; y : INT; END_STRUCT END_TYPE
VAR_GLOBAL f : INT := 8; END_VAR
PROGRAM PA VAR_EXTERNAL s : INT; END_VAR s := s + 1; END_PROGRAM
CONFIGURATION Cfg
VAR_GLOBAL s : INT := 3; p : Pt := (x := 1, y := 2); a : ARRAY[0..2] OF INT := [4, 5, 6]; END_VAR
VAR_GLOBAL CONSTANT k : INT := 9; END_VAR
${RESOURCE}END_CONFIGURATION
`;

describe("VAR_EXTERNAL in a test file", () => {
  const testErrors = (test: string): string[] => {
    const result = compile(TESTED, { isTestBuild: true });
    expect(result.errors).toEqual([]);
    const parsed = parseTestFile(test, "t.st");
    expect(parsed.errors).toEqual([]);
    return analyzeTestFile(
      parsed.testFile!,
      result.symbolTables!,
      result.ast,
    ).errors.map((e) => e.message);
  };

  it.skipIf(!hasGpp)("names the global of the sources", () => {
    const { stdout, exitCode } = runE2ETestPipeline({
      sourceST: TESTED,
      testST: `SETUP
VAR_EXTERNAL a : ARRAY[0..2] OF INT; END_VAR
VAR base : INT := a[2]; END_VAR
a[1] := a[1] + 10;
END_SETUP
TEARDOWN
a[0] := 40;
END_TEARDOWN
TEST 'first'
VAR_EXTERNAL s : INT; p : Pt; f : INT; END_VAR
VAR_EXTERNAL CONSTANT k : INT; END_VAR
VAR prg : PA; copied : INT := s; END_VAR
ASSERT_EQ(s, 3);
ASSERT_EQ(copied, 3);
prg();
ASSERT_EQ(s, 4);
s := 20;
p.y := 7;
ASSERT_EQ(f, 8);
ASSERT_EQ(k, 9);
ASSERT_EQ(base, 6);
ASSERT_EQ(a[1], 15);
END_TEST
TEST 'second'
VAR_EXTERNAL s : INT; p : Pt; END_VAR
ASSERT_EQ(s, 20);
ASSERT_EQ(p.y, 7);
ASSERT_EQ(a[0], 40);
END_TEST
`,
      testFileName: "externals.st",
      isTestBuild: true,
      tempDirPrefix: "strucpp-test-externals-",
      passSourceAst: true,
    });
    expect(stdout).toContain("2 passed");
    expect(exitCode).toBe(0);
  });

  it("is refused where it names no global, or one of another type", () => {
    const of = (declaration: string): string[] =>
      testErrors(`TEST 'ext' ${declaration} END_TEST`);
    expect(of("VAR_EXTERNAL zork : DINT; END_VAR")).toEqual([
      expect.stringMatching(
        /^VAR_EXTERNAL 'ZORK' in TEST 'ext' has no matching VAR_GLOBAL declaration$/i,
      ),
    ]);
    expect(of("VAR_EXTERNAL s : DINT; END_VAR")).toEqual([
      "Type mismatch for VAR_EXTERNAL 's' in TEST 'ext': expected 'INT' but found 'DINT'",
    ]);
    expect(of("VAR_EXTERNAL a : ARRAY[0..1] OF INT; END_VAR")).toEqual([
      "Type mismatch for VAR_EXTERNAL 'a' in TEST 'ext': expected 'ARRAY[0..2] OF INT' but found 'ARRAY[0..1] OF INT'",
    ]);
    expect(of("VAR_EXTERNAL s : INT := 5; END_VAR")).toEqual([
      "VAR_EXTERNAL 's' cannot have an initial value: the VAR_GLOBAL it names has it",
    ]);
    expect(of("VAR_EXTERNAL CONSTANT s : INT; END_VAR s := 1;")).toEqual([
      expect.stringContaining("Cannot assign to CONSTANT variable"),
    ]);
    expect(of("VAR a AT %MW1 : INT; END_VAR")).toEqual([
      "Located variable 'a' at %MW1 not allowed in TEST 'ext': a test has no process image",
    ]);
  });

  it("is refused where a variable of SETUP hides the global", () => {
    expect(
      testErrors(`SETUP VAR s : INT; END_VAR END_SETUP
TEST 'ext' VAR_EXTERNAL s : INT; END_VAR END_TEST`),
    ).toEqual([
      "VAR_EXTERNAL 's' in TEST 'ext' is hidden by the variable 's' of SETUP; rename that variable",
    ]);
  });
});

describe("forms of a CONFIGURATION that are not supported", () => {
  const at = (from: string, to: string, blocks = ""): string[] =>
    compile(
      `${PROGRAM}CONFIGURATION Cfg
${blocks}${RESOURCE.replace(from, to)}END_CONFIGURATION
`,
    ).errors.map((e) => `${e.line}: ${e.message}`);

  it("are refused by name, once", () => {
    expect(at(": PA;", ": PA(x := a, y => %QW1, f WITH T1);")).toEqual([
      "5: The connections of program instance 'ia' are not supported; connect the PROGRAM by VAR_EXTERNAL",
    ]);
    expect(at("PROGRAM ia", "PROGRAM RETAIN ia")).toEqual([
      "5: RETAIN of program instance 'ia' is not supported; declare the variables of the PROGRAM RETAIN",
    ]);
    expect(
      at(
        "",
        "",
        "VAR_ACCESS a1 : R.ia.a : INT READ_WRITE; a2 : %IX1.1 : BOOL; END_VAR\n",
      ),
    ).toEqual(["3: VAR_ACCESS is not supported"]);
    expect(
      at(
        "",
        "",
        "VAR_CONFIG R.ia.a AT %IW2 : INT := 5; R.ia.b[1] : INT := 5; END_VAR\n",
      ),
    ).toEqual([
      "3: VAR_CONFIG is not supported; give a variable its location and initial value where it is declared",
    ]);
    expect(
      at(
        "",
        "",
        "TASK T0(INTERVAL := T#1s, PRIORITY := 1);\nPROGRAM ix WITH T0 : PA;\n",
      ),
    ).toEqual([
      "3: A TASK or PROGRAM directly in a CONFIGURATION is not supported; declare it in a RESOURCE",
    ]);
  });

  it("leave the names VAR_ACCESS and VAR_CONFIG free", () => {
    expect(
      errors(
        "PROGRAM PA VAR var_access, var_config : INT; END_VAR var_access := var_config; END_PROGRAM",
      ),
    ).toEqual([]);
  });
});
