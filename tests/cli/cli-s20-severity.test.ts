// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * S20 item 7 through the CLI, the bundled libraries loaded: SEL/MUX of ADR
 * beside a pointer of its type (where the library declares SEL/MUX returning
 * ANY), the REF_TO severities and the refusals, checked and run under g++.
 */
import { describe, it, expect } from "vitest";
import { spawnSync } from "child_process";
import { mkdtempSync, writeFileSync } from "fs";
import { resolve, join } from "path";
import { tmpdir } from "os";
import { hasGpp } from "../integration/test-helpers.js";

const CLI_PATH = resolve(__dirname, "../../dist/node/cli.js");
const DIR = mkdtempSync(join(tmpdir(), "strucpp-cli-s20-severity-"));

function write(name: string, text: string): string {
  const file = join(DIR, name);
  writeFileSync(file, text, "utf-8");
  return file;
}

interface Diagnostic {
  severity: string;
  message: string;
}

function check(
  file: string,
  extra: string[] = [],
): { status: number; diagnostics: Diagnostic[] } {
  const r = spawnSync("node", [CLI_PATH, "--check", "--json", file, ...extra], {
    encoding: "utf-8",
    timeout: 180000,
  });
  const report = JSON.parse(r.stdout) as { diagnostics: Diagnostic[] };
  return { status: r.status ?? -1, diagnostics: report.diagnostics };
}

const TYPES = `TYPE E : (EA, EB, EC); END_TYPE
TYPE ST : STRUCT a : DINT; b : DINT; END_STRUCT END_TYPE
TYPE SA : ST; END_TYPE
TYPE MYSTRINGREC : STRUCT a : DINT; END_STRUCT END_TYPE
TYPE SM : STRUCT m : STRING := 'mem'; arr : ARRAY[0..2] OF DINT; p : POINTER TO DINT; END_STRUCT END_TYPE
FUNCTION FT : POINTER TO ST
VAR_INPUT p : POINTER TO ST; END_VAR
FT := p;
END_FUNCTION
FUNCTION FR : DINT
VAR_INPUT r : REF_TO DINT; END_VAR
FR := r^;
END_FUNCTION
`;

const ACCEPTED = write(
  "accepted.st",
  `${TYPES}PROGRAM MAIN
VAR x : DINT := 1; y : DINT := 2; s : SM; ap : ARRAY[0..1] OF POINTER TO DINT;
  p1 : POINTER TO DINT; pp : POINTER TO POINTER TO DINT; q : POINTER TO DINT;
  s2 : STRING := 'ab'; ps : POINTER TO STRING; s254 : STRING(254) := 'abcdef';
  a2 : ARRAY[0..2] OF DINT; pa : POINTER TO ARRAY[0..2] OF DINT;
  e : E := EC; e2 : E := EA; pe : POINTER TO E; ta : SA; t, t2 : ST; pt : POINTER TO ST;
  pta : POINTER TO SA; m, m2 : MYSTRINGREC; pm : POINTER TO MYSTRINGREC;
  out : DINT; END_VAR
s.p := ADR(y); ap[0] := ADR(y); p1 := ADR(y); pp := ADR(p1);
q := SEL(TRUE, s.p, ADR(x)); out := q^;
q := SEL(FALSE, ap[0], ADR(x)); out := out + q^ * 10;
q := MUX(1, pp^, ADR(x)); out := out + q^ * 100;
ps := ADR(s2); ps := SEL(TRUE, ps, ADR(s.m)); out := out + LEN(ps^) * 1000;
ps := SEL(TRUE, ps, ADR(s254)); out := out + LEN(ps^) * 10000;
s.arr[1] := 4; pa := ADR(a2); pa := SEL(TRUE, pa, ADR(s.arr)); out := out + pa^[1] * 100000;
pe := ADR(e2); pe := SEL(TRUE, pe, ADR(e)); out := out + TO_DINT(pe^) * 1000000;
ta.b := 5; pt := ADR(t); pt := SEL(TRUE, pt, ADR(ta)); out := out + pt^.b * 10000000;
pta := ADR(ta); pta := SEL(TRUE, pta, ADR(t)); out := out + pta^.b * 100000000;
m.a := 3; pm := ADR(m2); pm := SEL(TRUE, pm, ADR(m)); out := out + pm^.a;
t.b := 7; pt := SEL(TRUE, FT(ADR(t2)), ADR(t)); out := out + pt^.b;
END_PROGRAM
`,
);

