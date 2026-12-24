// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * Enumeration values and TYPEs named like a base's PRIVATE member, a library's
 * own namespace in a TYPE's default, forces on shared globals, blocks two
 * tasks reach, and an address converted to a text or BOOL.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { execFileSync } from "child_process";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { nodeDialectIO } from "../../src/node/dialect-io.js";
import { compile, compileStlib } from "../../src/index.js";
import type { StlibArchive } from "../../src/library/library-manifest.js";
import type { CompileOptions } from "../../src/types.js";
import { compileAndRunStandalone, createPCH, hasGpp } from "./test-helpers.js";

type Options = Partial<CompileOptions>;
const TWINCAT: Options = {
  dialectFiles: [path.resolve(__dirname, "../../dialects/twincat3.json")],
  dialectIO: nodeDialectIO,
};

const build = (
  source: string,
  libraries: StlibArchive[] = [],
  options: Options = {},
): ReturnType<typeof compile> =>
  compile(source, { headerFileName: "generated.hpp", libraries, ...options });
const errorsOf = (
  source: string,
  libraries: StlibArchive[] = [],
  options: Options = {},
): string[] => build(source, libraries, options).errors.map((e) => e.message);

const library = (name: string, source: string): StlibArchive => {
  const { archive, errors } = compileStlib(
    [{ source, fileName: `${name}.st` }],
    { name, version: "1.0.0", namespace: name },
  );
  expect(errors).toEqual([]);
  return archive;
};

describe("a base's PRIVATE member named like an outer name", () => {
  const TYPES = `TYPE Red_t : (Red, Green, Blue); END_TYPE
TYPE Pt : STRUCT x : INT; y : LINT; END_STRUCT; END_TYPE
TYPE Al : LINT; END_TYPE
TYPE Col : (Cyan, Mag); END_TYPE
`;
  const own =
    "METHOD PUBLIC Own : INT Own := Green + Pt; END_METHOD\nEND_FUNCTION_BLOCK\n";
  const BASES = {
    PROPERTY: `FUNCTION_BLOCK B\n${["Green", "Col", "Pt", "Al"]
      .map(
        (n) =>
          `PROPERTY PRIVATE ${n} : INT\nGET ${n} := 90; END_GET\nEND_PROPERTY\n`,
      )
      .join("")}${own}`,
    variable: `FUNCTION_BLOCK B\nVAR PRIVATE Green : INT := 90; Col : INT; Pt : INT := 90; Al : INT; END_VAR\n${own}`,
  };
  const derived = (body: string): string => `FUNCTION_BLOCK D EXTENDS B
VAR_OUTPUT q : INT; e : Red_t; END_VAR
${body}
END_FUNCTION_BLOCK
PROGRAM Main
VAR d1 : D; END_VAR
d1();
END_PROGRAM
`;

  describe.each(Object.entries(BASES))("%s", (kind, base) => {
    const refusal = (name: string): string =>
      kind === "variable"
        ? `'${name}' is a PRIVATE variable of FUNCTION_BLOCK 'B'; only 'B' itself can access it`
        : `Cannot access PRIVATE property '${name}' of 'B' from outside 'B'.`;

    it.each(["q := Pt;", "q := Al + 1;"])("refuses %s", (body) => {
      expect(errorsOf(TYPES + base + derived(body))).toEqual([
        refusal(body.slice(5, 7)),
      ]);
    });

    it("refuses the member through THIS", () => {
      expect(errorsOf(TYPES + base + derived("q := THIS.Green;"))).toEqual([
        refusal("Green"),
      ]);
    });

    it("refuses a store into the enumeration value", () => {
      expect(errorsOf(TYPES + base + derived("Green := 1;"))).toEqual([
        "'Red_t.Green' is an enumeration value and cannot be assigned",
      ]);
    });
  });

  it("refuses a member of a base's PRIVATE STRUCT named like a TYPE", () => {
    const base =
      "TYPE S2 : STRUCT x : INT; END_STRUCT; END_TYPE\nFUNCTION_BLOCK B VAR PRIVATE Pt : S2; END_VAR END_FUNCTION_BLOCK\n";
    expect(errorsOf(TYPES + base + derived("Pt.x := 1;"))).toEqual([
      "'Pt' is a PRIVATE variable of FUNCTION_BLOCK 'B'; only 'B' itself can access it",
    ]);
  });

  it("keeps a PROTECTED PROPERTY nearer than the enumeration value", () => {
    const base =
      "FUNCTION_BLOCK B PROPERTY PROTECTED Green : INT GET Green := 90; END_GET END_PROPERTY END_FUNCTION_BLOCK\n";
    expect(errorsOf(TYPES + base + derived("q := Green;"))).toEqual([]);
  });

  describe.skipIf(!hasGpp)("at run time", () => {
    const USES = `FUNCTION_BLOCK C EXTENDS B
END_FUNCTION_BLOCK
FUNCTION_BLOCK D EXTENDS C
VAR_OUTPUT e : Red_t := Green; c : Col; m : Al; a : ARRAY[0..1] OF Red_t := [2(Green)]; q : ARRAY[0..8] OF DINT; END_VAR
METHOD PUBLIC M1 : INT
VAR z : Red_t := Green; END_VAR
IF z = Green THEN M1 := 7; END_IF;
END_METHOD
METHOD PUBLIC M2 : INT
VAR Green : INT := 5; END_VAR
M2 := Green;
END_METHOD
q[0] := TO_DINT(e); e := Red; e := Green; c := Col.Mag; q[1] := TO_DINT(c);
q[2] := TO_DINT(SIZEOF(Pt)); q[3] := TO_DINT(SIZEOF(Al));
CASE e OF Green: q[4] := 1; END_CASE;
q[5] := M1(); q[6] := M2(); q[7] := Own(); q[8] := TO_DINT(a[1]);
END_FUNCTION_BLOCK
PROGRAM Main
VAR d1 : D; END_VAR
d1();
END_PROGRAM
`;
    it.each(
      Object.entries(BASES).flatMap(([kind, base]) => [
        { from: `${kind}, all in the source`, lib: "", source: TYPES + base },
        { from: `${kind}, a library's`, lib: TYPES + base, source: "" },
        { from: `${kind}, a library's TYPEs`, lib: TYPES, source: base },
      ]),
    )("$from", ({ lib, source }) => {
      const libraries = lib === "" ? [] : [library("LG", lib)];
      expect(run(source + USES, "D1.Q", 9, libraries)).toBe(
        "1 1 16 8 1 7 5 180 1",
      );
    });
  });
});

