// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * The `roles` of library.json: a library's FUNCTION with a memory role gets
 * the checks of the built-in with that role, whatever its name.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile, compileStlib, type CompileOptions } from "../../src/index.js";
import { loadLibraryConfigFromString } from "../../src/library/library-config.js";
import { recordedRole } from "../../src/semantic/memory-roles.js";
import { TWINCAT_PROFILE } from "../support/twincat-profile.js";
import {
  hasGpp,
  createPCH,
  compileAndRunStandalone,
} from "../integration/test-helpers.js";

const SOURCE = `FUNCTION VND_CPY : UDINT
VAR_INPUT destAddr : __XWORD; srcAddr : __XWORD; n : UDINT; END_VAR
VND_CPY := MEMCPY(destAddr, srcAddr, n);
END_FUNCTION
FUNCTION VND_MOVE : UDINT
VAR_INPUT destAddr : __XWORD; srcAddr : __XWORD; n : UDINT; END_VAR
VND_MOVE := MEMMOVE(destAddr, srcAddr, n);
END_FUNCTION
FUNCTION VND_SET : UDINT
VAR_INPUT destAddr : __XWORD; fillByte : USINT; n : UDINT; END_VAR
VND_SET := MEMSET(destAddr, fillByte, n);
END_FUNCTION
FUNCTION VND_CMP : DINT
VAR_INPUT pBuf1 : __XWORD; pBuf2 : __XWORD; n : UDINT; END_VAR
VND_CMP := MEMCMP(pBuf1, pBuf2, n);
END_FUNCTION
(* The count first *)
FUNCTION VND_COPY_N : BOOL
VAR_INPUT size : UDINT; origin : __XWORD; target : __XWORD; END_VAR
VND_COPY_N := MEMCPY(target, origin, size) = size;
END_FUNCTION
`;
const COPY = { destination: "destAddr", source: "srcAddr", count: "n" };
const ROLES = {
  VND_CPY: { role: "memory-copy", ...COPY },
  VND_MOVE: { role: "memory-move", ...COPY },
  vnd_set: {
    role: "memory-set",
    destination: "destAddr",
    fill: "fillByte",
    count: "n",
  },
  VND_CMP: {
    role: "memory-compare",
    first: "pBuf1",
    second: "pBuf2",
    count: "n",
  },
  VND_COPY_N: {
    role: "memory-copy",
    destination: "target",
    source: "origin",
    count: "size",
  },
};

const config = (
  roles: unknown,
): ReturnType<typeof loadLibraryConfigFromString> =>
  loadLibraryConfigFromString(
    JSON.stringify({
      name: "vendor-memory",
      version: "1.0.0",
      namespace: "vnd",
      roles,
    }),
    "library.json",
  );
const build = (roles: unknown): ReturnType<typeof compileStlib> => {
  const { name, version, namespace, roles: parsed } = config(roles);
  return compileStlib([{ source: SOURCE, fileName: "memory.st" }], {
    name,
    version,
    namespace,
    ...(parsed ? { roles: parsed } : {}),
  });
};
const library = build(ROLES);

const DSN = { destination: "d", source: "s", count: "n" };
const one = (
  source: string,
  roles: Record<string, unknown>,
): ReturnType<typeof compileStlib> => {
  const { roles: parsed } = config(roles);
  return compileStlib([{ source, fileName: "one.st" }], {
    name: "vendor-one",
    version: "1.0.0",
    namespace: "one",
    ...(parsed ? { roles: parsed } : {}),
  });
};
const IN_OUT = one(
  `FUNCTION VND_CPY_IO : UDINT
VAR_IN_OUT k : INT; END_VAR
VAR_INPUT d, s : __XWORD; n : UDINT; END_VAR
VND_CPY_IO := MEMCPY(d, s, n);
END_FUNCTION
FUNCTION VND_CPY_P : UDINT
VAR_INPUT d, s : POINTER TO BYTE; n : UDINT; END_VAR
VND_CPY_P := MEMCPY(d, s, n);
END_FUNCTION`,
  {
    VND_CPY_IO: { role: "memory-copy", ...DSN },
    VND_CPY_P: { role: "memory-copy", ...DSN },
  },
);
const COUNTED = one(
  `VAR_GLOBAL cnt : INT; END_VAR
FUNCTION VND_CMP_COUNTED : DINT
VAR_INPUT p, q : __XWORD; n : UDINT; END_VAR
cnt := cnt + 1;
VND_CMP_COUNTED := MEMCMP(p, q, n);
END_FUNCTION`,
  {
    VND_CMP_COUNTED: {
      role: "memory-compare",
      first: "p",
      second: "q",
      count: "n",
    },
  },
);