describe("S20 item 7 through the CLI with the bundled libraries", () => {
  it("accepts same-type ADR selections with no diagnostic", () => {
    const r = check(ACCEPTED);
    expect(r.diagnostics).toEqual([]);
    expect(r.status).toBe(0);
  });

  it("warns for a REF_TO beside ADR, an error under --strict", () => {
    const file = write(
      "refto.st",
      `${TYPES}PROGRAM MAIN
VAR x : DINT; r, ro : REF_TO DINT; out : DINT; END_VAR
r := REF(x);
ro := SEL(TRUE, r, ADR(x));
out := FR(MUX(0, ADR(x), r));
END_PROGRAM
`,
    );
    const message = (op: string, mixed: string): string =>
      `'${op}' mixes ${mixed} through ADR; the selection is a REF_TO DINT`;
    const expected = [
      message("SEL", "REF_TO DINT and POINTER TO DINT"),
      message("MUX", "POINTER TO DINT and REF_TO DINT"),
    ];
    const byDefault = check(file);
    expect(byDefault.diagnostics.map((d) => [d.severity, d.message])).toEqual(
      expected.map((m) => ["warning", m]),
    );
    expect(byDefault.status).toBe(0);
    const strict = check(file, ["--strict"]);
    expect(strict.diagnostics.map((d) => [d.severity, d.message])).toEqual(
      expected.map((m) => ["error", m]),
    );
  });

  it("refuses a REF_TO into a POINTER TO and a mismatched pointee, one error each", () => {
    const file = write(
      "refused.st",
      `${TYPES}PROGRAM MAIN
VAR x : DINT; r, r2 : REF_TO DINT; p : POINTER TO DINT; t : ST; s10 : STRING(10); ps : POINTER TO STRING; END_VAR
r := REF(x); r2 := r;
p := SEL(TRUE, r, r2);
p := SEL(TRUE, p, r);
p := SEL(TRUE, p, ADR(t));
ps := SEL(TRUE, ps, ADR(s10));
END_PROGRAM
`,
    );
    expect(check(file).diagnostics.map((d) => d.message)).toEqual([
      "Cannot assign REF_TO DINT to POINTER TO DINT: a POINTER TO takes ADR(...) or a pointer, not a REF_TO",
      "'SEL' mixes POINTER TO DINT and REF_TO DINT; a selection takes one type",
      "'SEL' mixes POINTER TO DINT and POINTER TO ST; a selection takes one type",
      "'SEL' mixes POINTER TO STRING(254) and POINTER TO STRING(10); a selection takes one type",
    ]);
  });
  it("reports one error for a refused selection passed or stored anywhere", () => {
    const file = write(
      "one-error.st",
      `TYPE SR : STRUCT r : REF_TO DINT; END_STRUCT END_TYPE
FUNCTION FD : DINT
VAR_INPUT p : POINTER TO DINT; END_VAR
FD := 0;
END_FUNCTION
FUNCTION FR : DINT
VAR_INPUT r : REF_TO DINT; END_VAR
FR := 0;
END_FUNCTION
FUNCTION_BLOCK FBP
VAR_INPUT p : POINTER TO DINT; END_VAR
END_FUNCTION_BLOCK
PROGRAM MAIN
VAR q : POINTER TO DINT; rr : REF_TO DINT; sp : SR; fbp : FBP; n : DINT; END_VAR
n := FD(SEL(TRUE, q, rr));
n := FD(MUX(0, q, rr));
fbp(p := SEL(TRUE, q, rr));
n := FR(SEL(TRUE, q, rr));
rr := SEL(TRUE, q, rr);
sp.r := SEL(TRUE, q, rr);
q := SEL(TRUE, q, rr);
q := SEL(TRUE, q, 0);
END_PROGRAM
`,
    );
    const mixes = (op: string): string =>
      `'${op}' mixes POINTER TO DINT and REF_TO DINT; a selection takes one type`;
    for (const extra of [[], ["--strict"]]) {
      expect(
        check(file, extra).diagnostics.map((d) => [d.severity, d.message]),
      ).toEqual([
        ["error", mixes("SEL")],
        ["error", mixes("MUX")],
        ...Array(5).fill(["error", mixes("SEL")]),
        [
          "error",
          "'SEL' mixes POINTER TO DINT and INT; a selection takes one type",
        ],
      ]);
    }
  });
});

