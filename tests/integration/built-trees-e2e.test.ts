// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * Statements and operators the compiler builds from the parts of others keep
 * the grouping and the order the source gives them, and run each part once.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { fileURLToPath } from "url";
import { compile, compileStlib } from "../../src/index.js";
import type { StlibArchive } from "../../src/library/library-manifest.js";
import { compileAndRunStandalone, createPCH, hasGpp } from "./test-helpers.js";

const root = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../..",
);
const twincat = (
  JSON.parse(
    fs.readFileSync(path.join(root, "dialects/twincat3.json"), "utf8"),
  ) as { features: string[] }
).features;
/** The feature sets by name; `default` leaves the option out. */
const SETS = {
  default: undefined,
  twincat,
  "iec-3": [],
} as const;
type SetName = keyof typeof SETS;

const compiled = (
  source: string,
  set: SetName,
  libraries: StlibArchive[] = [],
) => {
  const features = SETS[set];
  return compile(source, {
    libraries,
    ...(features !== undefined ? { features: [...features] } : {}),
  });
};

describe("the start and end of a FOR over a member", () => {
  /** The messages of `FOR <target> := <header>`, errors as `E: ...`. */
  const graded = (
    type: string,
    target: string,
    header: string,
    strict: boolean,
  ): string[] => {
    const r = compile(
      `TYPE SR : USINT(0..10); AL : USINT; S : STRUCT u : ${type}; END_STRUCT END_TYPE
PROGRAM Main
VAR s1 : S; v : ${type}; a : ARRAY[0..1] OF ${type}; i : INT; d : DINT; w : WORD; r : REAL; n : INT; END_VAR
FOR ${target} := ${header} DO n := n; END_FOR
END_PROGRAM
`,
      { features: [...twincat], strict },
    );
    return [
      ...r.errors.map((e) => `E: ${e.message}`),
      ...r.warnings.map((e) => `W: ${e.message}`),
    ];
  };

  it.each(
    ["USINT", "UDINT", "SR", "AL"].flatMap((type) =>
      ["i TO 3", "d TO 3", "w TO 3", "1 TO i", "1 TO d", "1 TO d + 1"].flatMap(
        (header) => [
          [type, header, false] as const,
          [type, header, true] as const,
        ],
      ),
    ),
  )(
    "are graded as those of a plain %s: %s, strict %s",
    (type, header, strict) => {
      const plain = graded(type, "v", header, strict);
      expect(graded(type, "s1.u", header, strict)).toEqual(plain);
      expect(graded(type, "a[1]", header, strict)).toEqual(plain);
      // A WORD is no wider than a UDINT
      expect(plain).toHaveLength(
        type === "UDINT" && header === "w TO 3" ? 0 : 1,
      );
      expect(plain.filter((m) => m.startsWith("E"))).toEqual([]);
    },
  );

  it("are errors under --strict where they are no integers", () => {
    expect(graded("USINT", "s1.u", "1 TO r", false)).toEqual(
      graded("USINT", "v", "1 TO r", false),
    );
    expect(graded("USINT", "s1.u", "1 TO r", true)).toEqual([
      "E: FOR end value type REAL is not compatible with control variable type USINT",
    ]);
    expect(graded("USINT", "s1.u", "r TO 3", true)).toEqual([
      expect.stringMatching(/^E: /),
    ]);
  });

  it("are fine where the control variable holds them", () => {
    for (const target of ["v", "s1.u"]) {
      expect(graded("DINT", target, "i TO d BY i", true)).toEqual([]);
    }
  });
});

