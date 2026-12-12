// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * E2E (S20 item 106): a 2D or 3D ARRAY of arrays holds the values of its
 * initializer, written by row or flat, and the element type's default where
 * the initializer names no value.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { spawnSync } from "child_process";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { hasGpp } from "./test-helpers.js";

const CLI_PATH = path.resolve(__dirname, "../../dist/node/cli.js");

const SOURCE = `TYPE
R : ARRAY[0..1] OF INT;
D : INT := 7;
RD : ARRAY[0..1] OF D;
S : STRUCT v : INT; END_STRUCT;
RS : ARRAY[0..1] OF S;
TD : ARRAY[0..1, 0..1] OF R := [[1,2],[3,4],[5,6],[7,8]];
H : STRUCT
  f : ARRAY[0..1, 0..1] OF R := [[[1,2],[3,4]],[[5,6],[7,8]]];
  g : ARRAY[0..1] OF RS := [[(v := 1)],[(v := 2),(v := 3)]];
END_STRUCT;
R2 : ARRAY[1..2, 1..2] OF D;
R3 : ARRAY[0..1, 0..1] OF INT := [1,2,3,4];
W : STRUCT r : R; END_STRUCT;
TP : ARRAY[0..1, 0..1] OF RD := [[[1]],[[5,6]]];
T1D : ARRAY[0..2] OF D := [1];
TF : ARRAY[0..1, 0..1] OF R := [[[1,2],[3,4]],[[5,6],[7,8]]];
END_TYPE
FUNCTION mk : R
VAR_INPUT n : INT; END_VAR
mk[0] := n;
mk[1] := n * 10;
END_FUNCTION
FUNCTION ftf : TF
VAR_INPUT n : INT; END_VAR
END_FUNCTION
FUNCTION_BLOCK FM
METHOD PUBLIC M : INT
VAR CONSTANT k : R := [4,5]; END_VAR
VAR a : ARRAY[0..1, 0..2] OF R := [[k,k,k],[k]]; END_VAR
M := a[0, 2][1] * 10 + a[1, 1][1];
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main
VAR CONSTANT c : R := [1,2]; cd : RD := [3,4]; c2 : R2 := [[1,2],[3,4]]; END_VAR
VAR x : R := [5,6]; w : W := (r := [8,9]); fm : FM; END_VAR
VAR_OUTPUT m : INT; END_VAR
VAR
  tp : TP;
  t1 : T1D;
  tr : TF;
  q : INT := -5;
  calls : ARRAY[0..1, 0..1] OF R := [[ABS(q),1],[2,3],[INT_TO_WORD(4),5]];
  vrow : ARRAY[0..1, 0..1] OF R := [[c,x],[x]];
  vmix : ARRAY[0..1, 0..1] OF R := [[c,x],[[7,8],[9]]];
  vflat : ARRAY[0..1, 0..1] OF R := [c,c,x,x];
  vcall : ARRAY[0..1, 0..1] OF R := [[mk(1),mk(2)],[mk(3),w.r]];
  vdflt : ARRAY[0..1, 0..1] OF RD := [[cd],[cd,cd]];
  vtwo : ARRAY[0..1, 0..1] OF R2 := [[c2,c2],[c2]];
  vfield : H := (f := [[c,x],[x,c]]);
  full2 : ARRAY[0..1, 0..1] OF R2 := [[[[1,2],[3,4]],[[5,6],[7,8]]],[[[11]]]];
  flat2 : ARRAY[0..1, 0..1] OF R2 := [[[1,2],[3,4]],[[5],[6]]];
  one2 : ARRAY[0..1] OF R2 := [[[1,2],[3,4]],[[5,6]]];
  part3 : ARRAY[0..1, 0..1] OF R3 := [[[[5,6],[7,8]]]];
  rows : ARRAY[0..1, 0..1] OF R := [[[1,2],[3,4]],[[5,6],[7,8]]];
  flat : ARRAY[0..1, 0..1] OF R := [[1,2],[3,4],[5,6],[7,8]];
  short : ARRAY[0..1, 0..1] OF R := [[[1]],[[5,6]]];
  dflt : ARRAY[0..1, 0..1] OF RD := [[[1]],[[5,6]]];
  cube : ARRAY[0..1, 0..1, 0..1] OF D := [[[1]],[[2,3]]];
  deep : ARRAY[0..1, 0..1, 0..1] OF R := [[[[1,2]]],[[[3,4]]]];
  st : ARRAY[0..1, 0..1] OF RS := [[[(v := 1)]],[[(v := 2),(v := 3)]]];
  td : TD;
  h : H;
  k : H := (f := [[9],[8]]);
END_VAR
m := fm.M();
tr := ftf(1);
END_PROGRAM
`;

