/**
 * Global initialization order: a later global's initial value, FB_init
 * argument or reference binding may use an earlier declared FB instance
 * whose FB_init runs first; forward references, cycles, unsafe library reads
 * and program-ordering dependencies stay refused.
 */
import { describe, it, expect } from "vitest";
import { compile } from "../../src/index.js";
import { fbInitLibrary } from "../support/library-fb-init.js";

const DEVICES = `FUNCTION_BLOCK FB_DeviceA
VAR_INPUT seed : INT := 1; END_VAR
VAR_OUTPUT ready : BOOL; END_VAR
METHOD FB_init : BOOL
VAR_INPUT bInitRetains : BOOL; bInCopyCode : BOOL; seed : INT; END_VAR
ready := TRUE;
END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK FB_DeviceB
VAR_INPUT peer : REFERENCE TO FB_DeviceA; END_VAR
VAR_OUTPUT ok : BOOL; END_VAR
METHOD FB_init : BOOL
VAR_INPUT bInitRetains : BOOL; bInCopyCode : BOOL; peer : REFERENCE TO FB_DeviceA; v : BOOL; END_VAR
ok := __ISVALIDREF(peer) AND peer.ready AND v;
END_METHOD
END_FUNCTION_BLOCK
`;

const FEATURES = ["+fb_init", "+reference_to"];

const shown = (r: ReturnType<typeof compile>): string[] =>
  r.errors.map((e) => `${e.line}:${e.column} ${e.message}`);