const program = (body: string): string => `FUNCTION_BLOCK FB_Block
VAR_INPUT i : INT; END_VAR
METHOD Clear : UDINT
Clear := @CPY(ADR(i), THIS, 0);
END_METHOD
END_FUNCTION_BLOCK
FUNCTION Open : INT
VAR_INPUT v : ARRAY[*] OF INT; END_VAR
Open := 0;
END_FUNCTION
PROGRAM Main
VAR a, b : INT; s : STRING; l : LINT; r : REAL; f : FB_Block; p : POINTER TO INT; END_VAR
VAR rf : REFERENCE TO INT REF= a; END_VAR
VAR CONSTANT kc : INT := 3; END_VAR
${body}
END_PROGRAM
`;

/** What a check says of the built-in and of the library's function, their names and the case of an input aside. */
const messages = (
  body: string,
  prefix: string,
  options: CompileOptions,
): string[] => {
  const r = compile(program(body).replaceAll("@", prefix), {
    ...options,
    ...(prefix === "MEM" ? {} : { libraries: [library.archive] }),
  });
  return [...r.errors, ...r.warnings].map((m) =>
    m.message
      .replaceAll(prefix, "@")
      .replace(/^Argument '\w+'/, (a) => a.toUpperCase()),
  );
};

const PROFILES: Array<[string, CompileOptions]> = [
  ["default", {}],
  ["twincat3", TWINCAT_PROFILE],
];