describe.skipIf(!hasGpp)("built with g++", () => {
  let dir: string;
  let pch: string;
  let count = 0;
  beforeAll(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-built-trees-"));
    pch = createPCH(dir);
  }, 60_000);
  afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));

  /** The variables `names` of Main after `runs` cycles. */
  const values = (
    source: string,
    names: readonly string[],
    set: SetName,
    runs = 1,
    libraries: StlibArchive[] = [],
  ): string => {
    const r = compiled(source, set, libraries);
    expect(r.errors).toEqual([]);
    return compileAndRunStandalone({
      tempDir: dir,
      pchPath: pch,
      headerCode: r.headerCode,
      cppCode: r.cppCode,
      testName: `t${count++}`,
      mainCode: `#include "generated.hpp"
#include <iostream>
int main() {
  strucpp::Program_MAIN m;
  for (int i = 0; i < ${runs}; ++i) m.run();
  ${names.map((n) => `std::cout << +m.${n.toUpperCase()}.get() << " ";`).join("\n  ")}
}
`,
    }).trim();
  };

  it("groups the end and the step of a FOR over any variable", () => {
    const loop = (n: string, header: string): string =>
      `FOR ${header} DO ${n} := ${n} + 1; IF ${n} > 49 THEN EXIT; END_IF END_FOR\n`;
    const source = `TYPE S : STRUCT w : WORD; i : INT; END_STRUCT END_TYPE
FUNCTION_BLOCK B VAR v : INT; END_VAR
PROPERTY P : INT GET P := v; END_GET SET v := P; END_SET END_PROPERTY
END_FUNCTION_BLOCK
PROGRAM Main
VAR s : S; b : B; a : ARRAY[0..1] OF INT; v : INT; p : POINTER TO INT;
w : WORD := 16#F2; n1, n2, n3, n4, n5, n6, n7 : DINT; END_VAR
p := ADR(v);
${[
  "s.w := 1 TO w AND 16#0F",
  "s.i := 1 TO 1 XOR 2",
  "s.w := 1 TO 16#F0 BY w AND 16#20",
  "b.P := 1 TO 6 AND 3",
  "a[1] := 1 TO 6 AND 3",
  "p^ := 1 TO 6 AND 3",
  "s.i := 1 TO 7 BY 6 AND 3",
]
  .map((header, i) => loop(`n${i + 1}`, header))
  .join("")}END_PROGRAM
`;
    expect(
      values(source, ["n1", "n2", "n3", "n4", "n5", "n6", "n7"], "twincat"),
    ).toBe("2 3 8 2 2 2 4");
  });

  it("groups the step of a FOR over an enumeration", () => {
    const source = `TYPE E : (e0, e1, e2, e3); S : STRUCT x : E; END_STRUCT END_TYPE
PROGRAM Main
VAR v : E; s : S; b : BYTE := 6; n, k : DINT; END_VAR
FOR v := E.e0 TO E.e3 BY b AND 3 DO n := n + 1; IF n > 49 THEN EXIT; END_IF END_FOR
FOR s.x := E.e0 TO E.e3 BY b AND 3 DO k := k + 1; IF k > 49 THEN EXIT; END_IF END_FOR
END_PROGRAM
`;
    expect(values(source, ["n", "k"], "twincat")).toBe("2 2");
  });

  /** Each expression stored in a DINT, with the counter `c` at 0 before it. */
  const each = (
    declarations: string,
    expressions: readonly string[],
    set: SetName,
    variables = "",
  ): string => {
    const names = expressions.map((_, i) => `r${i}`);
    return values(
      `${declarations}PROGRAM Main
VAR c : INT; ${names.join(", ")} : DINT; ${variables} END_VAR
${expressions.map((e, i) => `c := 0; r${i} := ${e};`).join("\n")}
END_PROGRAM
`,
      names,
      set,
    );
  };
  const COUNTERS = `FUNCTION N : INT VAR_IN_OUT c : INT; END_VAR c := c + 1; N := c; END_FUNCTION
FUNCTION T : TIME VAR_IN_OUT c : INT; END_VAR c := c + 1; T := INT_TO_TIME(c * 1000); END_FUNCTION
`;

  it.each(["default", "twincat", "iec-3"] as const)(
    "runs named arguments of a standard function as written: %s",
    (set) => {
      expect(
        each(
          COUNTERS,
          [
            "SUB(IN2 := N(c), IN1 := N(c))",
            "SUB(IN1 := N(c), IN2 := N(c))",
            "SUB(N(c), N(c))",
            "SUB(IN2 := N(c), IN1 := c)",
            "SUB(IN2 := c, IN1 := N(c))",
            "DIV(IN2 := N(c), IN1 := N(c))",
            "MOD(IN2 := N(c), IN1 := N(c))",
            "EXPT(IN2 := N(c), IN1 := N(c))",
            "EXPT(N(c), N(c))",
            "LIMIT(MX := N(c), IN := N(c), MN := N(c))",
            "SEL(IN1 := N(c), IN0 := N(c), G := c = 2)",
            "MUX(IN1 := N(c), IN0 := N(c), K := N(c) - 2)",
            "BOOL_TO_DINT(GT(IN2 := N(c), IN1 := N(c)))",
            "TIME_TO_DINT(SUB(IN2 := T(c), IN1 := T(c)))",
          ],
          set,
        ),
      ).toBe("1 -1 -1 0 1 2 0 2 1 1 1 1 1 1000");
    },
  );

  it("keeps the order written with EN", () => {
    expect(
      each(COUNTERS, ["SUB(EN := TRUE, IN2 := N(c), IN1 := N(c))"], "default"),
    ).toBe("1");
  });

  it("runs the arguments of the typed time and date functions as written", () => {
    expect(
      each(
        COUNTERS,
        [
          "TIME_TO_DINT(SUB_TIME(T(c), T(c)))",
          "TIME_TO_DINT(SUB_TIME(IN2 := T(c), IN1 := T(c)))",
          "TIME_TO_DINT(MUL_TIME(T(c), N(c) * c))",
          "TIME_TO_DINT(DIV_TIME(T(c), N(c)))",
          "DATE_TO_DAYS(DATE_FROM_YMD(1969 + N(c), N(c) - 1, N(c)))",
          "DATE_TO_DAYS(DATE_FROM_YMD(DAY := N(c), MONTH := N(c) - 1, YEAR := 1967 + N(c)))",
        ],
        "default",
      ),
    ).toBe("-1000 1000 4000 500 2 0");
  });

  it("runs each operand of EQ of two addresses once", () => {
    expect(
      each(
        `FUNCTION P : POINTER TO BYTE VAR_IN_OUT c : INT; a : ARRAY[0..9] OF BYTE; END_VAR
c := c + 1; P := ADR(a[c]); END_FUNCTION
`,
        [
          "BOOL_TO_DINT(EQ(P(c, a), P(c, a))) * 100 + c",
          "BOOL_TO_DINT(LT(IN2 := P(c, a), IN1 := P(c, a))) * 100 + c",
        ],
        "twincat",
        "a : ARRAY[0..9] OF BYTE;",
      ),
    ).toBe("2 2");
  });

  it.each(["default", "twincat"] as const)(
    "runs the GET of an index once where the element is used twice: %s",
    (set) => {
      const source = `FUNCTION_BLOCK C VAR g : INT := -1; END_VAR
PROPERTY P : INT GET g := g + 1; P := g; END_GET END_PROPERTY
END_FUNCTION_BLOCK
FUNCTION_BLOCK F VAR v : WORD; END_VAR
PROPERTY PW : WORD GET PW := v; END_GET SET v := PW; END_SET END_PROPERTY
END_FUNCTION_BLOCK
FUNCTION Two : INT VAR_IN_OUT x, y : DINT; END_VAR x := 1; y := 2; END_FUNCTION
FUNCTION_BLOCK TwoFb VAR_IN_OUT x, y : DINT; END_VAR x := 1; y := 2; END_FUNCTION_BLOCK
FUNCTION_BLOCK Own VAR g : INT := -1; a : ARRAY[0..5] OF BOOL := [TRUE, FALSE]; END_VAR
VAR_OUTPUT q : BOOL; END_VAR
PROPERTY P : INT GET g := g + 1; P := g; END_GET END_PROPERTY
a[P] R= TRUE; q := a[0]; END_FUNCTION_BLOCK
PROGRAM Main
VAR c1, c2, c3, c4, c5, c6, c7, c8 : C; own1 : Own; two2 : TwoFb;
rs, st : ARRAY[0..5] OF BOOL := [TRUE, FALSE]; ch, io, iofb : ARRAY[0..5] OF INT := [5, 6];
w, ws : ARRAY[0..5] OF WORD := [0, 16]; fbs : ARRAY[0..5] OF F;
x, r1, r2, r3, r4, r5, r6, r7, r8, r9 : DINT; END_VAR
rs[c1.P] R= TRUE; r1 := BOOL_TO_DINT(rs[0]);
st[c2.P + 2] S= TRUE; r2 := BOOL_TO_DINT(st[2]) * 10 + BOOL_TO_DINT(st[3]);
x := ch[c3.P] := 1; r3 := ch[0] * 10 + x;
w[c4.P].3 := TRUE; r4 := w[0] * 100 + w[1];
ws[c5.P].3 S= TRUE; r5 := ws[0] * 100 + ws[1];
fbs[1].PW := 16; fbs[c6.P].PW.3 := TRUE; r6 := fbs[0].PW * 100 + fbs[1].PW;
x := Two(x := io[c7.P], y := io[c7.P]); r7 := io[0] * 10 + io[1];
two2(x := iofb[c8.P], y := iofb[c8.P]); r8 := iofb[0] * 10 + iofb[1];
own1(); r9 := BOOL_TO_DINT(own1.q);
END_PROGRAM
`;
      expect(
        values(
          source,
          ["r1", "r2", "r3", "r4", "r5", "r6", "r7", "r8", "r9"],
          set,
        ),
      ).toBe("0 10 11 816 816 816 12 12 0");
    },
  );

  it("computes the target of an output once where its index is a PROPERTY", () => {
    const source = `FUNCTION_BLOCK C VAR g : INT := -1; END_VAR
PROPERTY P : INT GET g := g + 1; P := g; END_GET END_PROPERTY
END_FUNCTION_BLOCK
FUNCTION_BLOCK F METHOD PUBLIC M VAR_OUTPUT q : INT; END_VAR q := 7; END_METHOD END_FUNCTION_BLOCK
PROGRAM Main
VAR f1 : F; c1 : C; a : ARRAY[0..5] OF INT; z, r : INT; END_VAR
z := f1.M(q => a[c1.P]); r := a[0];
END_PROGRAM
`;
    expect(values(source, ["z", "r"], "twincat")).toBe("7 7");
  });

  describe("the edge of an inherited input", () => {
    const BASE = `FUNCTION_BLOCK Base
VAR_INPUT x : BOOL R_EDGE; y : BOOL F_EDGE; END_VAR VAR_OUTPUT n, f : INT; END_VAR
IF x THEN n := n + 1; END_IF; IF y THEN f := f + 1; END_IF;
END_FUNCTION_BLOCK
`;
    const COUNT = "IF x THEN k := k + 1; END_IF; IF y THEN g := g + 1; END_IF;";
    const derived = (body: string, name = "Der", base = "Base", more = "") =>
      `FUNCTION_BLOCK ${name} EXTENDS ${base}
VAR_OUTPUT k${name}, g${name} : INT; END_VAR
${more}
${body.replace(/\b([kg])\b/g, `$1${name}`)}
END_FUNCTION_BLOCK
`;
    // x rises in calls 2 and 5, y falls in calls 3 and 5
    const main = (outputs: readonly string[], type = "Der"): string =>
      `PROGRAM Main
VAR i : ${type}; t : INT; ${outputs.map((_, i) => `r${i}`).join(", ")} : INT; END_VAR
t := t + 1;
i(x := (t = 2) OR (t = 3) OR (t = 5), y := (t = 1) OR (t = 2) OR (t = 4));
${outputs.map((o, i) => `r${i} := i.${o};`).join(" ")}
END_PROGRAM
`;
    const OUT = ["kDer", "gDer", "n", "f"];
    const counts = (
      declarations: string,
      set: SetName,
      outputs: readonly string[] = OUT,
      type?: string,
      libraries?: StlibArchive[],
    ): string =>
      values(
        declarations + main(outputs, type),
        outputs.map((_, i) => `r${i}`),
        set,
        6,
        libraries,
      );

    it.each([
      ["default", COUNT, "2 2 0 0"],
      ["twincat", COUNT, "2 2 0 0"],
      ["iec-3", COUNT, "2 2 0 0"],
      ["iec-3", `SUPER(); ${COUNT}`, "2 2 2 2"],
      ["iec-3", `${COUNT} SUPER();`, "2 2 2 2"],
      ["iec-3", `${COUNT} IF k > 1 THEN SUPER(); END_IF`, "2 2 1 1"],
      ["iec-3", "IF x THEN k := k + 1; RETURN; END_IF; g := g + 1;", "2 4 0 0"],
    ] as const)("in %s with the body %s", (set, body, expected) => {
      expect(counts(BASE + derived(body), set)).toBe(expected);
    });

    it("through two levels", () => {
      const middle = BASE + derived(`${COUNT} SUPER();`);
      const outputs = [...OUT, "kLast", "gLast"];
      for (const [body, expected] of [
        [`${COUNT} SUPER();`, "2 2 2 2 2 2"],
        [COUNT, "0 0 0 0 2 2"],
      ] as const) {
        expect(
          counts(
            middle + derived(body, "Last", "Der"),
            "default",
            outputs,
            "Last",
          ),
        ).toBe(expected);
      }
    });

    it("read by a METHOD, and by one that runs the base's body", () => {
      const method = (body: string): string =>
        `METHOD PUBLIC M ${body.replace(/\b([kg])\b/g, "$1Der")} END_METHOD`;
      expect(
        counts(BASE + derived("M();", "Der", "Base", method(COUNT)), "default"),
      ).toBe("2 2 0 0");
      expect(
        counts(
          BASE + derived("M();", "Der", "Base", method(`SUPER^(); ${COUNT}`)),
          "default",
        ),
      ).toBe("2 2 2 2");
    });

    it("of a library's block", () => {
      const { archive, errors } = compileStlib(
        [{ source: BASE, fileName: "base.st" }],
        { name: "EdgeLib", version: "1.0.0", namespace: "EdgeLib" },
      );
      expect(errors).toEqual([]);
      const block = archive.manifest.functionBlocks[0]!;
      expect(block.edgeInputs).toEqual({ X: "R_EDGE", Y: "F_EDGE" });
      const run = (body: string, lib: StlibArchive): string =>
        counts(derived(body), "default", OUT, "Der", [lib]);
      expect(run(COUNT, archive)).toBe("2 2 0 0");
      expect(run(`${COUNT} SUPER();`, archive)).toBe("2 2 2 2");
      // An older archive does not tell the edges: the base computes them
      const older = structuredClone(archive);
      delete older.manifest.functionBlocks[0]!.edgeInputs;
      expect(run(`SUPER(); ${COUNT}`, older)).toBe("2 2 2 2");
    });
  });
});