describe("globals referencing earlier global FB instances (fb_init)", () => {
  it("accepts FB_init argument references and value reads of earlier instances", () => {
    const r = compile(
      `${DEVICES}VAR_GLOBAL
  devA : FB_DeviceA(seed := 3);
  devB : FB_DeviceB(peer := devA, v := devA.ready);
  flag : BOOL := devA.ready;
  p : POINTER TO FB_DeviceA := ADR(devA);
END_VAR
PROGRAM Main END_PROGRAM
`,
      { features: FEATURES, headerFileName: "generated.hpp" },
    );
    expect(shown(r)).toEqual([]);
    const h = r.headerCode;
    const initA = h.indexOf("DEVA.FB_DEVICEA::FB_INIT");
    const initB = h.indexOf("DEVB.FB_DEVICEB::FB_INIT");
    expect(initA).toBeGreaterThanOrEqual(0);
    expect(initB).toBeGreaterThan(initA);
    expect(h.indexOf("inline IEC_BOOL FLAG = DEVA.READY;")).toBeGreaterThan(
      h.indexOf("__fb_init_segment2"),
    );
  });

  it("emits extra stages for a chain of earlier-instance reads", () => {
    const r = compile(
      `FUNCTION_BLOCK FB_Stage
VAR_INPUT flag : BOOL := FALSE; END_VAR
VAR_OUTPUT ready : BOOL; END_VAR
METHOD FB_init : BOOL
VAR_INPUT bInitRetains : BOOL; bInCopyCode : BOOL; flag : BOOL; END_VAR
ready := flag;
END_METHOD
END_FUNCTION_BLOCK
VAR_GLOBAL
  stageA : FB_Stage;
  stageB : BOOL := stageA.ready;
  stageX : FB_Stage(flag := stageB);
  stageC : BOOL := stageX.ready;
END_VAR
PROGRAM Main END_PROGRAM
`,
      { features: FEATURES, headerFileName: "generated.hpp" },
    );
    expect(shown(r)).toEqual([]);
    const h = r.headerCode;
    const seg2 = h.indexOf("inline const bool __fb_init_segment2");
    const bLine = h.indexOf("inline IEC_BOOL STAGEB = STAGEA.READY;");
    const seg3 = h.indexOf("inline const bool __fb_init_segment3");
    const xInit = h.indexOf("STAGEX.FB_STAGE::FB_INIT(false, false, STAGEB);");
    const cLine = h.indexOf("inline IEC_BOOL STAGEC = STAGEX.READY;");
    expect(seg2).toBeGreaterThanOrEqual(0);
    expect(bLine).toBeGreaterThan(seg2);
    expect(seg3).toBeGreaterThan(bLine);
    expect(xInit).toBeGreaterThan(seg3);
    expect(cLine).toBeGreaterThan(xInit);
  });

  it("keeps a REFERENCE TO global initializer binding to an earlier instance", () => {
    const r = compile(
      `${DEVICES}VAR_GLOBAL
  devA : FB_DeviceA;
  refA : REFERENCE TO FB_DeviceA := devA;
  flag : BOOL := devA.ready;
END_VAR
PROGRAM Main END_PROGRAM
`,
      { features: FEATURES, headerFileName: "generated.hpp" },
    );
    expect(shown(r)).toEqual([]);
    const h = r.headerCode;
    const dev = h.indexOf("inline FB_DEVICEA DEVA{};");
    const ref = h.indexOf(
      "inline IEC_REFERENCE_TO<FB_DEVICEA> REFA = IEC_REFERENCE_TO<FB_DEVICEA>(DEVA);",
    );
    const init = h.indexOf("__fb_init_segment2");
    expect(dev).toBeGreaterThanOrEqual(0);
    expect(ref).toBeGreaterThan(dev);
    expect(init).toBeGreaterThan(ref);
    expect(h.indexOf("inline IEC_BOOL FLAG = DEVA.READY;")).toBeGreaterThan(
      init,
    );
  });

  it("keeps ADR of an earlier or later instance accepted", () => {
    const r = compile(
      `${DEVICES}VAR_GLOBAL
  early : POINTER TO FB_DeviceA := ADR(lateA);
  lateA : FB_DeviceA;
  fromLate : POINTER TO FB_DeviceA := ADR(lateA);
  after : BOOL := lateA.ready;
END_VAR
PROGRAM Main END_PROGRAM
`,
      { features: FEATURES, headerFileName: "generated.hpp" },
    );
    expect(shown(r)).toEqual([]);
  });

  it("refuses a forward reference in an initial value", () => {
    const r = compile(
      `${DEVICES}VAR_GLOBAL
  earlyRead : BOOL := devA.ready;
  devA : FB_DeviceA;
END_VAR
PROGRAM Main END_PROGRAM
`,
      { features: FEATURES },
    );
    expect(shown(r)).toEqual([
      "18:23 The initial value of global 'earlyRead' reads 'devA' before its FB_init runs (right after the globals created with it); assign 'earlyRead' in a program instead",
    ]);
  });

  it("refuses a forward reference in an FB_init argument", () => {
    const r = compile(
      `${DEVICES}VAR_GLOBAL
  devB : FB_DeviceB(peer := devA, v := TRUE);
  devA : FB_DeviceA;
END_VAR
PROGRAM Main END_PROGRAM
`,
      { features: FEATURES },
    );
    expect(shown(r)).toEqual([
      "18:3 The initial value of global 'devB' reads 'devA' before its FB_init runs (right after the globals created with it); assign 'devB' in a program instead",
    ]);
  });

  it("refuses a cycle through FB_init arguments", () => {
    const r = compile(
      `FUNCTION_BLOCK FB_Peer
VAR_OUTPUT ready : BOOL; END_VAR
METHOD FB_init : BOOL
VAR_INPUT bInitRetains : BOOL; bInCopyCode : BOOL; peer : REFERENCE TO FB_Peer; END_VAR
ready := __ISVALIDREF(peer);
END_METHOD
END_FUNCTION_BLOCK
VAR_GLOBAL
  peerA : FB_Peer(peer := peerB);
  peerB : FB_Peer(peer := peerA);
END_VAR
PROGRAM Main END_PROGRAM
`,
      { features: FEATURES },
    );
    expect(shown(r).map((e) => e.replace(/^\d+:\d+ /, ""))).toContain(
      "The initial values of the globals 'peerA' and 'peerB' depend on each other (peerA -> peerB -> peerA)",
    );
  });

  it("refuses a cycle between an initial value and an earlier FB_init", () => {
    const r = compile(
      `FUNCTION_BLOCK FB_Loop
VAR_OUTPUT ready : BOOL; END_VAR
VAR_EXTERNAL later : BOOL; END_VAR
METHOD FB_init : BOOL
VAR_INPUT bInitRetains : BOOL; bInCopyCode : BOOL; END_VAR
ready := TRUE; later := TRUE;
END_METHOD
END_FUNCTION_BLOCK
VAR_GLOBAL
  loopA : FB_Loop;
  later : BOOL := loopA.ready;
END_VAR
PROGRAM Main END_PROGRAM
`,
      { features: FEATURES },
    );
    expect(shown(r).map((e) => e.replace(/^\d+:\d+ /, ""))).toContain(
      "The initial value of global 'later' reads 'loopA' before its FB_init runs (right after the globals created with it); assign 'later' in a program instead",
    );
  });

  it("keeps refusing a program global reading a loaded library instance's state", () => {
    const lib = fbInitLibrary(
      "LibDevice",
      `FUNCTION_BLOCK FB_LibDevice
VAR_OUTPUT ready : BOOL; END_VAR
METHOD FB_init : BOOL
VAR_INPUT bInitRetains : BOOL; bInCopyCode : BOOL; END_VAR
ready := TRUE;
END_METHOD
END_FUNCTION_BLOCK
VAR_GLOBAL libDev : FB_LibDevice; END_VAR
`,
    );
    const r = compile(
      `VAR_GLOBAL seen : BOOL := libDev.ready; END_VAR
PROGRAM Main END_PROGRAM
`,
      { libraries: [lib], features: FEATURES },
    );
    expect(shown(r).map((e) => e.replace(/^\d+:\d+ /, ""))).toEqual([
      "The initial value of global 'seen' reads 'libDev' before its FB_init runs (after the globals of the program are created); assign 'seen' in a program instead",
    ]);
  });
});