describe("a library FUNCTION with a memory role", () => {
  it("builds, its roles recorded", () => {
    expect(library.errors.map((e) => e.message)).toEqual([]);
    expect(library.archive.manifest.functions.map((f) => f.role?.role)).toEqual(
      [
        "memory-copy",
        "memory-move",
        "memory-set",
        "memory-compare",
        "memory-copy",
      ],
    );
  });

  const SAME: Array<[string, RegExp | undefined]> = [
    ["@CPY(ADR(a), ADR(b), 2);", undefined],
    ["@CPY(n := 2, srcAddr := ADR(b), destAddr := ADR(a));", undefined],
    ["@CPY(p, NULL, 0);", undefined],
    ["@CPY(a, ADR(b), 2);", undefined],
    ["@CPY(s, ADR(b), 2);", /'DESTADDR' .* expects an address, got STRING/],
    ["@CPY(ADR(a), r, 2);", /'SRCADDR' .* expects an address, got REAL/],
    ["@CPY(rf, ADR(b), 2);", /is a REFERENCE TO/],
    ["@MOVE(ADR(a), s, 2);", /'SRCADDR' .* expects an address, got STRING/],
    ["@SET(s, 0, 2);", /'DESTADDR' .* expects an address, got STRING/],
    ["@CMP(ADR(a), s, 2);", /'PBUF2' .* expects an address, got STRING/],
    ["@CPY(ADR(f), ADR(a), 2);", /into an instance of FUNCTION_BLOCK/],
    ["@SET(ADR(f), 0, 2);", /into an instance of FUNCTION_BLOCK/],
    ["@CMP(ADR(f), ADR(a), 2);", undefined],
    ["@CPY(ADR(a), ADR(b), l);", /from LINT to UDINT/],
    ["@SET(ADR(a), 300, 2);", /outside USINT/],
    ["@CPY(ADR(a), ADR(kc), 2);", undefined],
    ["@CMP(ADR(kc), ADR(a), 2);", undefined],
  ];
  for (const [profile, options] of PROFILES) {
    it.each(SAME)(
      `gets the built-in's messages for %s (${profile})`,
      (b, m) => {
        const own = messages(b, "VND_", options);
        expect(own).toEqual(messages(b, "MEM", options));
        if (m === undefined) expect(own).toEqual([]);
        else expect(own.join("\n")).toMatch(m);
      },
    );

    it(`refuses a REAL count (${profile})`, () => {
      const body = "@CPY(ADR(a), ADR(b), r);";
      for (const prefix of ["VND_", "MEM"]) {
        expect(messages(body, prefix, options)).toContain(
          "ARGUMENT 'N' of '@CPY' expects ANY_INT, got REAL",
        );
      }
    });
  }

  it("finds the places after a VAR_IN_OUT", () => {
    const say = (call: string): string[] => {
      const r = compile(
        program(`VND_CPY_IO(b, ${call});`).replaceAll("@", "MEM"),
        {
          libraries: [IN_OUT.archive],
        },
      );
      return [...r.errors, ...r.warnings].map((e) => e.message);
    };
    const constant =
      "ADR() cannot take the constant 'kc': a write through the address would change it";
    expect(say("ADR(kc), ADR(a), 2")).toEqual([constant]);
    expect(say("ADR(a), ADR(kc), 2")).toEqual([]);
    expect(say("ADR(a), NULL, 0")).toEqual([]);
    expect(say("ADR(f), ADR(a), 2")).toEqual([
      expect.stringContaining("into an instance of FUNCTION_BLOCK"),
    ]);
    expect(say("s, ADR(a), 2")).toEqual([
      "Argument 'd' of 'VND_CPY_IO' expects an address, got STRING",
    ]);
  });

  it("gives one error for one argument", () => {
    for (const call of [
      "VND_CPY_P(s, ADR(a), 2);",
      "VND_CPY_P(r, ADR(a), 2);",
    ]) {
      const r = compile(program(call).replaceAll("@", "MEM"), {
        libraries: [IN_OUT.archive],
      });
      expect(r.errors.map((e) => e.message)).toEqual([
        expect.stringMatching(
          /^Argument 'd' of 'VND_CPY_P' expects an address/,
        ),
      ]);
    }
    for (const call of ["VND_CPY(f, ADR(a), 2);", "MEMCPY(f, ADR(a), 2);"]) {
      const r = compile(program(call).replaceAll("@", "MEM"), {
        libraries: [library.archive],
      });
      expect(r.errors).toHaveLength(1);
    }
  });

  it("goes by the parameters' names, not their places", () => {
    expect(messages("VND_COPY_N(2, ADR(kc), ADR(a));", "VND_", {})).toEqual([]);
    expect(messages("VND_COPY_N(2, ADR(a), ADR(kc));", "VND_", {})).toEqual([
      "ADR() cannot take the constant 'kc': a write through the address would change it",
    ]);
    expect(messages("VND_COPY_N(2, s, ADR(a));", "VND_", {})).toEqual([
      "ARGUMENT 'ORIGIN' of '@COPY_N' expects an address, got STRING",
    ]);
  });

  it("counts as a store where the globals are put in order", () => {
    for (const name of ["MEMCPY", "VND_CPY"]) {
      const r = compile(
        `FUNCTION F : INT
${name}(ADR(g), ADR(h), 2);
F := 1;
END_FUNCTION
VAR_GLOBAL x : INT := F(); h : INT := 4; g : INT := 1; z : INT := g; END_VAR
PROGRAM Main VAR i : INT; END_VAR i := x; END_PROGRAM
`,
        { libraries: [library.archive] },
      );
      expect(r.errors.map((e) => e.message)).toEqual([]);
      const at = (text: string): number => r.headerCode.indexOf(text);
      // F stores into `g`, which `z` reads
      expect(at("IEC_INT X = F()")).toBeGreaterThan(0);
      expect(at("IEC_INT X = F()")).toBeLessThan(at("IEC_INT Z = G"));
    }
  });

  it("needs no feature of its own under iec-3, unlike the built-in", () => {
    const run = (name: string): string =>
      compile(`PROGRAM Main ${name}(0, 0, 0); END_PROGRAM`, {
        dialect: "iec-3",
        libraries: [library.archive],
      })
        .errors.map((e) => e.message)
        .join("\n");
    expect(run("MEMCPY")).toContain("memory_builtins");
    expect(run("VND_CPY")).not.toContain("memory_builtins");
  });

  it("leaves a FUNCTION of the program with that name alone", () => {
    const r = compile(
      `FUNCTION VND_CPY : INT
VAR_INPUT destAddr : STRING; END_VAR
VND_CPY := 1;
END_FUNCTION
PROGRAM Main VAR i : INT; END_VAR i := VND_CPY('a'); END_PROGRAM`,
      { libraries: [library.archive] },
    );
    expect(r.errors.map((e) => e.message)).toEqual([]);
  });
});

