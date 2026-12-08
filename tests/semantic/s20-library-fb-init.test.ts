/**
 * S20 item 97: an instance of a library FUNCTION_BLOCK runs the FB_init work
 * its archive records (`fbInit`, `fbInitMembers`): the manifest fields, the
 * init arguments checked against a library FB_init, the refusals that now
 * cover library blocks, and an archive that does not record the work.
 */
import { describe, it, expect } from "vitest";
import { analyze, compile } from "../../src/index.js";
import {
  FbInitPlan,
  symbolTableFbInitLookup,
} from "../../src/semantic/fb-init.js";
import type { StlibArchive } from "../../src/library/library-manifest.js";
import {
  LIB_FB_INIT_L1,
  LIB_FB_INIT_L2,
  fbInitLibrary,
  withoutFbInitRecords,
} from "../support/library-fb-init.js";

const L1 = fbInitLibrary("L1", LIB_FB_INIT_L1);
const L2 = fbInitLibrary("L2", LIB_FB_INIT_L2, [L1]);

function errorsOf(
  source: string,
  libraries: StlibArchive[],
  fbInit = true,
): { analysis: string[]; compile: string[] } {
  const options = {
    fileName: "main.st",
    libraries,
    ...(fbInit ? { features: ["+fb_init"] } : {}),
  };
  const shown = (e: { line: number; column: number; message: string }) =>
    `${e.line}:${e.column} ${e.message}`;
  return {
    analysis: analyze(source, options).errors.map(shown),
    compile: compile(source, options).errors.map(shown),
  };
}

describe("manifest fields", () => {
  const flags = (a: StlibArchive) =>
    Object.fromEntries(
      a.manifest.functionBlocks.map((fb) => [
        fb.name,
        [fb.fbInit ?? null, fb.fbInitMembers ?? null],
      ]),
    );

  it("records each block's own FB_init and its members' work", () => {
    expect(flags(L1)).toEqual({
      FB_P: [true, null],
      FB_Q: [true, null],
      FB_Y: [null, true],
      FB_B0: [true, null],
      FB_B1: [null, true],
      FB_B2: [true, null],
      FB_H: [true, true],
    });
  });

  it("follows a dependency library's blocks", () => {
    expect(flags(L2)).toEqual({ FB_Z: [null, true], FB_E: [true, true] });
  });

  it("writes neither field for a block without work", () => {
    const off = fbInitLibrary(
      "L0",
      "FUNCTION_BLOCK FB_A VAR x : INT; END_VAR x := 1; END_FUNCTION_BLOCK",
    );
    expect(off.manifest.functionBlocks[0]).not.toHaveProperty("fbInit");
    expect(off.manifest.functionBlocks[0]).not.toHaveProperty("fbInitMembers");
  });
});

describe("FbInitPlan with library blocks", () => {
  it("follows library chains and members as the archive records them", () => {
    const source = `FUNCTION_BLOCK FB_U EXTENDS FB_B1 END_FUNCTION_BLOCK
FUNCTION_BLOCK FB_V VAR z : FB_Z; END_VAR END_FUNCTION_BLOCK
FUNCTION_BLOCK FB_W VAR x : INT; END_VAR END_FUNCTION_BLOCK
PROGRAM Main VAR u : FB_U; END_VAR END_PROGRAM`;
    const r = analyze(source, { libraries: [L1, L2], features: ["+fb_init"] });
    expect(r.errors).toEqual([]);
    const plan = new FbInitPlan(
      r.ast!,
      symbolTableFbInitLookup(r.symbolTables),
    );
    const own = new FbInitPlan(r.ast!);
    for (const name of [
      "FB_P",
      "FB_Q",
      "FB_Y",
      "FB_B1",
      "FB_Z",
      "FB_E",
      "FB_U",
      "FB_V",
    ]) {
      expect(plan.needs(name), name).toBe(true);
    }
    expect(plan.needs("FB_W")).toBe(false);
    // Without the libraries the unit's own plan sees none of it
    expect(own.needs("FB_U")).toBe(false);
    expect(own.needs("FB_V")).toBe(false);
    expect(plan.needsMembers(plan.chainFbs.get("FB_U")!)).toBe(false);
    expect(plan.needsMembers(plan.chainFbs.get("FB_B1")!)).toBe(true);
    expect(plan.unrecordedWork("FB_U")).toBeUndefined();
  });
});

