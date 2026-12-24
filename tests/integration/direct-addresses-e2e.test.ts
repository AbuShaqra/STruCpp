// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * Direct addresses without a name: `%QW2 := %IW6;` in a body and
 * `VAR AT %IW6 : INT; END_VAR`. One address is one location for every POU.
 */
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { compile } from "../../src/index.js";
import { compileAndRunStandalone, createPCH, hasGpp } from "./test-helpers.js";

const configuration = (globals = "", instances = ""): string => `
CONFIGURATION Cfg
${globals}
RESOURCE R ON PLC
TASK T1(INTERVAL := T#10ms, PRIORITY := 1);
PROGRAM ia WITH T1 : PA;
${instances}
END_RESOURCE
END_CONFIGURATION
`;

const errors = (source: string, dialect?: "iec-3"): string[] =>
  compile(source, dialect === undefined ? {} : { dialect }).errors.map(
    (e) => e.message,
  );

/** The storage of a location: `at<uint16_t>(LocatedArea::Input, LocatedSize::Word, 6)`. */
const MAIN = `#include <iostream>
#include <cstdlib>
using namespace strucpp;
template <typename T> T& at(LocatedArea a, LocatedSize s, unsigned byte, unsigned bit = 0) {
    T* found = nullptr;
    for (uint32_t i = 0; i < locatedVarsCount; ++i) {
        LocatedVar& v = locatedVars[i];
        if (v.area != a || v.size != s || v.byte_index != byte || v.bit_index != bit) continue;
        if (found != nullptr) { std::cout << "twice"; std::exit(1); }
        found = static_cast<T*>(v.pointer);
    }
    if (found == nullptr) { std::cout << "missing"; std::exit(1); }
    return *found;
}
static uint16_t& iw(unsigned n) { return at<uint16_t>(LocatedArea::Input, LocatedSize::Word, n); }
static uint16_t& qw(unsigned n) { return at<uint16_t>(LocatedArea::Output, LocatedSize::Word, n); }
static uint16_t& mw(unsigned n) { return at<uint16_t>(LocatedArea::Memory, LocatedSize::Word, n); }
static bool& ix(unsigned n, unsigned b) { return at<bool>(LocatedArea::Input, LocatedSize::Bit, n, b); }
static bool& qx(unsigned n, unsigned b) { return at<bool>(LocatedArea::Output, LocatedSize::Bit, n, b); }
`;

