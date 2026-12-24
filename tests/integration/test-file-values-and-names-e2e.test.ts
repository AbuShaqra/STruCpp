// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * Test files: a bare value an inline enumeration shares with a declared one
 * (of the sources or a library) is its target's, in assertions, mocks,
 * selections and PROPERTY stores, as in a POU. A test names a library's
 * declaration past another of its name, passes a `__SYSTEM.AnyType` value on
 * and is warned of a BOOL given to ADVANCE_TIME.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { spawnSync } from "child_process";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { analyzeTestFile, compile } from "../../src/index.js";
import { parseTestFile } from "../../src/testing/test-parser.js";
import { hasGpp } from "./test-helpers.js";

const ROOT = path.resolve(__dirname, "../..");
const CLI = path.join(ROOT, "dist/node/cli.js");
const PROFILE = path.join(ROOT, "dialects/twincat3.json");
// Without the refusal of positional block arguments, which has a test of its own
const FEATURES = (
  JSON.parse(fs.readFileSync(PROFILE, "utf8")) as { features: string[] }
).features
  .filter((f) => f !== "no_positional_block_arguments")
  .map((f) => `+${f.replace(/^\+/, "")}`);

let dir: string;
let count = 0;

beforeAll(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-test-values-"));
});
afterAll(() => {
  fs.rmSync(dir, { recursive: true, force: true });
});

function cli(...args: string[]): string {
  const run = spawnSync("node", [CLI, ...args], {
    cwd: dir,
    encoding: "utf8",
    timeout: 170000,
  });
  return `${run.stdout}${run.stderr}`;
}

/** The archive folder of library `name` made of `source`. */
function library(name: string, source: string, ...args: string[]): string {
  const folder = `lib${count++}`;
  fs.mkdirSync(path.join(dir, folder));
  fs.writeFileSync(path.join(dir, `${name}.st`), source);
  const output = cli(
    ...["--compile-lib", `${name}.st`, "-o", folder, "--lib-name", name],
    ...["--dialect-file", PROFILE, ...args],
  );
  expect(output).toContain("Library compilation successful!");
  return folder;
}

function runTests(source: string, test: string, ...args: string[]): string {
  const name = `t${count++}`;
  fs.writeFileSync(path.join(dir, `${name}.st`), source);
  fs.writeFileSync(path.join(dir, `${name}.test.st`), test);
  return cli(
    ...[`${name}.st`, "--test", `${name}.test.st`],
    ...["--dialect-file", PROFILE, ...args],
  );
}

const DECLARATIONS = `TYPE E : (Zz, Aa, Bb, Cc); S : STRUCT e : E; END_STRUCT; EA : E; AR : ARRAY[0..1] OF E; END_TYPE
VAR_GLOBAL ge : E; END_VAR
INTERFACE IT
PROPERTY P : E GET END_GET SET END_SET END_PROPERTY
METHOD MI : INT VAR_INPUT e : E; END_VAR END_METHOD
END_INTERFACE
FUNCTION TOI : INT VAR_INPUT e : E; END_VAR TOI := TO_INT(e); END_FUNCTION
FUNCTION F : E F := E.Bb; END_FUNCTION
FUNCTION_BLOCK FB IMPLEMENTS IT VAR_INPUT i : E; END_VAR VAR_OUTPUT o : E := E.Aa; END_VAR VAR v : E; END_VAR
PROPERTY PUBLIC P : E GET P := v; END_GET SET v := P; END_SET END_PROPERTY
METHOD PUBLIC G : INT G := TO_INT(v); END_METHOD
METHOD PUBLIC ME : E ME := v; END_METHOD
METHOD PUBLIC MI : INT VAR_INPUT e : E; END_VAR MI := TO_INT(e); END_METHOD
o := i;
END_FUNCTION_BLOCK
FUNCTION_BLOCK FD EXTENDS FB END_FUNCTION_BLOCK
FUNCTION_BLOCK FI VAR n : INT; END_VAR
METHOD PUBLIC FB_init : BOOL VAR_INPUT bInitRetains : BOOL; bInCopyCode : BOOL; e : E; END_VAR n := TO_INT(e); END_METHOD
METHOD PUBLIC N1 : INT N1 := n; END_METHOD
END_FUNCTION_BLOCK
`;