const LIB = `TYPE
LD : INT := 7;
L1 : ARRAY[0..2] OF LD := [1,2];
L2 : ARRAY[0..1, 0..1] OF LD := [[1],[2]];
LR : ARRAY[0..1] OF LD;
L3 : ARRAY[0..1, 0..1] OF LR := [[[1]],[[2]]];
LE1 : (LIdle, LRun) := LRun;
LE2 : (LRun, LStop);
LT : ARRAY[0..2] OF LE1 := [LIdle];
END_TYPE
`;

const CONSUMER = `TYPE
DT1 : TIME := LTIME#2s;
E1 : (Idle, Run) := Run;
E2 : (Run, Stop);
A1 : L1;
END_TYPE
FUNCTION F2 : L2
VAR_INPUT x : INT; END_VAR
END_FUNCTION
PROGRAM Main
VAR
  a : L1;
  le : LT;
  b : A1;
  p : ARRAY[0..1, 0..1] OF LD;
  d : L3;
  q : ARRAY[0..1] OF L2 := [[[9,9],[9,9]]];
  t : ARRAY[0..1, 0..1] OF DT1 := [[T#1s],[T#1s]];
  t1 : ARRAY[0..2] OF DT1 := [T#1s];
  e : ARRAY[0..1, 0..1] OF E1 := [[Idle],[Idle]];
  e1 : ARRAY[0..2] OF E1 := [Idle];
END_VAR
VAR_OUTPUT ok : INT; END_VAR
p := F2(1);
ok := 0;
IF a[0] = 1 AND a[1] = 2 AND a[2] = 7 THEN ok := ok + 1; END_IF;
IF b[0] = 1 AND b[2] = 7 THEN ok := ok + 10; END_IF;
IF le[0] = LE1#LIdle AND le[2] = LE1#LRun THEN ok := ok + 1; END_IF;
IF p[0, 1] = 7 AND p[1, 0] = 2 THEN ok := ok + 100; END_IF;
IF d[0, 0][0] = 1 AND d[0, 1][0] = 7 AND d[1, 0][0] = 2 AND d[1, 0][1] = 7 THEN ok := ok + 1000; END_IF;
IF q[0][1, 1] = 9 AND q[1][0, 1] = 7 AND q[1][1, 0] = 2 THEN ok := ok + 10000; END_IF;
IF t[0, 1] = T#2s AND t1[2] = T#2s THEN ok := ok + 1; END_IF;
IF e[0, 1] = E1#Run AND e1[2] = E1#Run AND e[1, 0] = E1#Idle THEN ok := ok + 1; END_IF;
END_PROGRAM
`;

