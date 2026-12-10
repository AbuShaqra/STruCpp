/**
 * Sources of the library global order tests (S20 item 99): a library whose
 * FB body reads a global of a block declared later, and program globals and
 * STRUCTs reading a library global of a block type or naming a library block.
 */
import { compileStlib } from "../../src/library/library-compiler.js";
import { loadStlibArchive } from "../../src/library/library-loader.js";
import type { StlibArchive } from "../../src/library/library-manifest.js";

/**
 * FB_O's body reads `lh`, a global of FB_Q, which is declared after both,
 * and `lf`, whose initial value calls F_INIT, a FUNCTION declared last.
 */
export const LIB_ORDER_LO = `VAR_GLOBAL lg : FB_O; END_VAR
FUNCTION_BLOCK FB_O
VAR_OUTPUT q : INT; END_VAR
q := lh.q + lf - 5;
END_FUNCTION_BLOCK
VAR_GLOBAL lh : FB_Q; END_VAR
FUNCTION_BLOCK FB_Q
VAR_OUTPUT q : INT := 6; END_VAR
END_FUNCTION_BLOCK
VAR_GLOBAL li : INT := 4; lf : INT := F_INIT(3); END_VAR
FUNCTION F_INIT : INT
VAR_INPUT a : INT; END_VAR
F_INIT := a * 2;
END_FUNCTION
`;

/**
 * Program globals created from `lh`: an INT, one built from it, a POINTER TO
 * FB_Q, an ARRAY of them, and a plain library INT read as before.
 */
export const ORDER_PROGRAM = `VAR_GLOBAL
  g1 : INT := lh.q;
  g2 : INT := g1 + 10;
  gp : POINTER TO FB_Q := ADR(lh);
  ga : ARRAY[0..1] OF INT := [lh.q, 2];
  gi : INT := li;
END_VAR
PROGRAM MAIN
VAR_OUTPUT r1, r2, r3, r4, r5, r6, r7 : INT; END_VAR
lg();
r1 := lg.q; r2 := g1; r3 := g2; r4 := gp^.q; r5 := ga[0]; r6 := ga[1]; r7 := gi;
END_PROGRAM
`;

/** What MAIN prints, built either way. */
export const ORDER_RESULT = "7 6 16 6 6 2 4";

/** The library, compiled with `features`. */
export function orderLibrary(features: string[] = []): StlibArchive {
  const r = compileStlib([{ source: LIB_ORDER_LO, fileName: "LO.st" }], {
    name: "LO",
    version: "1.0.0",
    namespace: "strucpp",
    dependencies: [],
    features,
  });
  if (r.errors.length > 0) {
    throw new Error(r.errors.map((e) => e.message).join("\n"));
  }
  return loadStlibArchive(JSON.parse(JSON.stringify(r.archive)));
}
