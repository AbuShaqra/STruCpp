/**
 * E2E (S20 item 97): an instance of a library FUNCTION_BLOCK runs the same
 * FB_init work, in the same order, as the same block declared in the
 * program. The blocks (tests/support/library-fb-init.ts) are built once all
 * in the program and once as two libraries (one depending on the other);
 * both binaries print the same trace: FB_init without inputs (7), FB_init
 * with init arguments (300), members, arrays, inherited bases, a block of
 * the second library holding or extending one of the first, global
 * instances (the libraries' own included, one that no program names, one
 * whose init argument names a later global, a library's after those of the
 * library it depends on), an ARRAY TYPE of a library, and
 * program FBs extending or holding library blocks. A --test
 * build runs a SETUP's library instances too.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { spawnSync } from "child_process";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile } from "../../src/index.js";
import type { StlibArchive } from "../../src/library/library-manifest.js";
import { hasGpp, createPCH, compileAndRunStandalone } from "./test-helpers.js";
import {
  LIB_FB_INIT_L1,
  LIB_FB_INIT_L2,
  LIB_FB_INIT_PROGRAM,
  fbInitLibrary,
} from "../support/library-fb-init.js";

const CLI_PATH = path.resolve(__dirname, "../../dist/node/cli.js");

const MAIN = `
#include <cstdio>
int main() {
    strucpp::Program_MAIN m;
    m.run();
    for (int i = 0; i < static_cast<int>(strucpp::N); ++i)
        std::printf("%d ", static_cast<int>(strucpp::TRACE[i]));
    std::printf("| %d %d %d %d %d %d | %d %d\\n", static_cast<int>(m.P.V),
        static_cast<int>(m.Q.Q), static_cast<int>(m.Y.Q), static_cast<int>(m.Z.Q),
        static_cast<int>(m.PA[1].V), static_cast<int>(m.LGQ),
        static_cast<int>(strucpp::CNT), static_cast<int>(strucpp::K2.V));
    return 0;
}
`;

/**
 * Globals (L1's lg, then gq, ga[0], ga[1]), then Main's instances in
 * declaration order: p; y (inst, arr[1], arr[2]); q; b2 (member m, then
 * FB_B0, FB_B2); h (member from t, then its own); z (inner); e (member k,
 * FB_B0, its own); u (m, mq, FB_B0, its own); arr[0], arr[1]; u2 (mq from
 * a, FB_B0); pa, an ARRAY TYPE of L1 (two FB_P).
 */
const TRACE =
  "900 100 200 200 7 300 400 400 300 500 101 203 400 904 600 7 106 301 500 800 107 407 7 7 900 109 7 7 | 7 300 300 600 7 900 | 20 77";