const TESTS = `TEST 'every element holds its value'
VAR m : Main; END_VAR
m();
ASSERT_EQ(m.rows[0, 1][0], 3);
ASSERT_EQ(m.rows[1, 0][1], 6);
ASSERT_EQ(m.rows[1, 1][1], 8);
ASSERT_EQ(m.flat[0, 1][0], 3);
ASSERT_EQ(m.flat[1, 0][1], 6);
ASSERT_EQ(m.flat[1, 1][1], 8);
ASSERT_EQ(m.short[0, 0][0], 1);
ASSERT_EQ(m.short[0, 0][1], 0);
ASSERT_EQ(m.short[0, 1][0], 0);
ASSERT_EQ(m.short[1, 0][1], 6);
ASSERT_EQ(m.dflt[0, 0][0], 1);
ASSERT_EQ(m.dflt[0, 0][1], 7);
ASSERT_EQ(m.dflt[0, 1][0], 7);
ASSERT_EQ(m.dflt[1, 0][0], 5);
ASSERT_EQ(m.dflt[1, 1][1], 7);
ASSERT_EQ(m.cube[0, 0, 0], 1);
ASSERT_EQ(m.cube[0, 0, 1], 7);
ASSERT_EQ(m.cube[0, 1, 0], 7);
ASSERT_EQ(m.cube[1, 0, 1], 3);
ASSERT_EQ(m.cube[1, 1, 1], 7);
ASSERT_EQ(m.deep[0, 0, 0][1], 2);
ASSERT_EQ(m.deep[0, 0, 1][0], 0);
ASSERT_EQ(m.deep[1, 0, 0][0], 3);
ASSERT_EQ(m.st[0, 0][0].v, 1);
ASSERT_EQ(m.st[1, 0][1].v, 3);
ASSERT_EQ(m.td[1, 0][0], 5);
ASSERT_EQ(m.h.f[1, 0][0], 5);
ASSERT_EQ(m.h.g[1][1].v, 3);
ASSERT_EQ(m.k.f[0, 1][0], 8);
ASSERT_EQ(m.k.f[1, 0][0], 0);
ASSERT_EQ(m.m, 50);
ASSERT_EQ(m.tp[0, 0][1], 7);
ASSERT_EQ(m.tp[0, 1][0], 7);
ASSERT_EQ(m.tp[1, 0][1], 6);
ASSERT_EQ(m.t1[2], 7);
ASSERT_EQ(m.tr[1, 0][1], 6);
ASSERT_EQ(m.calls[0, 1][0], 2);
ASSERT_EQ(m.calls[1, 0][1], 5);
ASSERT_EQ(m.vrow[0, 0][1], 2);
ASSERT_EQ(m.vrow[0, 1][0], 5);
ASSERT_EQ(m.vrow[1, 0][1], 6);
ASSERT_EQ(m.vrow[1, 1][0], 0);
ASSERT_EQ(m.vmix[0, 1][1], 6);
ASSERT_EQ(m.vmix[1, 0][1], 8);
ASSERT_EQ(m.vmix[1, 1][0], 9);
ASSERT_EQ(m.vflat[1, 0][1], 6);
ASSERT_EQ(m.vcall[0, 1][1], 20);
ASSERT_EQ(m.vcall[1, 1][1], 9);
ASSERT_EQ(m.vdflt[0, 0][1], 4);
ASSERT_EQ(m.vdflt[0, 1][1], 7);
ASSERT_EQ(m.vdflt[1, 1][0], 3);
ASSERT_EQ(m.vtwo[0, 1][2, 1], 3);
ASSERT_EQ(m.vtwo[1, 1][2, 1], 7);
ASSERT_EQ(m.vfield.f[0, 1][0], 5);
ASSERT_EQ(m.vfield.f[1, 1][1], 2);
ASSERT_EQ(m.full2[0, 1][2, 1], 7);
ASSERT_EQ(m.full2[1, 0][1, 1], 11);
ASSERT_EQ(m.full2[1, 0][1, 2], 7);
ASSERT_EQ(m.full2[1, 1][2, 2], 7);
ASSERT_EQ(m.flat2[0, 1][2, 1], 6);
ASSERT_EQ(m.flat2[0, 1][2, 2], 7);
ASSERT_EQ(m.one2[1][1, 2], 6);
ASSERT_EQ(m.one2[1][2, 1], 7);
ASSERT_EQ(m.part3[0, 0][1, 0], 7);
ASSERT_EQ(m.part3[1, 1][1, 0], 3);
END_TEST
TEST 'a test file lists its own arrays of arrays'
VAR a : ARRAY[0..1, 0..1] OF R := [[[1,2],[3,4]],[[5,6],[7,8]]];
b : ARRAY[0..1, 0..1] OF R := [[1,2],[3,4],[5,6],[7,8]];
d : ARRAY[0..1, 0..1] OF RD := [[[1]],[[5,6]]]; END_VAR
ASSERT_EQ(d[0, 0][1], 7);
ASSERT_EQ(d[0, 1][0], 7);
ASSERT_EQ(d[1, 0][1], 6);
ASSERT_EQ(a[1, 0][1], 6);
ASSERT_EQ(b[1, 0][1], 6);
END_TEST
`;