describe("a library's own namespace without the feature", () => {
  const K = "VAR_GLOBAL CONSTANT K : INT := 3; END_VAR\n";
  const refusals = (source: string): string[] =>
    compileStlib([{ source, fileName: "x.st" }], {
      name: "LA",
      version: "1.0.0",
      namespace: "LA",
    }).errors.map((e) => `${e.line}:${e.column} ${e.message}`);
  const at = (place: string): string =>
    `${place} Qualifying 'K' by the namespace of library LA needs the feature library_namespaces`;

  it.each([
    ["TYPE T : ARRAY[0..1] OF INT := [LA.K, 1]; END_TYPE", "2:33"],
    ["TYPE T : INT := LA.K; END_TYPE", "2:17"],
    [
      "TYPE S : STRUCT x : INT; END_STRUCT; T : S := (x := LA.K); END_TYPE",
      "2:53",
    ],
    ["TYPE T : STRUCT a : INT := LA.K; END_STRUCT; END_TYPE", "2:28"],
  ])("refuses the default of %s once", (type, place) => {
    expect(
      refusals(
        `${K}${type}\nVAR_GLOBAL v, w : T; END_VAR\nFUNCTION F : INT VAR x : T; END_VAR F := 1; END_FUNCTION`,
      ),
    ).toEqual([at(place)]);
  });

  it("refuses each place of its own", () => {
    expect(
      refusals(
        `${K}TYPE T : ARRAY[0..1] OF INT := [LA.K, LA.K]; END_TYPE\nVAR_GLOBAL v : T; END_VAR`,
      ),
    ).toEqual([at("2:33"), at("2:39")]);
  });
});