describe("init arguments on a library FB", () => {
  it("are accepted when they name inputs of its chain's FB_init", () => {
    const src = `PROGRAM Main VAR q : FB_Q(s := 3); b : FB_B2(a := 1, b := 2); e : FB_E(a := 1, c := 2); END_VAR END_PROGRAM`;
    expect(errorsOf(src, [L1, L2])).toEqual({ analysis: [], compile: [] });
  });

  it("are checked like a program FB's: names and types", () => {
    const src = `PROGRAM Main
VAR q : FB_Q(t := 3); y : FB_Y(s := 1); r : FB_Q(s := 'x'); END_VAR
END_PROGRAM`;
    const { analysis } = errorsOf(src, [L1]);
    expect(analysis).toContain("2:14 'FB_Q' has no FB_init input 'T'");
    expect(analysis).toContain(
      "2:31 'FB_Y' has no FB_init method to take init arguments",
    );
    expect(analysis).toContain("2:55 Cannot assign STRING to INT");
  });
});

describe("refusals now cover library blocks with FB_init work", () => {
  it("VAR_TEMP, a FUNCTION local and a STRUCT field", () => {
    const src = `TYPE S : STRUCT p : FB_P; END_STRUCT; END_TYPE
FUNCTION F : INT VAR y : FB_Y; END_VAR F := 0; END_FUNCTION
PROGRAM Main VAR_TEMP t : FB_Q; END_VAR VAR s : S; END_VAR END_PROGRAM`;
    const { analysis, compile: errors } = errorsOf(src, [L1]);
    expect(analysis).toEqual([]);
    expect(errors).toEqual([
      "3:23 FB_init of 't' is not supported yet: it is in VAR_TEMP",
      "3:45 FB_init of 'S' is not supported yet: it is held in STRUCT 'S'",
      "2:22 FB_init of 'y' is not supported yet: it is local to FUNCTION 'F'",
    ]);
  });

  it("a global initial value reading a library instance before its FB_init", () => {
    const src = `VAR_GLOBAL g : FB_Q(s := 1); v : INT := g.q; END_VAR
PROGRAM Main VAR x : INT; END_VAR x := v; END_PROGRAM`;
    expect(errorsOf(src, [L1]).analysis).toEqual([
      "1:41 The initial value of global 'v' reads 'g' before its FB_init runs (right after the globals created with it); assign 'v' in a program instead",
    ]);
  });
});

describe("an archive that does not record its FB_init work", () => {
  const OLD = withoutFbInitRecords(L1);
  const rebuild =
    "rebuild the library with this compiler and the feature fb_init";

  it("refuses at compile an instance whose FB_init cannot run", () => {
    const src = `FUNCTION_BLOCK FB_U VAR m : FB_P; END_VAR END_FUNCTION_BLOCK
PROGRAM Main VAR q : FB_Q(s := 1); y : FB_Y; b : FB_B2; u : FB_U; END_VAR END_PROGRAM`;
    const { analysis, compile: errors } = errorsOf(src, [OLD]);
    expect(analysis).toEqual([]);
    expect(errors).toEqual([
      `2:18 FB_init of 'Q' cannot run: the library does not record the METHOD FB_init of 'FB_Q'; ${rebuild}`,
      `2:36 FB_init of 'y' cannot run: the library does not record the FB_init of the members of 'FB_Y'; ${rebuild}`,
      `2:46 FB_init of 'b' cannot run: the library does not record the METHOD FB_init of 'FB_B0'; ${rebuild}`,
      `1:25 FB_init of 'm' cannot run: the library does not record the METHOD FB_init of 'FB_P'; ${rebuild}`,
    ]);
  });

  it("accepts its blocks without FB_init work, and everything with the feature off", () => {
    const old = fbInitLibrary(
      "LX",
      "FUNCTION_BLOCK FB_A VAR x : INT; END_VAR x := 1; END_FUNCTION_BLOCK",
    );
    expect(
      errorsOf("PROGRAM Main VAR a : FB_A; END_VAR END_PROGRAM", [
        withoutFbInitRecords(old),
      ]),
    ).toEqual({ analysis: [], compile: [] });
    expect(
      errorsOf(
        "PROGRAM Main VAR q : FB_Q; y : FB_Y; END_VAR END_PROGRAM",
        [OLD],
        false,
      ),
    ).toEqual({ analysis: [], compile: [] });
  });
});