describe.skipIf(!hasGpp)("S20 item 106: arrays of arrays — g++", () => {
  let dir = "";
  beforeAll(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "s20-array-gaps-"));
    fs.writeFileSync(path.join(dir, "main.st"), SOURCE);
    fs.writeFileSync(path.join(dir, "main_test.st"), TESTS);
    fs.writeFileSync(path.join(dir, "lib.st"), LIB);
    fs.writeFileSync(path.join(dir, "use.st"), CONSUMER);
    fs.writeFileSync(
      path.join(dir, "use_test.st"),
      "TEST 'library defaults'\nVAR m : Main; END_VAR\nm();\nASSERT_EQ(m.ok, 11114);\nEND_TEST\n",
    );
  });
  afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));

  it("initializes every element in its place", () => {
    const r = spawnSync(
      "node",
      [CLI_PATH, "main.st", "--test", "main_test.st"],
      { cwd: dir, encoding: "utf-8", timeout: 180_000 },
    );
    expect(r.status, `${r.stdout}${r.stderr}`).toBe(0);
    expect(r.stdout).toContain("2 passed");
  }, 240_000);

  it("starts a library type's partial default as the library does", () => {
    const run = (...args: string[]): void => {
      const r = spawnSync("node", [CLI_PATH, ...args], {
        cwd: dir,
        encoding: "utf-8",
        timeout: 180_000,
      });
      expect(r.status, `${r.stdout}${r.stderr}`).toBe(0);
    };
    run("--compile-lib", "lib.st", "-o", "libs", "--lib-name", "l");
    const archive = fs.readFileSync(path.join(dir, "libs", "l.stlib"), "utf-8");
    expect(archive).toContain('"[1, 2]"');
    expect(archive).toContain('"[[1], [2]]"');
    expect(archive).toContain('"[[[1]], [[2]]]"');
    run("use.st", "-L", "libs", "--test", "use_test.st");
  }, 240_000);

  // One program per form: a plain variable of the enumeration resolves the shared default for all
  const ENUMS = "E1 : (Idle, Run) := Run; E2 : (Run, Stop); E3 : E1 := Run;";
  it.each([
    ["T1 : ARRAY[0..2] OF E1 := [Idle];", "T1", "b[2]"],
    ["T1 : ARRAY[0..1, 0..1] OF E1 := [Idle];", "T1", "b[1, 1]"],
    ["T1 : ARRAY[0..2] OF E3 := [Idle];", "T1", "b[2]"],
    ["", "ARRAY[0..2] OF E1 := [Idle]", "b[2]"],
    ["", "ARRAY[0..1, 0..1] OF E1 := [[Idle],[Idle]]", "b[0, 1]"],
    [
      "RE : ARRAY[0..1] OF E1; T1 : ARRAY[0..1] OF RE := [[Idle]];",
      "T1",
      "b[0][1]",
    ],
    [
      "ST : STRUCT n : INT; e : E1; END_STRUCT := (e := Run); T1 : ARRAY[0..1] OF ST := [(e := Idle)];",
      "T1",
      "b[1].e",
    ],
  ])(
    "pads with a member several enumerations have: %s %s",
    (types, type, at) => {
      const sub = fs.mkdtempSync(path.join(dir, "enum-"));
      const program = (decl: string): string =>
        `TYPE ${ENUMS} ${types} END_TYPE\nPROGRAM Main\nVAR ${decl} END_VAR\nEND_PROGRAM\n`;
      fs.writeFileSync(path.join(sub, "m.st"), program(`b : ${type};`));
      fs.writeFileSync(
        path.join(sub, "m_test.st"),
        `TEST 'member'\nVAR m : Main; END_VAR\nm();\nASSERT_EQ(m.${at}, E1#Run);\nEND_TEST\n`,
      );
      fs.writeFileSync(path.join(sub, "v.st"), program("i : INT;"));
      fs.writeFileSync(
        path.join(sub, "v_test.st"),
        `TEST 'in a test file'\nVAR b : ${type.replace(/Idle/g, "E1#Idle").replace("T1", "ARRAY[0..2] OF E1 := [E1#Idle]")}; END_VAR\nASSERT_EQ(${type === "T1" ? "b[2]" : at}, E1#Run);\nEND_TEST\n`,
      );
      for (const name of ["m", "v"]) {
        const r = spawnSync(
          "node",
          [CLI_PATH, `${name}.st`, "--test", `${name}_test.st`],
          { cwd: sub, encoding: "utf-8", timeout: 180_000 },
        );
        expect(r.status, `${r.stdout}${r.stderr}`).toBe(0);
      }
    },
    240_000,
  );

  it("resolves a member several enumerations have in a STRUCT's default", () => {
    const types = `TYPE E1 : (Idle, Run); E2 : (Run, Stop);
S : STRUCT e : E1; END_STRUCT; ST : S := (e := Run);
T1 : ARRAY[0..1] OF ST := [(e := Idle)]; T2 : ARRAY[0..1] OF ST := [(e := Idle),(e := Idle)];
END_TYPE
`;
    const cases: Array<[string, string, string]> = [
      ["", "i : INT;", "v[2].e"],
      ["", "v : T1;", "m.v[1].e"],
      ["", "v : ST;", "m.v.e"],
      [
        "FUNCTION F1 : T1\nVAR_INPUT x : INT; END_VAR\nEND_FUNCTION\n",
        "v : ARRAY[0..1] OF ST; w : T2;",
        "m.v[1].e",
      ],
    ];
    for (const [functions, decl, at] of cases) {
      const sub = fs.mkdtempSync(path.join(dir, "struct-"));
      const body = functions === "" ? "" : "v := F1(1);\n";
      fs.writeFileSync(
        path.join(sub, "m.st"),
        `${types}${functions}PROGRAM Main\nVAR ${decl} END_VAR\n${body}END_PROGRAM\n`,
      );
      const own = at.startsWith("v[")
        ? "v : ARRAY[0..2] OF ST := [(e := E1#Idle)];"
        : "";
      fs.writeFileSync(
        path.join(sub, "m_test.st"),
        `TEST 'member'\nVAR m : Main; ${own} END_VAR\nm();\nASSERT_EQ(${at}, E1#Run);\nEND_TEST\n`,
      );
      const r = spawnSync("node", [CLI_PATH, "m.st", "--test", "m_test.st"], {
        cwd: sub,
        encoding: "utf-8",
        timeout: 180_000,
      });
      expect(r.status, `${decl}\n${r.stdout}${r.stderr}`).toBe(0);
    }
  }, 240_000);
});
