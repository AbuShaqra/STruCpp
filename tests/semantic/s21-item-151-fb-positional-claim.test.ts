// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * S21 item 151: an FB invocation's positional arguments fill the slots a
 * named argument left, as codegen and the checker both bind them, including
 * library base inputs of a local FB.
 */
import { describe, it, expect } from "vitest";
import {
  analyzeTestFile,
  compile,
  compileStlib,
  generateTestMain,
  parse,
  parseTestFile,
} from "../../src/index.js";
import { buildPOUInfoFromAST } from "../../src/backend/test-main-gen.js";
import { PointerFlow } from "../../src/semantic/pointer-flow.js";

const compiled = (
  source: string,
  options: {
    libraries?: ReturnType<typeof compileStlib>["archive"][];
    features?: string[];
  } = {},
): { errors: string[]; warnings: string[]; cpp: string } => {
  const r = compile(source, { headerFileName: "generated.hpp", ...options });
  return {
    errors: r.errors.map((e) => e.message),
    warnings: r.warnings.map((w) => w.message),
    cpp: r.cppCode ?? "",
  };
};

const ANY_ERROR =
  "Argument 'v' of 'B' is no variable: an ANY input takes a variable, whose address it passes; a constant or an expression is refused, as in TwinCAT";

describe("S21 item 151: FB positional arguments skip a named claim", () => {
  it("wraps and binds the positional ANY input after a named one", () => {
    const r = compiled(`FUNCTION_BLOCK B
VAR_INPUT a : INT; v : ANY; END_VAR
END_FUNCTION_BLOCK
PROGRAM Main
VAR b : B; x : INT; END_VAR
x := 7;
b(a := 1, x);
END_PROGRAM`);
    expect(r.errors).toEqual([]);
    expect(r.cpp).toContain("B_.A = 1;");
    expect(r.cpp).toContain(
      "B_.V = strucpp::iec_any(__SYSTEM_TYPE_CLASS::TYPE_INT, X);",
    );
    expect(r.cpp).not.toContain("B_.A = X;");
  });

  it("binds a positional after a named ANY input to the next input", () => {
    const r = compiled(`FUNCTION_BLOCK B
VAR_INPUT v : ANY; a : INT; END_VAR
END_FUNCTION_BLOCK
PROGRAM Main
VAR b : B; x : INT; END_VAR
x := 7;
b(v := x, 9);
END_PROGRAM`);
    expect(r.errors).toEqual([]);
    expect(r.cpp).toContain(
      "B_.V = strucpp::iec_any(__SYSTEM_TYPE_CLASS::TYPE_INT, X);",
    );
    expect(r.cpp).toContain("B_.A = 9;");
  });

  it("checks the positional argument against its claimed-free slot", () => {
    const source = (call: string): string => `FUNCTION_BLOCK B
VAR_INPUT a : INT; s : STRING(20); END_VAR
END_FUNCTION_BLOCK
PROGRAM Main
VAR b : B; t : STRING(20); END_VAR
t := 'hi';
${call}
END_PROGRAM`;
    expect(compiled(source("b(a := 1, t);")).errors).toEqual([]);
    expect(compiled(source("b(a := 1, 5);")).errors).toEqual([
      "Cannot assign INT to STRING",
    ]);
  });

  it("keeps a derived FB's base-first order with a named claim", () => {
    const source = (call: string): string => `FUNCTION_BLOCK Base
VAR_INPUT x : INT; END_VAR
END_FUNCTION_BLOCK
FUNCTION_BLOCK Derived EXTENDS Base
VAR_INPUT y : STRING(20); END_VAR
END_FUNCTION_BLOCK
PROGRAM Main
VAR d : Derived; END_VAR
${call}
END_PROGRAM`;
    expect(compiled(source("d(x := 1, 'ok');")).errors).toEqual([]);
    expect(compiled(source("d(x := 1, 5);")).errors).toEqual([
      "Cannot assign INT to STRING",
    ]);
  });

  it("binds a mixed named/positional FB VAR_IN_OUT and its types", () => {
    expect(
      compiled(`FUNCTION_BLOCK B
VAR_INPUT n : INT; END_VAR
VAR_IN_OUT io : INT; END_VAR
io := io + n;
END_FUNCTION_BLOCK
PROGRAM Main
VAR b : B; g : INT; END_VAR
g := 10;
b(n := 5, g);
END_PROGRAM`),
    ).toMatchObject({
      errors: [],
      cpp: expect.stringContaining("B_.IO.bind(G);"),
    });
  });

  it("includes a library base's inputs first in a local FB's slots", () => {
    const archive = compileStlib(
      [
        {
          source: `FUNCTION_BLOCK LBase
VAR_INPUT v : ANY; END_VAR
END_FUNCTION_BLOCK`,
          fileName: "lib.st",
        },
      ],
      { name: "L", version: "1.0.0", namespace: "L" },
    ).archive;
    const src = (call: string): string => `FUNCTION_BLOCK B EXTENDS LBase
VAR_INPUT a : INT; END_VAR
END_FUNCTION_BLOCK
PROGRAM Main
VAR b : B; x : INT; END_VAR
x := 7;
${call}
END_PROGRAM`;
    expect(compiled(src("b(1);"), { libraries: [archive] }).errors).toEqual([
      ANY_ERROR,
    ]);
    const good = compiled(src("b(a := 1, x);"), { libraries: [archive] });
    expect(good.errors).toEqual([]);
    expect(good.cpp).toContain("B_.A = 1;");
    expect(good.cpp).toContain(
      "B_.V = strucpp::iec_any(__SYSTEM_TYPE_CLASS::TYPE_INT, X);",
    );
    const pos = compiled(src("b(x);"), { libraries: [archive] });
    expect(pos.errors).toEqual([]);
    expect(pos.cpp).toContain(
      "B_.V = strucpp::iec_any(__SYSTEM_TYPE_CLASS::TYPE_INT, X);",
    );
  });

  it("checks a library base's positional type against the base input", () => {
    const archive = compileStlib(
      [
        {
          source: `FUNCTION_BLOCK LBase
VAR_INPUT v : STRING(20); END_VAR
END_FUNCTION_BLOCK`,
          fileName: "lib.st",
        },
      ],
      { name: "L", version: "1.0.0", namespace: "L" },
    ).archive;
    const src = (call: string): string => `FUNCTION_BLOCK B EXTENDS LBase
VAR_INPUT a : INT; END_VAR
END_FUNCTION_BLOCK
PROGRAM Main
VAR b : B; END_VAR
${call}
END_PROGRAM`;
    expect(
      compiled(src("b(a := 1, 'ok');"), { libraries: [archive] }).errors,
    ).toEqual([]);
    expect(
      compiled(src("b(a := 1, 5);"), { libraries: [archive] }).errors,
    ).toEqual(["Cannot assign INT to STRING"]);
  });

  it("skips a named claim when wrapping test-file ANY arguments", () => {
    const src = compile(
      `FUNCTION_BLOCK FB
VAR_INPUT a : INT; v : ANY; END_VAR
END_FUNCTION_BLOCK
PROGRAM Main
END_PROGRAM`,
      { headerFileName: "generated.hpp", isTestBuild: true },
    );
    expect(src.errors).toEqual([]);
    const parsedFor = (body: string) => {
      const parsed = parseTestFile(
        `TEST 't'
VAR f : FB; i : INT; END_VAR
${body}
END_TEST`,
        "t.st",
      );
      expect(parsed.errors).toEqual([]);
      return {
        parsed,
        analyzed: analyzeTestFile(parsed.testFile!, src.symbolTables!, src.ast),
      };
    };
    const good = parsedFor("f(a := 1, i);");
    expect(good.analyzed.errors).toEqual([]);
    const { pous } = buildPOUInfoFromAST(src.ast!);
    const main = generateTestMain([good.parsed.testFile!], {
      headerFileName: "generated.hpp",
      pous,
      ast: src.ast,
      isTestBuild: true,
    });
    expect(main).toContain("iec_any(__SYSTEM_TYPE_CLASS::TYPE_INT, I)");
    const bad = parsedFor("f(a := 1, 5);");
    expect(bad.analyzed.errors.map((e) => e.message)).toEqual([
      "Argument 'v' of 'f' is no variable: an ANY input takes a variable, whose address it passes; a constant or an expression is refused, as in TwinCAT",
    ]);
  });

  it("lets a named output capture claim its slot in test-file ANY wrapping", () => {
    const src = compile(
      `FUNCTION FN : DINT
VAR_OUTPUT o : INT; END_VAR
VAR_INPUT v : ANY; END_VAR
FN := v.diSize;
END_FUNCTION
PROGRAM Main
END_PROGRAM`,
      { headerFileName: "generated.hpp", isTestBuild: true },
    );
    expect(src.errors).toEqual([]);
    const parsedFor = (body: string) => {
      const parsed = parseTestFile(
        `TEST 't'
VAR r : DINT; i : INT; END_VAR
${body}
END_TEST`,
        "t.st",
      );
      expect(parsed.errors).toEqual([]);
      return {
        parsed,
        analyzed: analyzeTestFile(parsed.testFile!, src.symbolTables!, src.ast),
      };
    };
    const good = parsedFor("r := FN(o => r, i);");
    expect(good.analyzed.errors).toEqual([]);
    const { pous } = buildPOUInfoFromAST(src.ast!);
    const main = generateTestMain([good.parsed.testFile!], {
      headerFileName: "generated.hpp",
      pous,
      ast: src.ast,
      isTestBuild: true,
    });
    expect(main).toContain("iec_any(__SYSTEM_TYPE_CLASS::TYPE_INT, I)");
    const bad = parsedFor("r := FN(o => r, 5);");
    expect(bad.analyzed.errors.map((e) => e.message)).toEqual([
      "Argument 'v' of 'FN' is no variable: an ANY input takes a variable, whose address it passes; a constant or an expression is refused, as in TwinCAT",
    ]);
  });

  it("lets a named output capture claim its FOR alteration slot", () => {
    const r = compiled(`FUNCTION FN : DINT
VAR_OUTPUT o : INT; END_VAR
VAR_IN_OUT io : INT; END_VAR
io := io + 1;
FN := 0;
END_FUNCTION
PROGRAM Main
VAR r : DINT; i : INT; END_VAR
FOR i := 1 TO 10 DO r := FN(o => r, i); END_FOR;
END_PROGRAM`);
    expect(r.errors).toEqual([]);
    expect(r.warnings).toEqual([
      "The FOR loop alters its control variable 'i' (IEC 61131-3 7.3.3.4.2); the loop runs as written",
    ]);
  });

  it("checks string literal lengths against the positional's free slot", () => {
    const source = (inputs: string): string => `FUNCTION_BLOCK B
VAR_INPUT ${inputs}; END_VAR
END_FUNCTION_BLOCK
PROGRAM Main
VAR b : B; END_VAR
b(v := 'a', 'abcdef');
END_PROGRAM`;
    const moved =
      "Positional argument 1 of 'B' is given to 's', the next parameter no argument names";
    expect(compiled(source("s : STRING(10); v : STRING(3)")).warnings).toEqual([
      moved,
    ]);
    expect(compiled(source("s : STRING(3); v : STRING(10)")).warnings).toEqual([
      moved,
      "A STRING literal of 6 characters is longer than STRING(3): it is cut to 3",
    ]);
  });

  it("warns about a FOR alteration through a claimed-free in-out slot", () => {
    const forWarn = (fb: string, call: string): string[] => {
      const r = compiled(`FUNCTION_BLOCK B
${fb}
END_FUNCTION_BLOCK
PROGRAM Main
VAR b : B; i : INT; END_VAR
FOR i := 1 TO 10 DO ${call}; END_FOR;
END_PROGRAM`);
      expect(r.errors).toEqual([]);
      return r.warnings;
    };
    const msg =
      "The FOR loop alters its control variable 'i' (IEC 61131-3 7.3.3.4.2); the loop runs as written";
    expect(
      forWarn(
        "VAR_IN_OUT io : INT; END_VAR\nVAR_INPUT a : INT; END_VAR\nio := io + a;",
        "b(a := 1, i)",
      ),
    ).toEqual([
      "Positional argument 1 of 'B' is given to 'io', the next parameter no argument names",
      msg,
    ]);
    expect(
      forWarn(
        "VAR_OUTPUT o : INT; END_VAR\nVAR_IN_OUT io : INT; END_VAR\nio := io + 1;",
        "b(i)",
      ),
    ).toEqual([
      "This positional argument is given to 'io': VAR_OUTPUT 'o' of FUNCTION_BLOCK 'B', declared before it, takes none; name the arguments",
      msg,
    ]);
  });

  it("tracks the in-out a positional binds after a named claim", () => {
    const { ast } = parse(`FUNCTION_BLOCK B
VAR_INPUT a : INT; END_VAR
VAR_IN_OUT io : INT; END_VAR
io := io + a;
END_FUNCTION_BLOCK
FUNCTION F : INT
VAR b : B; x : INT; END_VAR
b(a := 1, x);
F := 0;
END_FUNCTION`);
    if (!ast) throw new Error("parse failed");
    const fn = ast.functions[0]!;
    const stmt = fn.body[0];
    if (stmt?.kind !== "FunctionCallStatement") {
      throw new Error("expected a call statement");
    }
    const call = stmt.call;
    if (call.kind !== "FunctionCallExpression") {
      throw new Error("expected a function call");
    }
    const flow = new PointerFlow(ast, new Map(), new Map());
    const scope = { pou: "FN:F", blocks: fn.varBlocks, result: "F" };
    expect(flow.inOutArguments(call, scope)).toHaveLength(1);
    const first = flow.inOutArguments(call, scope)[0];
    expect(first?.kind === "VariableExpression" ? first.name : "").toBe("X");
  });

  it("counts program-call positional arguments against unclaimed inputs", () => {
    const prog = (inputs: string): string => `PROGRAM PRG
${inputs}
END_PROGRAM
PROGRAM Main
`;
    expect(
      compiled(
        `${prog(`VAR_INPUT a : INT; END_VAR
VAR_INPUT CONSTANT c : INT := 3; END_VAR`)}
PRG(a := 1, 5);
END_PROGRAM`,
        { features: ["+program_methods"] },
      ).errors,
    ).toEqual(["Cannot assign to CONSTANT variable 'PRG.c'"]);
    expect(
      compiled(
        `${prog(`VAR_INPUT a : INT; END_VAR
VAR_INPUT c : INT := 3; END_VAR`)}
PRG(a := 1, 2, 3);
END_PROGRAM`,
        { features: ["+program_methods"] },
      ).errors,
    ).toEqual(["too many arguments in the call of PROGRAM PRG"]);
  });
});
