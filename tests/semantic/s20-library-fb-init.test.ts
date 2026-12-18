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
  libraryGlobalsFbInitName,
  symbolTableFbInitLookup,
} from "../../src/semantic/fb-init.js";
import type { StlibArchive } from "../../src/library/library-manifest.js";
import { compileStlib } from "../../src/library/library-compiler.js";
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
      FB_K: [true, null],
      FB_C: [true, null],
    });
  });

  it("follows a dependency library's blocks", () => {
    expect(flags(L2)).toEqual({
      FB_D: [true, null],
      FB_Z: [null, true],
      FB_E: [true, true],
    });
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
    const r = compile(src, { libraries: [L1], features: ["+fb_init"] });
    expect(r.errors).toEqual([]);
    expect(r.warnings.map((e) => `${e.line}:${e.column} ${e.message}`)).toEqual(
      [
        "1:41 The initial value of global 'v' reads 'g' before its FB_init runs (right after the globals created with it), and what a library block's FB_init changes is not known; assign 'v' in a program instead",
      ],
    );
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

describe("review of item 97", () => {
  const rebuild =
    "rebuild the library with this compiler and the feature fb_init";
  const shown = (e: { line: number; column: number; message: string }) =>
    `${e.line}:${e.column} ${e.message}`;

  it("follows an ARRAY TYPE of a library and refuses its STRUCT holding a block", () => {
    const r = analyze("PROGRAM Main VAR a : ArrP; END_VAR END_PROGRAM", {
      libraries: [L1],
      features: ["+fb_init"],
    });
    const plan = new FbInitPlan(
      r.ast!,
      symbolTableFbInitLookup(r.symbolTables),
    );
    const decl = r.ast!.programs[0]!.varBlocks[0]!.declarations[0]!;
    expect(plan.storedInstance(decl.type)).toEqual({ name: "FB_P", dims: 1 });
    expect(new FbInitPlan(r.ast!).storedInstance(decl.type)).toEqual({
      name: "ARRP",
      dims: 0,
    });
    const lib = fbInitLibrary(
      "LS",
      `FUNCTION_BLOCK FB_S VAR_OUTPUT v : INT; END_VAR
METHOD FB_init : BOOL VAR_INPUT bInitRetains : BOOL; bInCopyCode : BOOL; END_VAR v := 7; END_METHOD
END_FUNCTION_BLOCK
TYPE SP : STRUCT p : FB_S; END_STRUCT; END_TYPE`,
    );
    expect(
      errorsOf("PROGRAM Main VAR s : SP; END_VAR END_PROGRAM", [lib]),
    ).toEqual({
      analysis: [],
      compile: [
        "1:18 FB_init of 's' is not supported yet: it is held in STRUCT 'SP'",
      ],
    });
  });

  it("an old archive's ARRAY TYPE of a block with FB_init is refused too", () => {
    expect(
      errorsOf("PROGRAM Main VAR a : ArrP; END_VAR END_PROGRAM", [
        withoutFbInitRecords(L1),
      ]).compile,
    ).toEqual([
      `1:18 FB_init of 'a' cannot run: the library does not record the METHOD FB_init of 'FB_P'; ${rebuild}`,
    ]);
  });

  it("records a library's own global instances and runs them in the program's start-up", () => {
    const flagged = (L1.manifest.globals ?? [])
      .filter((g) => g.fbInit === true)
      .map((g) => g.name);
    expect(flagged).toEqual(["LG", "K1", "K2", "REG"]);
    // No lambda in a global's chunk: one function, after every global
    expect(L1.chunks!.find((c) => c.name === "LG")!.header).not.toContain(
      "FB_INIT",
    );
    const fn = L1.chunks!.find((c) => c.name === "__FB_INIT_GLOBALS_L1")!;
    expect(fn.kind).toBe("function");
    expect(fn.header).toContain("inline void __FB_INIT_GLOBALS_L1() {");
    expect(fn.header).toContain("LG.FB_Q::FB_INIT(false, false, 9);");
    expect(fn.header.indexOf("K1.FB_K::FB_INIT")).toBeLessThan(
      fn.header.indexOf("K2.FB_K::FB_INIT"),
    );
    expect(fn.deps.map((d) => d.name)).toEqual(
      expect.arrayContaining(["LG", "K1", "K2", "REG", "FB_C", "FB_K", "FB_Q"]),
    );
    // Used or not, after the library L2 depends on, before the program's globals
    const src = `VAR_GLOBAL gp : FB_P; END_VAR
PROGRAM Main VAR x : INT; END_VAR x := gp.v; END_PROGRAM`;
    const on = compile(src, { libraries: [L2, L1], features: ["+fb_init"] });
    expect(on.errors).toEqual([]);
    const segment = on.headerCode.slice(
      on.headerCode.indexOf("inline const bool __fb_init_segment2"),
    );
    expect(segment.split("\n").slice(1, 4)).toEqual([
      "    __FB_INIT_GLOBALS_L1();",
      "    __FB_INIT_GLOBALS_L2();",
      "    GP.FB_P::FB_INIT(false, false);",
    ]);
    expect(on.headerCode).toContain("inline FB_C REG{};");
    // With the feature off in the program, none runs and none is kept
    const off = compile(
      "PROGRAM Main VAR x : INT; END_VAR x := n; END_PROGRAM",
      {
        libraries: [L1],
      },
    );
    expect(off.errors).toEqual([]);
    expect(off.headerCode).not.toContain("__FB_INIT_GLOBALS_L1");
    expect(off.headerCode).not.toContain("REG");
  });

  it("an old archive's global instance with FB_init work is an error where it is emitted", () => {
    const build = (src: string) =>
      compile(src, {
        libraries: [withoutFbInitRecords(L1)],
        features: ["+fb_init"],
      }).errors.map((e) => e.message);
    // Not emitted, so nothing can see its FB_init missing
    expect(
      build("PROGRAM Main VAR x : INT; END_VAR x := n; END_PROGRAM"),
    ).toEqual([]);
    expect(
      build("PROGRAM Main VAR x : INT; END_VAR x := lg.q + k1.v; END_PROGRAM"),
    ).toEqual([
      `FB_init of the global 'LG' of library 'L1' cannot run: the library does not record the METHOD FB_init of 'FB_Q'; ${rebuild}`,
      `FB_init of the global 'K1' of library 'L1' cannot run: the library does not record the METHOD FB_init of 'FB_K'; ${rebuild}`,
    ]);
  });

  it("refuses a program's global created reading a library's global instance before its FB_init", () => {
    const src = `TYPE ST : STRUCT a : INT := lg.q; END_STRUCT; END_TYPE
FUNCTION_BLOCK FX VAR m : INT := lg.q; END_VAR END_FUNCTION_BLOCK
FUNCTION_BLOCK FY VAR lg : INT := 3; m : INT := lg; END_VAR END_FUNCTION_BLOCK
VAR_GLOBAL pg : INT := lg.q; ps : ST; pa : ARRAY[0..1] OF INT := [lg.q, 2]; px : FX; py : FY; pn : INT := n; END_VAR
CONFIGURATION C VAR_GLOBAL cg : INT := lg.q; END_VAR
RESOURCE R ON PLC VAR_GLOBAL rg : INT := lg.q; END_VAR
TASK T(INTERVAL := T#10ms); PROGRAM I WITH T : Main; END_RESOURCE END_CONFIGURATION
PROGRAM Main VAR x : INT; END_VAR x := pg; END_PROGRAM`;
    const message = (g: string): string =>
      `The initial value of global '${g}' reads 'LG' before its FB_init runs (after the globals of the program are created); assign '${g}' in a program instead`;
    const r = compile(src, { libraries: [L1], features: ["+fb_init"] });
    const structDefault =
      "The default of STRUCT field 'ST.a' must be a constant expression: 'LG' is a global variable, not a constant";
    expect(r.errors.map((e) => e.message)).toEqual([
      structDefault,
      ...["pg", "ps", "pa", "px", "cg", "rg"].map(message),
    ]);
    // Without the feature no FB_init runs: only the STRUCT default is refused
    expect(
      compile(src, { libraries: [L1] }).errors.map((e) => e.message),
    ).toEqual([structDefault]);
  });

  it("refuses only a real read of a library global before its FB_init", () => {
    const lib = fbInitLibrary(
      "LR",
      `VAR_GLOBAL lg : FB_Q5; END_VAR
FUNCTION_BLOCK FB_Q5 VAR_OUTPUT q : INT; END_VAR
METHOD FB_init : BOOL VAR_INPUT bInitRetains : BOOL; bInCopyCode : BOOL; END_VAR q := 500; END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK FB_Base VAR_OUTPUT lg : INT := 1; END_VAR END_FUNCTION_BLOCK
FUNCTION_BLOCK FB_R VAR_OUTPUT m : INT := lg.q; END_VAR END_FUNCTION_BLOCK
FUNCTION_BLOCK FB_RR VAR r : FB_R; END_VAR END_FUNCTION_BLOCK`,
    );
    // The library records what creating its blocks reads
    const reads = Object.fromEntries(
      lib.manifest.functionBlocks.map((fb) => [fb.name, fb.fbInitReads]),
    );
    expect(reads).toEqual({
      FB_Q5: undefined,
      FB_BASE: undefined,
      FB_R: ["LG"],
      FB_RR: ["LG"],
    });
    const errors = (globals: string): string[] =>
      compile(
        `${globals}\nPROGRAM Main VAR x : INT; END_VAR x := 1; END_PROGRAM`,
        { libraries: [lib], features: ["+fb_init"] },
      ).errors.map((e) => e.message);
    const refused = (g: string): string[] => [
      `The initial value of global '${g}' reads 'LG' before its FB_init runs (after the globals of the program are created); assign '${g}' in a program instead`,
    ];
    // Taking the address or binding a reference reads nothing
    expect(
      errors("VAR_GLOBAL pp : POINTER TO FB_Q5 := ADR(lg); END_VAR"),
    ).toEqual([]);
    expect(
      errors("VAR_GLOBAL pr : REFERENCE TO FB_Q5 REF= lg; END_VAR"),
    ).toEqual([]);
    // A member inherited from a library base hides the global
    expect(
      errors(`FUNCTION_BLOCK FX EXTENDS FB_Base VAR m : INT := lg; END_VAR END_FUNCTION_BLOCK
VAR_GLOBAL px : FX; END_VAR`),
    ).toEqual([]);
    // A library block's member initial value, directly and as a member
    expect(errors("VAR_GLOBAL pr : FB_R; END_VAR")).toEqual(refused("pr"));
    expect(
      errors(`FUNCTION_BLOCK FY VAR rr : FB_RR; END_VAR END_FUNCTION_BLOCK
VAR_GLOBAL py : FY; pa : ARRAY[0..1] OF FB_R; END_VAR`),
    ).toEqual([...refused("py"), ...refused("pa")]);
  });

  it("follows no POINTER TO or REFERENCE TO, and follows a library STRUCT's fields", () => {
    const la = fbInitLibrary(
      "LP",
      `VAR_GLOBAL lg : FB_Q6; END_VAR
FUNCTION_BLOCK FB_Q6 VAR_OUTPUT q : INT; END_VAR
METHOD FB_init : BOOL VAR_INPUT bInitRetains : BOOL; bInCopyCode : BOOL; END_VAR q := 500; END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK FB_W VAR_OUTPUT v : INT := lg.q; END_VAR END_FUNCTION_BLOCK
FUNCTION_BLOCK FB_PTR VAR p : POINTER TO FB_W; r : REFERENCE TO FB_W; a : ARRAY[0..1] OF POINTER TO FB_W; END_VAR END_FUNCTION_BLOCK
TYPE ST_A : STRUCT v : INT := 0; END_STRUCT; END_TYPE`,
    );
    // Item 121 refuses a global read in a STRUCT default: a legacy archive
    // already carrying the reads its structs used is what can be loaded
    for (const t of la.manifest.types) {
      if (t.name === "ST_A") t.fbInitReads = ["LG"];
    }
    const lb = fbInitLibrary(
      "LQ",
      "FUNCTION_BLOCK FB_S VAR s : ST_A; END_VAR END_FUNCTION_BLOCK",
      [la],
    );
    expect(
      Object.fromEntries(
        la.manifest.functionBlocks.map((fb) => [fb.name, fb.fbInitReads]),
      ),
    ).toEqual({ FB_Q6: undefined, FB_W: ["LG"], FB_PTR: undefined });
    expect(
      la.manifest.types.find((t) => t.name === "ST_A")?.fbInitReads,
    ).toEqual(["LG"]);
    expect(lb.manifest.functionBlocks[0]?.fbInitReads).toEqual(["LG"]);
    const errors = (src: string): string[] =>
      compile(`${src}\nPROGRAM Main VAR x : INT; END_VAR x := 1; END_PROGRAM`, {
        libraries: [la, lb],
        features: ["+fb_init"],
      }).errors.map((e) => e.message);
    for (const ok of [
      "VAR_GLOBAL g : FB_PTR; END_VAR",
      "VAR_GLOBAL g : POINTER TO FB_W; END_VAR",
      "VAR_GLOBAL g : ARRAY[0..1] OF REFERENCE TO FB_W; END_VAR",
      `FUNCTION_BLOCK PF VAR p : POINTER TO FB_W; r : REFERENCE TO FB_W; END_VAR END_FUNCTION_BLOCK
VAR_GLOBAL g : PF; END_VAR`,
      `FUNCTION_BLOCK PW VAR_OUTPUT v : INT := lg.q; END_VAR END_FUNCTION_BLOCK
VAR_GLOBAL g : POINTER TO PW; END_VAR`,
    ]) {
      expect(errors(ok)).toEqual([]);
    }
    const refused = [
      "The initial value of global 'g' reads 'LG' before its FB_init runs (after the globals of the program are created); assign 'g' in a program instead",
    ];
    expect(errors("VAR_GLOBAL g : ST_A; END_VAR")).toEqual(refused);
    expect(errors("VAR_GLOBAL g : FB_S; END_VAR")).toEqual(refused);
  });

  it("follows a STRUCT's library base and an alias, on both sides", () => {
    const features = ["+fb_init", "+struct_extends"];
    const build = (
      name: string,
      source: string,
      deps: StlibArchive[] = [],
    ): StlibArchive => {
      const r = compileStlib([{ source, fileName: `${name}.st` }], {
        name,
        version: "1.0.0",
        namespace: "strucpp",
        dependencies: deps,
        features,
      });
      expect(r.errors).toEqual([]);
      return JSON.parse(JSON.stringify(r.archive)) as StlibArchive;
    };
    const la = build(
      "LS1",
      `VAR_GLOBAL lg : FB_Q7; END_VAR
FUNCTION_BLOCK FB_Q7 VAR_OUTPUT q : INT; END_VAR
METHOD FB_init : BOOL VAR_INPUT bInitRetains : BOOL; bInCopyCode : BOOL; END_VAR q := 500; END_METHOD
END_FUNCTION_BLOCK
TYPE ST_A : STRUCT v : INT := 0; END_STRUCT; END_TYPE
TYPE LAS : ST_A; END_TYPE
TYPE LPA : POINTER TO ST_A; END_TYPE
FUNCTION_BLOCK FB_LAS VAR p : LAS; END_VAR END_FUNCTION_BLOCK`,
    );
    // Item 121 refuses a global read in a STRUCT default: the legacy reads
    // the archive carries are what the loader follows through bases and aliases
    for (const t of la.manifest.types) {
      if (t.name === "ST_A" || t.name === "LAS") t.fbInitReads = ["LG"];
    }
    const fbLas = la.manifest.functionBlocks.find(
      (fb) => fb.name === "FB_LAS",
    );
    if (fbLas !== undefined) fbLas.fbInitReads = ["LG"];
    const lb = build(
      "LS2",
      "TYPE ST_BE EXTENDS ST_A : STRUCT y : INT; END_STRUCT; END_TYPE",
      [la],
    );
    const typeReads = (a: StlibArchive) =>
      Object.fromEntries(a.manifest.types.map((t) => [t.name, t.fbInitReads]));
    expect(typeReads(la)).toEqual({
      ST_A: ["LG"],
      LAS: ["LG"],
      LPA: undefined,
    });
    expect(la.manifest.functionBlocks[1]?.fbInitReads).toEqual(["LG"]);
    expect(typeReads(lb)).toEqual({ ST_BE: ["LG"] });
    const errors = (src: string): string[] =>
      compile(`${src}\nPROGRAM Main VAR x : INT; END_VAR x := 1; END_PROGRAM`, {
        libraries: [la, lb],
        features,
      }).errors.map((e) => e.message);
    const refused = [
      "The initial value of global 'g' reads 'LG' before its FB_init runs (after the globals of the program are created); assign 'g' in a program instead",
    ];
    for (const src of [
      "TYPE PE EXTENDS ST_A : STRUCT z : INT; END_STRUCT; END_TYPE\nVAR_GLOBAL g : PE; END_VAR",
      "TYPE PS : ST_A; END_TYPE\nVAR_GLOBAL g : PS; END_VAR",
      "VAR_GLOBAL g : LAS; END_VAR",
      "VAR_GLOBAL g : FB_LAS; END_VAR",
      "VAR_GLOBAL g : ST_BE; END_VAR",
    ]) {
      expect(errors(src)).toEqual(refused);
    }
    expect(errors("VAR_GLOBAL g : LPA; END_VAR")).toEqual([]);
    expect(
      errors("TYPE PP : POINTER TO LAS; END_TYPE\nVAR_GLOBAL g : PP; END_VAR"),
    ).toEqual([]);
  });

  it("gives each library name its own global FB_init function", () => {
    expect(libraryGlobalsFbInitName("L1")).toBe("__FB_INIT_GLOBALS_L1");
    expect(libraryGlobalsFbInitName("my-lib")).toBe(
      "__FB_INIT_GLOBALS_my_x2D_lib",
    );
    expect(libraryGlobalsFbInitName("MY_LIB")).toBe(
      "__FB_INIT_GLOBALS_MY_x5F_LIB",
    );
    const fb = (n: string) => `FUNCTION_BLOCK ${n} VAR_OUTPUT q : INT; END_VAR
METHOD FB_init : BOOL VAR_INPUT bInitRetains : BOOL; bInCopyCode : BOOL; END_VAR q := 5; END_METHOD
END_FUNCTION_BLOCK`;
    const a = fbInitLibrary(
      "my-lib",
      `VAR_GLOBAL g1 : FA; END_VAR\n${fb("FA")}`,
    );
    const b = fbInitLibrary(
      "MY_LIB",
      `VAR_GLOBAL g2 : FX; END_VAR\n${fb("FX")}`,
    );
    const r = compile("PROGRAM Main VAR x : INT; END_VAR x := 1; END_PROGRAM", {
      libraries: [a, b],
      features: ["+fb_init"],
    });
    expect(r.errors).toEqual([]);
    for (const name of [
      "__FB_INIT_GLOBALS_my_x2D_lib",
      "__FB_INIT_GLOBALS_MY_x5F_LIB",
    ]) {
      expect(r.headerCode.split(`inline void ${name}()`).length).toBe(2);
      expect(r.headerCode.split(`    ${name}();`).length).toBe(2);
    }
  });

  it("does not refuse a by-value VAR_INPUT of an old archive's block in a FUNCTION", () => {
    const src = `FUNCTION F : INT VAR_INPUT x : FB_P; END_VAR F := x.v; END_FUNCTION
PROGRAM Main VAR k : INT; END_VAR END_PROGRAM`;
    expect(
      errorsOf(src, [
        withoutFbInitRecords(
          fbInitLibrary(
            "LB",
            `FUNCTION_BLOCK FB_P VAR_OUTPUT v : INT; END_VAR
METHOD FB_init : BOOL VAR_INPUT bInitRetains : BOOL; bInCopyCode : BOOL; END_VAR v := 7; END_METHOD
END_FUNCTION_BLOCK`,
          ),
        ),
      ]),
    ).toEqual({
      analysis: [],
      compile: [],
    });
  });

  it("a global read before a library block's FB_init warns, an error under --strict", () => {
    const src = `VAR_GLOBAL gp : FB_P; g2 : INT := gp.v; END_VAR
PROGRAM Main VAR k : INT; END_VAR k := g2; END_PROGRAM`;
    const message =
      "1:35 The initial value of global 'g2' reads 'gp' before its FB_init runs (right after the globals created with it), and what a library block's FB_init changes is not known; assign 'g2' in a program instead";
    const plain = compile(src, { libraries: [L1], features: ["+fb_init"] });
    expect(plain.errors).toEqual([]);
    expect(plain.warnings.map(shown)).toContain(message);
    const strict = analyze(src, {
      libraries: [L1],
      features: ["+fb_init"],
      strict: true,
    });
    expect(strict.errors.map(shown)).toContain(message);
  });

  it("an archive without methods or locals counts as not recording its work", () => {
    const copy = JSON.parse(JSON.stringify(L1)) as StlibArchive;
    for (const fb of copy.manifest.functionBlocks) delete fb.methods;
    const old = withoutFbInitRecords(copy);
    expect(
      errorsOf("PROGRAM Main VAR q : FB_Q; END_VAR END_PROGRAM", [old]).compile,
    ).toEqual([
      `1:18 FB_init of 'Q' cannot run: the library does not record the methods and members of 'FB_Q'; ${rebuild}`,
    ]);
  });

  it("names a library FB_init input as declared", () => {
    const lib = fbInitLibrary(
      "LV",
      `FUNCTION_BLOCK FB_V VAR_OUTPUT q : LREAL; END_VAR
METHOD FB_init : BOOL VAR_INPUT bInitRetains : BOOL; bInCopyCode : BOOL; sValue : LREAL; END_VAR q := sValue; END_METHOD
END_FUNCTION_BLOCK`,
    );
    const { analysis } = errorsOf(
      "PROGRAM Main VAR a : FB_V(sValue := 1, SVALUE := 2); b : FB_V(BINITRETAINS := TRUE); END_VAR END_PROGRAM",
      [lib],
    );
    expect(analysis).toEqual([
      "1:40 Duplicate init argument 'sValue'",
      "1:63 'bInitRetains' is set by the compiler and cannot be an init argument",
    ]);
  });

  it("a library without FB_init work gives the same archive bytes with the feature on or off", () => {
    const src = `VAR_GLOBAL g : FB_A; c : INT; END_VAR
FUNCTION_BLOCK FB_A VAR_OUTPUT x : INT; END_VAR VAR t : FB_B; END_VAR x := 1; END_FUNCTION_BLOCK
FUNCTION_BLOCK FB_B EXTENDS FB_C VAR_INPUT i : INT; END_VAR END_FUNCTION_BLOCK
FUNCTION_BLOCK FB_C METHOD M : INT M := 1; END_METHOD END_FUNCTION_BLOCK
TYPE AR : ARRAY[0..1] OF FB_A; END_TYPE`;
    const bytes = (features: string[]): string =>
      JSON.stringify(
        compileStlib([{ source: src, fileName: "x.st" }], {
          name: "X",
          version: "1.0.0",
          namespace: "strucpp",
          features,
        }).archive,
      );
    const on = bytes(["+fb_init"]);
    expect(on).toBe(bytes([]));
    expect(on).not.toContain("fbInit");
  });
});
