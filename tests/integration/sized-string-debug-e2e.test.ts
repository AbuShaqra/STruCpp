// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * STRING(n) / WSTRING(n) of another length than 254 through the debug table
 * (g++): program locals, an ARRAY OF STRING(n), list and CONFIGURATION
 * globals are leaves (LEAF_FLAG_SIZED_STRING); a read shows the value, a soft
 * write and a force store at most n characters and leave the neighbouring
 * variable alone; the map carries `maxLength`. The same under STRUCPP_THREADED.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { execSync } from "child_process";
import { compile } from "../../src/index.js";
import { hasGpp, CXX_STD, RUNTIME_INCLUDE_PATH } from "./test-helpers.js";

const SOURCE = `TYPE S4 : STRING(4); END_TYPE
VAR_GLOBAL gl : STRING(6) := 'list'; END_VAR
PROGRAM Main
VAR_EXTERNAL gc : STRING(5); gl : STRING(6); END_VAR
VAR
  s : STRING(10) := 'hello';
  after : INT := 77;
  arr : ARRAY[0..1] OF STRING(3) := ['ab', 'cd'];
  w : WSTRING(4) := "wx";
  wafter : INT := 88;
  a4 : S4 := 'qq';
  seen : STRING(10);
  len : INT;
END_VAR
seen := s;
len := LEN(s);
END_PROGRAM
CONFIGURATION Config0
  VAR_GLOBAL gc : STRING(5) := 'cfg'; END_VAR
  RESOURCE Res0 ON PLC
    TASK task0(INTERVAL := T#20ms, PRIORITY := 0);
    PROGRAM instance0 WITH task0 : Main;
  END_RESOURCE
END_CONFIGURATION
`;

describe.skipIf(!hasGpp)("STRING(n) leaves in the debug table", () => {
  let tempDir: string;
  beforeAll(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-sized-debug-"));
  });
  afterAll(() => fs.rmSync(tempDir, { recursive: true, force: true }));

  const result = compile(SOURCE, { headerFileName: "generated.hpp" });

  const at = (p: string): string => {
    const leaf = result.debugMap!.leaves.find((l) => l.path === p);
    expect(leaf, p).toBeTruthy();
    return `${leaf!.arrayIdx}, ${leaf!.elemIdx}`;
  };

  it("lists every STRING(n) leaf, with its length, and warns about none", () => {
    expect(result.errors).toEqual([]);
    expect(result.warnings.map((w) => w.message)).toEqual([]);
    const leaves = result.debugMap!.leaves;
    const of = (p: string) => leaves.find((l) => l.path === p);
    expect(of("INSTANCE0.S")).toMatchObject({ type: "STRING", maxLength: 10 });
    expect(of("INSTANCE0.ARR[1]")).toMatchObject({
      type: "STRING",
      maxLength: 3,
    });
    expect(of("INSTANCE0.W")).toMatchObject({ type: "WSTRING", maxLength: 4 });
    expect(of("INSTANCE0.A4")).toMatchObject({ type: "STRING", maxLength: 4 });
    expect(of("GC")).toMatchObject({ type: "STRING", maxLength: 5 });
    expect(result.debugTableCpp).toContain("LEAF_FLAG_SIZED_STRING");
    expect(result.debugTableCpp).toContain("uint16_t debug_string_capacity(");
  });

  /** Build the program with its debug table (with `flags`), run it, return what it prints. */
  const buildAndRun = (name: string, flags: string): string => {
    const dir = path.join(tempDir, name);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, "generated.hpp"), result.headerCode);
    fs.writeFileSync(path.join(dir, "generated.cpp"), result.cppCode);
    fs.writeFileSync(
      path.join(dir, "generated_debug.cpp"),
      result.debugTableCpp!,
    );
    fs.writeFileSync(
      path.join(dir, "main.cpp"),
      `#include "generated.hpp"
#include "debug_dispatch.hpp"
#include <cstdio>
#include <cstring>
using namespace strucpp;
Configuration_CONFIG0 g_config;
/** The text a STRING leaf reads as. */
static void show(uint8_t a, uint16_t e) {
  uint8_t b[256] = {0};
  debug::handle_read(a, e, b);
  std::printf("%.*s|", (int)b[0], (const char*)b + 1);
}
/** A STRING payload: length, then the characters. */
static int put(uint8_t a, uint16_t e, const char* text, bool force) {
  uint8_t b[128] = {0};
  b[0] = (uint8_t)std::strlen(text);
  std::memcpy(b + 1, text, b[0]);
  return force ? debug::handle_set(a, e, true, b, 128) : debug::handle_write(a, e, b, 128);
}
int main() {
  auto& p = g_config.INSTANCE0;
  show(${at("INSTANCE0.S")}); show(${at("INSTANCE0.ARR[1]")}); show(${at("GC")}); show(${at("GL")}); show(${at("INSTANCE0.A4")});
  std::printf("\\n");
  int w = put(${at("INSTANCE0.S")}, "a much longer text", false);
  p.run();
  // 126 is STATUS_OK
  std::printf("%d %d %d ", w, (int)p.LEN.get(), (int)p.AFTER.get());
  show(${at("INSTANCE0.S")});
  put(${at("INSTANCE0.ARR[0]")}, "xyzw", false);
  show(${at("INSTANCE0.ARR[0]")}); show(${at("INSTANCE0.ARR[1]")});
  put(${at("GC")}, "configuration", false);
  show(${at("GC")});
  std::printf("\\n");
  int f = put(${at("INSTANCE0.S")}, "forced value too long", true);
  p.run();
  std::printf("%d %d %d ", f, (int)p.LEN.get(), (int)p.AFTER.get());
  show(${at("INSTANCE0.SEEN")});
  debug::handle_set(${at("INSTANCE0.S")}, false, nullptr, 0);
  uint8_t wb[16] = {6, 'a', 0, 'b', 0, 'c', 0, 'd', 0, 'e', 0, 'f', 0};
  debug::handle_write(${at("INSTANCE0.W")}, wb, 16);
  uint8_t rb[256] = {0};
  debug::handle_read(${at("INSTANCE0.W")}, rb);
  std::printf("%d %d\\n", (int)rb[0], (int)p.WAFTER.get());
  return 0;
}
`,
    );
    const bin = path.join(dir, "sized");
    execSync(
      `g++ -std=${CXX_STD} ${flags} -I"${RUNTIME_INCLUDE_PATH}" -I"${dir}" -o "${bin}" ` +
        ["main.cpp", "generated.cpp", "generated_debug.cpp"]
          .map((f) => `"${path.join(dir, f)}"`)
          .join(" "),
      { encoding: "utf-8" },
    );
    return execSync(`"${bin}"`, { encoding: "utf-8" }).trim();
  };
  const expected = [
    "hello|cd|cfg|list|qq|",
    "126 10 77 a much lon|xyz|cd|confi|",
    "126 10 77 forced val|4 88",
  ].join("\n");

  it("reads, writes and forces within the declared length", () => {
    expect(buildAndRun("sized", "")).toBe(expected);
  });

  it("does the same under STRUCPP_THREADED (globals behind their locks)", () => {
    expect(buildAndRun("sized-threaded", "-DSTRUCPP_THREADED -pthread")).toBe(
      expected,
    );
  });
});
