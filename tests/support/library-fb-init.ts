/**
 * Sources of the library FB_init tests (S20 item 97): two libraries whose
 * FUNCTION_BLOCKs have FB_init work (L2 depends on L1) and a program using
 * them, so a test can build the blocks as libraries or all in the program
 * and compare. Each FB_init appends a value to the global `trace`.
 */
import { compileStlib } from "../../src/library/library-compiler.js";
import { loadStlibArchive } from "../../src/library/library-loader.js";
import type { StlibArchive } from "../../src/library/library-manifest.js";

/** FB_P: FB_init without inputs (7); FB_Q: FB_init storing `s * 100`; FB_Y holds FB_Qs; FB_B0..FB_B2 a chain; FB_H passes its FB_init input to a member; global instances: `lg`, `k1` whose init argument names the later `k2` (77), and `reg`, which no program names (`cnt` 10); an ARRAY TYPE of FB_P. */
export const LIB_FB_INIT_L1 = `VAR_GLOBAL trace : ARRAY[0..63] OF INT; n : INT; lg : FB_Q(s := 9);
k1 : FB_K(p := ADR(k2)); k2 : FB_K(p := 0); cnt : INT; reg : FB_C; END_VAR
TYPE ArrP : ARRAY[0..1] OF FB_P; END_TYPE
FUNCTION_BLOCK FB_K
VAR_OUTPUT v : INT := 3; END_VAR
METHOD FB_init : BOOL
VAR_INPUT bInitRetains : BOOL; bInCopyCode : BOOL; p : POINTER TO FB_K; END_VAR
IF p <> 0 THEN p^.v := 77; END_IF
END_METHOD
END_FUNCTION_BLOCK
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
v := 7; trace[n] := v; n := n + 1;
END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK FB_Q
VAR_OUTPUT q : INT; END_VAR
METHOD FB_init : BOOL
VAR_INPUT bInitRetains : BOOL; bInCopyCode : BOOL; s : INT; END_VAR
q := s * 100; trace[n] := q; n := n + 1;
END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK FB_Y
VAR_OUTPUT q : INT; END_VAR
VAR inst : FB_Q(s := 3); arr : ARRAY[1..2] OF FB_Q(s := 4); END_VAR
q := inst.q;
END_FUNCTION_BLOCK
FUNCTION_BLOCK FB_B0
METHOD FB_init : BOOL
VAR_INPUT bInitRetains : BOOL; bInCopyCode : BOOL; a : INT; END_VAR
trace[n] := 100 + a; n := n + 1;
END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK FB_B1 EXTENDS FB_B0
VAR m : FB_Q(s := 5); END_VAR
END_FUNCTION_BLOCK
FUNCTION_BLOCK FB_B2 EXTENDS FB_B1
METHOD FB_init : BOOL
VAR_INPUT bInitRetains : BOOL; bInCopyCode : BOOL; a : INT; b : INT; END_VAR
trace[n] := 200 + a + b; n := n + 1;
END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK FB_H
VAR m : FB_Q(s := t); END_VAR
METHOD FB_init : BOOL
VAR_INPUT t : INT; END_VAR
trace[n] := 900 + t; n := n + 1;
END_METHOD
END_FUNCTION_BLOCK
`;

/** Depends on L1: the global `l2g` doubles L1's `cnt` (20, after L1's globals); FB_Z holds an FB_Q; FB_E extends FB_B0 with an FB_init of its own and holds an FB_P. */
export const LIB_FB_INIT_L2 = `VAR_GLOBAL l2g : FB_D; END_VAR
FUNCTION_BLOCK FB_D
METHOD FB_init : BOOL
VAR_INPUT bInitRetains : BOOL; bInCopyCode : BOOL; END_VAR
cnt := cnt * 2;
END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK FB_Z
VAR_OUTPUT q : INT; END_VAR
VAR inner : FB_Q(s := 6); END_VAR
q := inner.q;
END_FUNCTION_BLOCK
FUNCTION_BLOCK FB_E EXTENDS FB_B0
VAR k : FB_P; END_VAR
METHOD FB_init : BOOL
VAR_INPUT c : INT; END_VAR
trace[n] := 300 + c; n := n + 1;
END_METHOD
END_FUNCTION_BLOCK
`;

/** Global instances and an array, program FBs extending library FBs and holding them (FB_U2's member reads its base's FB_init input), and the program's instances. */
export const LIB_FB_INIT_PROGRAM = `VAR_GLOBAL gq : FB_Q(s := 1); ga : ARRAY[0..1] OF FB_Q(s := 2); END_VAR
FUNCTION_BLOCK FB_U EXTENDS FB_B1
VAR mq : FB_Q(s := 8); END_VAR
METHOD FB_init : BOOL
VAR_INPUT a : INT; END_VAR
trace[n] := 400 + a; n := n + 1;
END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK FB_U2 EXTENDS FB_B0
VAR mq : FB_Q(s := a); END_VAR
END_FUNCTION_BLOCK
PROGRAM Main
VAR
  p : FB_P; y : FB_Y; q : FB_Q(s := 3); b2 : FB_B2(a := 1, b := 2);
  h : FB_H(t := 4); z : FB_Z; e : FB_E(a := 6, c := 1); u : FB_U(a := 7);
  arr : ARRAY[0..1] OF FB_P; u2 : FB_U2(a := 9); pa : ArrP; lgq : INT;
END_VAR
y();
z();
lgq := lg.q;
END_PROGRAM
`;

/** `source` compiled as library `name` with the feature fb_init, loaded as a consumer loads it. */
export function fbInitLibrary(
  name: string,
  source: string,
  dependencies: StlibArchive[] = [],
): StlibArchive {
  return optionLibrary(name, source, ["+fb_init"], dependencies);
}

/** As {@link fbInitLibrary}, with `features`. */
export function optionLibrary(
  name: string,
  source: string,
  features: string[],
  dependencies: StlibArchive[] = [],
): StlibArchive {
  const r = compileStlib([{ source, fileName: `${name}.st` }], {
    name,
    version: "1.0.0",
    namespace: "strucpp",
    dependencies,
    features,
  });
  if (r.errors.length > 0) {
    throw new Error(r.errors.map((e) => e.message).join("\n"));
  }
  return loadStlibArchive(JSON.parse(JSON.stringify(r.archive)));
}

/** `archive` as an archive from before `fbInit`/`fbInitMembers` reads: without them (its blocks' and globals') and without its global FB_init function. */
export function withoutFbInitRecords(archive: StlibArchive): StlibArchive {
  const copy = JSON.parse(JSON.stringify(archive)) as StlibArchive;
  for (const fb of copy.manifest.functionBlocks) {
    delete fb.fbInit;
    delete fb.fbInitMembers;
  }
  for (const g of copy.manifest.globals ?? []) delete g.fbInit;
  // Nor the function running its globals' FB_init
  if (copy.chunks !== undefined) {
    copy.chunks = copy.chunks.filter(
      (c) => !c.name.startsWith("__FB_INIT_GLOBALS_"),
    );
  }
  return loadStlibArchive(copy);
}
