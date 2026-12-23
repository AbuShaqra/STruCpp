// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * E2E: a library TYPE whose default holds a structure initializer
 * (`TYPE ST2 : ST := (a := 7)`) starts a program's variables at it, from
 * separately built archives and from a library group.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile } from "../../src/index.js";
import {
  compileLibraries,
  compileStlib,
} from "../../src/library/library-compiler.js";
import { loadStlibArchive } from "../../src/library/library-loader.js";
import type { StlibArchive } from "../../src/library/library-manifest.js";
import { compileAndRunStandalone, createPCH, hasGpp } from "./test-helpers.js";

const LIBRARY = `TYPE EN : (E0, E1, E2); END_TYPE
TYPE IN1 : STRUCT b : INT := 2; c : INT := 3; END_STRUCT END_TYPE
TYPE AI : ARRAY[0..1] OF IN1; END_TYPE
TYPE ST : STRUCT a : INT := 1; e : EN; v : AI; t : TIME; s : STRING(8); END_STRUCT END_TYPE
VAR_GLOBAL CONSTANT K7 : INT := 7; END_VAR
VAR_GLOBAL g12 : INT := 12; END_VAR
TYPE ST2 : ST := (a := K7 + 1, e := E1, v := [(b := K7), (c := -4)], t := LTIME#5MS, s := 'a;b'); END_TYPE
TYPE ST3 : ST2; END_TYPE
TYPE ASX : ARRAY[0..1] OF ST := [(a := g12), (v := [(b := 5)])]; END_TYPE
TYPE AA : ASX := [(a := 6)]; END_TYPE
`;
const PROGRAM = `TYPE EM : (M0, M1, E1); END_TYPE
PROGRAM Main
VAR s : ST2; s3 : ST3; p : ST2 := (a := 5); a : ASX; b : AA; g : ARRAY[0..1] OF ST2; r1, r2, r3, r4, r5, r6 : INT; END_VAR
r1 := s.a * 10 + TO_INT(s.e);
r2 := s.v[0].b * 10 + s.v[1].c;
r3 := TO_INT(TIME_TO_DINT(s.t)) * 10 + LEN(s.s);
r4 := s3.a * 100 + g[1].a * 10 + p.a;
r5 := a[0].a * 10 + a[1].v[0].b;
r6 := b[0].a;
END_PROGRAM
`;
const metadata = {
  name: "LA",
  version: "1.0.0",
  namespace: "la",
  stNamespace: "LA",
};
const reload = (archive: StlibArchive): StlibArchive =>
  loadStlibArchive(JSON.parse(JSON.stringify(archive)));

function separate(): StlibArchive {
  const r = compileStlib([{ source: LIBRARY, fileName: "LA.st" }], metadata);
  expect(r.errors).toEqual([]);
  return reload(r.archive);
}

function grouped(): StlibArchive {
  const r = compileLibraries(
    { libraries: [{ ...metadata, files: ["LA.st"] }] },
    [{ library: "LA", fileName: "LA.st", source: LIBRARY }],
  );
  expect(r.errors).toEqual([]);
  return reload(r.archives[0]!);
}

it("records the default as text, constants and enumeration members resolved", () => {
  const types = new Map(
    separate().manifest.types.map((t) => [t.name, t.defaultValue]),
  );
  expect(types.get("ST2")).toBe(
    "(A := INT#7 + 1, E := EN#E1, V := [(B := 7), (C := -4)], T := LTIME_TO_TIME(LTIME#5MS), S := 'a;b')",
  );
  expect(types.get("ASX")).toBe("[(A := 12), (V := [(B := 5)])]");
});

describe.skipIf(!hasGpp)("a library TYPE's structured default (g++)", () => {
  let tempDir = "";
  let pchPath = "";
  beforeAll(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-lib-default-"));
    pchPath = createPCH(tempDir);
  });
  afterAll(() => {
    if (tempDir) fs.rmSync(tempDir, { recursive: true, force: true });
  });

  it.each([
    ["separate", separate],
    ["grouped", grouped],
  ])("starts a program's variables at it (%s)", (name, archive) => {
    const r = compile(PROGRAM, {
      headerFileName: "generated.hpp",
      libraries: [archive()],
    });
    expect(r.errors.map((e) => e.message)).toEqual([]);
    const stdout = compileAndRunStandalone({
      tempDir,
      pchPath,
      headerCode: r.headerCode,
      cppCode: r.cppCode,
      testName: `structured_default_${name}`,
      mainCode: `#include <iostream>
#include "generated.hpp"
int main() {
  strucpp::Program_MAIN p;
  p.run();
  std::cout << ${[1, 2, 3, 4, 5, 6].map((n) => `p.R${n}.get()`).join(' << " " << ')};
  return 0;
}
`,
    });
    expect(stdout.trim()).toBe("81 66 53 885 125 6");
  });
});
