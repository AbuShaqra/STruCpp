/**
 * Library group codegen for globals that reference earlier FB instances:
 * per-library `__FB_INIT_GLOBALS_<lib>` functions run earlier FB_init work
 * first, assign deferred value initializers after it, and record the global
 * and cross-library chunk dependencies.
 */
import { describe, it, expect } from "vitest";
import { compileLibraries, compileStlib } from "../../src/index.js";
import type { StlibArchive } from "../../src/library/library-manifest.js";

const features = {
  features: ["+fb_init", "+reference_to", "+library_namespaces"],
};

describe("library group global initialization order", () => {
  it("orders global FB_init and deferred initializers per library", () => {
    const result = compileLibraries(
      {
        libraries: [
          { name: "LibA", files: ["a.st"] },
          { name: "LibB", files: ["b.st"] },
        ],
      },
      [
        {
          library: "LibA",
          fileName: "a.st",
          source: `FUNCTION ReadReady : BOOL
VAR_EXTERNAL readyA : BOOL; END_VAR
ReadReady := readyA;
END_FUNCTION
FUNCTION Pass : BOOL
VAR_INPUT v : BOOL; END_VAR
Pass := v;
END_FUNCTION
FUNCTION_BLOCK FB_DeviceA
VAR_INPUT seed : INT := 1; END_VAR
VAR_OUTPUT ready : BOOL; END_VAR
METHOD FB_init : BOOL
VAR_INPUT bInitRetains : BOOL; bInCopyCode : BOOL; seed : INT; END_VAR
ready := TRUE;
END_METHOD
END_FUNCTION_BLOCK
VAR_GLOBAL
  devA : FB_DeviceA(seed := 3);
  readyA : BOOL := devA.ready;
  fromReady : BOOL := readyA;
  fromCall : BOOL := ReadReady();
  fromArg : BOOL := Pass(readyA);
END_VAR
`,
        },
        {
          library: "LibB",
          fileName: "b.st",
          source: `FUNCTION_BLOCK FB_DeviceB
VAR_OUTPUT ok : BOOL; END_VAR
METHOD FB_init : BOOL
VAR_INPUT bInitRetains : BOOL; bInCopyCode : BOOL; peer : REFERENCE TO LibA.FB_DeviceA; v : BOOL; END_VAR
ok := __ISVALIDREF(peer) AND peer.ready AND v;
END_METHOD
END_FUNCTION_BLOCK
VAR_GLOBAL
  devB : FB_DeviceB(peer := LibA.devA, v := LibA.readyA);
  fromCross : BOOL := LibA.readyA;
END_VAR
`,
        },
      ],
      features,
    );
    expect(result.errors).toEqual([]);
    expect(result.success).toBe(true);
    const [a, b] = result.archives as [StlibArchive, StlibArchive];
    const initA = a.chunks?.find((c) => c.name === "__FB_INIT_GLOBALS_LibA");
    const initB = b.chunks?.find((c) => c.name === "__FB_INIT_GLOBALS_LibB");
    expect(initA?.header).toContain(
      "DEVA.FB_DEVICEA::FB_INIT(false, false, 3);\n    READYA = DEVA.READY;\n    FROMREADY = READYA;\n    FROMCALL = READREADY();\n    FROMARG = PASS(READYA);",
    );
    expect(initB?.header).toContain(
      "DEVB.FB_DEVICEB::FB_INIT(false, false, ref_bind(DEVA), READYA);",
    );
    expect(initB?.header).toContain("FROMCROSS = READYA;");
    expect(initA?.deps).toEqual(
      expect.arrayContaining([
        { library: "LibA", name: "DEVA" },
        { library: "LibA", name: "READYA" },
        { library: "LibA", name: "FROMREADY" },
        { library: "LibA", name: "FROMCALL" },
        { library: "LibA", name: "FROMARG" },
      ]),
    );
    expect(initB?.deps).toEqual(
      expect.arrayContaining([
        { library: "LibA", name: "DEVA" },
        { library: "LibA", name: "READYA" },
        { library: "LibB", name: "FROMCROSS" },
      ]),
    );
    expect(b.dependencies).toEqual([{ name: "LibA", version: "1.0.0" }]);
    expect(a.manifest.globals).toEqual([
      { name: "DEVA", type: "FB_DEVICEA", list: "a", fbInit: true },
      { name: "READYA", type: "BOOL", list: "a", fbInit: true },
      { name: "FROMREADY", type: "BOOL", list: "a", fbInit: true },
      { name: "FROMCALL", type: "BOOL", list: "a", fbInit: true },
      { name: "FROMARG", type: "BOOL", list: "a", fbInit: true },
    ]);
    expect(b.manifest.globals).toEqual([
      { name: "DEVB", type: "FB_DEVICEB", list: "b", fbInit: true },
      { name: "FROMCROSS", type: "BOOL", list: "b", fbInit: true },
    ]);
    for (const name of ["READYA", "FROMREADY", "FROMCALL", "FROMARG"]) {
      const chunk = a.chunks?.find((c) => c.name === name);
      expect(chunk?.header).toContain(`inline IEC_BOOL ${name}{};`);
    }
    const crossChunk = b.chunks?.find((c) => c.name === "FROMCROSS");
    expect(crossChunk?.header).toContain("inline IEC_BOOL FROMCROSS{};");
  });

  it("refuses a library CONSTANT initializer reading an earlier FB instance", () => {
    const source = `FUNCTION_BLOCK FB_DeviceC
VAR_OUTPUT ready : BOOL; END_VAR
METHOD FB_init : BOOL
VAR_INPUT bInitRetains : BOOL; bInCopyCode : BOOL; END_VAR
ready := TRUE;
END_METHOD
END_FUNCTION_BLOCK
VAR_GLOBAL
  devC : FB_DeviceC;
  readyC : BOOL := devC.ready;
END_VAR
VAR_GLOBAL CONSTANT c : BOOL := readyC; END_VAR
VAR_GLOBAL CONSTANT directC : BOOL := devC.ready; END_VAR
`;
    const message = (name: string): string =>
      `The CONSTANT global '${name}' reads an earlier FB instance's state, which a library's start-up function initializes only after its globals are created; remove CONSTANT or assign it in a program`;
    const single = compileStlib([{ source, fileName: "c.st" }], {
      name: "LibC",
      version: "1.0.0",
      namespace: "strucpp",
      features: features.features,
    });
    expect(single.success).toBe(false);
    expect(single.errors.map((e) => e.message)).toEqual(
      expect.arrayContaining([message("c"), message("directC")]),
    );
    const group = compileLibraries(
      {
        libraries: [{ name: "LibC", files: ["c.st"] }],
      },
      [{ library: "LibC", fileName: "c.st", source }],
      features,
    );
    expect(group.success).toBe(false);
    expect(group.errors.map((e) => e.message)).toEqual(
      expect.arrayContaining([message("c"), message("directC")]),
    );
  });
});