describe("the roles of library.json", () => {
  it.each([
    [[], "'roles' must be an object by function name"],
    [{ F: "memory-copy" }, "'F' needs an object with a 'role'"],
    [
      { F: { role: "memory-swap" } },
      "'F' has the unknown role 'memory-swap' (known: memory-copy, memory-move, memory-set, memory-compare)",
    ],
    [
      { F: { role: "memory-copy", destination: "d", count: "n" } },
      "'F' needs 'source', the name of a parameter, for the role 'memory-copy'",
    ],
    [
      { F: { role: "memory-copy", ...COPY, fill: "f" } },
      "'F' has 'fill', which the role 'memory-copy' does not have",
    ],
    [
      { F: { role: "memory-copy", ...COPY, source: "DESTADDR" } },
      "'F' gives 'DESTADDR' as 'destination' and as 'source'",
    ],
  ])("%j is refused", (roles, message) => {
    expect(() => config(roles)).toThrow(message);
  });

  it.each([
    [
      { NOT_THERE: ROLES.VND_CPY },
      "roles: the library has no FUNCTION 'NOT_THERE'",
    ],
    [
      { VND_CPY: { ...ROLES.VND_CPY, source: "origin" } },
      "roles: 'VND_CPY' has no input 'origin'",
    ],
    [
      { VND_CPY: ROLES.VND_CPY, vnd_cpy: ROLES.VND_CPY },
      "roles: 'vnd_cpy' has two roles",
    ],
  ])("%j stops the build", (roles, message) => {
    const r = build(roles);
    expect(r.success).toBe(false);
    expect(r.errors.map((e) => e.message)).toEqual([message]);
  });

  it("a parsed role cannot name one input twice", () => {
    const r = compileStlib(
      [
        {
          source:
            "FUNCTION F : INT VAR_INPUT d, s : __XWORD; n : UDINT; END_VAR F := 0; END_FUNCTION",
          fileName: "f.st",
        },
      ],
      {
        name: "f",
        version: "1.0.0",
        namespace: "f",
        roles: {
          F: {
            role: "memory-copy",
            parameters: { destination: "d", source: "d", count: "n" },
          },
        },
      },
    );
    expect(r.errors.map((e) => e.message)).toEqual([
      "roles: 'F' gives 'D' twice",
    ]);
  });

  it("an address cannot be a STRING", () => {
    const r = one(
      "FUNCTION F : INT VAR_INPUT d : STRING; s : __XWORD; n : UDINT; END_VAR F := 0; END_FUNCTION",
      { F: { role: "memory-copy", ...DSN } },
    );
    expect(r.errors.map((e) => e.message)).toEqual([
      "roles: the input 'd' of 'F' is a STRING, which holds no address",
    ]);
  });

  it("a role of a newer compiler in an archive is left alone", () => {
    expect(
      recordedRole({ role: "memory-swap", parameters: COPY }),
    ).toBeUndefined();
    expect(recordedRole(undefined)).toBeUndefined();
  });
});

describe.skipIf(!hasGpp)("a memory role, run", () => {
  let tempDir: string;
  let pchPath: string;
  beforeAll(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-roles-"));
    pchPath = createPCH(tempDir);
  });
  afterAll(() => fs.rmSync(tempDir, { recursive: true, force: true }));

  it("keeps what its body stores besides", () => {
    const r = compile(
      `FUNCTION Two : INT VAR_INPUT x, y : DINT; END_VAR Two := DINT_TO_INT(x * 10 + y); END_FUNCTION
PROGRAM Main VAR a : INT; END_VAR cnt := 1; a := Two(cnt, VND_CMP_COUNTED(ADR(a), ADR(a), 2)); END_PROGRAM`,
      { libraries: [COUNTED.archive], headerFileName: "generated.hpp" },
    );
    expect(r.errors.map((e) => e.message)).toEqual([]);
    const out = compileAndRunStandalone({
      tempDir,
      pchPath,
      headerCode: r.headerCode,
      cppCode: r.cppCode,
      mainCode: `#include "generated.hpp"
#include <iostream>
int main() { strucpp::Program_MAIN p; p.run(); std::cout << p.A.get(); }`,
      testName: "roles-counted",
    });
    // `cnt` is read before the call counts it up
    expect(out.trim()).toBe("10");
  });

  it.each(PROFILES)("copies, sets and compares (%s)", (name, options) => {
    const r = compile(
      `PROGRAM Main
VAR CONSTANT kc : INT := 9; END_VAR
VAR a : INT := 5; b, c, e : INT; m : DINT; n : UDINT; END_VAR
n := VND_CPY(ADR(b), ADR(a), 2);
VND_CPY(ADR(c), ADR(kc), 2);
VND_CPY(NULL, (NULL), 0);
e := b + UDINT_TO_INT(VND_SET(ADR(b), 0, 2));
VND_COPY_N(size := 2, target := ADR(b), origin := ADR(c));
m := VND_CMP(ADR(b), ADR(c), 2);
END_PROGRAM
`,
      {
        ...options,
        libraries: [library.archive],
        headerFileName: "generated.hpp",
      },
    );
    expect(r.errors.map((e) => e.message)).toEqual([]);
    const out = compileAndRunStandalone({
      tempDir,
      pchPath,
      headerCode: r.headerCode,
      cppCode: r.cppCode,
      mainCode: `#include "generated.hpp"
#include <iostream>
int main() {
  strucpp::Program_MAIN p; p.run();
  std::cout << p.B.get() << " " << p.C.get() << " " << p.E.get() << " " << p.M.get() << " " << p.N.get();
}`,
      testName: `roles-${name}`,
    });
    // `b` is read before VND_SET clears it
    expect(out.trim()).toBe("9 9 7 0 2");
  });
});
