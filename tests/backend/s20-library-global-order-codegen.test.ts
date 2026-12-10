/**
 * S20 item 99: a library global is emitted after its block's class even when
 * an earlier block's body reads it, and a program global reading a library
 * global of a block type, or naming a library block, follows the library.
 */
import { describe, it, expect } from "vitest";
import { compile } from "../../src/index.js";
import { orderLibrary } from "../support/library-global-order.js";

const header = (source: string): string => {
  const r = compile(source, {
    fileName: "main.st",
    libraries: [orderLibrary()],
  });
  expect(r.errors).toEqual([]);
  return r.headerCode;
};

const at = (code: string, text: string): number => {
  const i = code.indexOf(text);
  expect(i, text).toBeGreaterThanOrEqual(0);
  return i;
};

describe("S20 item 99: library global emission order", () => {
  it("a global read by an earlier block's body follows its class", () => {
    const h = header(
      `PROGRAM MAIN VAR r : INT; END_VAR lg(); r := lg.q; END_PROGRAM`,
    );
    expect(at(h, "inline FB_Q LH{}")).toBeGreaterThan(at(h, "class FB_Q {"));
    expect(at(h, "inline FB_O LG{}")).toBeGreaterThan(at(h, "class FB_O {"));
  });

  it("program globals reading or naming the library's late chunks follow them", () => {
    const h = header(`VAR_GLOBAL g1 : INT := lh.q; g2 : INT := g1 + 1;
gp : POINTER TO FB_Q; gi : INT := li; END_VAR
PROGRAM MAIN VAR r : INT; END_VAR r := g2 + gi + gp^.q; END_PROGRAM`);
    const lh = at(h, "inline FB_Q LH{}");
    expect(at(h, "inline IEC_INT G1")).toBeGreaterThan(lh);
    expect(at(h, "inline IEC_INT G2")).toBeGreaterThan(lh);
    expect(at(h, "IEC_Ptr<FB_Q> GP")).toBeGreaterThan(at(h, "class FB_Q;"));
    // A plain library INT is emitted early, so a global reading it stays before
    expect(at(h, "inline IEC_INT GI")).toBeLessThan(lh);
  });
});
