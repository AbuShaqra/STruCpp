/**
 * S20 item 91: a declaration in a library the user loads replaces the bundled
 * library's declaration of the same name, with a warning naming both. The
 * bundled declaration is neither type-checked against nor emitted; a bundled
 * chunk that depended on it binds to the user's when that one is
 * interface-compatible, and is refused when the program needs it otherwise.
 */
import { describe, it, expect } from "vitest";
import * as fs from "fs";
import * as path from "path";
import { compile } from "../../src/index.js";
import { compileStlib } from "../../src/library/library-compiler.js";
import { withLibraryOverrides } from "../../src/library/override-library.js";
import { withYieldedFunctions } from "../../src/library/yield-library.js";
import type { StlibArchive } from "../../src/library/library-manifest.js";
import { discoverStlibs } from "../../src/node/library-loader.js";

const LIBS_DIR = path.resolve(__dirname, "../../libs");
const libsAvailable =
  fs.existsSync(path.join(LIBS_DIR, "plcopen-softmotion.stlib")) &&
  fs.existsSync(path.join(LIBS_DIR, "iec-standard-fb.stlib"));

describe.skipIf(!libsAvailable)("user library overriding a bundled one", () => {
  const bundled = libsAvailable ? discoverStlibs(LIBS_DIR) : [];
  /** The overrides as the pipeline applies them: after the yielded FUNCTIONs. */
  const overridden = (archives: StlibArchive[]) =>
    withLibraryOverrides(withYieldedFunctions(archives));
  const userLib = (name: string, source: string, noSource = false) => {
    const r = compileStlib([{ source, fileName: `${name}.st` }], {
      name,
      version: "1.0.0",
      namespace: name,
      dependencies: bundled,
      noSource,
    });
    expect(r.errors).toEqual([]);
    return r.archive;
  };
  const build = (
    src: string,
    libs: StlibArchive[],
    isTestBuild = false,
  ): ReturnType<typeof compile> =>
    compile(src, { libraries: [...bundled, ...libs], isTestBuild });
  const byName = <T extends { name: string }>(list: T[]): T[] =>
    [...list].sort((x, y) => x.name.localeCompare(y.name));
  const warnings = (r: ReturnType<typeof compile>) =>
    r.warnings.map((w) => w.message).filter((m) => m.includes("replaces"));

  const MOCKS = `FUNCTION_BLOCK MC_Power
VAR_IN_OUT Axis : AXIS_REF_SM3; END_VAR
VAR_INPUT Enable : BOOL; END_VAR
VAR_OUTPUT Status : BOOL; Calls : INT; END_VAR
Status := Enable;
Calls := Calls + 1;
END_FUNCTION_BLOCK

TYPE SMC_ERROR : (SMC_NO_ERROR := 0, SMC_MOCK_ERROR := 1); END_TYPE
`;
  const TRIG_OK = `FUNCTION_BLOCK R_TRIG
VAR_INPUT CLK : BOOL; END_VAR
VAR_OUTPUT Q : BOOL; Edges : INT; END_VAR
VAR prev : BOOL; END_VAR
Q := CLK AND NOT prev;
prev := CLK;
IF Q THEN Edges := Edges + 1; END_IF
END_FUNCTION_BLOCK
`;
  const TRIG_BAD = `FUNCTION_BLOCK R_TRIG
VAR_INPUT CLK : BOOL; END_VAR
VAR_OUTPUT Pulse : BOOL; END_VAR
Pulse := CLK;
END_FUNCTION_BLOCK
`;

  it("drops the bundled declaration and chunk, keeping the user's", () => {
    const mocks = userLib("motion_mocks", MOCKS);
    const { archives, overrides, blocked } = overridden([...bundled, mocks]);
    expect(byName(overrides)).toEqual([
      {
        name: "MC_Power",
        library: "motion_mocks",
        bundled: "plcopen-softmotion",
      },
      {
        name: "SMC_ERROR",
        library: "motion_mocks",
        bundled: "plcopen-softmotion",
      },
    ]);
    const sm = archives.find((a) => a.manifest.name === "plcopen-softmotion")!;
    expect(sm.manifest.functionBlocks.some((f) => f.name === "MC_POWER")).toBe(
      false,
    );
    expect(sm.manifest.types.some((t) => t.name === "SMC_ERROR")).toBe(false);
    expect(sm.chunks.some((c) => c.name === "MC_POWER")).toBe(false);
    expect(sm.chunks.some((c) => c.name === "SMC_ERROR")).toBe(false);
    // The bundled blocks using SMC_ERROR need values the user's lacks: they
    // keep depending on the dropped chunk, recorded as blocked.
    const moveAbs = sm.chunks.find((c) => c.name === "MC_MOVEABSOLUTE")!;
    expect(moveAbs.deps).toContainEqual({
      library: "plcopen-softmotion",
      name: "SMC_ERROR",
    });
    expect([...blocked.keys()]).toEqual(["plcopen-softmotion:SMC_ERROR"]);
    expect(blocked.get("plcopen-softmotion:SMC_ERROR")?.reason).toBe(
      "value 'SMC_DI_GENERAL_COMMUNICATION_ERROR' is missing",
    );
    expect(archives.find((a) => a.manifest.name === "motion_mocks")).toBe(
      mocks,
    );
  });

  it("leaves the archives as they are with no name in common", () => {
    const other = userLib(
      "other",
      "FUNCTION_BLOCK FB_Own\nEND_FUNCTION_BLOCK\n",
    );
    const input = withYieldedFunctions([...bundled, other]);
    const r = withLibraryOverrides(input);
    expect(r.overrides).toEqual([]);
    r.archives.forEach((a, i) => expect(a).toBe(input[i]));
  });

  it("type-checks against and emits only the user's block, with a warning", () => {
    const r = build(
      `PROGRAM Main
VAR ax : AXIS_REF_SM3; p : MC_Power; n : INT; e : SMC_ERROR; END_VAR
p(Axis := ax, Enable := TRUE);
n := p.Calls;
e := SMC_MOCK_ERROR;
END_PROGRAM`,
      [userLib("motion_mocks", MOCKS)],
    );
    expect(r.errors).toEqual([]);
    expect(warnings(r).sort()).toEqual([
      "'MC_Power' from library 'motion_mocks' replaces the one in the bundled library 'plcopen-softmotion'",
      "'SMC_ERROR' from library 'motion_mocks' replaces the one in the bundled library 'plcopen-softmotion'",
    ]);
    expect(r.headerCode.match(/class MC_POWER\s*[{:]/g)).toHaveLength(1);
    expect(r.headerCode).toMatch(/IEC_INT CALLS;/);
    expect(r.headerCode).not.toMatch(/OPENSML_POWER _PWR;/);
  });

  it("refuses a member only the bundled block has", () => {
    const r = build(
      `PROGRAM Main
VAR ax : AXIS_REF_SM3; p : MC_Power; END_VAR
p(Axis := ax, Enable := TRUE, bRegulatorOn := TRUE);
END_PROGRAM`,
      [userLib("motion_mocks", MOCKS)],
    );
    expect(r.errors.map((e) => e.message).join("\n")).toMatch(/BREGULATORON/i);
  });

  it("refuses a used bundled block needing a TYPE replaced incompatibly", () => {
    const r = build(
      `PROGRAM Main
VAR ax : AXIS_REF_SM3; mv : MC_MoveAbsolute; END_VAR
mv(Axis := ax, Execute := FALSE);
END_PROGRAM`,
      [userLib("motion_mocks", MOCKS)],
    );
    expect(r.errors.map((e) => e.message)).toEqual([
      "'MC_MoveAbsolute' of the bundled library 'plcopen-softmotion', which this program uses, " +
        "needs 'SMC_ERROR' of the bundled library 'plcopen-softmotion', which library 'motion_mocks' " +
        "replaces with a declaration it cannot use: value 'SMC_DI_GENERAL_COMMUNICATION_ERROR' is missing. " +
        "Declare it in 'motion_mocks' as the bundled library does, or rename it.",
    ]);
  });

  it("emits each block once in a test build", () => {
    const r = build(
      "PROGRAM Main\nVAR ax : AXIS_REF_SM3; p : MC_Power; END_VAR\nEND_PROGRAM",
      [userLib("motion_mocks", MOCKS)],
      true,
    );
    expect(r.errors).toEqual([]);
    expect(r.headerCode.match(/class MC_POWER\s*[{:]/g)).toHaveLength(1);
    expect(r.headerCode.match(/class R_TRIG\s*[{:]/g)).toHaveLength(1);
  });

  it("names a library without sources as its manifest records, else upper-cased", () => {
    const names = (lib: StlibArchive): string[] =>
      overridden([...bundled, lib])
        .overrides.map((o) => o.name)
        .sort();
    const closed = userLib("motion_mocks", MOCKS, true);
    expect(names(closed)).toEqual(["MC_Power", "SMC_ERROR"]);
    // An archive from before the spellings were recorded
    const { spellings: _spellings, ...older } = closed.manifest;
    expect(names({ ...closed, manifest: older })).toEqual([
      "MC_POWER",
      "SMC_ERROR",
    ]);
  });

  it("binds a bundled block to a compatible replacement of its dependency", () => {
    const trig = userLib("trig_mocks", TRIG_OK);
    const r = build(
      `PROGRAM Main
VAR c : CTU; r : R_TRIG; END_VAR
c(CU := TRUE, PV := 3);
r(CLK := TRUE);
END_PROGRAM`,
      [trig],
    );
    expect(r.errors).toEqual([]);
    expect(warnings(r)).toEqual([
      "'R_TRIG' from library 'trig_mocks' replaces the one in the bundled library 'iec-standard-fb'",
    ]);
    expect(r.headerCode.match(/class R_TRIG\s*[{:]/g)).toHaveLength(1);
    expect(r.headerCode).toMatch(/IEC_INT EDGES;/);
    expect(r.headerCode).toMatch(/class CTU\s*[{:]/);
    const ctu = overridden([...bundled, trig])
      .archives.find((a) => a.manifest.name === "iec-standard-fb")!
      .chunks.find((c) => c.name === "CTU")!;
    expect(ctu.deps).toEqual([{ library: "trig_mocks", name: "R_TRIG" }]);
    // R_TRIG is emitted ahead of CTU, which holds one
    expect(r.headerCode.indexOf("class R_TRIG {")).toBeLessThan(
      r.headerCode.indexOf("class CTU {"),
    );
  });

  it("refuses a used bundled block whose dependency is replaced incompatibly", () => {
    const r = build(
      "PROGRAM Main\nVAR c : CTU; END_VAR\nc(CU := TRUE, PV := 3);\nEND_PROGRAM",
      [userLib("trig_bad", TRIG_BAD)],
    );
    expect(r.errors.map((e) => e.message)).toEqual([
      "'CTU' of the bundled library 'iec-standard-fb', which this program uses, " +
        "needs 'R_TRIG' of the bundled library 'iec-standard-fb', which library 'trig_bad' " +
        "replaces with a declaration it cannot use: output 'Q' is missing. " +
        "Declare it in 'trig_bad' as the bundled library does, or rename it.",
    ]);
  });

  it("accepts an incompatible replacement no used block depends on, in every build", () => {
    const bad = userLib("trig_bad", TRIG_BAD);
    const src = `PROGRAM Main
VAR r : R_TRIG; t : TON; END_VAR
r(CLK := TRUE);
t(IN := r.Pulse, PT := T#1S);
END_PROGRAM`;
    const plain = build(src, [bad]);
    expect(plain.errors).toEqual([]);
    expect(plain.headerCode).not.toMatch(/class CTU\s*[{:]/);
    const test = build(src, [bad], true);
    expect(test.errors).toEqual([]);
    // The test build leaves out every bundled chunk needing the bundled R_TRIG
    expect(test.headerCode).not.toMatch(/class CTU\s*[{:]/);
    expect(test.headerCode).toMatch(/class TON\s*[{:]/);
    expect(test.headerCode.match(/class R_TRIG\s*[{:]/g)).toHaveLength(1);
  });

  it("names the differing member: type, direction, kind", () => {
    const cases: Array<[string, string]> = [
      [
        "FUNCTION_BLOCK R_TRIG\nVAR_INPUT CLK : INT; END_VAR\nVAR_OUTPUT Q : BOOL; END_VAR\nEND_FUNCTION_BLOCK\n",
        "input 'CLK' is INT, not BOOL",
      ],
      [
        "FUNCTION_BLOCK R_TRIG\nVAR_INPUT Q : BOOL; END_VAR\nVAR_OUTPUT CLK : BOOL; END_VAR\nEND_FUNCTION_BLOCK\n",
        "input 'CLK' is missing",
      ],
      [
        "FUNCTION R_TRIG : BOOL\nVAR_INPUT CLK : BOOL; END_VAR\nR_TRIG := CLK;\nEND_FUNCTION\n",
        "it is a FUNCTION, not a FUNCTION_BLOCK",
      ],
    ];
    for (const [source, reason] of cases) {
      const r = build(
        "PROGRAM Main\nVAR c : CTU; END_VAR\nc(CU := TRUE, PV := 3);\nEND_PROGRAM",
        [userLib("trig_x", source)],
      );
      expect(r.errors.map((e) => e.message).join("\n")).toContain(reason);
    }
  });

  it("keeps the first of two user libraries declaring one name", () => {
    const a = userLib("trig_a", TRIG_OK);
    const b = userLib("trig_b", TRIG_OK.replace(/Edges/g, "Count"));
    const r = overridden([...bundled, a, b]);
    expect(r.overrides.map((o) => o.library)).toEqual(["trig_a"]);
  });
});
