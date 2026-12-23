// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * Names spelled like a declaration keyword (contextual_keyword_names): members, METHODs, inputs, PROPERTYs and enumeration values of a library, and variables of a PROGRAM.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile } from "../../src/index.js";
import { compileStlib } from "../../src/library/library-compiler.js";
import { loadStlibArchive } from "../../src/library/library-loader.js";
import type { StlibArchive } from "../../src/library/library-manifest.js";
import { compileAndRunStandalone, createPCH, hasGpp } from "./test-helpers.js";

const FEATURES = (
  JSON.parse(
    fs.readFileSync(
      new URL("../../dialects/twincat3.json", import.meta.url),
      "utf8",
    ),
  ) as { features: string[] }
).features.map((f) => `+${f.replace(/^\+/, "")}`);

interface Case {
  name: string;
  libraries: Record<string, string>;
  program: string;
  expected: string;
}

const CASES: Case[] = [
  {
    name: "RESOURCE",
    libraries: {
      LA: `TYPE EResource : (AResource, Resource, BResource); END_TYPE
TYPE SResource : STRUCT Resource : INT := 2; b : INT; END_STRUCT END_TYPE
INTERFACE IResource
METHOD Resource : INT
VAR_INPUT b : INT; END_VAR
END_METHOD
END_INTERFACE
FUNCTION_BLOCK FResource IMPLEMENTS IResource
VAR_INPUT q : INT; END_VAR
VAR v : INT; END_VAR
METHOD PUBLIC Resource : INT
VAR_INPUT b : INT; END_VAR
Resource := b + 1;
END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK GResource
VAR_INPUT Resource : INT := 3; END_VAR
VAR_OUTPUT o : INT; END_VAR
VAR w : INT; END_VAR
o := Resource + 1;
END_FUNCTION_BLOCK
FUNCTION_BLOCK KResource
VAR v : INT; END_VAR
PROPERTY Resource : INT
GET Resource := v; END_GET
SET v := Resource; END_SET
END_PROPERTY
END_FUNCTION_BLOCK
`,
    },
    program: `PROGRAM Main
VAR r : ARRAY[0..7] OF DINT; s : SResource; f : FResource; g : GResource; h : KResource; i : IResource; e : EResource; END_VAR
r[0] := s.Resource; s.Resource := 7; r[1] := s.Resource + 1; r[2] := f.Resource(4); g(Resource := 5); r[3] := g.o; h.Resource := 7; r[4] := h.Resource; i := f; r[5] := i.Resource(b := 8); e := EResource.Resource; IF e = EResource.Resource THEN r[6] := e; END_IF r[7] := h.Resource;
END_PROGRAM
`,
    expected: "2 8 5 6 7 9 1 7",
  },
  {
    name: "CONFIGURATION",
    libraries: {
      LA: `TYPE EConfiguration : (AConfiguration, Configuration, BConfiguration); END_TYPE
TYPE SConfiguration : STRUCT Configuration : INT := 2; b : INT; END_STRUCT END_TYPE
INTERFACE IConfiguration
METHOD Configuration : INT
VAR_INPUT b : INT; END_VAR
END_METHOD
END_INTERFACE
FUNCTION_BLOCK FConfiguration IMPLEMENTS IConfiguration
VAR_INPUT q : INT; END_VAR
VAR v : INT; END_VAR
METHOD PUBLIC Configuration : INT
VAR_INPUT b : INT; END_VAR
Configuration := b + 1;
END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK GConfiguration
VAR_INPUT Configuration : INT := 3; END_VAR
VAR_OUTPUT o : INT; END_VAR
VAR w : INT; END_VAR
o := Configuration + 1;
END_FUNCTION_BLOCK
FUNCTION_BLOCK KConfiguration
VAR v : INT; END_VAR
PROPERTY Configuration : INT
GET Configuration := v; END_GET
SET v := Configuration; END_SET
END_PROPERTY
END_FUNCTION_BLOCK
`,
    },
    program: `PROGRAM Main
VAR r : ARRAY[0..7] OF DINT; s : SConfiguration; f : FConfiguration; g : GConfiguration; h : KConfiguration; i : IConfiguration; e : EConfiguration; END_VAR
r[0] := s.Configuration; s.Configuration := 7; r[1] := s.Configuration + 1; r[2] := f.Configuration(4); g(Configuration := 5); r[3] := g.o; h.Configuration := 7; r[4] := h.Configuration; i := f; r[5] := i.Configuration(b := 8); e := EConfiguration.Configuration; IF e = EConfiguration.Configuration THEN r[6] := e; END_IF r[7] := h.Configuration;
END_PROGRAM
`,
    expected: "2 8 5 6 7 9 1 7",
  },
  {
    name: "PROGRAM",
    libraries: {
      LA: `TYPE EProgram : (AProgram, Program, BProgram); END_TYPE
TYPE SProgram : STRUCT Program : INT := 2; b : INT; END_STRUCT END_TYPE
INTERFACE IProgram
METHOD Program : INT
VAR_INPUT b : INT; END_VAR
END_METHOD
END_INTERFACE
FUNCTION_BLOCK FProgram IMPLEMENTS IProgram
VAR_INPUT q : INT; END_VAR
VAR v : INT; END_VAR
METHOD PUBLIC Program : INT
VAR_INPUT b : INT; END_VAR
Program := b + 1;
END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK GProgram
VAR_INPUT Program : INT := 3; END_VAR
VAR_OUTPUT o : INT; END_VAR
VAR w : INT; END_VAR
o := Program + 1;
END_FUNCTION_BLOCK
FUNCTION_BLOCK KProgram
VAR v : INT; END_VAR
PROPERTY Program : INT
GET Program := v; END_GET
SET v := Program; END_SET
END_PROPERTY
END_FUNCTION_BLOCK
`,
    },
    program: `PROGRAM Main
VAR r : ARRAY[0..7] OF DINT; s : SProgram; f : FProgram; g : GProgram; h : KProgram; i : IProgram; e : EProgram; END_VAR
r[0] := s.Program; s.Program := 7; r[1] := s.Program + 1; r[2] := f.Program(4); g(Program := 5); r[3] := g.o; h.Program := 7; r[4] := h.Program; i := f; r[5] := i.Program(b := 8); e := EProgram.Program; IF e = EProgram.Program THEN r[6] := e; END_IF r[7] := h.Program;
END_PROGRAM
`,
    expected: "2 8 5 6 7 9 1 7",
  },
  {
    name: "TYPE",
    libraries: {
      LA: `TYPE EType : (AType, Type, BType); END_TYPE
TYPE SType : STRUCT Type : INT := 2; b : INT; END_STRUCT END_TYPE
INTERFACE IType
METHOD Type : INT
VAR_INPUT b : INT; END_VAR
END_METHOD
END_INTERFACE
FUNCTION_BLOCK FType IMPLEMENTS IType
VAR_INPUT q : INT; END_VAR
VAR v : INT; END_VAR
METHOD PUBLIC Type : INT
VAR_INPUT b : INT; END_VAR
Type := b + 1;
END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK GType
VAR_INPUT Type : INT := 3; END_VAR
VAR_OUTPUT o : INT; END_VAR
VAR w : INT; END_VAR
o := Type + 1;
END_FUNCTION_BLOCK
FUNCTION_BLOCK KType
VAR v : INT; END_VAR
PROPERTY Type : INT
GET Type := v; END_GET
SET v := Type; END_SET
END_PROPERTY
END_FUNCTION_BLOCK
`,
    },
    program: `PROGRAM Main
VAR r : ARRAY[0..7] OF DINT; s : SType; f : FType; g : GType; h : KType; i : IType; e : EType; END_VAR
r[0] := s.Type; s.Type := 7; r[1] := s.Type + 1; r[2] := f.Type(4); g(Type := 5); r[3] := g.o; h.Type := 7; r[4] := h.Type; i := f; r[5] := i.Type(b := 8); e := EType.Type; IF e = EType.Type THEN r[6] := e; END_IF r[7] := h.Type;
END_PROGRAM
`,
    expected: "2 8 5 6 7 9 1 7",
  },
  {
    name: "INTERFACE",
    libraries: {
      LA: `TYPE EInterface : (AInterface, Interface, BInterface); END_TYPE
TYPE SInterface : STRUCT Interface : INT := 2; b : INT; END_STRUCT END_TYPE
INTERFACE IInterface
METHOD Interface : INT
VAR_INPUT b : INT; END_VAR
END_METHOD
END_INTERFACE
FUNCTION_BLOCK FInterface IMPLEMENTS IInterface
VAR_INPUT q : INT; END_VAR
VAR v : INT; END_VAR
METHOD PUBLIC Interface : INT
VAR_INPUT b : INT; END_VAR
Interface := b + 1;
END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK GInterface
VAR_INPUT Interface : INT := 3; END_VAR
VAR_OUTPUT o : INT; END_VAR
VAR w : INT; END_VAR
o := Interface + 1;
END_FUNCTION_BLOCK
FUNCTION_BLOCK KInterface
VAR v : INT; END_VAR
PROPERTY Interface : INT
GET Interface := v; END_GET
SET v := Interface; END_SET
END_PROPERTY
END_FUNCTION_BLOCK
`,
    },
    program: `PROGRAM Main
VAR r : ARRAY[0..7] OF DINT; s : SInterface; f : FInterface; g : GInterface; h : KInterface; i : IInterface; e : EInterface; END_VAR
r[0] := s.Interface; s.Interface := 7; r[1] := s.Interface + 1; r[2] := f.Interface(4); g(Interface := 5); r[3] := g.o; h.Interface := 7; r[4] := h.Interface; i := f; r[5] := i.Interface(b := 8); e := EInterface.Interface; IF e = EInterface.Interface THEN r[6] := e; END_IF r[7] := h.Interface;
END_PROGRAM
`,
    expected: "2 8 5 6 7 9 1 7",
  },
  {
    name: "METHOD",
    libraries: {
      LA: `TYPE EMethod : (AMethod, Method, BMethod); END_TYPE
TYPE SMethod : STRUCT Method : INT := 2; b : INT; END_STRUCT END_TYPE
INTERFACE IMethod
METHOD Method : INT
VAR_INPUT b : INT; END_VAR
END_METHOD
END_INTERFACE
FUNCTION_BLOCK FMethod IMPLEMENTS IMethod
VAR_INPUT q : INT; END_VAR
VAR v : INT; END_VAR
METHOD PUBLIC Method : INT
VAR_INPUT b : INT; END_VAR
Method := b + 1;
END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK GMethod
VAR_INPUT Method : INT := 3; END_VAR
VAR_OUTPUT o : INT; END_VAR
VAR w : INT; END_VAR
o := Method + 1;
END_FUNCTION_BLOCK
FUNCTION_BLOCK KMethod
VAR v : INT; END_VAR
PROPERTY Method : INT
GET Method := v; END_GET
SET v := Method; END_SET
END_PROPERTY
END_FUNCTION_BLOCK
`,
    },
    program: `PROGRAM Main
VAR r : ARRAY[0..7] OF DINT; s : SMethod; f : FMethod; g : GMethod; h : KMethod; i : IMethod; e : EMethod; END_VAR
r[0] := s.Method; s.Method := 7; r[1] := s.Method + 1; r[2] := f.Method(4); g(Method := 5); r[3] := g.o; h.Method := 7; r[4] := h.Method; i := f; r[5] := i.Method(b := 8); e := EMethod.Method; IF e = EMethod.Method THEN r[6] := e; END_IF r[7] := h.Method;
END_PROGRAM
`,
    expected: "2 8 5 6 7 9 1 7",
  },
  {
    name: "PROPERTY",
    libraries: {
      LA: `TYPE EProperty : (AProperty, Property, BProperty); END_TYPE
TYPE SProperty : STRUCT Property : INT := 2; b : INT; END_STRUCT END_TYPE
INTERFACE IProperty
METHOD Property : INT
VAR_INPUT b : INT; END_VAR
END_METHOD
END_INTERFACE
FUNCTION_BLOCK FProperty IMPLEMENTS IProperty
VAR_INPUT q : INT; END_VAR
VAR v : INT; END_VAR
METHOD PUBLIC Property : INT
VAR_INPUT b : INT; END_VAR
Property := b + 1;
END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK GProperty
VAR_INPUT Property : INT := 3; END_VAR
VAR_OUTPUT o : INT; END_VAR
VAR w : INT; END_VAR
o := Property + 1;
END_FUNCTION_BLOCK
FUNCTION_BLOCK KProperty
VAR v : INT; END_VAR
PROPERTY Property : INT
GET Property := v; END_GET
SET v := Property; END_SET
END_PROPERTY
END_FUNCTION_BLOCK
`,
    },
    program: `PROGRAM Main
VAR r : ARRAY[0..7] OF DINT; s : SProperty; f : FProperty; g : GProperty; h : KProperty; i : IProperty; e : EProperty; END_VAR
r[0] := s.Property; s.Property := 7; r[1] := s.Property + 1; r[2] := f.Property(4); g(Property := 5); r[3] := g.o; h.Property := 7; r[4] := h.Property; i := f; r[5] := i.Property(b := 8); e := EProperty.Property; IF e = EProperty.Property THEN r[6] := e; END_IF r[7] := h.Property;
END_PROGRAM
`,
    expected: "2 8 5 6 7 9 1 7",
  },
  {
    name: "NON_RETAIN",
    libraries: {
      LA: `TYPE ENon_Retain : (ANon_Retain, Non_Retain, BNon_Retain); END_TYPE
TYPE SNon_Retain : STRUCT Non_Retain : INT := 2; b : INT; END_STRUCT END_TYPE
INTERFACE INon_Retain
METHOD Non_Retain : INT
VAR_INPUT b : INT; END_VAR
END_METHOD
END_INTERFACE
FUNCTION_BLOCK FNon_Retain IMPLEMENTS INon_Retain
VAR_INPUT q : INT; END_VAR
VAR v : INT; END_VAR
METHOD PUBLIC Non_Retain : INT
VAR_INPUT b : INT; END_VAR
Non_Retain := b + 1;
END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK GNon_Retain
VAR_INPUT Non_Retain : INT := 3; END_VAR
VAR_OUTPUT o : INT; END_VAR
VAR w : INT; END_VAR
o := Non_Retain + 1;
END_FUNCTION_BLOCK
FUNCTION_BLOCK KNon_Retain
VAR v : INT; END_VAR
PROPERTY Non_Retain : INT
GET Non_Retain := v; END_GET
SET v := Non_Retain; END_SET
END_PROPERTY
END_FUNCTION_BLOCK
`,
    },
    program: `PROGRAM Main
VAR r : ARRAY[0..7] OF DINT; s : SNon_Retain; f : FNon_Retain; g : GNon_Retain; h : KNon_Retain; i : INon_Retain; e : ENon_Retain; END_VAR
r[0] := s.Non_Retain; s.Non_Retain := 7; r[1] := s.Non_Retain + 1; r[2] := f.Non_Retain(4); g(Non_Retain := 5); r[3] := g.o; h.Non_Retain := 7; r[4] := h.Non_Retain; i := f; r[5] := i.Non_Retain(b := 8); e := ENon_Retain.Non_Retain; IF e = ENon_Retain.Non_Retain THEN r[6] := e; END_IF r[7] := h.Non_Retain;
END_PROGRAM
`,
    expected: "2 8 5 6 7 9 1 7",
  },
  {
    name: "NULL as a member, METHOD or enumeration value",
    libraries: {
      LA: `TYPE EN : (AN, Null, BN); END_TYPE
TYPE EM : (Null := 4, CN); END_TYPE
TYPE SN : STRUCT Null : INT := 2; b : INT; END_STRUCT END_TYPE
FUNCTION_BLOCK FN
METHOD Null : INT
Null := 6;
END_METHOD
END_FUNCTION_BLOCK
`,
    },
    program: `PROGRAM Main
VAR r : ARRAY[0..5] OF DINT; s : SN := (Null := 3); e : EN; f : FN; p : REF_TO INT; x : INT; END_VAR
r[0] := s.Null; e := EN.Null; r[1] := e; r[2] := EM.Null; r[3] := f.Null(); p := REF(x); p := NULL; IF p = NULL THEN r[4] := 1; END_IF r[5] := EN#Null;
END_PROGRAM
`,
    expected: "3 1 4 6 1 1",
  },
  {
    name: "NULL as a variable, and the null reference elsewhere",
    libraries: {},
    program: `FUNCTION F : INT
VAR_INPUT p : REF_TO INT; END_VAR
IF p = NULL THEN F := 4; END_IF
END_FUNCTION
FUNCTION_BLOCK FB
VAR_INPUT Null : INT := 3; END_VAR
VAR_OUTPUT o : INT; END_VAR
METHOD M : INT
M := Null + 1;
END_METHOD
Null := Null + 1; o := Null;
END_FUNCTION_BLOCK
FUNCTION G : INT
VAR a, Null : INT := 2; END_VAR
G := Null;
END_FUNCTION
PROGRAM Main
VAR r : ARRAY[0..4] OF DINT; fb1 : FB; p : REF_TO INT; END_VAR
r[0] := F(NULL); fb1(Null := 6); r[1] := fb1.o; r[2] := fb1.M(); r[3] := G(); p := NULL; IF p = NULL THEN r[4] := 1; END_IF
END_PROGRAM
`,
    expected: "4 7 8 2 1",
  },
  {
    name: "in statements",
    libraries: {},
    program: `PROGRAM Main
VAR r : ARRAY[0..7] OF DINT; Type : INT := 1; Method, Resource : INT := 2; Program : ARRAY[0..1] OF INT; Interface : BOOL := TRUE; Property : POINTER TO INT; Non_Retain : INT; END_VAR
IF Interface THEN r[0] := Type; END_IF Program[1] := Method + Resource; r[1] := Program[1]; Property := ADR(Type); Property^ := 9; r[2] := Type; FOR Method := 0 TO Resource DO r[3] := Method; END_FOR CASE Type OF 9: r[4] := 1; END_CASE Non_Retain := -Type; r[5] := Non_Retain; r[6] := MAX(Type, Method); WHILE Interface DO Interface := FALSE; END_WHILE REPEAT Type := Type + 1; UNTIL Type > 12 END_REPEAT r[7] := Type;
END_PROGRAM
`,
    expected: "1 4 9 2 1 -9 9 13",
  },
];

