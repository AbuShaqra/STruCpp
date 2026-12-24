// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * E2E: presets of the standard timers (near the maximum of TIME, and LTIME
 * ones), IL input operators S and R, IL bodies that start with a function
 * call, and the date functions of Table 36 in defaults and with wrong parts.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { spawnSync } from "child_process";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile } from "../../src/index.js";
import { discoverStlibs } from "../../src/node/library-loader.js";
import { hasGpp, createPCH, compileAndRunStandalone } from "./test-helpers.js";

const LIBS_DIR = path.resolve(__dirname, "../../libs");
const CLI_PATH = path.resolve(__dirname, "../../dist/node/cli.js");
const libraries = discoverStlibs(LIBS_DIR);

const SETS = [
  ["default", {}],
  ["iec-3", { dialect: "iec-3" }],
] as const;

let tempDir: string;
let pchPath: string;
let builds = 0;

beforeAll(() => {
  if (!hasGpp) return;
  tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-timer-presets-"));
  pchPath = createPCH(tempDir);
});
afterAll(() => {
  if (tempDir) fs.rmSync(tempDir, { recursive: true, force: true });
});

/** The variables `shown` of PROGRAM Main after a scan at each of `times` (ms). */
function run(
  source: string,
  shown: readonly string[],
  times: readonly number[] = [0],
): string[] {
  const r = compile(source, { headerFileName: "generated.hpp", libraries });
  expect(r.errors).toEqual([]);
  const values = shown.map((v) => `(long long)p.${v}`).join(' << " " << ');
  return compileAndRunStandalone({
    tempDir,
    pchPath,
    headerCode: r.headerCode,
    cppCode: r.cppCode,
    testName: `timer_presets_${builds++}`,
    mainCode: `#include <iostream>
int main() {
  using namespace strucpp;
  static Program_MAIN p;
  for (long long t : {${times.map((t) => `${t}LL`).join(", ")}}) {
    __CURRENT_TIME_NS = t * 1000000LL;
    p.run();
    std::cout << ${values} << "\\n";
  }
}
`,
  })
    .trim()
    .split("\n");
}

