// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * S20 item 82: an FB instance given to an FB input of a type it does not
 * derive from is refused (item 74) also when its EXTENDS chain, or the
 * input's, runs through library blocks: an archive that lists a block's
 * properties records its base. A user block extending a library one, a
 * library block into a user input and a library block into a library input
 * are judged alike; a derived block into a base input stays accepted. An
 * archive recording no base (built before properties were listed) leaves
 * the call unjudged.
 */
import { describe, it, expect } from "vitest";
import { compile, compileStlib } from "../../src/index.js";
import { loadStlibArchive } from "../../src/library/library-loader.js";
import type { StlibArchive } from "../../src/library/library-manifest.js";

type Options = Parameters<typeof compile>[1];
const MODES: Array<[string, Options]> = [
  ["default", {}],
  ["iec-3", { dialect: "iec-3" }],
  ["strict", { strict: true }],
];

const LIB = `FUNCTION_BLOCK LB
VAR_OUTPUT q : INT; END_VAR
q := 1;
END_FUNCTION_BLOCK
FUNCTION_BLOCK LD EXTENDS LB
q := 2;
END_FUNCTION_BLOCK
FUNCTION_BLOCK LU
VAR_OUTPUT q : INT; END_VAR
q := 9;
END_FUNCTION_BLOCK
FUNCTION LFB : INT
VAR_INPUT x : LB; END_VAR
LFB := x.q;
END_FUNCTION
FUNCTION LFD : INT
VAR_INPUT x : LD; END_VAR
LFD := x.q;
END_FUNCTION
FUNCTION_BLOCK LH
VAR_INPUT f : LB; END_VAR
VAR_OUTPUT r : INT; END_VAR
r := f.q;
END_FUNCTION_BLOCK
`;

const USER = `FUNCTION_BLOCK UD EXTENDS LB
q := 3;
END_FUNCTION_BLOCK
FUNCTION_BLOCK UD2 EXTENDS UD
q := 4;
END_FUNCTION_BLOCK
FUNCTION_BLOCK UB
VAR_OUTPUT q : INT; END_VAR
END_FUNCTION_BLOCK
FUNCTION_BLOCK UH
VAR_INPUT f : UB; END_VAR
METHOD PUBLIC M : INT
VAR_INPUT f : LD; END_VAR
M := f.q;
END_METHOD
END_FUNCTION_BLOCK
FUNCTION Fu : INT
VAR_INPUT x : UB; END_VAR
Fu := x.q;
END_FUNCTION
FUNCTION Fb : INT
VAR_INPUT x : LB; END_VAR
Fb := x.q;
END_FUNCTION
FUNCTION Fd : INT
VAR_INPUT x : LD; END_VAR
Fd := x.q;
END_FUNCTION
`;

const VARS =
  "ud : UD; ud2 : UD2; ub : UB; uh : UH; lb : LB; ld : LD; lu : LU; lh : LH; r : INT;";

/** The library as a consumer loads it, from the JSON an archive is. */
const archive = (): StlibArchive => {
  const lib = compileStlib([{ source: LIB, fileName: "lib.st" }], {
    name: "s20fil",
    version: "1.0.0",
    namespace: "s20fil",
  });
  expect(lib.errors).toEqual([]);
  return JSON.parse(JSON.stringify(lib.archive)) as StlibArchive;
};

/** The same archive as one built before blocks listed properties (and EXTENDS). */
const olderArchive = (): StlibArchive => {
  const old = archive();
  for (const fb of old.manifest.functionBlocks) {
    delete (fb as { properties?: unknown }).properties;
    delete (fb as { extends?: unknown }).extends;
  }
  return old;
};

/** Errors and warnings of `body` in a program after USER, against `lib`. */
const run = (
  body: string,
  options: Options,
  lib: StlibArchive,
): { errors: string[]; warnings: string[] } => {
  const r = compile(
    `${USER}PROGRAM P\nVAR ${VARS} END_VAR\n${body}\nEND_PROGRAM\n`,
    { ...options, libraries: [loadStlibArchive(lib)] },
  );
  return {
    errors: r.errors.map((e) => e.message),
    warnings: r.warnings.map((w) => w.message),
  };
};

/** Each failed g++ unrefused before (no conversion between the classes). */
const REFUSED: Array<[string, string]> = [
  // A user block extending a library one, into an unrelated input
  ["r := Fu(x := ud);", "Cannot assign UD to parameter 'x' of type UB"],
  ["r := Fu(x := ud2);", "Cannot assign UD2 to parameter 'x' of type UB"],
  ["r := Fd(x := ud);", "Cannot assign UD to parameter 'x' of type LD"],
  ["r := LFD(x := ud);", "Cannot assign UD to parameter 'x' of type LD"],
  // A library block into a user input
  ["r := Fu(x := ld);", "Cannot assign LD to parameter 'x' of type UB"],
  ["uh(f := ld);", "Cannot assign LD to parameter 'f' of type UB"],
  // A library block into a library block's input
  ["r := Fd(x := lu);", "Cannot assign LU to parameter 'x' of type LD"],
  ["r := LFB(x := lu);", "Cannot assign LU to parameter 'x' of type LB"],
  ["lh(f := lu);", "Cannot assign LU to parameter 'f' of type LB"],
  // A base into a derived input
  ["r := LFD(x := lb);", "Cannot assign LB to parameter 'x' of type LD"],
  ["r := Fd(x := lb);", "Cannot assign LB to parameter 'x' of type LD"],
  // A METHOD's input
  ["r := uh.M(f := ud);", "Cannot assign UD to parameter 'f' of type LD"],
];

/** Each builds (see the e2e test). */
const ACCEPTED = [
  "r := Fb(x := ud);",
  "r := Fb(x := ud2);",
  "r := Fb(x := ld);",
  "r := Fd(x := ld);",
  "r := LFB(x := ld);",
  "r := LFB(x := ud2);",
  "r := LFD(x := ld);",
  "lh(f := ud);",
  "lh(f := ud2);",
  "uh(f := ub);",
  "r := uh.M(f := ld);",
];

describe("S20-82: FB inputs whose EXTENDS chain reaches a library block", () => {
  for (const [label, options] of MODES) {
    it(`refuses an unrelated block once, with no warning (${label})`, () => {
      const lib = archive();
      for (const [body, message] of REFUSED) {
        expect({ body, ...run(body, options, lib) }).toEqual({
          body,
          errors: [message],
          warnings: [],
        });
      }
    });

    it(`keeps a derived block into a base input (${label})`, () => {
      const lib = archive();
      for (const body of ACCEPTED) {
        expect({ body, ...run(body, options, lib) }).toEqual({
          body,
          errors: [],
          warnings: [],
        });
      }
    });
  }

  it("leaves a chain through an archive recording no base unjudged", () => {
    const lib = olderArchive();
    for (const [, options] of MODES) {
      for (const [body] of REFUSED) {
        expect({ body, errors: run(body, options, lib).errors }).toEqual({
          body,
          errors: [],
        });
      }
      // A chain wholly of this compile is still judged (item 74)
      expect(run("r := LFB(x := ub);", options, lib).errors).toEqual([
        "Cannot assign UB to parameter 'x' of type LB",
      ]);
    }
  });
});
