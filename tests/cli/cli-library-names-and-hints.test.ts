// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * The CLI names a library's declarations as written, and tells a library
 * compile which bundled library declares a name it misses.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { spawnSync } from "child_process";
import { mkdtempSync, rmSync, writeFileSync } from "fs";
import { join, resolve } from "path";
import { tmpdir } from "os";
import { hasGpp } from "../integration/test-helpers.js";

const TIMEOUT = 120000;
const CLI = resolve(__dirname, "../../dist/node/cli.js");
let dir: string;

const run = (...args: string[]): { status: number | null; text: string } => {
  const r = spawnSync("node", [CLI, ...args], { cwd: dir, encoding: "utf-8" });
  return { status: r.status, text: r.stdout + r.stderr };
};
const file = (name: string, text: string): string => {
  writeFileSync(join(dir, name), text);
  return name;
};

beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), "strucpp-names-hints-"));
});
afterAll(() => {
  rmSync(dir, { recursive: true, force: true });
});

describe("--compile-lib with a name a bundled library declares", () => {
  const HINT = (library: string): string =>
    `The bundled library '${library}' declares it: a library compile does not add the bundled libraries, add their folder with -L <folder>`;

  it(
    "names that library, for a type, a base and a function",
    () => {
      file(
        "uses.st",
        `FUNCTION_BLOCK UsesTon
VAR t : TON; n : Nope; END_VAR
END_FUNCTION_BLOCK
FUNCTION_BLOCK Derived EXTENDS TON
END_FUNCTION_BLOCK
FUNCTION UsesSinc : REAL
UsesSinc := SINC(1.0);
END_FUNCTION
`,
      );
      const r = run("--compile-lib", "uses.st", "-o", "out", "--lib-name", "u");
      expect(r.status).toBe(1);
      expect(r.text).toContain(
        `Undefined type 'TON' in FUNCTION_BLOCK 'UsesTon'. ${HINT("iec-standard-fb")}`,
      );
      expect(r.text).toContain(
        `Undefined type 'TON' in EXTENDS clause of FUNCTION_BLOCK 'Derived'. ${HINT("iec-standard-fb")}`,
      );
      expect(r.text).toContain(
        `Undeclared function 'SINC'. ${HINT("oscat-basic")}`,
      );
      expect(r.text).toMatch(
        /Undefined type 'Nope' in FUNCTION_BLOCK 'UsesTon'\n/,
      );
    },
    TIMEOUT,
  );

  it(
    "is told so in a group compile, and builds with the folder given",
    () => {
      file(
        "ton.st",
        "FUNCTION_BLOCK T1\nVAR t : TON; END_VAR\nt(PT := T#1s);\nEND_FUNCTION_BLOCK\n",
      );
      file(
        "group.json",
        JSON.stringify({
          libraries: [{ name: "g", version: "1.0.0", files: ["ton.st"] }],
        }),
      );
      expect(run("--compile-libs", "group.json", "-o", "out").text).toContain(
        HINT("iec-standard-fb"),
      );
      const libs = resolve(__dirname, "../../libs");
      for (const args of [
        ["--compile-lib", "ton.st", "--lib-name", "t"],
        ["--compile-libs", "group.json"],
      ]) {
        expect(run(...args, "-o", "out", "-L", libs).status).toBe(0);
      }
    },
    TIMEOUT,
  );
});

describe.skipIf(!hasGpp)(
  "an unbound library global read by a test file",
  () => {
    it(
      "is named as the library declares it, a local as the test does",
      () => {
        file(
          "lib.st",
          "VAR_GLOBAL myLibRef : REFERENCE TO INT; END_VAR\nFUNCTION LibF : INT\nLibF := 1;\nEND_FUNCTION\n",
        );
        file("p.st", "FUNCTION Own : INT\nOwn := 1;\nEND_FUNCTION\n");
        file(
          "t.st",
          `TEST 'global'
VAR x : INT; END_VAR
x := myLibRef + 1;
END_TEST
TEST 'local'
VAR x : INT; myLocal : REFERENCE TO INT; END_VAR
x := myLocal + 1;
END_TEST
`,
        );
        for (const extra of [[], ["--no-source"]]) {
          expect(
            run(
              ...["--compile-lib", "lib.st", "-o", "l", "--lib-name", "l"],
              ...extra,
            ).status,
          ).toBe(0);
          const r = run("p.st", "--test", "t.st", "-L", "l");
          expect(r.text).toContain(
            "Unbound REFERENCE TO myLibRef in TEST, line 3",
          );
          expect(r.text).toContain(
            "Unbound REFERENCE TO myLocal in TEST, line 7",
          );
        }
      },
      TIMEOUT,
    );
  },
);