describe("a block two tasks reach in a threaded build", () => {
  const libraries = [
    JSON.parse(
      fs.readFileSync(
        path.resolve(__dirname, "../../libs/iec-standard-fb.stlib"),
        "utf-8",
      ),
    ) as StlibArchive,
    library(
      "LT",
      `FUNCTION_BLOCK Base
VAR n : INT; END_VAR
METHOD Rd : INT Rd := n; END_METHOD
METHOD Wr n := 1; END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK Lb EXTENDS Base
METHOD Own n := 2; END_METHOD
END_FUNCTION_BLOCK`,
    ),
  ];
  const locals =
    "VAR l : TON; r : Runs; rm : RunsM; ro : RunsO; ou : Outer; h : HasM; x : INT; ll : Lb; END_VAR";
  const races = (first: string, second: string, threaded = true): string[] => {
    const r = build(
      `TYPE SB : STRUCT b : TON; v : Lb; END_STRUCT; END_TYPE
FUNCTION_BLOCK Own
VAR k : INT; END_VAR
METHOD M k := k + 1; END_METHOD
k := k + 1;
END_FUNCTION_BLOCK
FUNCTION_BLOCK Runs VAR_IN_OUT z : TON; END_VAR z(); END_FUNCTION_BLOCK
FUNCTION_BLOCK RunsM
VAR_IN_OUT z : TON; END_VAR
METHOD Sub z(); END_METHOD
Sub();
END_FUNCTION_BLOCK
FUNCTION_BLOCK RunsO VAR_IN_OUT z : Own; END_VAR z(); END_FUNCTION_BLOCK
FUNCTION_BLOCK Outer
VAR_IN_OUT z : TON; END_VAR
VAR r : Runs; END_VAR
r(z := z);
END_FUNCTION_BLOCK
FUNCTION_BLOCK HasM
METHOD Go VAR_IN_OUT z : TON; END_VAR z(); END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK Der EXTENDS Lb
METHOD Via Wr(); END_METHOD
METHOD ViaSuper SUPER.Wr(); END_METHOD
END_FUNCTION_BLOCK
FUNCTION F : INT
VAR_INPUT i : INT; END_VAR
VAR_IN_OUT z : TON; END_VAR
z(); F := i;
END_FUNCTION
FUNCTION FL : INT VAR_IN_OUT z : Lb; END_VAR z.Wr(); END_FUNCTION
FUNCTION FA : INT VAR_IN_OUT z : ARRAY[0..2] OF TON; END_VAR z[1](); END_FUNCTION
FUNCTION FR : INT VAR_IN_OUT z : TON; END_VAR FR := BOOL_TO_INT(z.Q); END_FUNCTION
VAR_GLOBAL
  t, u : TON; ta : ARRAY[0..2] OF TON; s : SB; v, w : Lb; d : Der; o : Own;
END_VAR
PROGRAM P1
${locals}
${first}
END_PROGRAM
PROGRAM P2
${locals}
${second}
END_PROGRAM
CONFIGURATION C
RESOURCE R ON PLC
TASK t1(INTERVAL := T#10ms, PRIORITY := 1);
TASK t2(INTERVAL := T#20ms, PRIORITY := 2);
PROGRAM p1 WITH t1 : P1;
PROGRAM p2 WITH t2 : P2;
END_RESOURCE
END_CONFIGURATION
`,
      libraries,
      { threaded },
    );
    expect(r.errors.map((e) => e.message)).toEqual([]);
    return r.warnings
      .map((w) => w.message)
      .filter((m) => m.includes("STRUCPP_THREADED"));
  };
  const instance = (name: string): string =>
    `The tasks 't1' and 't2' both run the function block instance '${name}': in a build with STRUCPP_THREADED no lock serializes them; run it in one task`;
  const held = (name: string): string =>
    `The tasks 't1' and 't2' both run a function block instance held in '${name}': in a build with STRUCPP_THREADED no lock serializes them; run it in one task`;

  it.each([
    ["v.Wr();", "v.Wr();", instance("v")],
    ["v.Own();", "v.Own();", instance("v")],
    ["s.v.Wr();", "s.v.Wr();", held("s")],
    ["d.Wr();", "d.Wr();", instance("d")],
    ["d.Via();", "d.Via();", instance("d")],
    ["d.ViaSuper();", "d.ViaSuper();", instance("d")],
    ["r(z := t);", "t();", instance("t")],
    ["r(z := t);", "r(z := t);", instance("t")],
    ["r(z := s.b);", "s.b();", held("s")],
    ["r(z := ta[1]);", "ta[1]();", held("ta")],
    ["rm(z := t);", "t();", instance("t")],
    ["ro(z := o);", "o();", instance("o")],
    ["ou(z := t);", "t();", instance("t")],
    ["h.Go(z := t);", "t();", instance("t")],
    ["x := F(1, t);", "t();", instance("t")],
    ["x := FL(v);", "v.Wr();", instance("v")],
    ["x := FA(ta);", "ta[1]();", held("ta")],
  ])("warns about %s beside %s", (first, second, message) => {
    expect(races(first, second)).toEqual([message]);
    expect(races(first, second, false)).toEqual([]);
  });

  it.each([
    ["v.Rd();", "v.Rd();"],
    ["v.Wr();", "w.Wr();"],
    ["v.Wr();", "v.Rd();"],
    ["ll.Wr();", "ll.Wr();"],
    ["r(z := u);", "t();"],
    ["r(z := l);", "l();"],
    ["r(z := ta[1]);", "ta[0]();"],
    ["x := FA(ta);", "ta[2]();"],
    ["x := FR(t);", "t();"],
  ])("does not warn about %s beside %s", (first, second) => {
    expect(races(first, second)).toEqual([]);
  });
});

