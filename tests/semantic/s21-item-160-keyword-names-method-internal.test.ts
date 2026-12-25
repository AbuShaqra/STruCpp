// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * S21 item 160: Task/Ref/OVERRIDE are usable as variable and property names,
 * METHOD/PROPERTY accept the INTERNAL visibility modifier (treated as
 * PROTECTED), and METHODS named INTERNAL or OVERRIDE still parse.
 */
import { describe, it, expect } from "vitest";
import {
  analyzeTestFile,
  compile,
  compileStlib,
  parse,
  parseTestFile,
} from "../../src/index.js";
import { uppercaseSource } from "../../src/frontend/lexer.js";

const SOURCE = `FUNCTION_BLOCK FB
VAR PUBLIC xTask : INT; xRef : INT; xOverride : INT; END_VAR
PROPERTY Task : INT
GET Task := xTask; END_GET
SET xTask := Task; END_SET
END_PROPERTY
PROPERTY Ref : INT
GET Ref := xRef; END_GET
SET xRef := Ref; END_SET
END_PROPERTY
PROPERTY OVERRIDE : INT
GET OVERRIDE := xOverride; END_GET
SET xOverride := OVERRIDE; END_SET
END_PROPERTY
METHOD INTERNAL TaskM : INT
TaskM := xTask + xRef + xOverride;
END_METHOD
METHOD PUBLIC CallInternal : INT
CallInternal := TaskM();
END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK FB2
METHOD PUBLIC OVERRIDE : INT
OVERRIDE := 5;
END_METHOD
METHOD PUBLIC Ref : INT
Ref := 6;
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main
VAR fb : FB; fb2 : FB2; Task : INT; Ref : INT; OVERRIDE : INT; p : REF_TO INT; w : INT; END_VAR
Task := 1; Ref := 2; OVERRIDE := 3;
fb.Task := 4; fb.Ref := 5; fb.OVERRIDE := 6;
w := fb.Task + fb.Ref + fb.OVERRIDE;
w := fb.CallInternal();
w := fb2.OVERRIDE();
w := fb2.Ref();
p := REF(w);
w := Ref + OVERRIDE + Task;
END_PROGRAM
`;