describe.skipIf(!hasGpp)("S20 item 7 through the CLI under g++", () => {
  it("runs the accepted selections with the right values", () => {
    const test = write(
      "accepted.test.st",
      `TEST 'selections'
VAR prog : MAIN; END_VAR
prog();
ASSERT_EQ(prog.out, 52463131);
END_TEST
`,
    );
    const r = spawnSync(
      "node",
      [CLI_PATH, ACCEPTED, "--test", test, "--json"],
      { encoding: "utf-8", timeout: 180000 },
    );
    const report = JSON.parse(r.stdout) as {
      files: Array<{ tests: Array<{ status?: string; failures?: unknown[] }> }>;
      diagnostics: unknown[];
    };
    expect(report.diagnostics).toEqual([]);
    expect(report.files[0]!.tests.map((t) => [t.status, t.failures])).toEqual([
      ["passed", []],
    ]);
    expect(r.status).toBe(0);
  });
  it("dereferences a pointer selection's result (call_result_access)", () => {
    const source = write(
      "deref.st",
      `TYPE ST : STRUCT a : DINT; b : DINT; END_STRUCT END_TYPE
PROGRAM MAIN
VAR x : DINT := 7; y : DINT := 9; px : POINTER TO DINT; t1, t2 : ST; pt : POINTER TO ST;
  s1 : STRING := 'ab'; s2 : STRING := 'wxyz'; ps : POINTER TO STRING; p, q : POINTER TO DINT;
  o1, o2, o3, o4, o5, o6 : DINT; END_VAR
px := ADR(y); t1.b := 30; pt := ADR(t2); ps := ADR(s2); p := ADR(x); q := ADR(y);
o1 := SEL(TRUE, px, ADR(x))^;
o2 := MUX(1, px, ADR(x))^;
o3 := SEL(TRUE, pt, ADR(t1))^.b;
o4 := LEN(SEL(TRUE, ps, ADR(s1))^);
o5 := SEL(FALSE, p, q)^;
o6 := MUX(0, ADR(x), px)^;
END_PROGRAM
`,
    );
    expect(check(source, ["--feature", "+call_result_access"])).toEqual({
      status: 0,
      diagnostics: [],
    });
    const test = write(
      "deref.test.st",
      `TEST 'deref'
VAR m : MAIN; END_VAR
m();
ASSERT_EQ(m.o1, 7);
ASSERT_EQ(m.o2, 7);
ASSERT_EQ(m.o3, 30);
ASSERT_EQ(m.o4, 2);
ASSERT_EQ(m.o5, 7);
ASSERT_EQ(m.o6, 7);
END_TEST
`,
    );
    const r = spawnSync(
      "node",
      [
        CLI_PATH,
        source,
        "--feature",
        "+call_result_access",
        "--test",
        test,
        "--json",
      ],
      { encoding: "utf-8", timeout: 180000 },
    );
    const report = JSON.parse(r.stdout) as {
      files: Array<{ tests: Array<{ status?: string; failures?: unknown[] }> }>;
      diagnostics: unknown[];
    };
    expect(report.diagnostics).toEqual([]);
    expect(report.files[0]!.tests.map((t) => [t.status, t.failures])).toEqual([
      ["passed", []],
    ]);
  });
});