describe("an address converted to a text or BOOL", () => {
  const program = (body: string, kind = "POINTER TO"): string =>
    `TYPE Al : ${kind} TIME; St : STRUCT p : ${kind} TIME; END_STRUCT; END_TYPE
FUNCTION Fp : ${kind} TIME Fp := NULL; END_FUNCTION
PROGRAM Main
VAR t : TIME := T#1s; q : ${kind} TIME; al : Al; st : St; s, s2 : STRING; w : WSTRING; b : BOOL; o : ARRAY[0..3] OF INT; END_VAR
${body}
END_PROGRAM
`;
  const warningsOf = (source: string, options: Options = {}): string[] => {
    const r = build(source, [], options);
    expect(r.errors.map((e) => e.message)).toEqual([]);
    return r.warnings.map((w) => w.message);
  };
  const warning = (name: string, type: string): string =>
    `'${name}' converts the address itself, got ${type}: write '^' after the pointer to convert what it points to, or ${
      name === "TO_BOOL"
        ? "compare the pointer with NULL"
        : `write ${name}(TO_LWORD(...))`
    } if the address is meant`;

  it.each([
    ["s := TO_STRING(q);", "TO_STRING"],
    ["w := TO_WSTRING(q);", "TO_WSTRING"],
    ["b := TO_BOOL(q);", "TO_BOOL"],
    ["s := TO_STRING(IN := q);", "TO_STRING"],
    ["s := TO_STRING(al);", "TO_STRING"],
    ["b := TO_BOOL(st.p);", "TO_BOOL"],
    ["s := TO_STRING(Fp());", "TO_STRING"],
  ])("warns about %s", (body, name) => {
    const message = warning(name, "POINTER TO TIME");
    expect(warningsOf(program(body))).toEqual([message]);
    expect(warningsOf(program(body), TWINCAT)).toEqual([message]);
    expect(warningsOf(program(body, "REF_TO"), { dialect: "iec-3" })).toEqual([
      warning(name, "REF_TO TIME"),
    ]);
  });

  it.each([
    "s := TO_STRING(q^);",
    "b := TO_BOOL(st.p^);",
    "s := TO_STRING(TO_LWORD(q));",
    "s := TO_STRING(ADR(t));",
    "b := q <> NULL;",
  ])("takes %s without a warning", (body) => {
    expect(warningsOf(program(body))).toEqual([]);
  });

  it.skipIf(!hasGpp)("gives the same text the long way", () => {
    const body = `q := ADR(t); s := TO_STRING(q); s2 := TO_STRING(TO_LWORD(q));
IF s = s2 THEN o[0] := 1; END_IF;
IF TO_STRING(q^) = 'T#1s' THEN o[1] := 1; END_IF;
IF TO_BOOL(q) THEN o[2] := 1; END_IF;`;
    expect(run(program(body), "O", 3)).toBe("1 1 1");
  });
});

let tempDir = "";
let pchPath = "";
let count = 0;
beforeAll(() => {
  if (!hasGpp) return;
  tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-private-names-"));
  pchPath = createPCH(tempDir);
});
afterAll(() => {
  if (tempDir !== "") fs.rmSync(tempDir, { recursive: true, force: true });
});

