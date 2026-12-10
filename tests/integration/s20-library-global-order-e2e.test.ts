/**
 * E2E (S20 item 99): library globals are emitted after the classes they
 * hold, and program globals and STRUCTs that read one, or name a library
 * block, after the library's chunks. The same sources built all in the
 * program and with the library print the same values, with fb_init off and on.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile } from "../../src/index.js";
import type { StlibArchive } from "../../src/library/library-manifest.js";
import { hasGpp, createPCH, compileAndRunStandalone } from "./test-helpers.js";
import {
  LIB_ORDER_LO,
  ORDER_PROGRAM,
  ORDER_RESULT,
  orderLibrary,
} from "../support/library-global-order.js";

const MAIN = `
#include <cstdio>
int main() {
    strucpp::Program_MAIN m;
    m.run();
    std::printf("%d %d %d %d %d %d %d\\n", static_cast<int>(m.R1),
        static_cast<int>(m.R2), static_cast<int>(m.R3), static_cast<int>(m.R4),
        static_cast<int>(m.R5), static_cast<int>(m.R6), static_cast<int>(m.R7));
    return 0;
}
`;

describe.skipIf(!hasGpp)(
  "S20 item 99: library global emission order, run end to end",
  () => {
    let tempDir: string;
    let pchPath: string;
    beforeAll(() => {
      tempDir = fs.mkdtempSync(
        path.join(os.tmpdir(), "strucpp-s20-lib-order-"),
      );
      pchPath = createPCH(tempDir);
    });
    afterAll(() => fs.rmSync(tempDir, { recursive: true, force: true }));

    const run = (
      name: string,
      source: string,
      libraries: StlibArchive[],
      features: string[],
    ): string => {
      const r = compile(source, { fileName: "main.st", libraries, features });
      expect(r.errors).toEqual([]);
      const dir = path.join(tempDir, name);
      fs.mkdirSync(dir);
      return compileAndRunStandalone({
        tempDir: dir,
        pchPath,
        headerCode: r.headerCode,
        cppCode: r.cppCode,
        testName: name,
        mainCode: MAIN,
      });
    };

    for (const features of [[], ["+fb_init"]]) {
      const mode = features.length === 0 ? "fb_init off" : "fb_init on";
      it(`all in the program (${mode})`, () => {
        expect(
          run(
            `program${features.length}`,
            LIB_ORDER_LO + ORDER_PROGRAM,
            [],
            features,
          ),
        ).toBe(ORDER_RESULT);
      });
      it(`with the library (${mode})`, () => {
        expect(
          run(
            `library${features.length}`,
            ORDER_PROGRAM,
            [orderLibrary(features)],
            features,
          ),
        ).toBe(ORDER_RESULT);
      });
    }

    it("a program global of a library global's name hides it", () => {
      // `lg` is LO's global of FB_O, a block this program does not use
      const source = `VAR_GLOBAL lg : INT := 5; g : INT := lg + 1; END_VAR
PROGRAM MAIN
VAR_OUTPUT r1, r2, r3, r4, r5, r6, r7 : INT; END_VAR
VAR q : FB_Q; END_VAR
r1 := g; r2 := q.q; r3 := lg;
END_PROGRAM
`;
      expect(run("hidden", source, [orderLibrary()], [])).toBe("6 6 5 0 0 0 0");
    });
  },
);
