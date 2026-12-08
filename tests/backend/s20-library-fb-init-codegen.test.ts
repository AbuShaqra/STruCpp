/**
 * S20 item 97: the start-up code of library FUNCTION_BLOCK instances, as a
 * program FB's would be: its chain's FB_init with the flags and init
 * arguments, `__fb_init_members` of the class that defines it, per element
 * for an array, for a global, and from a program FB extending a library
 * block.
 */
import { describe, it, expect } from "vitest";
import { compile } from "../../src/index.js";
import type { StlibArchive } from "../../src/library/library-manifest.js";
import {
  LIB_FB_INIT_L1,
  LIB_FB_INIT_L2,
  fbInitLibrary,
} from "../support/library-fb-init.js";

const L1 = fbInitLibrary("L1", LIB_FB_INIT_L1);
const L2 = fbInitLibrary("L2", LIB_FB_INIT_L2, [L1]);

function cppOf(source: string, libraries: StlibArchive[], fbInit = true) {
  const r = compile(source, {
    fileName: "main.st",
    libraries,
    ...(fbInit ? { features: ["+fb_init"] } : {}),
  });
  expect(r.errors).toEqual([]);
  return { cpp: r.cppCode, header: r.headerCode };
}

describe("library FB_init in the program's start-up code", () => {
  it("runs each instance's chain and members", () => {
    const { cpp } = cppOf(
      `PROGRAM Main
VAR p : FB_P; q : FB_Q(s := 3); y : FB_Y; b : FB_B2(a := 1, b := 2);
  h : FB_H(t := 4); e : FB_E(a := 6, c := 1); arr : ARRAY[0..1] OF FB_P; END_VAR
END_PROGRAM`,
      [L1, L2],
    );
    for (const line of [
      "P.FB_P::FB_INIT(false, false);",
      "Q.FB_Q::FB_INIT(false, false, 3);",
      "Y.__fb_init_members();",
      "B.__fb_init_members(1);",
      "B.FB_B0::FB_INIT(false, false, 1);",
      "B.FB_B2::FB_INIT(false, false, 1, 2);",
      "H.__fb_init_members(4);",
      "H.FB_H::FB_INIT(false, false, 4);",
      "E.__fb_init_members(6, 1);",
      "E.FB_B0::FB_INIT(false, false, 6);",
      "E.FB_E::FB_INIT(false, false, 1);",
      "::strucpp::for_each_element(ARR, [&](FB_P& __e) {",
      "__e.FB_P::FB_INIT(false, false);",
    ]) {
      expect(cpp).toContain(line);
    }
    // Members before the block's own FB_init, bases first
    const order = ["B.__fb_init_members(1);", "B.FB_B0::", "B.FB_B2::"].map(
      (l) => cpp.indexOf(l),
    );
    expect([...order].sort((a, b) => a - b)).toEqual(order);
  });

  it("a program FB extending a library block calls the base's __fb_init_members and FB_init", () => {
    const { cpp, header } = cppOf(
      `FUNCTION_BLOCK FB_U EXTENDS FB_B1
VAR mq : FB_Q(s := 8); END_VAR
END_FUNCTION_BLOCK
PROGRAM Main VAR u : FB_U(a := 7); END_VAR END_PROGRAM`,
      [L1],
    );
    expect(header).toContain("void __fb_init_members(IEC_INT A);");
    expect(cpp).toContain("void FB_U::__fb_init_members(IEC_INT A) {");
    expect(cpp).toContain("    FB_B1::__fb_init_members(A);");
    expect(cpp).toContain("MQ.FB_Q::FB_INIT(false, false, 8);");
    expect(cpp).toContain("U.__fb_init_members(7);");
    expect(cpp).toContain("U.FB_B0::FB_INIT(false, false, 7);");
  });

  it("runs a global instance's FB_init after its segment", () => {
    const { header } = cppOf(
      `VAR_GLOBAL gq : FB_Q(s := 1); gy : FB_Y; END_VAR
PROGRAM Main VAR x : INT; END_VAR x := gq.q; END_PROGRAM`,
      [L1],
    );
    expect(header).toContain("GQ.FB_Q::FB_INIT(false, false, 1);");
    expect(header).toContain("GY.__fb_init_members();");
  });

  it("emits nothing for library blocks without work, or with the feature off", () => {
    const plain = fbInitLibrary(
      "LP",
      "FUNCTION_BLOCK FB_A VAR_OUTPUT x : INT; END_VAR x := 1; END_FUNCTION_BLOCK",
    );
    const { cpp } = cppOf("PROGRAM Main VAR a : FB_A; END_VAR END_PROGRAM", [
      plain,
    ]);
    expect(cpp).not.toContain("FB_INIT");
    expect(cpp).not.toContain("__fb_init_members");
    const off = cppOf(
      "PROGRAM Main VAR q : FB_Q; y : FB_Y; END_VAR END_PROGRAM",
      [L1],
      false,
    );
    expect(off.cpp).not.toContain("Q.FB_Q::FB_INIT");
    expect(off.cpp).not.toContain("Y.__fb_init_members");
  });

  it("builds with an in-memory archive that lists no dependencies", () => {
    const bare = JSON.parse(JSON.stringify(L1)) as Record<string, unknown>;
    delete bare.dependencies;
    const { cpp } = cppOf("PROGRAM Main VAR p : FB_P; END_VAR END_PROGRAM", [
      bare as unknown as StlibArchive,
    ]);
    expect(cpp).toContain("P.FB_P::FB_INIT(false, false);");
  });
});
