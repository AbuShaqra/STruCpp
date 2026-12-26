// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * Members a derived interface declares again, provided by a block or its base:
 * a PROPERTY of another type, a METHOD named as the block that has it, and an
 * ABSTRACT PROPERTY whose accessors two blocks provide.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile } from "../../src/index.js";
import { compileStlib } from "../../src/library/library-compiler.js";
import { loadStlibArchive } from "../../src/library/library-loader.js";
import type { StlibArchive } from "../../src/library/library-manifest.js";
import { TWINCAT_PROFILE } from "../support/twincat-profile.js";
import { compileAndRunStandalone, createPCH, hasGpp } from "./test-helpers.js";

const block = (head: string, body: string): string =>
  `FUNCTION_BLOCK ${head}\n${body}END_FUNCTION_BLOCK\n`;
const program = (vars: string, body: string): string =>
  `PROGRAM Main\nVAR r : ARRAY[0..3] OF DINT; ${vars} END_VAR\n${body}\nEND_PROGRAM\n`;

const property = (modifier: string, type: string, accessors: string): string =>
  `PROPERTY ${modifier} P : ${type}\n${accessors}END_PROPERTY\n`;
const GET = "GET\nEND_GET\n";
const SET = "SET\nEND_SET\n";
const interfaces = (first: string, second: string): string =>
  `INTERFACE I_P\n${first}END_INTERFACE\nINTERFACE I_Q EXTENDS I_P\n${second}END_INTERFACE\n`;

const typed = (p: string, q: string): string =>
  interfaces(property("", p, GET + SET), property("", q, GET + SET));
const STORED = `VAR v : INT; END_VAR\n${property("", "INT", "GET\nP := v;\nEND_GET\nSET\nv := P;\nEND_SET\n")}`;
const READ = program(
  "d : FB_D; p : I_P; q : I_Q;",
  `p := d; q := d;
d.P := 1; r[0] := q.P; p.P := 2; r[1] := d.P;
q.P := 3; r[2] := p.P; r[3] := q.P;`,
);
const INHERITS =
  block("FB_Base IMPLEMENTS I_P", STORED) +
  block("FB_D EXTENDS FB_Base IMPLEMENTS I_Q", "");

/** METHOD FB_Base of FB_Base, in libraries of their own. */
const method = (modifier: string, body = ""): string =>
  `METHOD ${modifier} FB_Base : INT\nVAR_INPUT i : INT; END_VAR\n${body}END_METHOD\n`;
const NAMED = interfaces(method(""), method(""));
const TEN = method("", "FB_Base := i + 10;\n");
const ONE = method("", "FB_Base := i;\n");
const CALLS = program(
  "e : FB_E; p : I_P; q : I_Q; b : REFERENCE TO FB_Base;",
  `p := e; q := e; b REF= e;
r[0] := p.FB_Base(1); r[1] := q.FB_Base(2); r[2] := b.FB_Base(3); r[3] := e.FB_Base(4);`,
);
const D = "FB_D EXTENDS FB_Base IMPLEMENTS I_Q";
const E = "FB_E EXTENDS FB_D";