const TESTS = `SETUP
VAR k : (Aa, Cc); d : E; fb : FB; f1 : FD; ea : EA; s : S; a : AR; fi : FI(Aa); fi2 : FI(e := Cc);
it : IT; mp : Main; r : REFERENCE TO E; n : INT; END_VAR
END_SETUP
TEST 'assertions'
d := Aa; ea := Aa; s.e := Aa; a[1] := Aa;
ASSERT_EQ(TO_INT(d), 1); ASSERT_EQ(d, Aa); ASSERT_NEQ(d, Cc); ASSERT_EQ(Aa, d); ASSERT_TRUE(d = Aa);
ASSERT_LT(d, Bb); ASSERT_EQ(ea, Aa); ASSERT_EQ(s.e, (Aa)); ASSERT_EQ(a[1], Aa);
ASSERT_EQ(k, Aa); ASSERT_EQ(TO_INT(k), 0);
END_TEST
TEST 'selections'
d := SEL(FALSE, Aa, Cc); ASSERT_EQ(TO_INT(d), 1);
d := SEL(G := TRUE, IN0 := Aa, IN1 := Cc); ASSERT_EQ(TO_INT(d), 3);
d := MUX(0, Aa, Cc); ASSERT_EQ(TO_INT(d), 1);
d := MAX(Aa, Cc); ASSERT_EQ(TO_INT(d), 3);
d := MOVE(Aa); ASSERT_EQ(TO_INT(d), 1);
d := SEL(FALSE, SEL(TRUE, Cc, Aa), Cc); ASSERT_EQ(TO_INT(d), 1);
ASSERT_EQ(TOI(SEL(FALSE, Aa, Cc)), 1);
ASSERT_EQ(SEL(TRUE, d, Cc), Cc); ASSERT_EQ(TO_INT(SEL(TRUE, d, Cc)), 3);
k := SEL(FALSE, Aa, Cc); ASSERT_EQ(TO_INT(k), 0);
END_TEST
TEST 'properties and calls'
f1.P := Aa; ASSERT_EQ(f1.G(), 1); ASSERT_EQ(f1.P, Aa); ASSERT_EQ(f1.ME(), Aa);
it := f1; it.P := Cc; ASSERT_EQ(f1.G(), 3); ASSERT_EQ(it.P, Cc);
ASSERT_EQ(f1.MI(Aa), 1); ASSERT_EQ(it.MI(Aa), 1);
fb(i := Cc); ASSERT_EQ(fb.o, Cc); fb.i := Aa; fb(); ASSERT_EQ(TO_INT(fb.o), 1);
ASSERT_EQ(fi.N1(), 1); ASSERT_EQ(fi2.N1(), 3); ASSERT_EQ(F(), Bb);
END_TEST
TEST 'globals, members, references and loops'
ge := Aa; ASSERT_EQ(TO_INT(ge), 1); ASSERT_EQ(ge, Aa);
Main.pe := Cc; ASSERT_EQ(TO_INT(Main.pe), 3); mp.pf.P := Aa; ASSERT_EQ(mp.pf.G(), 1);
r REF= d; r := Cc; ASSERT_EQ(TO_INT(d), 3); ASSERT_EQ(r, Cc);
n := 0; FOR d := Aa TO Cc DO n := n + TO_INT(d); END_FOR ASSERT_EQ(n, 6);
CASE F() OF Bb: n := 9; Aa: n := 8; END_CASE ASSERT_EQ(n, 9);
END_TEST
`;
const MOCK = `TEST 'a mock'
MOCK_FUNCTION F RETURNS Aa; d := F();
ASSERT_EQ(TO_INT(d), 1); ASSERT_EQ(F(), Aa); ASSERT_TRUE(Aa = F());
END_TEST
`;
const MAIN = "PROGRAM Main VAR pe : E; pf : FD; END_VAR END_PROGRAM\n";