describe.skipIf(!hasGpp)("direct addresses, run", () => {
  let tempDir: string;
  let pchPath: string;
  let count = 0;
  beforeAll(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-direct-"));
    pchPath = createPCH(tempDir);
  });
  afterAll(() => fs.rmSync(tempDir, { recursive: true, force: true }));

  const run = (
    source: string,
    body: string,
    options: { dialect?: "iec-3"; threaded?: boolean } = {},
  ): string => {
    const result = compile(source, {
      headerFileName: "generated.hpp",
      ...(options.dialect !== undefined ? { dialect: options.dialect } : {}),
    });
    expect(result.errors).toEqual([]);
    return compileAndRunStandalone({
      tempDir,
      pchPath,
      headerCode: result.headerCode,
      cppCode: result.cppCode,
      testName: `direct_${count++}`,
      mainCode: `${MAIN}int main() {\n${body}\nstd::cout << std::endl;\nreturn 0;\n}\n`,
      ...(options.threaded === true
        ? { extraFlags: ["-DSTRUCPP_THREADED", "-pthread"] }
        : {}),
    });
  };

  const ONE_PROGRAM = `PROGRAM PA
VAR a : WORD; b : BOOL; END_VAR
%QW2 := %IW6;
%QX0.1 := %IX0.0 AND NOT %ix0.7;
a := %QW2 OR 16#8000;
%QW10 := a;
%QW9 := %QW10;
IF %IX0.0 THEN %QW11 := %QW11 + 1; END_IF
END_PROGRAM
`;
  const ONE_PROGRAM_MAIN = (program: string): string => `
iw(6) = 5; ix(0, 0) = true;
${program}.run(); ${program}.run();
std::cout << qw(2) << ' ' << qx(0, 1) << ' ' << qw(9) << ' ' << qw(10) << ' ' << qw(11);
ix(0, 7) = true; ${program}.run();
std::cout << ' ' << qx(0, 1);`;

  it("reads and writes them in a PROGRAM, with and without a CONFIGURATION", () => {
    const expected = "5 1 32773 32773 2 0";
    expect(run(ONE_PROGRAM, `Program_PA p;${ONE_PROGRAM_MAIN("p")}`)).toBe(
      expected,
    );
    for (const options of [
      {},
      { dialect: "iec-3" },
      { threaded: true },
    ] as const) {
      expect(
        run(
          ONE_PROGRAM + configuration(),
          `static Configuration_CFG c;${ONE_PROGRAM_MAIN("c.IA")}`,
          options,
        ),
      ).toBe(expected);
    }
  });

  it("is one location in each PROGRAM, FUNCTION, FUNCTION_BLOCK, METHOD, PROPERTY and ACTION", () => {
    const source = `FUNCTION F : WORD F := %IW6; %MW1 := %MW1 + 1; END_FUNCTION
FUNCTION_BLOCK B
METHOD PUBLIC M : WORD M := %IW6 + 1; %MW1 := %MW1 + 10; END_METHOD
PROPERTY P : WORD GET P := %QW2; END_GET SET %QW2 := P; END_SET END_PROPERTY
ACTION AC : %MW1 := %MW1 + 100; END_ACTION
%MW1 := %MW1 + 1000;
END_FUNCTION_BLOCK
FUNCTION_BLOCK C EXTENDS B
METHOD PUBLIC N : WORD N := %IW6 + 2; END_METHOD
%QW4 := %IW6; SUPER^();
END_FUNCTION_BLOCK
PROGRAM PA
VAR c1, c2 : C; w1, w2, w3, w4 : WORD; END_VAR
w1 := F(); c1(); c2(); w2 := c1.M(); w3 := c1.N(); c1.P := 9; w4 := c2.P; c1.AC();
END_PROGRAM
PROGRAM PB VAR w : WORD; END_VAR w := %MW1; END_PROGRAM
${configuration("", "PROGRAM ib WITH T1 : PB; PROGRAM ic WITH T1 : PB;")}`;
    const main = `static Configuration_CFG c;
iw(6) = 40;
c.IA.run(); c.IB.run(); c.IC.run();
std::cout << c.IA.W1.get() << ' ' << c.IA.W2.get() << ' ' << c.IA.W3.get() << ' ' << c.IA.W4.get() << ' '
          << qw(2) << ' ' << qw(4) << ' ' << mw(1) << ' ' << c.IB.W.get() << ' ' << c.IC.W.get();`;
    const expected = "40 41 42 9 9 40 2111 2111 2111";
    expect(run(source, main)).toBe(expected);
    expect(run(source, main, { threaded: true })).toBe(expected);
  });

  it("is the variable declared at the address, with its type", () => {
    // Without a name, by name, and an element of a located array
    const source = `FUNCTION F : INT F := %QW7; END_FUNCTION
PROGRAM PA
VAR AT %IW6 : INT; x AT %MW10 : ARRAY[1..4] OF INT; r, s : INT; END_VAR
r := %IW6 / 2; %MW11 := r; x[4] := -3; s := %MW13; %QW7 := F() - 1; g := g * 2;
END_PROGRAM
${configuration("VAR_GLOBAL AT %QW7 : INT := 4; g AT %QW8 : INT := 21; END_VAR")}`.replace(
      "PROGRAM PA\n",
      "PROGRAM PA\nVAR_EXTERNAL g : INT; END_VAR\n",
    );
    expect(
      run(
        source,
        `static Configuration_CFG c;
iw(6) = static_cast<uint16_t>(-8);
c.IA.run();
std::cout << c.IA.R.get() << ' ' << static_cast<int16_t>(mw(11)) << ' ' << c.IA.S.get() << ' ' << qw(7) << ' ' << qw(8);`,
      ),
    ).toBe("-4 -4 -3 3 42");
  });

  it("takes them as a variable: reference, in-out, output, CASE and top-level ACTION", () => {
    const source = `FUNCTION F : INT VAR_IN_OUT a : WORD; END_VAR VAR_OUTPUT o : BOOL; END_VAR
a := a + 1; o := TRUE; F := 1;
END_FUNCTION
PROGRAM PA
VAR r : REFERENCE TO WORD; rr : REF_TO WORD; p : POINTER TO WORD; i : INT; END_VAR
r REF= %QW2; r := 4; rr := REF(%QW3); rr^ := 6; p := ADR(%QW4); p^ := 7;
i := F(a := %QW2, o => %QX0.0);
CASE %IW9 OF 1: %QW5 := 1; ELSE %QW5 := 2; END_CASE
AC();
END_PROGRAM
ACTION PA.AC: %QW6 := %QW2 * 2; END_ACTION
${configuration()}`;
    expect(
      run(
        source,
        `static Configuration_CFG c; c.IA.run();
std::cout << qw(2) << ' ' << qw(3) << ' ' << qw(4) << ' ' << qx(0, 0) << ' ' << qw(5) << ' ' << qw(6);`,
      ),
    ).toBe("5 6 7 1 2 10");
  });

  it("takes them in Instruction List", () => {
    expect(
      run(
        `PROGRAM PA
VAR x : WORD; END_VAR
LD %IW6
ST %QW2
LD %IX0.0
S %QX0.1
END_PROGRAM
${configuration()}`,
        `static Configuration_CFG c; iw(6) = 77; ix(0, 0) = true; c.IA.run();
std::cout << qw(2) << ' ' << qx(0, 1);`,
      ),
    ).toBe("77 1");
  });
});