describe.skipIf(!hasGpp)(
  "S20 item 97: FB_init of library function blocks, run end to end",
  () => {
    let tempDir: string;
    let pchPath: string;
    let l1: StlibArchive;
    let l2: StlibArchive;
    beforeAll(() => {
      tempDir = fs.mkdtempSync(
        path.join(os.tmpdir(), "strucpp-s20-lib-fbinit-"),
      );
      pchPath = createPCH(tempDir);
      l1 = fbInitLibrary("L1", LIB_FB_INIT_L1);
      l2 = fbInitLibrary("L2", LIB_FB_INIT_L2, [l1]);
    });
    afterAll(() => fs.rmSync(tempDir, { recursive: true, force: true }));

    const runBuild = (
      name: string,
      source: string,
      libraries: StlibArchive[],
      features = ["+fb_init"],
      mainCode = MAIN,
    ): string => {
      const r = compile(source, {
        fileName: "main.st",
        libraries,
        features,
      });
      expect(r.errors).toEqual([]);
      const dir = path.join(tempDir, name);
      fs.mkdirSync(dir);
      return compileAndRunStandalone({
        tempDir: dir,
        pchPath,
        headerCode: r.headerCode,
        cppCode: r.cppCode,
        testName: name,
        mainCode,
      });
    };

    it("the blocks declared in the program", () => {
      expect(
        runBuild(
          "program",
          LIB_FB_INIT_L1 + LIB_FB_INIT_L2 + LIB_FB_INIT_PROGRAM,
          [],
        ),
      ).toBe(TRACE);
    });

    it("the same blocks from two libraries", () => {
      expect(runBuild("library", LIB_FB_INIT_PROGRAM, [l1, l2])).toBe(TRACE);
    });

    it("the libraries loaded in reverse dependency order", () => {
      expect(runBuild("reversed", LIB_FB_INIT_PROGRAM, [l2, l1])).toBe(TRACE);
      // Using neither library: L2's globals still run, after L1's
      const main = `
#include <cstdio>
int main() {
    strucpp::Program_MAIN m;
    m.run();
    std::printf("%d %d\\n", static_cast<int>(strucpp::CNT), static_cast<int>(m.X));
    return 0;
}
`;
      expect(
        runBuild(
          "reversed-unused",
          "PROGRAM Main VAR x : INT; END_VAR x := 1; END_PROGRAM",
          [l2, l1],
          ["+fb_init"],
          main,
        ),
      ).toBe("20 1");
    });

    it("a library's global instances no program names, and the feature off", () => {
      const src = `VAR_GLOBAL cnt : INT; reg : FB_C; p : FB_P; END_VAR
FUNCTION_BLOCK FB_C
METHOD FB_init : BOOL
VAR_INPUT bInitRetains : BOOL; bInCopyCode : BOOL; END_VAR
cnt := cnt + 10;
END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK FB_P
VAR_OUTPUT v : INT; END_VAR
METHOD FB_init : BOOL
VAR_INPUT bInitRetains : BOOL; bInCopyCode : BOOL; END_VAR
v := 7;
END_METHOD
END_FUNCTION_BLOCK
`;
      const lib = fbInitLibrary("LC", src);
      // `reg` is named by no program
      const prog =
        "PROGRAM Main VAR x : INT; y : INT; END_VAR x := cnt; y := p.v; END_PROGRAM";
      const main = `
#include <cstdio>
int main() {
    strucpp::Program_MAIN m;
    m.run();
    std::printf("%d %d\\n", static_cast<int>(strucpp::CNT), static_cast<int>(strucpp::P.V));
    return 0;
}
`;
      for (const [features, expected] of [
        [["+fb_init"], "10 7"],
        [[], "0 0"],
      ] as const) {
        const tag = features.length > 0 ? "on" : "off";
        expect(
          runBuild(`unused-prog-${tag}`, src + prog, [], [...features], main),
        ).toBe(expected);
        expect(
          runBuild(`unused-lib-${tag}`, prog, [lib], [...features], main),
        ).toBe(expected);
      }
    });

    it("a --test build runs FB_init of SETUP and TEST instances of library blocks", () => {
      const cli = (args: string[]) =>
        spawnSync("node", [CLI_PATH, ...args], {
          encoding: "utf-8",
          timeout: 300000,
        });
      for (const [name, src, deps] of [
        ["L1", LIB_FB_INIT_L1, []],
        ["L2", LIB_FB_INIT_L2, ["-L", path.join(tempDir, "lib_L1")]],
      ] as const) {
        const file = path.join(tempDir, `${name}.st`);
        fs.writeFileSync(file, src);
        const built = cli([
          "--compile-lib",
          file,
          "-o",
          path.join(tempDir, `lib_${name}`),
          "--lib-name",
          name,
          "--feature",
          "+fb_init",
          ...deps,
        ]);
        expect(built.stderr).toBe("");
        expect(built.status).toBe(0);
      }
      const prog = path.join(tempDir, "prog.st");
      fs.writeFileSync(prog, LIB_FB_INIT_PROGRAM);
      const tests = path.join(tempDir, "prog.test.st");
      fs.writeFileSync(
        tests,
        `SETUP
  VAR q : FB_Q(s := 2); p : FB_P; END_VAR
END_SETUP
TEST 'library FB_init runs in a test build'
  VAR m : Main; y : FB_Y; END_VAR
  m();
  y();
  ASSERT_EQ(q.q, 200);
  ASSERT_EQ(p.v, 7);
  ASSERT_EQ(y.q, 300);
  ASSERT_EQ(m.y.q, 300);
  ASSERT_EQ(m.z.q, 600);
  ASSERT_EQ(m.q.q, 300);
  ASSERT_EQ(lg.q, 900);
  ASSERT_EQ(k2.v, 77);
  ASSERT_EQ(cnt, 20);
END_TEST
`,
      );
      const r = cli([
        prog,
        "-L",
        path.join(tempDir, "lib_L1"),
        "-L",
        path.join(tempDir, "lib_L2"),
        "--feature",
        "+fb_init",
        "--test",
        tests,
        "--json",
      ]);
      const report = JSON.parse(r.stdout) as {
        files: Array<{ tests: Array<{ name: string; status: string }> }>;
        diagnostics: unknown[];
      };
      expect(report.diagnostics).toEqual([]);
      expect(
        report.files.flatMap((f) => f.tests.map((t) => [t.name, t.status])),
      ).toEqual([["library FB_init runs in a test build", "passed"]]);
      expect(r.status).toBe(0);
    });
  },
);