const BODY = `d := SEL(FALSE, Aa, Cc); r[0] := TO_INT(d);
d := MAX(Aa, Cc); r[1] := TO_INT(d);
r[2] := TOI(SEL(FALSE, Aa, Cc));
f1.P := Cc; r[3] := f1.G();
r[4] := SEL(f1.P = Cc, 0, 1); r[5] := SEL(F() = Aa, 0, 1);
it := f1; it.P := Aa; r[6] := f1.G();
FOR d := Aa TO Cc DO r[7] := r[7] + TO_INT(d); END_FOR
k := SEL(TRUE, Aa, Cc); r[8] := TO_INT(k); r[9] := fi.N1();
r[10] := TO_INT(o.Q); r[11] := TO_INT(o.R()); r[12] := o.T();`;
const POU = `FUNCTION_BLOCK FO VAR st : (Bb, Aa); w : E; END_VAR
PROPERTY PUBLIC Q : E GET Q := Aa; END_GET SET w := Q; END_SET END_PROPERTY
METHOD PUBLIC R : E R := Aa; END_METHOD
METHOD PUBLIC T : INT Q := Aa; T := TO_INT(w); END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main VAR k : (Aa, Cc); d : E; f1 : FB; r : ARRAY[0..12] OF INT; fi : FI(Aa); it : IT; o : FO; END_VAR
${BODY}
END_PROGRAM
`;
const POU_TEST = `TEST 'a' VAR m : Main; x : ARRAY[0..12] OF INT := [1,3,1,3,1,0,1,6,1,1,1,1,1]; i : INT; END_VAR
m(); FOR i := 0 TO 12 DO ASSERT_EQ(m.r[i], x[i]); END_FOR
END_TEST
`;

describe.skipIf(!hasGpp)("a value two enumerations share", () => {
  it("is its target's where the sources declare one", () => {
    const output = runTests(DECLARATIONS + MAIN, TESTS + MOCK);
    expect(output).toContain("5 tests, 5 passed, 0 failed");
    expect(output).not.toContain("warning");
  });

  it("is its target's where a library declares one", () => {
    const folder = library("LB", DECLARATIONS);
    const output = runTests(MAIN, TESTS, "-L", folder);
    expect(output).toContain("4 tests, 4 passed, 0 failed");
    expect(output).not.toContain("warning");
    const qualified = runTests(
      MAIN,
      TESTS.replace("d : E;", "d : LB.E;").replace("f1 : FD", "f1 : LB.FD"),
      ...["-L", folder],
    );
    expect(qualified).toContain("4 tests, 4 passed, 0 failed");
    const pou = runTests(POU, POU_TEST, "-L", folder);
    expect(pou).toContain("1 test, 1 passed, 0 failed");
    expect(pou).not.toContain("warning");
  });

  it("is its target's in a POU", () => {
    const output = runTests(DECLARATIONS + POU, POU_TEST);
    expect(output).toContain("1 test, 1 passed, 0 failed");
    expect(output).not.toContain("warning");
  });

  it("of a library enumeration that shares its name with a standard function", () => {
    const folder = library("LN", "TYPE LE : (Zz, Aa); END_TYPE");
    const output = runTests(
      "PROGRAM Main END_PROGRAM",
      "TEST 'a' VAR k : (Aa, Cc); d : LE; END_VAR d := Aa; ASSERT_EQ(TO_INT(d), 1); ASSERT_EQ(d, Aa); END_TEST",
      ...["-L", folder],
    );
    expect(output).toContain("1 test, 1 passed, 0 failed");
  });

  it("a test names the values of a block's inline enumeration", () => {
    const output = runTests(
      "FUNCTION_BLOCK FM VAR_INPUT m : (Zz, Aa, Bb); END_VAR VAR_OUTPUT n : INT; END_VAR n := TO_INT(m); END_FUNCTION_BLOCK PROGRAM Main END_PROGRAM",
      "TEST 'a' VAR f : FM; END_VAR f(m := Aa); ASSERT_EQ(f.n, 1); f.m := Bb; f(); ASSERT_EQ(f.n, 2); ASSERT_EQ(f.m, Bb); END_TEST",
    );
    expect(output).toContain("1 test, 1 passed, 0 failed");
  });

  it("an inline enumeration of another POU hides no library value", () => {
    const folder = library("LV", "TYPE LV_E : (Zz, Aa, Bb, Cc); END_TYPE");
    const output = runTests(
      "FUNCTION_BLOCK FA VAR st : (Bb, Aa); END_VAR st := Aa; END_FUNCTION_BLOCK PROGRAM Main VAR d : LV_E; n : INT; END_VAR FOR d := Aa TO Cc DO n := n + 1; END_FOR END_PROGRAM",
      "TEST 'a' VAR d : LV_E; n : INT; m : Main; END_VAR FOR d := Aa TO Cc DO n := n + 1; END_FOR ASSERT_EQ(n, 3); m(); ASSERT_EQ(m.n, 3); END_TEST",
      ...["-L", folder],
    );
    expect(output).toContain("1 test, 1 passed, 0 failed");
  });
});