describe.skipIf(!hasGpp)("a TIME preset near the maximum", () => {
  const kinds = ["TON", "TOF", "TP", "TON_TIME", "TOF_TIME", "TP_TIME"];

  it("ends once the elapsed time passes the range of TIME", () => {
    const source = `PROGRAM Main
VAR
  n : INT;
${kinds.map((k, i) => `  t${i}, m${i} : ${k}; q${i}, x${i} : BOOL;`).join("\n")}
END_VAR
n := n + 1;
${kinds
  .map((k, i) => {
    const input = k.startsWith("TOF") ? "n = 1" : "TRUE";
    return `t${i}(IN := ${input}, PT := T#49d17h2m47s200ms, Q => q${i});
m${i}(IN := ${input}, PT := T#49d17h2m47s295ms, Q => x${i});`;
  })
  .join("\n")}
END_PROGRAM
`;
    const rows = run(
      source,
      kinds.flatMap((_, i) => [`Q${i}`, `X${i}`]),
      [0, 0, 2147483000, 4294967100, 4294967300, 4294967400],
    );
    const before = "0 0 1 1 1 1 0 0 1 1 1 1";
    const after = "1 1 0 0 0 0 1 1 0 0 0 0";
    expect(rows).toEqual([before, before, before, before, after, after]);
  });

  it("holds ET at the preset", () => {
    expect(
      run(
        `PROGRAM Main
VAR t : TON; e : UDINT; END_VAR
t(IN := TRUE, PT := T#49d17h2m47s200ms);
e := TIME_TO_UDINT(t.ET);
END_PROGRAM
`,
        ["E"],
        [0, 4294967100, 4294967300, 4294967400],
      ),
    ).toEqual(["0", "4294967100", "4294967200", "4294967200"]);
  });
});

const NO_FIT = (timer: string): string =>
  `The LTIME preset PT of a ${timer} does not fit a TIME (whole milliseconds, T#0ms to T#49d17h2m47s295ms); use an L${timer}, which takes an LTIME`;
const MAY_NOT_FIT = (timer: string): string =>
  `The LTIME preset PT of a ${timer} may not fit a TIME (whole milliseconds, T#0ms to T#49d17h2m47s295ms) and is cut to it; use an L${timer}, which takes an LTIME, or convert it with LTIME_TO_TIME`;

describe.each(SETS)("an LTIME preset of a TIME timer (%s)", (_, options) => {
  const TYPES = `TYPE D : TON; E : D; END_TYPE
VAR_GLOBAL CONSTANT K : LTIME := LTIME#50d; J : LTIME := LTIME#50ms; END_VAR
`;
  const check = (declarations: string, body: string) => {
    const r = compile(
      `${TYPES}PROGRAM Main
VAR ${declarations} l : LTIME; i : TIME; b : BOOL; END_VAR
VAR_EXTERNAL CONSTANT K : LTIME; END_VAR
${body}
END_PROGRAM
`,
      { ...options, libraries },
    );
    return {
      errors: r.errors.map((e) => e.message),
      warnings: r.warnings
        .map((w) => w.message)
        .filter((w) => !w.startsWith("Instruction List")),
    };
  };

  it.each([
    ["a call", "t : TON;", "t(PT := LTIME#50d);", "TON"],
    ["a positional argument", "t : TOF;", "t(TRUE, LTIME#50d);", "TOF"],
    ["a part below 1 ms", "t : TP;", "t(PT := LTIME#1ms500us);", "TP"],
    [
      "one past the maximum",
      "t : TP;",
      "t(PT := LTIME#49d17h2m47s296ms);",
      "TP",
    ],
    ["a negative value", "t : TON;", "t(PT := -LTIME#3s);", "TON"],
    ["an expression", "t : TON;", "t(PT := LTIME#1d * 50);", "TON"],
    ["a constant", "t : TON;", "t(PT := K);", "TON"],
    ["an assignment", "t : TON;", "t.PT := LTIME#50d;", "TON"],
    ["an alias", "t : E;", "t(PT := LTIME#50d);", "TON"],
    ["an alias's member", "t : E;", "t.PT := LTIME#50d;", "TON"],
    ["an initial value", "t : TON := (PT := LTIME#500us);", "t();", "TON"],
    ["a constant as initial value", "t : TON := (PT := K);", "t();", "TON"],
    [
      "an element's initial value",
      "t : ARRAY[0..1] OF E := [2((PT := K))];",
      "t[0]();",
      "TON",
    ],
    ["IL's PT", "t : TON;", "LD LTIME#50d\nPT t", "TON"],
    ["IL's CAL", "t : TON;", "CAL t(IN := TRUE, PT := LTIME#50d)", "TON"],
    ["IL's ST", "t : TON;", "LD LTIME#50d\nST t.PT", "TON"],
  ])("refuses a constant that does not fit: %s", (_name, vars, body, timer) => {
    expect(check(vars, body)).toEqual({
      errors: [NO_FIT(timer)],
      warnings: [],
    });
  });

  it.each([
    ["a call", "t : TON;", "t(PT := l);", "TON"],
    ["an assignment", "t : TOF;", "t.PT := l + i;", "TOF"],
    ["an alias", "t : D;", "t(PT := l);", "TON"],
    ["an initial value", "t : TP := (PT := l);", "t();", "TP"],
    ["a computed initial value", "t : TP := (PT := l * 2);", "t();", "TP"],
    ["IL", "t : TON;", "LD l\nPT t", "TON"],
  ])("warns of a value not known to fit: %s", (_name, vars, body, timer) => {
    expect(check(vars, body)).toEqual({
      errors: [],
      warnings: [MAY_NOT_FIT(timer)],
    });
  });

  it.each([
    ["a constant", "t : TON;", "t(PT := LTIME#50ms); t.PT := J;"],
    ["the maximum", "t : TON;", "t(PT := LTIME#49d17h2m47s295ms);"],
    ["whole ms of parts", "t : TON;", "t(PT := LTIME#1500us * 2);"],
    ["a TIME made long", "t : TON;", "t(PT := TIME_TO_LTIME(i));"],
    ["a selection", "t : TON;", "t(PT := SEL(b, J, LTIME#1s));"],
    ["a conversion", "t : TON;", "t(PT := LTIME_TO_TIME(l));"],
    ["an alias", "t : E := (PT := J);", "t(PT := LTIME#50ms);"],
    ["initial values", "t : TON := (PT := TIME_TO_LTIME(T#5s));", "t();"],
    [
      "the LTIME timers",
      "t : LTON := (PT := K); u : TP_LTIME;",
      "t(PT := l); u(PT := K);",
    ],
  ])("takes %s silently", (_name, vars, body) => {
    expect(check(vars, body)).toEqual({ errors: [], warnings: [] });
  });

  it("leaves a user's own TON alone", () => {
    const r = compile(
      `FUNCTION_BLOCK TON VAR_INPUT PT : LTIME; END_VAR END_FUNCTION_BLOCK
PROGRAM Main VAR t : TON; END_VAR t(PT := LTIME#50d); END_PROGRAM
`,
      { ...options, libraries },
    );
    expect([r.errors, r.warnings]).toEqual([[], []]);
  });
});

describe.skipIf(!hasGpp)("an LTIME preset, run", () => {
  it("times an alias, initial values, defaults and IL", () => {
    expect(
      run(
        `VAR_GLOBAL CONSTANT K : LTIME := LTIME#50ms; END_VAR
TYPE
  D : TON;
  S : STRUCT t : TON := (PT := K); u : ARRAY[0..1] OF TON := [2((PT := K * 2))]; END_STRUCT;
END_TYPE
FUNCTION_BLOCK IL
VAR_OUTPUT q : BOOL; END_VAR
VAR t : TON; END_VAR
LD LTIME#50ms
PT t
CAL t(IN := TRUE)
LD t.Q
ST q
END_FUNCTION_BLOCK
PROGRAM Main
VAR
  l : LTIME := LTIME#50ms; a : D; b : D := (PT := K); c : TON := (PT := l); s : S; f : IL;
  qa, qb, qc, qs, qu, qf : BOOL;
END_VAR
a(IN := TRUE, PT := LTIME#50ms, Q => qa);
b(IN := TRUE, Q => qb);
c(IN := TRUE, Q => qc);
s.t(IN := TRUE, Q => qs);
s.u[1](IN := TRUE, Q => qu);
f(q => qf);
END_PROGRAM
`,
        ["QA", "QB", "QC", "QS", "QU", "QF"],
        [0, 49, 50, 100],
      ),
    ).toEqual(["0 0 0 0 0 0", "0 0 0 0 0 0", "1 1 1 1 0 1", "1 1 1 1 1 1"]);
  });
});

describe("an LTIME preset in a test file", () => {
  const cli = (test: string, ...flags: string[]) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-preset-test-"));
    try {
      fs.writeFileSync(
        path.join(dir, "s.st"),
        "FUNCTION_BLOCK F END_FUNCTION_BLOCK\n",
      );
      fs.writeFileSync(path.join(dir, "t.st"), test);
      const r = spawnSync(
        process.execPath,
        [CLI_PATH, "s.st", "--test", "t.st", ...flags],
        { cwd: dir, encoding: "utf-8" },
      );
      return { status: r.status, text: r.stdout + r.stderr };
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  };

  it("is refused where it does not fit", () => {
    for (const [vars, body] of [
      ["t : TON;", "t(IN := TRUE, PT := LTIME#50d);"],
      ["t : TON;", "t.PT := LTIME#50d;"],
      ["t : TON := (PT := LTIME#500us);", "t();"],
    ]) {
      const r = cli(`TEST 'a'\nVAR ${vars} END_VAR\n${body}\nEND_TEST\n`);
      expect(r.status).toBe(1);
      expect(r.text).toContain(`error: ${NO_FIT("TON")}`);
    }
  });

  it.skipIf(!hasGpp)("times what fits, with a warning for a variable", () => {
    const r = cli(`TEST 'a'
VAR t, v : TON; u : TON := (PT := LTIME#5ms); l : LTIME := LTIME#5ms; END_VAR
t(TRUE, LTIME#5ms); u(IN := TRUE); v(IN := TRUE, PT := l);
ADVANCE_TIME(T#4ms);
t(IN := TRUE); u(IN := TRUE); v(IN := TRUE);
ASSERT_FALSE(t.Q); ASSERT_FALSE(u.Q); ASSERT_FALSE(v.Q);
ADVANCE_TIME(T#1ms);
t(IN := TRUE); u(IN := TRUE); v(IN := TRUE);
ASSERT_TRUE(t.Q); ASSERT_TRUE(u.Q); ASSERT_TRUE(v.Q);
END_TEST
`);
    expect(r.text).toContain("1 test, 1 passed, 0 failed");
    expect(r.text.split(MAY_NOT_FIT("TON"))).toHaveLength(2);
    expect(r.status).toBe(0);
  });
});

describe("IL: S and R with a block instance", () => {
  const errorsOf = (declarations: string, body: string): string[] =>
    compile(
      `PROGRAM Main\nVAR ${declarations} END_VAR\n${body}\nEND_PROGRAM\n`,
      {
        libraries,
      },
    ).errors.map((e) => `${e.line}: ${e.message}`);

  it("names the way out where the block has no such input", () => {
    expect(errorsOf("c : SR;", "LD TRUE\nS c")).toEqual([
      "4: S needs a BOOL or an instance with an input S, and SR has none; use S1",
    ]);
    expect(errorsOf("c : RS;", "LD TRUE\nR c")).toEqual([
      "4: R needs a BOOL or an instance with an input R, and RS has none; use R1",
    ]);
    expect(errorsOf("t : TON;", "LD TRUE\nR t")).toEqual([
      "4: R needs a BOOL or an instance with an input R, and TON has none",
    ]);
  });

  it("does not take an IF of ST for one", () => {
    expect(errorsOf("c : CTU;", "IF TRUE THEN c := TRUE; END_IF;")).toEqual([
      "3: Cannot assign BOOL to CTU",
    ]);
  });

  it.skipIf(!hasGpp)("stores the input and calls the block", () => {
    expect(
      run(
        `PROGRAM Main
VAR n, cv : INT; c : CTU := (PV := 9); s : SR; r : RS; qs, qr : BOOL; END_VAR
LD n
ADD 1
ST n
LD TRUE
CAL c(CU := FALSE)
CU c
LD n
EQ 3
R c
LD c.CV
ST cv
LD n
EQ 2
S1 s
S r
LD n
EQ 4
R s
R1 r
LD s.Q1
ST qs
LD r.Q1
ST qr
END_PROGRAM
`,
        ["CV", "QS", "QR"],
        [0, 1, 2, 3, 4],
      ),
    ).toEqual(["1 0 0", "2 1 1", "0 1 1", "0 0 0", "1 0 0"]);
  });

  it.skipIf(!hasGpp)(
    "does so for every form of instance and beside jumps",
    () => {
      expect(
        run(
          `TYPE D : RS; T : STRUCT m : RS; END_STRUCT; END_TYPE
VAR_GLOBAL g : RS; END_VAR
FUNCTION_BLOCK Count
VAR_INPUT S, R : BOOL; END_VAR
VAR_OUTPUT n : INT; END_VAR
IF S THEN n := n + 1; END_IF;
IF R THEN n := 0; END_IF;
END_FUNCTION_BLOCK
FUNCTION_BLOCK Derived EXTENDS Count
SUPER();
END_FUNCTION_BLOCK
FUNCTION ByRef : BOOL
VAR_IN_OUT c : RS; END_VAR
LD TRUE
S c
LD c.Q1
ST ByRef
END_FUNCTION
FUNCTION_BLOCK Jumps
VAR_INPUT skip : BOOL; END_VAR
VAR_OUTPUT o : INT; END_VAR
VAR u : Count; b : BOOL; END_VAR
LD TRUE
S b
S u
LD skip
JMPC done
S1st: LD b
S u
done: LD u.n
ST o
END_FUNCTION_BLOCK
PROGRAM Main
VAR
  a : ARRAY[0..1] OF D; t : T; ta : ARRAY[0..1] OF T; d : Derived; j, k : Jumps;
  x : RS; i : INT := 1; w : WORD; b : ARRAY[0..1] OF BOOL;
  q1, q2, q3, q4, q5, q6 : BOOL; dn, jo, ko : INT;
END_VAR
LD TRUE
S a[i]
S t.m
S ta[i].m
S g
S d
S w.3
S b[i]
LD a[1].Q1
ST q1
LD t.m.Q1
ST q2
LD ta[1].m.Q1
ST q3
LD g.Q1
ST q4
LD b[1]
ST q5
ByRef(c := x)
ST q6
LD d.n
ST dn
CAL j(skip := TRUE)
CAL k(skip := FALSE)
LD j.o
ST jo
LD k.o
ST ko
END_PROGRAM
`,
          ["Q1", "Q2", "Q3", "Q4", "Q5", "Q6", "W", "DN", "JO", "KO"],
          [0, 1],
        ),
      ).toEqual(["1 1 1 1 1 1 8 1 1 2", "1 1 1 1 1 1 8 2 2 4"]);
    },
  );
});

describe("IL: a body that starts with a function call", () => {
  const FUNCTIONS = `FUNCTION Seven : INT
Seven := 7;
END_FUNCTION
FUNCTION Add2 : INT
VAR_INPUT a : INT := 5; b : INT; END_VAR
Add2 := a + b;
END_FUNCTION
`;

  it.skipIf(!hasGpp)("is IL", () => {
    const bodies = [
      ["LIMIT(MN := 1, IN := 5, MX := 3)\nST o", 3],
      [
        "(* c *)\nLIMIT(\n  MN := 1, // ; )\n  IN := 5,\n  MX := 3\n)\n\nST o",
        3,
      ],
      [
        "start: LIMIT(MN := 1, IN := 5, MX := 3)\nST o\nLD FALSE\nJMPC start",
        3,
      ],
      ["LEN(IN := 'a);')\nADD 1\nST o", 4],
      ["Seven()\nST o", 7],
      ["Seven()\nAdd2(b := 2)\nST o", 7],
      ["Seven()\nAdd2 2\nST o", 9],
      ["SPLIT_DATE(IN := D#2024-02-29, DAY => d)\nLD d\nST o", 29],
    ] as const;
    const blocks = bodies.map(
      ([body], i) =>
        `FUNCTION_BLOCK B${i}\nVAR_OUTPUT o : INT; END_VAR\nVAR d : USINT; END_VAR\n${body}\nEND_FUNCTION_BLOCK\n`,
    );
    const source = `${FUNCTIONS}${blocks.join("")}FUNCTION Largest : INT
VAR_INPUT i : INT; END_VAR
MAX(IN1 := i, IN2 := 4)
ST Largest
END_FUNCTION
PROGRAM Main
VAR ${bodies.map((_, i) => `b${i} : B${i}; r${i} : INT;`).join(" ")} f : INT; END_VAR
${bodies.map((_, i) => `b${i}(o => r${i});`).join("\n")}
f := Largest(9);
END_PROGRAM
`;
    expect(run(source, [...bodies.map((_, i) => `R${i}`), "F"])).toEqual([
      [...bodies.map(([, value]) => value), 9].join(" "),
    ]);
  });

  it("stays ST where a `;` ends the call or its line starts a statement", () => {
    const errorsOf = (body: string): string[] =>
      compile(
        `${FUNCTIONS}PROGRAM Main\nVAR r : INT; b, s : BOOL; END_VAR\n${body}\nEND_PROGRAM\n`,
        { libraries },
      ).errors.map((e) => e.message);
    for (const body of [
      "Seven();\nr := 1;",
      "Seven()\n;\nr := 1;",
      "IF (b)\nAND (s)\nTHEN r := 1; END_IF;",
      "WHILE (b)\nAND (s)\nDO r := 1; END_WHILE;",
    ]) {
      expect(errorsOf(body)).toEqual([]);
    }
    expect(errorsOf("Seven()\nr := 1;")).toEqual([
      "Expected `;`, found identifier `r`.",
    ]);
    expect(errorsOf("Seven()\nIF b THEN\nr := 1;\nEND_IF;")).toEqual([
      "Expected `;`, found `IF`.",
    ]);
    expect(errorsOf("Seven()")).toEqual(["Expected `;`, found `END_PROGRAM`."]);
  });
});
