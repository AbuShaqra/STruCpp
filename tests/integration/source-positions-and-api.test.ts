/**
 * Positions and options of the public API: `#line` and line maps per source,
 * references and nodes for editors, POU-relative positions, compile options.
 */
import { execFileSync, spawnSync } from "child_process";
import { mkdtempSync, rmSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import { join, resolve } from "path";
import { describe, expect, it } from "vitest";
import { compile } from "../../src/index.js";
import { hasGpp, RUNTIME_INCLUDE_PATH } from "./test-helpers.js";

const F_SOURCE =
  "FUNCTION F : INT\nVAR_INPUT x : INT; END_VAR\nF := x;\nEND_FUNCTION\n";
const MAIN_SOURCE =
  "PROGRAM Main\nVAR x : INT; END_VAR\n\nx := F(1);\nEND_PROGRAM\n";

/** The `#line` before the first line of `code` that holds `text`. */
function directiveBefore(code: string, text: string): string | undefined {
  const lines = code.split("\n");
  const at = lines.findIndex((l) => l.includes(text));
  expect(at).toBeGreaterThan(-1);
  return lines
    .slice(0, at)
    .reverse()
    .find((l) => l.startsWith("#line"));
}

describe("several sources", () => {
  it.each([
    ["the FUNCTION first", "f.st", "m.st"],
    ["the PROGRAM first", "m.st", "f.st"],
  ])("names each body's own file in #line, %s", (_, first, second) => {
    const text: Record<string, string> = {
      "f.st": F_SOURCE,
      "m.st": MAIN_SOURCE,
    };
    const r = compile(text[first]!, {
      fileName: first,
      additionalSources: [{ source: text[second]!, fileName: second }],
      lineDirectives: true,
    });
    expect(r.errors).toEqual([]);
    expect(directiveBefore(r.cppCode, "X = F(")).toBe('#line 4 "m.st"');
    expect(directiveBefore(r.cppCode, "F_result = X")).toBe('#line 3 "f.st"');
    expect(directiveBefore(r.headerCode, "class Program_MAIN :")).toBe(
      '#line 1 "m.st"',
    );
  });

  it("keeps lineDirectiveFileName to the primary source", () => {
    const r = compile(F_SOURCE, {
      fileName: "f.st",
      lineDirectiveFileName: "/abs/f.st",
      additionalSources: [{ source: MAIN_SOURCE, fileName: "m.st" }],
      lineDirectives: true,
    });
    expect(directiveBefore(r.cppCode, "X = F(")).toBe('#line 4 "m.st"');
    expect(directiveBefore(r.cppCode, "F_result = X")).toBe(
      '#line 3 "/abs/f.st"',
    );
  });

  it("maps the lines of each source apart", () => {
    const r = compile(
      "PROGRAM A\nVAR q : INT; END_VAR\nq := 1;\nq := 101;\nEND_PROGRAM\n",
      {
        fileName: "a.st",
        additionalSources: [
          {
            source:
              "PROGRAM B\nVAR z : INT; END_VAR\nz := 1;\nz := 203;\nEND_PROGRAM\n",
            fileName: "b.st",
          },
        ],
      },
    );
    expect(r.errors).toEqual([]);
    const cpp = r.cppCode.split("\n");
    const mapped = (
      entry: { cppStartLine: number; cppEndLine: number } | undefined,
    ) =>
      cpp
        .slice(entry!.cppStartLine - 1, entry!.cppEndLine)
        .map((l) => l.trim());
    expect(mapped(r.lineMap.get(4))).toEqual(["Q = 101;"]);
    expect(mapped(r.lineMapsByFile?.get("a.st")?.lineMap.get(4))).toEqual([
      "Q = 101;",
    ]);
    expect(mapped(r.lineMapsByFile?.get("b.st")?.lineMap.get(4))).toEqual([
      "Z = 203;",
    ]);
    const header = r.headerCode.split("\n");
    const cls = r.lineMapsByFile?.get("b.st")?.headerLineMap.get(1);
    expect(header[cls!.cppStartLine - 1]).toContain("class Program_B");
  });
});

describe("compile options", () => {
  it("lineMapping: false gives no line maps", () => {
    const off = compile(MAIN_SOURCE + F_SOURCE, { lineMapping: false });
    expect(off.success).toBe(true);
    expect([off.lineMap.size, off.headerLineMap.size]).toEqual([0, 0]);
    expect(off.lineMapsByFile).toBeUndefined();
    expect(compile(MAIN_SOURCE + F_SOURCE).lineMap.size).toBeGreaterThan(0);
  });

  it("the CLI says which options have no effect", () => {
    const dir = mkdtempSync(join(tmpdir(), "strucpp-options-"));
    try {
      writeFileSync(join(dir, "s.st"), MAIN_SOURCE + F_SOURCE);
      const cli = (...args: string[]) => {
        const run = spawnSync(
          process.execPath,
          [resolve("dist/node/cli.js"), "s.st", "-o", "s.cpp", ...args],
          { cwd: dir, encoding: "utf8" },
        );
        expect(run.status).toBe(0);
        return run.stderr;
      };
      expect(cli("-O", "2")).toContain("-O has no effect");
      expect(cli("--source-comments")).toContain(
        "--source-comments has no effect",
      );
      expect(cli("-O", "0")).not.toContain("no effect");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 30_000);
});

describe.skipIf(!hasGpp)("gnu++14", () => {
  it("builds and runs a FUNCTION and a METHOD with a VAR_OUTPUT", () => {
    const r = compile(
      `FUNCTION F : INT
VAR_INPUT x : INT; END_VAR
VAR_OUTPUT o : INT; s : STRING[10]; END_VAR
o := x + 1; s := 'ab';
IF x > 5 THEN F := 9; RETURN; END_IF;
F := 2;
END_FUNCTION
FUNCTION G
VAR_OUTPUT o : ARRAY[0..1] OF INT; END_VAR
o[1] := 6;
END_FUNCTION
FUNCTION_BLOCK FB
METHOD PUBLIC M : BOOL
VAR_OUTPUT o : INT; END_VAR
o := 7; M := TRUE;
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main
VAR a, b, c, d : INT; t : STRING[10]; l : ARRAY[0..1] OF INT; f1 : FB; END_VAR
a := F(x := 1, o => b, s => t);
a := a + F(x := 6, o => c);
G(o => l);
f1.M(o => d);
END_PROGRAM
`,
      { headerFileName: "generated.hpp" },
    );
    expect(r.errors).toEqual([]);
    const dir = mkdtempSync(join(tmpdir(), "strucpp-cxx14-"));
    try {
      writeFileSync(join(dir, "generated.hpp"), r.headerCode);
      writeFileSync(join(dir, "generated.cpp"), r.cppCode);
      writeFileSync(
        join(dir, "main.cpp"),
        `#include "generated.hpp"
#include <iostream>
int main() {
  strucpp::Program_MAIN p;
  p.run();
  std::cout << (int)p.A << ' ' << (int)p.B << ' ' << (int)p.C << ' ' << (int)p.D
            << ' ' << (int)p.L[1] << ' ' << p.T.get().c_str();
}
`,
      );
      const bin = join(dir, "out");
      execFileSync(
        "g++",
        [
          "-std=gnu++14",
          "-w",
          `-I${RUNTIME_INCLUDE_PATH}`,
          `-I${dir}`,
          join(dir, "main.cpp"),
          join(dir, "generated.cpp"),
          "-o",
          bin,
        ],
        { stdio: "pipe" },
      );
      expect(execFileSync(bin, { encoding: "utf8" })).toBe("11 2 7 7 6 ab");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 60_000);
});