describe("direct addresses, checks", () => {
  it("warns at a use in a body under iec-3 only, once per POU and address", () => {
    const source = `PROGRAM PA VAR AT %IW6 : WORD; END_VAR
%QW2 := %IW6; %QW2 := %IW6;
END_PROGRAM${configuration()}`;
    expect(compile(source).warnings).toEqual([]);
    expect(
      compile(source, { dialect: "iec-3" }).warnings.map(
        (w) => `${w.line}:${w.column} ${w.message}`,
      ),
    ).toEqual(
      ["2:1 %QW2", "2:9 %IW6"].map((at) => {
        const [place, address] = at.split(" ");
        return `${place} The direct address ${address} in a body is deprecated in IEC 61131-3 Ed. 3; declare a variable AT ${address} and use its name`;
      }),
    );
  });

  it("checks the type of the address and names it as written", () => {
    expect(
      errors(`PROGRAM PA VAR s : STRING; END_VAR s := %IW6; END_PROGRAM`),
    ).toEqual(["Cannot assign WORD to STRING"]);
    expect(
      errors(`PROGRAM PA VAR AT %IW6 : DINT; END_VAR END_PROGRAM`),
    ).toEqual([
      "Type 'DINT' is not compatible with address size W of '%IW6'. Expected one of: WORD, INT, UINT",
    ]);
    expect(
      errors(
        `PROGRAM PA VAR AT %IW6 : INT; b AT %IW6 : INT; END_VAR END_PROGRAM`,
      ),
    ).toEqual(["Duplicate address %IW6: variable 'b' conflicts with '%IW6'"]);
    expect(errors("PROGRAM PA %QX1.8 := TRUE; END_PROGRAM")).toEqual([
      "Bit index 8 out of range (0-7) in address '%QX1.8'",
    ]);
  });

  it("refuses an address that names no one location", () => {
    expect(
      errors("PROGRAM PA VAR AT %I* : INT; END_VAR %QW1 := %IW*; END_PROGRAM"),
    ).toEqual([
      "A variable at the partly specified address %I* needs a name",
      "The partly specified address %IW* names no one location; only a declaration takes it",
    ]);
    expect(errors("PROGRAM PA %QX1.1 := %IW2.5; END_PROGRAM")).toEqual([
      "Invalid address format: %IW2.5; only a bit address (size X) has a bit number, one of size W has none",
    ]);
  });

  it("refuses one it cannot share", () => {
    expect(errors("FUNCTION_BLOCK B %QW3 := 1; END_FUNCTION_BLOCK")).toEqual([
      "%QW3 in FUNCTION_BLOCK 'B': without a CONFIGURATION, only the body of one PROGRAM can use an address",
    ]);
    expect(
      errors(`PROGRAM PA VAR x AT %QW2 : INT; END_VAR END_PROGRAM
PROGRAM PB %QW2 := 1; END_PROGRAM${configuration()}`),
    ).toEqual([
      "%QW2 in PROGRAM 'PB': PROGRAM 'PA' declares it as 'x'; declare it in the VAR_GLOBAL of the CONFIGURATION instead",
    ]);
    expect(
      errors(
        `PROGRAM PA VAR x : INT; END_VAR %QW2 := 1; END_PROGRAM${configuration("VAR_GLOBAL x AT %QW2 : INT; END_VAR")}`,
      ),
    ).toEqual([
      "%QW2 in PROGRAM 'PA' is the variable 'x', which a variable of PROGRAM 'PA' hides; rename that variable",
    ]);
  });

  it("refuses one outside a body and a declaration that locates nothing", () => {
    expect(
      errors(
        "TYPE T : STRUCT a : WORD := %IW4; END_STRUCT END_TYPE PROGRAM PA END_PROGRAM",
      ),
    ).toEqual([
      expect.stringContaining("The direct address %IW4 is no variable here"),
    ]);
    expect(
      errors("VAR_GLOBAL AT %MW3 : INT; END_VAR PROGRAM PA END_PROGRAM"),
    ).toEqual([
      "The variable at %MW3 has no name; only a PROGRAM or a CONFIGURATION declares one without a name",
    ]);
    expect(
      errors(
        `FUNCTION F : INT VAR AT %MW3 : INT; END_VAR F := 1; END_FUNCTION`,
      ),
    ).toEqual([
      "Located variable '%MW3' at %MW3 not allowed in FUNCTION 'F'. Located variables can only be declared in PROGRAM or VAR_GLOBAL scope.",
    ]);
  });
});