describe("a value two enumerations share, no target to settle it", () => {
  it("stays ambiguous in a POU", () => {
    const { errors } = compile(
      `${DECLARATIONS}PROGRAM Main VAR k : (Aa, Cc); n : INT; END_VAR n := TO_INT(Aa); END_PROGRAM`,
      { features: FEATURES },
    );
    expect(errors.map((e) => e.message)).toEqual([
      "Ambiguous enum member 'Aa': it is a value of 'E' and of the inline enumeration of 'Main.k'; rename one of the values, or write E#AA.",
    ]);
  });
});

const FIRST = `TYPE TT : (A0, A1); END_TYPE
FUNCTION Foo : INT Foo := 1; END_FUNCTION
FUNCTION_BLOCK FBX VAR_OUTPUT o : INT := 1; END_VAR END_FUNCTION_BLOCK
`;
const SECOND = `TYPE TT : (B0, B1, B2); END_TYPE
FUNCTION Foo : INT Foo := 2; END_FUNCTION
FUNCTION F_X : INT F_X := 7; END_FUNCTION
FUNCTION_BLOCK FBX VAR_OUTPUT o : INT := 2; END_VAR END_FUNCTION_BLOCK
`;

describe("a library declaration beside another of its name", () => {
  let folders: string[] = [];
  beforeAll(() => {
    folders = [
      ...["-L", library("la", FIRST)],
      ...["-L", library("lb", SECOND)],
    ];
  });

  it.skipIf(!hasGpp)(
    "is named by a test file alone, two libraries' own",
    () => {
      const output = runTests(
        "PROGRAM Main END_PROGRAM",
        `TEST 'a' VAR f : lb.FBX; t : lb.TT; END_VAR
f(); ASSERT_EQ(f.o, 2); ASSERT_EQ(lb.Foo(), 2); ASSERT_EQ(la.Foo(), 1);
t := lb.TT.B2; ASSERT_EQ(TO_INT(t), 2); END_TEST`,
        ...folders,
      );
      expect(output).toContain("1 test, 1 passed, 0 failed");
    },
  );

  it.skipIf(!hasGpp)(
    "is named by a test file alone, beside the sources' own",
    () => {
      const output = runTests(
        `TYPE TT : (Own); END_TYPE
FUNCTION_BLOCK FBX VAR_OUTPUT o : INT := 9; END_VAR END_FUNCTION_BLOCK
FUNCTION F_X : INT F_X := 8; END_FUNCTION
PROGRAM Main VAR f : FBX; END_VAR f(); END_PROGRAM`,
        `SETUP VAR s : lb.FBX; w : FBX; a : ARRAY[0..1] OF la.FBX; p : POINTER TO lb.FBX; END_VAR
s(); w(); a[1](); p := ADR(s); END_SETUP
TEARDOWN ASSERT_EQ(lb.F_X(), 7); END_TEARDOWN
TEST 'a' VAR t : lb.TT := lb.TT.B1; END_VAR
ASSERT_EQ(s.o, 2); ASSERT_EQ(w.o, 9); ASSERT_EQ(a[1].o, 1); ASSERT_EQ(p^.o, 2);
ASSERT_EQ(TO_INT(t), 1); ASSERT_EQ(lb.F_X(), 7); ASSERT_EQ(F_X(), 8); END_TEST
TEST 'a mock' MOCK s; s(); MOCK_VERIFY_CALLED(s); END_TEST`,
        ...folders,
      );
      expect(output).toContain("2 tests, 2 passed, 0 failed");
    },
  );

  it.skipIf(!hasGpp)(
    "a test variable named like the namespace hides it",
    () => {
      const output = runTests(
        "FUNCTION_BLOCK FQ METHOD PUBLIC Foo : INT Foo := 5; END_METHOD END_FUNCTION_BLOCK PROGRAM Main END_PROGRAM",
        "TEST 'a' VAR lb : FQ; END_VAR ASSERT_EQ(lb.Foo(), 5); END_TEST",
        ...folders,
      );
      expect(output).toContain("1 test, 1 passed, 0 failed");
    },
  );

  it("is refused where its new name is taken or the library lacks it", () => {
    const output = runTests(
      "FUNCTION Foo__LB : INT Foo__LB := 1; END_FUNCTION PROGRAM Main END_PROGRAM",
      "TEST 'a' ASSERT_EQ(lb.Foo(), 2); ASSERT_EQ(lb.Nope(), 2); END_TEST",
      ...folders,
    );
    expect(output).toContain(
      "'lb.Foo' names the 'Foo' of library lb, which needs a C++ name of its own beside library la's",
    );
    expect(output).toContain("Library lb (namespace 'lb') declares no 'NOPE'");
    expect(output).not.toContain("C++ compilation failed");
  });
});
const DESCRIPTORS = `TYPE D : __SYSTEM.AnyType; SA : STRUCT d : __SYSTEM.AnyType; END_STRUCT END_TYPE
FUNCTION FS : DINT VAR_INPUT a : __SYSTEM.AnyType; END_VAR FS := a.diSize; END_FUNCTION
FUNCTION MK : __SYSTEM.AnyType VAR_INPUT v : ANY; END_VAR MK := v; END_FUNCTION
FUNCTION_BLOCK FBS VAR_INPUT a : __SYSTEM.AnyType; END_VAR VAR_OUTPUT n : DINT; END_VAR
METHOD PUBLIC M : __SYSTEM.AnyType VAR_INPUT v : ANY; END_VAR M := v; END_METHOD
PROPERTY PUBLIC P : __SYSTEM.AnyType GET P := a; END_GET END_PROPERTY
n := a.diSize;
END_FUNCTION_BLOCK
PROGRAM Main END_PROGRAM
`;

