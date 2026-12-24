// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * A library archive records its names as declared, so that messages, run-time
 * faults and test files spell them so with and without the archive's sources.
 */
import { describe, it, expect } from "vitest";
import {
  analyzeTestFile,
  compile,
  compileStlib,
  compileLibraries,
} from "../../src/index.js";
import { loadStlibFromString } from "../../src/library/library-loader.js";
import { parseTestFile } from "../../src/testing/test-parser.js";
import type { StlibArchive } from "../../src/library/library-manifest.js";

const SOURCE = `TYPE MyRec : STRUCT myField : STRING(10); END_STRUCT; END_TYPE
TYPE MyColor : (Red, Green); END_TYPE
VAR_GLOBAL myLibRef : REFERENCE TO INT; END_VAR
FUNCTION_BLOCK MyBlock
VAR_INPUT inP : INT; END_VAR
METHOD PUBLIC DoIt : INT
VAR_INPUT howMany : INT; END_VAR
DoIt := howMany;
END_METHOD
END_FUNCTION_BLOCK
FUNCTION MyFun : INT
VAR_INPUT inP : INT; END_VAR
MyFun := inP;
END_FUNCTION
`;

/** The archive as a consumer loads it from its file. */
function archive(name: string, noSource: boolean): StlibArchive {
  const r = compileStlib([{ source: SOURCE, fileName: "lib.st" }], {
    name,
    version: "1.0.0",
    namespace: name,
    noSource,
  });
  expect(r.errors).toEqual([]);
  return loadStlibFromString(JSON.stringify(r.archive));
}

const NAMESPACES = { features: ["+library_namespaces"] };

describe("spellings in a library manifest", () => {
  it("records each declared name written otherwise than in upper case", () => {
    const { manifest } = archive("la", true);
    expect(manifest.spellings).toEqual({
      DOIT: "DoIt",
      GREEN: "Green",
      HOWMANY: "howMany",
      INP: "inP",
      MYBLOCK: "MyBlock",
      MYCOLOR: "MyColor",
      MYFIELD: "myField",
      MYFUN: "MyFun",
      MYLIBREF: "myLibRef",
      MYREC: "MyRec",
      RED: "Red",
    });
    // The names every lookup goes by stay as they were
    expect(manifest.types[0]!.fields![0]!.name).toBe("MYFIELD");
  });

  it("records none for names written in upper case", () => {
    const r = compileStlib(
      [{ source: "FUNCTION F : INT\nF := 1;\nEND_FUNCTION", fileName: "f.st" }],
      { name: "f", version: "1.0.0", namespace: "f" },
    );
    expect(r.archive.manifest.spellings).toBeUndefined();
  });

  it("records each library's own in a group compile", () => {
    const r = compileLibraries(
      {
        libraries: [
          { name: "ga", version: "1.0.0", files: ["a.st"] },
          { name: "gb", version: "1.0.0", files: ["b.st"] },
        ],
      },
      [
        {
          library: "ga",
          fileName: "a.st",
          source: "FUNCTION OneA : INT\nOneA := 1;\nEND_FUNCTION",
        },
        {
          library: "gb",
          fileName: "b.st",
          source: "FUNCTION TwoB : INT\nTwoB := 2;\nEND_FUNCTION",
        },
      ],
      { noSource: true },
    );
    expect(r.errors).toEqual([]);
    expect(r.archives.map((a) => a.manifest.spellings)).toEqual([
      { ONEA: "OneA" },
      { TWOB: "TwoB" },
    ]);
  });

  it("ignores a malformed entry of an archive", () => {
    const a = archive("la", true);
    const bad = {
      ...a,
      manifest: {
        ...a.manifest,
        spellings: { MYFUN: "Other", INP: 3, MYREC: "MyRec" },
      },
    };
    expect(loadStlibFromString(JSON.stringify(bad)).manifest.spellings).toEqual(
      { MYREC: "MyRec" },
    );
  });
});

describe.each([false, true])(
  "library names in messages (no source: %s)",
  (noSource) => {
    it("are as declared in errors", () => {
      const r = compile(
        `PROGRAM Main
VAR s : MyRec; b : MyBlock; END_VAR
s := b;
s.nope := 1;
END_PROGRAM`,
        { libraries: [archive("la", noSource)] },
      );
      expect(r.errors.map((e) => e.message)).toEqual([
        "Cannot assign MyBlock to MyRec",
        "STRUCT 'MyRec' has no member 'nope'",
      ]);
    });

    it("are as declared where two libraries clash", () => {
      const libraries = [archive("la", noSource), archive("lb", noSource)];
      const program = `PROGRAM Main
VAR b : MyBlock; END_VAR
END_PROGRAM`;
      expect(
        compile(program, { libraries, ...NAMESPACES }).warnings.map(
          (w) => w.message,
        )[0],
      ).toMatch(/^'MyBlock' is ambiguous: .* Write la\.MyBlock or lb\.MyBlock/);
      expect(
        compile(program, { libraries }).errors.some((e) =>
          e.message.startsWith("'MyBlock' is declared by the libraries"),
        ),
      ).toBe(true);
    });

    it("are as declared in an unbound fault", () => {
      const libraries = [archive("la", noSource)];
      const main = (vars: string, value: string): string =>
        compile(
          `PROGRAM Main
VAR x : INT; ${vars} END_VAR
x := ${value};
END_PROGRAM`,
          { libraries },
        ).cppCode;
      expect(main("", "myLibRef + 1")).toContain(
        'iec_ref(MYLIBREF, "myLibRef"',
      );
      // An own variable spelled otherwise is not named as the library's
      expect(
        main("mylibref : REFERENCE TO INT;", "mylibref + 1"),
      ).not.toContain('"myLibRef"');
    });
  },
);

describe("a bare name two libraries declare in a test file", () => {
  const warningsOf = (body: string, features: string[]): string[] => {
    const libraries = [archive("la", true), archive("lb", true)];
    const options = { libraries, features };
    const source = compile(
      "FUNCTION Own : INT\nOwn := 1;\nEND_FUNCTION",
      options,
    );
    expect(source.errors).toEqual([]);
    const parsed = parseTestFile(
      `TEST 'a'
VAR x : INT; END_VAR
x := ${body};
END_TEST
`,
      "t.st",
      { features },
    );
    expect(parsed.errors).toEqual([]);
    const r = analyzeTestFile(
      parsed.testFile!,
      source.symbolTables!,
      source.ast,
      undefined,
      false,
      source.resolvedLibraries,
    );
    expect(r.errors).toEqual([]);
    return r.warnings.map(
      (w) => `${w.file}:${w.line}:${w.column} ${w.message}`,
    );
  };

  it("is warned about by analyzeTestFile", () => {
    const found = warningsOf("MyFun(1)", NAMESPACES.features);
    expect(found).toHaveLength(1);
    expect(found[0]).toMatch(
      /^t\.st:3:6 'MyFun' is ambiguous: the libraries 'la' and 'lb' declare it.* Write la\.MyFun or lb\.MyFun/,
    );
  });

  it("is not when it is qualified", () => {
    expect(warningsOf("la.MyFun(1)", NAMESPACES.features)).toEqual([]);
  });
});