/** Title, libraries (each may use the ones before it), program, printed `r`. */
const RUNS: Array<[string, string[], string, string]> = [
  ...(
    [
      ["GET", "GET\nP := v + 100;\nEND_GET\n", "101 102 103 103"],
      ["SET", "SET\nv := P + 1;\nEND_SET\n", "2 3 4 4"],
    ] as const
  ).flatMap(([accessor, body, expected]) =>
    [
      ["DINT", "INT"],
      ["BYTE", "USINT"],
    ].map(([wanted, own]): [string, string[], string, string] => [
      `a PROPERTY ${own} for a ${wanted}, the block overrides ${accessor} alone`,
      [],
      typed(wanted!, wanted!) +
        INHERITS.replace(
          "IMPLEMENTS I_Q\n",
          `IMPLEMENTS I_Q\n${property("", own!, body)}`,
        ).replace(/: INT\b/g, `: ${own}`) +
        READ,
      expected,
    ]),
  ),
  [
    "an ABSTRACT PROPERTY of another type, GET and SET from two blocks",
    [],
    typed("DINT", "DINT") +
      block(
        "ABSTRACT FB_Base",
        `VAR v : INT; END_VAR\n${property("ABSTRACT", "INT", GET + SET)}`,
      ) +
      block(
        "ABSTRACT FB_D0 EXTENDS FB_Base",
        property("", "INT", "GET\nP := v;\nEND_GET\n"),
      ) +
      block("ABSTRACT FB_D1 EXTENDS FB_D0 IMPLEMENTS I_Q", "") +
      block(
        "FB_D EXTENDS FB_D1 IMPLEMENTS I_P",
        property("", "INT", "SET\nv := P;\nEND_SET\n"),
      ) +
      READ,
    "1 2 3 3",
  ],
  [
    "a library's interface has the C++ name of the base's METHOD, with other inputs",
    [
      "INTERFACE I_U\nMETHOD FB_Base_ : INT\nEND_METHOD\nEND_INTERFACE\n",
      block("FB_Base", ONE),
    ],
    block(
      "FB_D EXTENDS FB_Base IMPLEMENTS I_U",
      "METHOD FB_Base_ : INT\nFB_Base_ := 77;\nEND_METHOD\n",
    ) +
      program(
        "d : FB_D; u : I_U; b : REFERENCE TO FB_Base;",
        `u := d; b REF= d;
r[0] := b.FB_Base(1); r[1] := u.FB_Base_(); r[2] := d.FB_Base(5); r[3] := d.FB_Base_();`,
      ),
    "1 77 5 77",
  ],
  [
    "the same, the interface named by a block below",
    [
      "INTERFACE I_U\nMETHOD FB_Base_ : INT\nEND_METHOD\nEND_INTERFACE\n",
      block("FB_Base", ONE),
      block(
        "FB_D EXTENDS FB_Base",
        "METHOD FB_Base_ : INT\nFB_Base_ := 77;\nEND_METHOD\n",
      ),
    ],
    block("FB_E EXTENDS FB_D IMPLEMENTS I_U", "") +
      program(
        "e : FB_E; u : I_U;",
        "u := e; r[0] := e.FB_Base(1); r[1] := u.FB_Base_(); r[2] := e.FB_Base_(); r[3] := 4;",
      ),
    "1 77 77 4",
  ],
  [
    "the same, the base's METHOD is PRIVATE",
    [
      "INTERFACE I_U\nMETHOD FB_Base_ : INT\nEND_METHOD\nEND_INTERFACE\n",
      block(
        "FB_Base",
        `${method("PRIVATE", "FB_Base := i;\n")}METHOD Go : INT\nGo := THIS^.FB_Base(3);\nEND_METHOD\n`,
      ),
    ],
    block(
      "FB_D EXTENDS FB_Base IMPLEMENTS I_U",
      "METHOD FB_Base_ : INT\nFB_Base_ := 77;\nEND_METHOD\n",
    ) +
      program(
        "d : FB_D; u : I_U;",
        "u := d; r[0] := d.Go(); r[1] := u.FB_Base_(); r[2] := d.FB_Base_(); r[3] := 4;",
      ),
    "3 77 77 4",
  ],
  [
    "a PROPERTY of another type, the block's own",
    [],
    typed("DINT", "DINT") + block("FB_D IMPLEMENTS I_Q", STORED) + READ,
    "1 2 3 3",
  ],
  [
    "a PROPERTY of another type, the base's",
    [],
    typed("DINT", "DINT") + INHERITS + READ,
    "1 2 3 3",
  ],
  [
    "a PROPERTY of another type, both",
    [],
    typed("DINT", "DINT") +
      INHERITS.replace(
        "IMPLEMENTS I_Q\n",
        `IMPLEMENTS I_Q\n${STORED.replace(/^VAR.*\n/, "")}`,
      ) +
      READ,
    "1 2 3 3",
  ],
  [
    "a PROPERTY of another type, the base is a library's",
    [typed("DINT", "DINT") + block("FB_Base IMPLEMENTS I_P", STORED)],
    block("FB_D EXTENDS FB_Base IMPLEMENTS I_Q", "") + READ,
    "1 2 3 3",
  ],
  [
    "an ABSTRACT METHOD, the last block names the interface too",
    [
      NAMED,
      block("ABSTRACT FB_Base", method("ABSTRACT")),
      block(`ABSTRACT ${D}`, ""),
    ],
    block(`${E} IMPLEMENTS I_Q`, TEN) + CALLS,
    "11 12 13 14",
  ],
  [
    "an ABSTRACT METHOD declared ABSTRACT again",
    [
      NAMED,
      block("ABSTRACT FB_Base", method("ABSTRACT")),
      block(`ABSTRACT ${D}`, method("ABSTRACT")),
    ],
    block(E, TEN) + CALLS,
    "11 12 13 14",
  ],
  [
    "an ABSTRACT METHOD, a second ABSTRACT block names the interface",
    [
      NAMED,
      block("ABSTRACT FB_Base", method("ABSTRACT")),
      block("ABSTRACT FB_D EXTENDS FB_Base IMPLEMENTS I_P", "") +
        block("ABSTRACT FB_D2 EXTENDS FB_D IMPLEMENTS I_Q", ""),
    ],
    block("FB_E EXTENDS FB_D2", TEN) + CALLS,
    "11 12 13 14",
  ],
  [
    "a METHOD overridden in the middle",
    [NAMED, block("FB_Base", ONE), block(D, TEN)],
    block(E, "") + CALLS,
    "11 12 13 14",
  ],
  [
    "a METHOD overridden last, called through a REFERENCE TO the base",
    [NAMED, block("FB_Base", ONE), block(D, "")],
    block(`${E} IMPLEMENTS I_Q`, TEN) + CALLS,
    "11 12 13 14",
  ],
  [
    "a METHOD with the C++ name of the base's is another METHOD",
    [
      NAMED,
      block("FB_Base", ONE),
      block(
        D,
        method("", "FB_Base := 99;\n").replaceAll("FB_Base", "FB_Base_"),
      ),
    ],
    block(E, "") + CALLS.replace("e.FB_Base(4)", "e.FB_Base_(4)"),
    "1 2 3 99",
  ],
  ...[
    ["GET", "SET"],
    ["SET", "GET"],
  ].map(([first, second]): [string, string[], string, string] => {
    const bodies: Record<string, string> = {
      GET: "GET\nP := v + 1;\nEND_GET\n",
      SET: "SET\nv := P;\nEND_SET\n",
    };
    return [
      `an ABSTRACT PROPERTY, ${first} provided before ${second}`,
      [],
      typed("INT", "INT") +
        block(
          "ABSTRACT FB_Base",
          `VAR v : INT; END_VAR\n${property("ABSTRACT", "INT", GET + SET)}`,
        ) +
        block(
          "ABSTRACT FB_D0 EXTENDS FB_Base IMPLEMENTS I_Q",
          property("", "INT", bodies[first!]!),
        ) +
        block("FB_D EXTENDS FB_D0", property("", "INT", bodies[second!]!)) +
        READ,
      "2 3 4 4",
    ];
  }),
];