describe("a __SYSTEM.AnyType input in a test file", () => {
  it.skipIf(!hasGpp)("takes every value of the type, as in a POU", () => {
    const output = runTests(
      DESCRIPTORS,
      `TEST 'a' VAR i : INT; b : FBS; s : SA; ar : ARRAY[0..1] OF __SYSTEM.AnyType; dd : D; END_VAR
dd := MK(i); ASSERT_EQ(FS(dd), 2); ASSERT_EQ(FS((dd)), 2);
s.d := dd; ASSERT_EQ(FS(s.d), 2); ar[1] := dd; ASSERT_EQ(FS(ar[1]), 2);
ASSERT_EQ(FS(MK(i)), 2); ASSERT_EQ(FS((MK(i))), 2);
b(a := MK(i)); ASSERT_EQ(b.n, 2); b.a := MK(i); b(); ASSERT_EQ(b.n, 2);
ASSERT_EQ(FS(b.M(i)), 2); ASSERT_EQ(FS(b.P), 2); ASSERT_EQ(FS(SEL(TRUE, dd, ar[1])), 2);
END_TEST`,
    );
    expect(output).toContain("1 test, 1 passed, 0 failed");
  });

  it("refuses any other value, as in a POU", () => {
    const calls = "d := FS(i); b(a := i); b(i); d := FS(5); d := FS(MK(5));";
    const messages = (program: string, test?: string): string[] => {
      const { errors, symbolTables, ast } = compile(program, {
        features: FEATURES,
        isTestBuild: true,
      });
      if (test === undefined) return errors.map((e) => e.message);
      const { testFile } = parseTestFile(test, "t.st", { features: FEATURES });
      return analyzeTestFile(testFile!, symbolTables!, ast).errors.map(
        (e) => e.message,
      );
    };
    const VARS = "VAR i : INT; d : DINT; b : FBS; END_VAR";
    const refused =
      "Cannot pass a value of type INT to input 'a', which takes a STRUCT";
    const pou = messages(
      DESCRIPTORS.replace(
        "PROGRAM Main",
        `PROGRAM Main ${VARS} ${calls.replace("d := FS(MK(5));", "")}`,
      ),
    );
    expect(pou).toEqual([refused, refused, refused, refused]);
    expect(
      messages(
        DESCRIPTORS,
        `TEST 'a' ${VARS} ${calls.replace("d := FS(MK(5));", "")} END_TEST`,
      ),
    ).toEqual(pou);
    expect(
      messages(DESCRIPTORS, `TEST 'a' ${VARS} d := FS(MK(5)); END_TEST`),
    ).toEqual([
      "Argument 'v' of 'MK' is no variable: an ANY input takes a variable, whose address it passes; a constant or an expression is refused, as in TwinCAT",
    ]);
  });
});
describe("a BOOL given to ADVANCE_TIME", () => {
  const analyse = (
    operand: string,
    options: { dialect?: string; features?: string[] },
  ): { errors: string[]; warnings: string[] } => {
    const { symbolTables, ast } = compile(
      "FUNCTION FT : BOOL FT := TRUE; END_FUNCTION PROGRAM Main VAR i : INT; END_VAR i := 1; END_PROGRAM",
      { ...options, isTestBuild: true },
    );
    const { testFile } = parseTestFile(
      `TEST 'a' VAR b : BOOL; i : INT; w : WORD; t : TIME; END_VAR IF b THEN ADVANCE_TIME(${operand}); END_IF; END_TEST`,
      "t.st",
      options,
    );
    const found = analyzeTestFile(testFile!, symbolTables!, ast);
    return {
      errors: found.errors.map((e) => e.message),
      warnings: found.warnings.map((e) => e.message),
    };
  };
  const MESSAGE =
    "ADVANCE_TIME takes a TIME, an LTIME or a number of nanoseconds (an integer), not BOOL";

  it.each([
    ...["TRUE", "b", "FT()", "i > 1", "NOT b", "b AND TRUE", "w.0"],
    "SEL(TRUE, b, b)",
  ])("%s warns, and is an error under iec-3", (operand) => {
    expect(analyse(operand, { features: FEATURES })).toEqual({
      errors: [],
      warnings: [MESSAGE],
    });
    expect(analyse(operand, { dialect: "iec-3" }).errors).toContain(MESSAGE);
  });

  it.each(["i", "i + 1", "t", "T#1ms * 2", "SEL(b, T#1ms, t)", "w"])(
    "%s is a time or a number",
    (operand) => {
      expect(analyse(operand, { features: FEATURES })).toEqual({
        errors: [],
        warnings: [],
      });
    },
  );
});