describe.skipIf(!hasGpp)("a debugger's force on a CONFIGURATION global", () => {
  const buildAndRun = (
    files: Record<string, string>,
    flags: string[],
  ): string => {
    const dir = fs.mkdtempSync(path.join(tempDir, "force-"));
    for (const [name, text] of Object.entries(files)) {
      fs.writeFileSync(path.join(dir, name), text);
    }
    const sources = Object.keys(files).filter((n) => n.endsWith(".cpp"));
    execFileSync(
      "g++",
      [
        ...["-O0", "-pthread", "-Wall", "-Werror", ...flags],
        ...["-I", path.resolve(__dirname, "../../src/runtime/include")],
        ...sources,
        ...["-o", "main"],
      ],
      { cwd: dir, stdio: "pipe" },
    );
    return execFileSync(path.join(dir, "main"), { encoding: "utf8" });
  };

  it("takes the global's lock, also for a member, an element and a STRING", () => {
    const r = build(
      `TYPE R : STRUCT a : INT; b : INT; END_STRUCT; END_TYPE
PROGRAM P
VAR_EXTERNAL c : INT; s : STRING[20]; q : R; a : ARRAY[0..2] OF INT; END_VAR
VAR own : INT; END_VAR
c := c + 1; s := 'program'; q.b := q.b + 1; a[1] := a[1] + 1; own := own + 1;
END_PROGRAM
CONFIGURATION C0
VAR_GLOBAL c : INT; s : STRING[20]; q : R; a : ARRAY[0..2] OF INT; END_VAR
RESOURCE R0 ON PLC
TASK t0(INTERVAL := T#20ms, PRIORITY := 0);
TASK t1(INTERVAL := T#20ms, PRIORITY := 1);
PROGRAM I WITH t0 : P;
PROGRAM J WITH t1 : P;
END_RESOURCE
END_CONFIGURATION
`,
      [],
      { threaded: true },
    );
    expect(r.errors).toEqual([]);
    const out = buildAndRun(
      {
        "generated.hpp": r.headerCode,
        "generated.cpp": r.cppCode,
        "main.cpp": `#include "generated.hpp"
#include <cstdio>
#include <cstring>
#include <thread>
using namespace strucpp;
Configuration_C0 g_config;
template <typename G>
static void capture(G& global, void* p, const void* value, unsigned size) {
  int held = 0;
  {
    std::lock_guard<std::recursive_mutex> own(global.mutex());
    std::thread([&] { held = strucpp_force_capture(p, size); }).join();
  }
  std::memcpy(p, value, size);
  const int status = strucpp_force_capture(p, size);
  const int again = strucpp_force_capture(p, size);
  auto& t = force::detail::table();
  const auto* s = force::detail::find_in(t.scalars, p);
  const auto* w = force::detail::find_in(t.strings, p);
  const bool lock = (s != nullptr ? s->lock : w->lock) == &global.mutex();
  const int flags = s != nullptr ? s->flags : w->flags;
  std::printf("%d %d %d %d %d|", held, status, again, lock, flags);
}
int main() {
  const int16_t v = 100;
  auto& q = strucpp::Q.value; auto& a = strucpp::A.value;
  capture(strucpp::C, &strucpp::C.value, &v, 2);
  capture(strucpp::Q, &q.B, &v, 2);
  capture(strucpp::A, &a[1], &v, 2);
  capture(strucpp::S, &strucpp::S.value, "forced", 7);
  strucpp_force_capture(&g_config.I.OWN, 2);
  const auto* own = force::detail::find_in(force::detail::table().scalars, &g_config.I.OWN);
  std::printf("%d %d|", own->lock == nullptr, (int)own->flags);
  g_config.I.run(); g_config.J.run();
  std::printf("%d %d %d %.6s", (int)strucpp::C.value, (int)q.B, (int)a[1], (const char*)&strucpp::S.value);
}
`,
      },
      ["-std=c++17", "-DSTRUCPP_THREADED"],
    );
    expect(out).toBe("5 0 0 1 1|".repeat(4) + "1 2|100 100 100 forced");
  });

  it("forgets a shared global that no longer exists", () => {
    const main = `#include "iec_global.hpp"
#include <cstdio>
using namespace strucpp;
int main() {
  auto& t = force::detail::table();
  GlobalVar<IEC_INT> a;
  {
    GlobalVar<IEC_INT>* b = new GlobalVar<IEC_INT>(3);
    GlobalVar<IEC_INT> c;
    const bool found = force::detail::shared_lock_of(t, &b->value) == &b->mutex();
    const void* at = &b->value;
    delete b;
    std::printf("%d %d %d ", found, force::detail::shared_lock_of(t, at) == nullptr,
                force::detail::shared_lock_of(t, &c.value) == &c.mutex());
  }
  std::printf("%d %d", force::detail::shared_lock_of(t, &a.value) == &a.mutex(), t.shared->next == nullptr);
}
`;
    expect(
      buildAndRun({ "main.cpp": main }, ["-std=c++14", "-DSTRUCPP_THREADED"]),
    ).toBe("1 1 1 1 1");
  });
});

function run(
  source: string,
  array: string,
  length: number,
  libraries: StlibArchive[] = [],
  options: Options = {},
): string {
  const r = build(source, libraries, options);
  expect(r.errors.map((e) => e.message)).toEqual([]);
  return compileAndRunStandalone({
    tempDir,
    pchPath,
    headerCode: r.headerCode,
    cppCode: r.cppCode,
    testName: `private_names_${count++}`,
    mainCode: `#include <iostream>
int main() {
  strucpp::Program_MAIN p;
  p.run();
  for (int i = 0; i < ${length}; i++) std::cout << (i ? " " : "") << (int)p.${array}[i];
}`,
  }).trim();
}