const librariesOf = (sources: readonly string[]): StlibArchive[] => {
  const archives: StlibArchive[] = [];
  sources.forEach((source, i) => {
    const name = `L${i}`;
    const built = compileStlib([{ fileName: `${name}.st`, source }], {
      name,
      version: "1.0.0",
      namespace: name.toLowerCase(),
      stNamespace: name,
      dependencies: [...archives],
      ...TWINCAT_PROFILE,
    });
    expect(built.errors.map((e) => e.message)).toEqual([]);
    archives.push(
      loadStlibArchive(
        JSON.parse(JSON.stringify(built.archive)) as StlibArchive,
      ),
    );
  });
  return archives;
};

describe.skipIf(!hasGpp)("interface members declared again (g++)", () => {
  let tempDir: string;
  let pchPath: string;
  beforeAll(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-again-"));
    pchPath = createPCH(tempDir);
  }, 120_000);
  afterAll(() => {
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  it.each(RUNS)("%s", (title, libraries, source, expected) => {
    const result = compile(source, {
      ...TWINCAT_PROFILE,
      headerFileName: "generated.hpp",
      libraries: librariesOf(libraries),
    });
    expect(result.errors.map((e) => e.message)).toEqual([]);
    const out = compileAndRunStandalone({
      tempDir,
      pchPath,
      headerCode: result.headerCode,
      cppCode: result.cppCode,
      testName: `t_${title.replace(/\W/g, "_")}`,
      mainCode: `#include <iostream>
int main() {
  strucpp::Program_MAIN p;
  p.run();
  for (int i = 0; i < 4; i++) std::cout << (i ? " " : "") << p.R[i].get();
}
`,
    });
    expect(out.trim()).toBe(expected);
  });
});

describe("an ABSTRACT PROPERTY left half provided", () => {
  it("is refused in a block that is not ABSTRACT", () => {
    const { errors } = compile(
      typed("INT", "INT") +
        block("ABSTRACT FB_Base", property("ABSTRACT", "INT", GET + SET)) +
        block(
          "FB_D EXTENDS FB_Base IMPLEMENTS I_Q",
          property("", "INT", "GET\nP := 1;\nEND_GET\n"),
        ),
      TWINCAT_PROFILE,
    );
    expect(errors).not.toEqual([]);
  });
});