describe.skipIf(!hasGpp)("Declaration keywords as names (g++)", () => {
  let tempDir: string;
  let pchPath: string;
  beforeAll(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-table-"));
    pchPath = createPCH(tempDir);
  }, 120_000);
  afterAll(() => {
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  it.each(CASES.map((c, i) => ({ ...c, id: `c${i}` })))(
    "$name",
    ({ libraries, program, expected, id }) => {
      const archives: StlibArchive[] = [];
      for (const [name, source] of Object.entries(libraries)) {
        const built = compileStlib([{ fileName: `${name}.st`, source }], {
          name,
          version: "1.0.0",
          namespace: name.toLowerCase(),
          stNamespace: name,
          features: FEATURES,
          dependencies: [...archives],
        });
        expect(built.errors).toEqual([]);
        archives.push(
          loadStlibArchive(
            JSON.parse(JSON.stringify(built.archive)) as StlibArchive,
          ),
        );
      }
      const r = compile(program, {
        features: FEATURES,
        headerFileName: "generated.hpp",
        libraries: archives,
      });
      expect(r.errors.map((e) => e.message)).toEqual([]);
      const out = compileAndRunStandalone({
        tempDir,
        pchPath,
        headerCode: r.headerCode,
        cppCode: r.cppCode,
        testName: id,
        mainCode: `#include <iostream>
int main() {
  strucpp::Program_MAIN p;
  p.run();
  for (int i = 0; i < ${expected.split(" ").length}; i++) std::cout << (i ? " " : "") << p.R[i].get();
}
`,
      });
      expect(out.trim()).toBe(expected);
    },
    180_000,
  );
});