describe("S21 item 160: keyword names and METHOD INTERNAL", () => {
  it("parses and compiles Task, Ref and OVERRIDE names and INTERNAL visibility", () => {
    expect(parse(SOURCE).errors).toEqual([]);
    const r = compile(SOURCE, { headerFileName: "generated.hpp" });
    expect(r.errors.map((e) => e.message)).toEqual([]);
    expect(r.cppCode).toContain("TASKM();");
    expect(r.cppCode).toContain("FB2_.REF()");
    expect(r.cppCode).toContain("P = strucpp::REF(W)");
    expect(r.headerCode).toContain("IEC_INT get_TASK()");
    expect(r.headerCode).toContain("IEC_INT get_REF()");
    expect(r.headerCode).toContain("IEC_INT get_OVERRIDE()");
  });

  it("reaches INTERNAL methods and properties from the whole project", () => {
    const source = `FUNCTION_BLOCK FB
VAR x : INT; END_VAR
PROPERTY INTERNAL PVal : INT
GET PVal := x; END_GET
END_PROPERTY
METHOD INTERNAL M : INT
M := PVal;
END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK Derived EXTENDS FB
METHOD PUBLIC ViaDerived : INT
ViaDerived := M();
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main
VAR fb : FB; d : Derived; w : INT; END_VAR
fb.M();
w := fb.PVal;
w := d.ViaDerived();
END_PROGRAM`;
    const r = compile(source, { headerFileName: "generated.hpp" });
    expect(r.errors.map((e) => e.message)).toEqual([]);
  });

  it("keeps a PROPERTY named INTERNAL", () => {
    const source = `FUNCTION_BLOCK FB
VAR x : INT; END_VAR
PROPERTY INTERNAL : INT
GET INTERNAL := x; END_GET
END_PROPERTY
END_FUNCTION_BLOCK
PROGRAM Main
VAR fb : FB; w : INT; END_VAR
w := fb.INTERNAL;
END_PROGRAM`;
    expect(
      compile(source, { headerFileName: "generated.hpp" }).errors.map(
        (e) => e.message,
      ),
    ).toEqual([]);
  });

  it("keeps void METHODS named INTERNAL and OVERRIDE with identifier-starting bodies", () => {
    const source = `FUNCTION_BLOCK FB
VAR x : INT; END_VAR
METHOD INTERNAL
x := 1;
END_METHOD
METHOD PUBLIC OVERRIDE
x := 2;
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main
VAR fb : FB; END_VAR
fb.INTERNAL();
fb.OVERRIDE();
END_PROGRAM`;
    expect(parse(source).errors).toEqual([]);
    expect(
      compile(source, { headerFileName: "generated.hpp" }).errors.map(
        (e) => e.message,
      ),
    ).toEqual([]);
  });

  it("keeps the OVERRIDE method modifier", () => {
    const source = `FUNCTION_BLOCK Base
METHOD PUBLIC Foo : INT
Foo := 1;
END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK Derived EXTENDS Base
METHOD PUBLIC OVERRIDE Foo : INT
Foo := 2;
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main
VAR d : Derived; w : INT; END_VAR
w := d.Foo();
END_PROGRAM`;
    expect(
      compile(source, { headerFileName: "generated.hpp" }).errors.map(
        (e) => e.message,
      ),
    ).toEqual([]);
  });

  it("exports METHOD/PROPERTY INTERNAL in a library archive, PROTECTED to an older reader", () => {
    const lib = compileStlib(
      [
        {
          source: `FUNCTION_BLOCK FB
VAR x : INT; END_VAR
PROPERTY INTERNAL PVal : INT
GET PVal := x; END_GET
END_PROPERTY
METHOD INTERNAL M : INT
M := x;
END_METHOD
END_FUNCTION_BLOCK`,
          fileName: "internal.st",
        },
      ],
      { name: "internal-lib", version: "1.0.0", namespace: "strucpp" },
    );
    expect(lib.success).toBe(true);
    const fb = lib.archive!.manifest.functionBlocks.find(
      (f) => f.name === "FB",
    )!;
    expect(fb.methods?.find((m) => m.name === "M")?.visibility).toBe(
      "PROTECTED",
    );
    expect(fb.properties?.find((p) => p.name === "PVAL")?.visibility).toBe(
      "PROTECTED",
    );
    expect(fb.methods?.[0]?.internal).toBe(true);
    expect(fb.properties?.[0]?.internal).toBe(true);
    const r = compile(
      `PROGRAM Main
VAR fb : FB; w : INT; END_VAR
fb.M();
w := fb.PVal;
END_PROGRAM`,
      { headerFileName: "generated.hpp", libraries: [lib.archive!] },
    );
    expect(r.errors.map((e) => e.message)).toEqual([
      "Cannot access INTERNAL property 'PVal' of 'FB': it is open to library 'internal-lib' only.",
      "Cannot call INTERNAL method 'M' of 'FB': it is open to library 'internal-lib' only.",
    ]);
  });

  it("rejects a second visibility after PUBLIC, PRIVATE or PROTECTED", () => {
    const source = `FUNCTION_BLOCK FB
METHOD PUBLIC INTERNAL M : INT
M := 1;
END_METHOD
PROPERTY PRIVATE INTERNAL P : INT
GET P := 1; END_GET
END_PROPERTY
END_FUNCTION_BLOCK`;
    expect(parse(source).errors.length).toBeGreaterThan(0);
  });

  it("accepts an empty-statement body after INTERNAL or OVERRIDE", () => {
    const source = `FUNCTION_BLOCK Base
METHOD PUBLIC Foo
;
END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK Derived EXTENDS Base
METHOD PUBLIC OVERRIDE Foo
;
END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK FB
METHOD INTERNAL Inner
;
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main
VAR d : Derived; END_VAR
d.Foo();
END_PROGRAM`;
    expect(parse(source).errors).toEqual([]);
    expect(
      compile(source, { headerFileName: "generated.hpp" }).errors.map(
        (e) => e.message,
      ),
    ).toEqual([]);
  });

  it("calls a user FUNCTION named Ref in expressions", () => {
    const source = `FUNCTION Ref : INT
VAR_INPUT a : INT; END_VAR
Ref := a * 2;
END_FUNCTION
PROGRAM Main
VAR x : INT; w : INT; END_VAR
x := 5;
w := Ref(x) + Ref(x + 1);
END_PROGRAM`;
    expect(parse(source).errors).toEqual([]);
    expect(
      compile(source, { headerFileName: "generated.hpp" }).errors.map(
        (e) => e.message,
      ),
    ).toEqual([]);
  });

  it("calls an own METHOD named Ref in expressions", () => {
    const source = `FUNCTION_BLOCK F
VAR n : INT; END_VAR
METHOD PUBLIC Ref : INT
VAR_INPUT a : INT; END_VAR
Ref := a + n;
END_METHOD
METHOD PUBLIC Use : INT
VAR local : INT; END_VAR
local := 4;
Use := Ref(local) + Ref(local + 1);
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main
VAR f : F; w : INT; END_VAR
w := f.Use();
END_PROGRAM`;
    expect(parse(source).errors).toEqual([]);
    expect(
      compile(source, { headerFileName: "generated.hpp" }).errors.map(
        (e) => e.message,
      ),
    ).toEqual([]);
  });

  it("refuses REF() with a non-variable operand when no callable named Ref exists", () => {
    for (const operand of [
      "REF(x + 1)",
      "REF(1)",
      "REF(-x)",
      "REF(TRUE)",
      "REF((x))",
      "REF(REF(x))",
      "REF(F())",
      "REF(f.M())",
    ]) {
      const source = `FUNCTION F : INT
F := 1;
END_FUNCTION
FUNCTION_BLOCK FB
METHOD PUBLIC M : INT
M := 1;
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main
VAR x : INT; p : REF_TO INT; f : FB; END_VAR
p := ${operand};
END_PROGRAM`;
      const r = compile(source, { headerFileName: "generated.hpp" });
      expect(
        r.errors.map((e) => e.message),
        operand,
      ).toContain(
        "REF() expects a variable, THIS, SUPER or a member as its operand",
      );
      expect(r.cppCode).not.toContain("REF(strucpp::");
    }
  });

  it("calls a library FUNCTION named Ref", () => {
    const lib = compileStlib(
      [
        {
          source: `FUNCTION Ref : INT
VAR_INPUT a : INT; END_VAR
Ref := a * 2;
END_FUNCTION`,
          fileName: "ref.st",
        },
      ],
      { name: "ref-lib", version: "1.0.0", namespace: "strucpp" },
    );
    expect(lib.success).toBe(true);
    const r = compile(
      `PROGRAM Main
VAR x : INT; w : INT; END_VAR
x := 4;
w := Ref(x) + Ref(x + 1);
END_PROGRAM`,
      { headerFileName: "generated.hpp", libraries: [lib.archive!] },
    );
    expect(r.errors.map((e) => e.message)).toEqual([]);
  });

  it("calls a library base METHOD named Ref", () => {
    const lib = compileStlib(
      [
        {
          source: `FUNCTION_BLOCK Base
VAR n : INT := 2; END_VAR
METHOD PUBLIC Ref : INT
VAR_INPUT a : INT; END_VAR
Ref := a + n;
END_METHOD
END_FUNCTION_BLOCK`,
          fileName: "base.st",
        },
      ],
      { name: "base-lib", version: "1.0.0", namespace: "strucpp" },
    );
    expect(lib.success).toBe(true);
    const r = compile(
      `FUNCTION Ref : INT
VAR_INPUT a : INT; END_VAR
Ref := a * 10;
END_FUNCTION
FUNCTION_BLOCK Derived EXTENDS Base
METHOD PUBLIC Use : INT
VAR local : INT; END_VAR
local := 3;
Use := Ref(local);
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main
VAR d : Derived; w : INT; END_VAR
w := d.Use() + Ref(2);
END_PROGRAM`,
      { headerFileName: "generated.hpp", libraries: [lib.archive!] },
    );
    expect(r.errors.map((e) => e.message)).toEqual([]);
    expect(r.cppCode).toContain("REF(LOCAL)");
    expect(r.cppCode).not.toContain("REF_(LOCAL)");
  });

  it("rewrites Ref calls in test files", () => {
    const source = `FUNCTION Ref : INT
VAR_INPUT a : INT; END_VAR
Ref := a * 2;
END_FUNCTION
PROGRAM Main
VAR x : INT; END_VAR
x := 1;
END_PROGRAM`;
    const compiled = compile(source, { headerFileName: "generated.hpp" });
    expect(compiled.errors).toEqual([]);
    const parsed = parseTestFile(
      uppercaseSource(`TEST 't'
VAR x : INT; w : INT; END_VAR
x := 4;
w := Ref(x);
ASSERT_EQ(w, 8);
END_TEST`),
      "t.st",
    );
    expect(parsed.errors).toEqual([]);
    const res = analyzeTestFile(
      parsed.testFile!,
      compiled.symbolTables!,
      compiled.ast,
    );
    expect(res.errors).toEqual([]);
  });

  it("allows REF-named callables with zero or several inputs", () => {
    const zero = compile(
      `FUNCTION Ref : INT
Ref := 7;
END_FUNCTION
PROGRAM Main
VAR w : INT; END_VAR
w := Ref();
END_PROGRAM`,
      { headerFileName: "generated.hpp" },
    );
    expect(zero.errors.map((e) => e.message)).toEqual([]);
    const two = compile(
      `FUNCTION Ref : INT
VAR_INPUT a, b : INT; END_VAR
Ref := a + b;
END_FUNCTION
PROGRAM Main
VAR w : INT; END_VAR
w := Ref(1, 2);
END_PROGRAM`,
      { headerFileName: "generated.hpp" },
    );
    expect(two.errors.map((e) => e.message)).toEqual([]);
    const methods = compile(
      `FUNCTION_BLOCK FB
VAR x : INT; END_VAR
METHOD PUBLIC Ref : INT
Ref := 1;
END_METHOD
METHOD PUBLIC Ref2 : INT
VAR_INPUT a, b : INT; END_VAR
Ref2 := a + b;
END_METHOD
METHOD PUBLIC Use : INT
Use := Ref() + Ref2(1, 2);
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main
VAR fb : FB; w : INT; END_VAR
w := fb.Use();
END_PROGRAM`,
      { headerFileName: "generated.hpp" },
    );
    // `Ref2` is not the reserved name; only a REF-named callable is exercised.
    expect(methods.errors.map((e) => e.message)).toEqual([]);
    const twoMethods = compile(
      `FUNCTION_BLOCK FB
METHOD PUBLIC Ref : INT
VAR_INPUT a, b : INT; END_VAR
Ref := a + b;
END_METHOD
METHOD PUBLIC Use : INT
Use := Ref(1, 2);
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main
VAR fb : FB; w : INT; END_VAR
w := fb.Use();
END_PROGRAM`,
      { headerFileName: "generated.hpp" },
    );
    expect(twoMethods.errors.map((e) => e.message)).toEqual([]);
  });

  it("allows a zero-input source FUNCTION named Ref in a test file", () => {
    const source = `FUNCTION Ref : INT
Ref := 7;
END_FUNCTION
PROGRAM Main
VAR x : INT; END_VAR
x := 1;
END_PROGRAM`;
    const compiled = compile(source, { headerFileName: "generated.hpp" });
    expect(compiled.errors).toEqual([]);
    const parsed = parseTestFile(
      uppercaseSource(`TEST 't'
VAR w : INT; END_VAR
w := Ref();
ASSERT_EQ(w, 7);
END_TEST`),
      "t.st",
    );
    expect(parsed.errors).toEqual([]);
    const res = analyzeTestFile(
      parsed.testFile!,
      compiled.symbolTables!,
      compiled.ast,
    );
    expect(res.errors).toEqual([]);

    const sourceTwo = `FUNCTION Ref : INT
VAR_INPUT a, b : INT; END_VAR
Ref := a + b;
END_FUNCTION
PROGRAM Main
VAR x : INT; END_VAR
x := 1;
END_PROGRAM`;
    const compiledTwo = compile(sourceTwo, {
      headerFileName: "generated.hpp",
    });
    expect(compiledTwo.errors).toEqual([]);
    const parsedTwo = parseTestFile(
      uppercaseSource(`TEST 't'
VAR w : INT; END_VAR
w := Ref(1, 2);
ASSERT_EQ(w, 3);
END_TEST`),
      "t.st",
    );
    expect(parsedTwo.errors).toEqual([]);
    const resTwo = analyzeTestFile(
      parsedTwo.testFile!,
      compiledTwo.symbolTables!,
      compiledTwo.ast,
    );
    expect(resTwo.errors).toEqual([]);
  });

  it("calls an FB instance named Ref without treating it as the REF operator", () => {
    const source = `FUNCTION_BLOCK Sub
VAR_INPUT a : INT; END_VAR
VAR PUBLIC y : INT; END_VAR
y := y + a;
END_FUNCTION_BLOCK
FUNCTION_BLOCK Holder
VAR PUBLIC Ref : Sub; END_VAR
END_FUNCTION_BLOCK
FUNCTION_BLOCK UseSub
VAR Ref : Sub; END_VAR
METHOD PUBLIC Run
Ref(a := 1);
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main
VAR Ref : Sub; h : Holder; u : UseSub; END_VAR
Ref(a := 1);
Ref();
h.Ref(a := 1);
u.Run();
END_PROGRAM`;
    expect(parse(source).errors).toEqual([]);
    expect(
      compile(source, { headerFileName: "generated.hpp" }).errors.map(
        (e) => e.message,
      ),
    ).toEqual([]);
  });

  it("calls an FB instance named Ref even when a FUNCTION Ref exists", () => {
    const source = `FUNCTION Ref : INT
VAR_INPUT a : INT; END_VAR
Ref := a * 10;
END_FUNCTION
FUNCTION_BLOCK Sub
VAR PUBLIC y : INT; END_VAR
y := y + 1;
END_FUNCTION_BLOCK
FUNCTION_BLOCK Holder
VAR Ref : Sub; END_VAR
METHOD PUBLIC Use : INT
Ref();
Use := Ref.y + 100;
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main
VAR Ref : Sub; h : Holder; w : INT; END_VAR
Ref();
w := Ref.y + h.Use();
END_PROGRAM`;
    const r = compile(source, { headerFileName: "generated.hpp" });
    expect(r.errors.map((e) => e.message)).toEqual([]);
    expect(r.cppCode).not.toContain("REF_();");
    expect(r.cppCode).not.toContain("REF_(a := 1)");
  });

  it("refuses an invalid REF statement without a Ref callable or instance", () => {
    const source = `PROGRAM Main
VAR x : INT; END_VAR
REF(x + 1);
END_PROGRAM`;
    expect(
      compile(source, { headerFileName: "generated.hpp" }).errors.map(
        (e) => e.message,
      ),
    ).toContain(
      "REF() expects a variable, THIS, SUPER or a member as its operand",
    );
  });

  it("accepts an FB instance named Ref in a test file", () => {
    const source = `FUNCTION_BLOCK Sub
VAR PUBLIC y : INT; END_VAR
y := y + 1;
END_FUNCTION_BLOCK
PROGRAM Main
VAR x : INT; END_VAR
x := 1;
END_PROGRAM`;
    const compiled = compile(source, { headerFileName: "generated.hpp" });
    expect(compiled.errors).toEqual([]);
    const parsed = parseTestFile(
      uppercaseSource(`TEST 't'
VAR Ref : Sub; END_VAR
Ref();
ASSERT_EQ(Ref.y, 1);
END_TEST`),
      "t.st",
    );
    expect(parsed.errors).toEqual([]);
    const res = analyzeTestFile(
      parsed.testFile!,
      compiled.symbolTables!,
      compiled.ast,
    );
    expect(res.errors).toEqual([]);
  });

  it("refuses an invalid REF in a test file without a Ref callable or instance", () => {
    const source = `PROGRAM Main
VAR x : INT; END_VAR
x := 1;
END_PROGRAM`;
    const compiled = compile(source, { headerFileName: "generated.hpp" });
    expect(compiled.errors).toEqual([]);
    const parsed = parseTestFile(
      uppercaseSource(`TEST 't'
VAR x : INT; p : REF_TO INT; END_VAR
x := 1;
p := REF(x + 1);
END_TEST`),
      "t.st",
    );
    expect(parsed.errors).toEqual([]);
    const res = analyzeTestFile(
      parsed.testFile!,
      compiled.symbolTables!,
      compiled.ast,
    );
    expect(res.errors.map((e) => e.message)).toContain(
      "REF() expects a variable, THIS, SUPER or a member as its operand",
    );
  });

  it("calls FUNCTION Ref when a scalar variable is also named Ref", () => {
    const source = `FUNCTION Ref : INT
VAR_INPUT a : INT; END_VAR
Ref := a * 10;
END_FUNCTION
PROGRAM Main
VAR Ref : INT; x : INT; w : INT; END_VAR
Ref := 3;
x := 2;
w := Ref(x);
END_PROGRAM`;
    const r = compile(source, { headerFileName: "generated.hpp" });
    expect(r.errors.map((e) => e.message)).toEqual([]);
    expect(r.cppCode).toContain("REF_(X)");
    expect(r.cppCode).not.toContain("W = 0;");
  });

  it("still refuses an invalid REF operand beside a scalar variable named Ref", () => {
    const source = `PROGRAM Main
VAR Ref : INT; x : INT; p : REF_TO INT; END_VAR
x := 2;
p := REF(x + 1);
END_PROGRAM`;
    expect(
      compile(source, { headerFileName: "generated.hpp" }).errors.map(
        (e) => e.message,
      ),
    ).toContain(
      "REF() expects a variable, THIS, SUPER or a member as its operand",
    );
  });

  it("calls an FB instance named Ref through a TYPE alias", () => {
    const base = `FUNCTION_BLOCK Sub
VAR PUBLIC y : INT; END_VAR
y := y + 1;
END_FUNCTION_BLOCK
TYPE AliasSub : Sub; END_TYPE`;
    const plain = compile(
      `${base}
PROGRAM Main
VAR Ref : AliasSub; w : INT; END_VAR
Ref();
w := Ref.y;
END_PROGRAM`,
      { headerFileName: "generated.hpp" },
    );
    expect(plain.errors.map((e) => e.message)).toEqual([]);
    const shadowed = compile(
      `FUNCTION Ref : INT
VAR_INPUT a : INT; END_VAR
Ref := a * 10;
END_FUNCTION
${base}
PROGRAM Main
VAR Ref : AliasSub; w : INT; END_VAR
Ref();
w := Ref.y;
END_PROGRAM`,
      { headerFileName: "generated.hpp" },
    );
    expect(shadowed.errors.map((e) => e.message)).toEqual([]);
    expect(shadowed.cppCode).not.toContain("REF_();");
  });

  it("still refuses invalid REF beside a PROPERTY or inherited member named Ref", () => {
    const prop = compile(
      `FUNCTION_BLOCK FB
VAR x : INT; p : REF_TO INT; END_VAR
PROPERTY Ref : INT
GET Ref := x; END_GET
END_PROPERTY
METHOD PUBLIC M
p := REF(x + 1);
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main
VAR fb : FB; END_VAR
fb.M();
END_PROGRAM`,
      { headerFileName: "generated.hpp" },
    );
    expect(prop.errors.map((e) => e.message)).toContain(
      "REF() expects a variable, THIS, SUPER or a member as its operand",
    );
    const inherited = compile(
      `FUNCTION_BLOCK Base
VAR Ref : INT; END_VAR
END_FUNCTION_BLOCK
FUNCTION_BLOCK Derived EXTENDS Base
VAR x : INT; p : REF_TO INT; END_VAR
METHOD PUBLIC M
p := REF(x + 1);
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main
VAR d : Derived; END_VAR
d.M();
END_PROGRAM`,
      { headerFileName: "generated.hpp" },
    );
    expect(inherited.errors.map((e) => e.message)).toContain(
      "REF() expects a variable, THIS, SUPER or a member as its operand",
    );
    const getter = compile(
      `FUNCTION_BLOCK FB
VAR x : INT; p : REF_TO INT; END_VAR
PROPERTY Ref : INT
GET p := REF(x + 1); Ref := 0; END_GET
END_PROPERTY
END_FUNCTION_BLOCK
PROGRAM Main
VAR fb : FB; w : INT; END_VAR
w := fb.Ref;
END_PROGRAM`,
      { headerFileName: "generated.hpp" },
    );
    expect(getter.errors.map((e) => e.message)).toContain(
      "REF() expects a variable, THIS, SUPER or a member as its operand",
    );
  });

  it("still refuses invalid REF inside an FB extending a library block", () => {
    const lib = compileStlib(
      [
        {
          source: `FUNCTION_BLOCK Base
VAR n : INT; END_VAR
END_FUNCTION_BLOCK`,
          fileName: "base.st",
        },
      ],
      { name: "base-lib2", version: "1.0.0", namespace: "strucpp" },
    );
    expect(lib.success).toBe(true);
    const r = compile(
      `FUNCTION_BLOCK Derived EXTENDS Base
VAR x : INT; p : REF_TO INT; END_VAR
METHOD PUBLIC M
p := REF(x + 1);
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main
VAR d : Derived; END_VAR
d.M();
END_PROGRAM`,
      { headerFileName: "generated.hpp", libraries: [lib.archive!] },
    );
    expect(r.errors.map((e) => e.message)).toContain(
      "REF() expects a variable, THIS, SUPER or a member as its operand",
    );
  });

  it("refuses calling a pointer or REF_TO named Ref as if it were an FB", () => {
    const fwd = compile(
      `FUNCTION_BLOCK Sub
VAR_INPUT a : INT; END_VAR
VAR PUBLIC y : INT; END_VAR
y := a;
END_FUNCTION_BLOCK
PROGRAM Main
VAR Ref : REF_TO Sub; s : Sub; x : INT; END_VAR
Ref := REF(s);
x := 1;
REF(x + 1);
END_PROGRAM`,
      { headerFileName: "generated.hpp" },
    );
    expect(fwd.errors.map((e) => e.message)).toContain(
      "REF() expects a variable, THIS, SUPER or a member as its operand",
    );
    const ptr = compile(
      `FUNCTION_BLOCK Sub
VAR_INPUT a : INT; END_VAR
END_FUNCTION_BLOCK
PROGRAM Main
VAR Ref : POINTER TO Sub; END_VAR
REF();
END_PROGRAM`,
      { headerFileName: "generated.hpp" },
    );
    expect(ptr.errors.map((e) => e.message)).toContain(
      "REF() expects a variable, THIS, SUPER or a member as its operand",
    );
  });

  it("keeps a REFERENCE TO FB variable named Ref callable", () => {
    const source = `FUNCTION_BLOCK Sub
VAR_INPUT a : INT; END_VAR
VAR PUBLIC y : INT; END_VAR
y := a;
END_FUNCTION_BLOCK
PROGRAM Main
VAR s : Sub; Ref : REFERENCE TO Sub; END_VAR
Ref REF= s;
Ref(a := 1);
END_PROGRAM`;
    const r = compile(source, { headerFileName: "generated.hpp" });
    expect(r.errors.map((e) => e.message)).toEqual([]);
    const alias = compile(
      `FUNCTION_BLOCK Sub
VAR_INPUT a : INT; END_VAR
VAR PUBLIC y : INT; END_VAR
y := a;
END_FUNCTION_BLOCK
TYPE AliasRef : REFERENCE TO Sub; END_TYPE
PROGRAM Main
VAR s : Sub; Ref : AliasRef; END_VAR
Ref REF= s;
Ref(a := 1);
END_PROGRAM`,
      { headerFileName: "generated.hpp" },
    );
    expect(alias.errors.map((e) => e.message)).toEqual([]);
    const shadowed = compile(
      `FUNCTION Ref : INT
VAR_INPUT a : INT; END_VAR
Ref := a * 10;
END_FUNCTION
FUNCTION_BLOCK Sub
VAR_INPUT a : INT; END_VAR
VAR PUBLIC y : INT; END_VAR
y := a;
END_FUNCTION_BLOCK
TYPE AliasRef : REFERENCE TO Sub; END_TYPE
PROGRAM Main
VAR s : Sub; Ref : AliasRef; x : INT; END_VAR
Ref REF= s;
x := 2;
Ref(x);
END_PROGRAM`,
      { headerFileName: "generated.hpp" },
    );
    expect(shadowed.errors.map((e) => e.message)).toEqual([]);
    expect(shadowed.cppCode).not.toContain("REF_(X);");
    const stdName = compile(
      `FUNCTION_BLOCK Sub
VAR_INPUT a : INT; END_VAR
VAR PUBLIC y : INT; END_VAR
y := a;
END_FUNCTION_BLOCK
TYPE AliasRef : REFERENCE TO Sub; END_TYPE
TYPE AliasChain : AliasRef; END_TYPE
PROGRAM Main
VAR s : Sub; Trunc : AliasChain; END_VAR
Trunc REF= s;
Trunc(a := 1);
END_PROGRAM`,
      { headerFileName: "generated.hpp" },
    );
    expect(stdName.errors.map((e) => e.message)).toEqual([]);
  });

  it("accepts CONTINUE as the first statement of methods named OVERRIDE and INTERNAL", () => {
    const source = `FUNCTION_BLOCK FB
METHOD PUBLIC OVERRIDE
CONTINUE;
END_METHOD
METHOD INTERNAL
CONTINUE;
END_METHOD
END_FUNCTION_BLOCK`;
    expect(parse(source).errors).toEqual([]);
  });

  it("refuses calling a direct pointer named like a standard function", () => {
    for (const type of ["POINTER TO Sub", "REF_TO Sub"]) {
      const r = compile(
        `FUNCTION_BLOCK Sub
VAR_INPUT a : INT; END_VAR
END_FUNCTION_BLOCK
PROGRAM Main
VAR Trunc : ${type}; END_VAR
Trunc();
END_PROGRAM`,
        { headerFileName: "generated.hpp" },
      );
      expect(
        r.errors.map((e) => e.message),
        type,
      ).toEqual(["'Trunc' requires 1 argument(s), got 0"]);
    }
  });

  it("rewrites Ref calls in STRUCT field defaults before folding them", () => {
    const source = `FUNCTION Ref : INT
VAR_INPUT a : INT; END_VAR
Ref := a * 10;
END_FUNCTION
VAR_GLOBAL g : INT := 2; END_VAR
TYPE S : STRUCT F : INT := Ref(g); END_STRUCT END_TYPE
PROGRAM Main VAR s : S; w : INT; END_VAR w := s.F; END_PROGRAM`;
    const r = compile(source, { headerFileName: "generated.hpp" });
    expect(r.errors.map((e) => e.message)).toContain(
      "The default of STRUCT field 'S.F' must be a constant expression: 'REF' is a FUNCTION call",
    );
    expect(r.cppCode).not.toContain("IEC_INT F = 0;");
  });

  it("calls a standard function instead of a pointer variable with its name", () => {
    for (const [type, call] of [
      ["POINTER TO Sub", "Trunc(a := 1)"],
      ["REF_TO Sub", "Trunc(a := 1)"],
      ["POINTER TO Sub", "Trunc(1)"],
    ] as const) {
      const r = compile(
        `FUNCTION_BLOCK Sub
VAR_INPUT a : INT; END_VAR
END_FUNCTION_BLOCK
PROGRAM Main
VAR Trunc : ${type}; END_VAR
${call};
END_PROGRAM`,
        { headerFileName: "generated.hpp" },
      );
      expect(
        r.errors.map((e) => e.message),
        `${type} ${call}`,
      ).toEqual([]);
      expect(r.cppCode, `${type} ${call}`).not.toContain("TRUNC.A =");
      expect(r.cppCode, `${type} ${call}`).not.toContain("TRUNC.ENO");
      expect(r.cppCode, `${type} ${call}`).toContain("::strucpp::TRUNC(");
    }
    for (const type of ["POINTER TO Sub", "REF_TO Sub"]) {
      const r = compile(
        `FUNCTION_BLOCK Sub
VAR_INPUT a : INT; END_VAR
END_FUNCTION_BLOCK
PROGRAM Main
VAR Trunc : ${type}; w : INT; END_VAR
w := Trunc(1);
IF Trunc(a := 1) = 1 THEN
  w := 0;
END_IF;
END_PROGRAM`,
        { headerFileName: "generated.hpp" },
      );
      expect(
        r.errors.map((e) => e.message),
        type,
      ).toEqual([]);
      expect(r.cppCode, type).toContain("::strucpp::TRUNC(");
      expect(r.cppCode, type).not.toContain("TRUNC.ENO");
    }
  });

  it("rewrites a library FUNCTION Ref call in a STRUCT field default", () => {
    const lib = compileStlib(
      [
        {
          source: `FUNCTION Ref : INT
VAR_INPUT a : INT; END_VAR
Ref := a * 10;
END_FUNCTION`,
          fileName: "ref-default.st",
        },
      ],
      { name: "ref-default-lib", version: "1.0.0", namespace: "strucpp" },
    );
    expect(lib.success).toBe(true);
    const r = compile(
      `VAR_GLOBAL g : INT := 2; END_VAR
TYPE S : STRUCT F : INT := Ref(g); END_STRUCT END_TYPE
PROGRAM Main VAR s : S; w : INT; END_VAR w := s.F; END_PROGRAM`,
      { headerFileName: "generated.hpp", libraries: [lib.archive!] },
    );
    expect(r.errors.map((e) => e.message)).toContain(
      "The default of STRUCT field 'S.F' must be a constant expression: 'REF' is a FUNCTION call",
    );
    expect(r.headerCode).not.toContain("IEC_INT F = REF(G)");
  });

  it("lowers a property getter calling a REFERENCE TO function into a non-const getter", () => {
    const r = compile(
      `FUNCTION Ref : INT
VAR_INPUT a : REFERENCE TO INT; END_VAR
Ref := a;
END_FUNCTION
FUNCTION_BLOCK FB
VAR x : INT; END_VAR
PROPERTY P : INT
GET P := Ref(x); END_GET
END_PROPERTY
END_FUNCTION_BLOCK
PROGRAM Main VAR f : FB; w : INT; END_VAR w := f.P; END_PROGRAM`,
      { headerFileName: "generated.hpp", features: ["+reference_to"] },
    );
    expect(r.errors.map((e) => e.message)).toEqual([]);
    expect(r.headerCode).toContain("__GET_FB_P");
    const lib = compileStlib(
      [
        {
          source: `TYPE R1 : REFERENCE TO INT; END_TYPE`,
          fileName: "refalias.st",
        },
      ],
      { name: "refalias-lib", version: "1.0.0", namespace: "strucpp" },
    );
    expect(lib.success).toBe(true);
    const library = compile(
      `TYPE R2 : R1; END_TYPE
FUNCTION Ref : INT
VAR_INPUT a : R2; END_VAR
Ref := a;
END_FUNCTION
FUNCTION_BLOCK FB
VAR x : INT; END_VAR
PROPERTY P : INT
GET P := Ref(x); END_GET
END_PROPERTY
END_FUNCTION_BLOCK
PROGRAM Main VAR f : FB; w : INT; END_VAR w := f.P; END_PROGRAM`,
      {
        headerFileName: "generated.hpp",
        features: ["+reference_to"],
        libraries: [lib.archive!],
      },
    );
    expect(library.errors.map((e) => e.message)).toEqual([]);
    expect(library.headerCode).toContain("__GET_FB_P");
    const localArray = compile(
      `TYPE RA : REFERENCE TO ARRAY[0..2] OF INT; END_TYPE
FUNCTION Ref : INT
VAR_INPUT a : RA; END_VAR
Ref := a[0];
END_FUNCTION
FUNCTION_BLOCK FB
VAR ar : ARRAY[0..2] OF INT; END_VAR
PROPERTY P : INT
GET P := Ref(ar); END_GET
END_PROPERTY
END_FUNCTION_BLOCK
PROGRAM Main VAR f : FB; w : INT; END_VAR w := f.P; END_PROGRAM`,
      { headerFileName: "generated.hpp", features: ["+reference_to"] },
    );
    expect(localArray.errors.map((e) => e.message)).toEqual([]);
    expect(localArray.headerCode).toContain("__GET_FB_P");
    const libArray = compileStlib(
      [
        {
          source: `TYPE RA : REFERENCE TO ARRAY[0..2] OF INT; END_TYPE`,
          fileName: "ra.st",
        },
      ],
      { name: "ra-lib", version: "1.0.0", namespace: "strucpp" },
    );
    expect(libArray.success).toBe(true);
    const libraryArray = compile(
      `FUNCTION Ref : INT
VAR_INPUT a : RA; END_VAR
Ref := a[0];
END_FUNCTION
FUNCTION_BLOCK FB
VAR ar : ARRAY[0..2] OF INT; END_VAR
PROPERTY P : INT
GET P := Ref(ar); END_GET
END_PROPERTY
END_FUNCTION_BLOCK
PROGRAM Main VAR f : FB; w : INT; END_VAR w := f.P; END_PROGRAM`,
      {
        headerFileName: "generated.hpp",
        features: ["+reference_to"],
        libraries: [libArray.archive!],
      },
    );
    expect(libraryArray.errors.map((e) => e.message)).toEqual([]);
    expect(libraryArray.headerCode).toContain("__GET_FB_P");
  });

  it("keeps REF operator inside a block overriding a library method Ref", () => {
    for (const params of ["VAR_INPUT a, b : INT; END_VAR", ""]) {
      const lib = compileStlib(
        [
          {
            source: `FUNCTION_BLOCK Base
METHOD PUBLIC Ref : INT
${params}
Ref := 1;
END_METHOD
END_FUNCTION_BLOCK`,
            fileName: "base-ref.st",
          },
        ],
        { name: "base-ref-lib", version: "1.0.0", namespace: "strucpp" },
      );
      expect(lib.success).toBe(true);
      const r = compile(
        `FUNCTION Ref : INT
VAR_INPUT a : INT; END_VAR
Ref := a * 10;
END_FUNCTION
FUNCTION_BLOCK Derived EXTENDS Base
METHOD PUBLIC Use : INT
VAR local : INT; p : REF_TO INT; END_VAR
local := 2;
p := REF(local);
Use := p^;
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main
VAR d : Derived; w : INT; END_VAR
w := d.Use();
END_PROGRAM`,
        { headerFileName: "generated.hpp", libraries: [lib.archive!] },
      );
      expect(
        r.errors.map((e) => e.message),
        params,
      ).toEqual([]);
      expect(r.cppCode, params).toContain("strucpp::REF(LOCAL)");
    }
  });

  it("uses the nearest declaring METHOD Ref when overriding a base Ref method", () => {
    const base = compile(
      `FUNCTION_BLOCK Base
METHOD PUBLIC Ref : INT
VAR_INPUT a : INT; END_VAR
Ref := a;
END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK Derived EXTENDS Base
METHOD PUBLIC Ref : INT
VAR_INPUT a, b : INT; END_VAR
Ref := a + b;
END_METHOD
METHOD PUBLIC Use : INT
VAR local : INT; p : REF_TO INT; END_VAR
local := 3;
p := REF(local);
Use := p^;
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main VAR d : Derived; w : INT; END_VAR w := d.Use(); END_PROGRAM`,
      { headerFileName: "generated.hpp" },
    );
    expect(base.errors.map((e) => e.message)).toEqual([]);
    expect(base.cppCode).toContain("strucpp::REF(LOCAL)");

    const lib = compileStlib(
      [
        {
          source: `FUNCTION_BLOCK Base
METHOD PUBLIC Ref : INT
VAR_INPUT a : INT; END_VAR
Ref := a;
END_METHOD
END_FUNCTION_BLOCK`,
          fileName: "base-ref-override.st",
        },
      ],
      { name: "base-ref-override-lib", version: "1.0.0", namespace: "strucpp" },
    );
    expect(lib.success).toBe(true);
    const library = compile(
      `FUNCTION_BLOCK Derived EXTENDS Base
METHOD PUBLIC Ref : INT
VAR_INPUT a, b : INT; END_VAR
Ref := a + b;
END_METHOD
METHOD PUBLIC Use : INT
VAR local : INT; p : REF_TO INT; END_VAR
local := 3;
p := REF(local);
Use := p^;
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main VAR d : Derived; w : INT; END_VAR w := d.Use(); END_PROGRAM`,
      { headerFileName: "generated.hpp", libraries: [lib.archive!] },
    );
    expect(library.errors.map((e) => e.message)).toEqual([]);
    expect(library.cppCode).toContain("strucpp::REF(LOCAL)");
  });

  it("calls an inherited library FB member named Ref with a renamed type", () => {
    const lib = compileStlib(
      [
        {
          source: `FUNCTION_BLOCK Sub
VAR_INPUT a : INT; END_VAR
END_FUNCTION_BLOCK
FUNCTION_BLOCK Base
VAR PUBLIC Ref : Sub; END_VAR
END_FUNCTION_BLOCK`,
          fileName: "base-ref-member.st",
        },
      ],
      { name: "base-ref-member-lib", version: "1.0.0", namespace: "strucpp" },
    );
    expect(lib.success).toBe(true);
    expect(
      lib.archive!.manifest.functionBlocks.find((f) => f.name === "SUB")
        ?.cppName,
    ).toBe("SUB__L");
    const r = compile(
      `FUNCTION_BLOCK Derived EXTENDS Base
METHOD PUBLIC Run
Ref(a := 1);
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main VAR d : Derived; END_VAR d.Run(); END_PROGRAM`,
      { headerFileName: "generated.hpp", libraries: [lib.archive!] },
    );
    expect(r.errors.map((e) => e.message)).toEqual([]);
    expect(r.cppCode).not.toContain("    0;");
    expect(r.cppCode).toContain("REF();");
  });

  it("uses a standard function for a library-inherited pointer member", () => {
    for (const source of [
      `FUNCTION_BLOCK Worker
VAR_INPUT a : INT; END_VAR
END_FUNCTION_BLOCK
FUNCTION_BLOCK Base
VAR PUBLIC Trunc : POINTER TO Worker; END_VAR
END_FUNCTION_BLOCK`,
      `FUNCTION_BLOCK Worker
VAR_INPUT a : INT; END_VAR
END_FUNCTION_BLOCK
FUNCTION_BLOCK Base0
VAR PUBLIC Trunc : POINTER TO Worker; END_VAR
END_FUNCTION_BLOCK
FUNCTION_BLOCK Base1 EXTENDS Base0
END_FUNCTION_BLOCK`,
    ]) {
      const lib = compileStlib([{ source, fileName: "base-pointer.st" }], {
        name: "base-pointer-lib",
        version: "1.0.0",
        namespace: "strucpp",
      });
      expect(lib.success).toBe(true);
      const extendsBase = source.includes("Base1") ? "Base1" : "Base";
      const r = compile(
        `FUNCTION_BLOCK Derived EXTENDS ${extendsBase}
METHOD PUBLIC Run
VAR w : INT; END_VAR
Trunc(a := 1);
w := Trunc(1);
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main VAR d : Derived; END_VAR d.Run(); END_PROGRAM`,
        { headerFileName: "generated.hpp", libraries: [lib.archive!] },
      );
      expect(
        r.errors.map((e) => e.message),
        extendsBase,
      ).toEqual([]);
      expect(r.cppCode, extendsBase).not.toContain("TRUNC.A =");
      expect(r.cppCode, extendsBase).toContain("::strucpp::TRUNC(");
    }
  });

  it("keeps TASK declarations with contextually named variables", () => {
    const source = `CONFIGURATION Cfg
VAR_GLOBAL g : INT; END_VAR
RESOURCE R ON PLC
TASK T1(INTERVAL := T#10ms, PRIORITY := 1);
PROGRAM ia WITH T1 : PA;
END_RESOURCE
END_CONFIGURATION
PROGRAM PA VAR Task : INT; END_VAR Task := 1; END_PROGRAM`;
    expect(
      compile(source, { headerFileName: "generated.hpp" }).errors.map(
        (e) => e.message,
      ),
    ).toEqual([]);
  });
});
