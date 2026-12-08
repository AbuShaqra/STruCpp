/**
 * S20 item 91: two non-bundled libraries declaring one name. Without the
 * feature library_namespaces it is refused, naming the name and the
 * libraries, in a plain and a test build. With it, a program may need one
 * library's declaration of the name; a test build, which emits every chunk,
 * keeps the one the program needs (else the first loaded) and leaves out the
 * other with the chunks depending on it. A program needing both gets the
 * second one renamed (item 92, clash-renames.ts).
 */
import { describe, it, expect } from "vitest";
import * as fs from "fs";
import * as path from "path";
import { compile } from "../../src/index.js";
import { compileStlib } from "../../src/library/library-compiler.js";
import {
  duplicateLibraryNames,
  duplicateLibraryNameError,
} from "../../src/library/override-library.js";
import type { StlibArchive } from "../../src/library/library-manifest.js";
import { discoverStlibs } from "../../src/node/library-loader.js";

const LIBS_DIR = path.resolve(__dirname, "../../libs");
const libsAvailable = fs.existsSync(path.join(LIBS_DIR, "oscat-basic.stlib"));

const library = (name: string, source: string): StlibArchive => {
  const r = compileStlib([{ source, fileName: `${name}.st` }], {
    name,
    version: "1.0.0",
    namespace: name,
  });
  expect(r.errors).toEqual([]);
  return r.archive;
};

const fbS = (
  body: string,
  user: string,
  fn: string,
): string => `FUNCTION_BLOCK FB_S
VAR_INPUT i : INT; END_VAR
VAR_OUTPUT o : INT; END_VAR
o := ${body};
END_FUNCTION_BLOCK
FUNCTION ${fn} : INT
VAR_INPUT x : INT; END_VAR
VAR s : FB_S; END_VAR
s(i := x);
${fn} := s.o;
END_FUNCTION
TYPE ${user} : STRUCT a : INT; END_STRUCT END_TYPE
`;

const A = library("lib_a", fbS("i + 1", "T_A", "FA"));
const B = library("lib_b", fbS("i * 10", "T_B", "FB_USE"));
const C = library("lib_c", "TYPE Fb_S : STRUCT z : INT; END_STRUCT END_TYPE");

const program = (body: string): string =>
  `PROGRAM Main\nVAR r : INT; END_VAR\n${body}\nEND_PROGRAM\n`;
const ON = { features: ["+library_namespaces"] };
const messages = (r: ReturnType<typeof compile>): string[] =>
  r.errors.map((e) => e.message);
/** The count of `class FB_S` definitions and whether lib_b's body is emitted. */
const emittedFbS = (r: ReturnType<typeof compile>) => ({
  classes: (r.headerCode.match(/class FB_S\s*[{:]/g) ?? []).length,
  libB: /iec_mul/.test(r.cppCode + r.headerCode),
  fa: /\bFA\b/.test(r.cppCode + r.headerCode),
});

describe("duplicateLibraryNames", () => {
  it("lists each name of more than one non-bundled library, in load order", () => {
    expect(duplicateLibraryNames([A, B, C])).toEqual([
      { name: "FB_S", libraries: ["lib_a", "lib_b", "lib_c"] },
    ]);
    expect(duplicateLibraryNames([A, A])).toEqual([]);
    expect(duplicateLibraryNames([A])).toEqual([]);
  });

  it("leaves out a bundled library's declarations", () => {
    const builtin: StlibArchive = {
      ...B,
      manifest: { ...B.manifest, isBuiltin: true },
    };
    expect(duplicateLibraryNames([A, builtin])).toEqual([]);
  });

  it("names every library in the error", () => {
    expect(
      duplicateLibraryNameError({
        name: "FB_S",
        libraries: ["lib_a", "lib_b", "lib_c"],
      }),
    ).toBe(
      "'FB_S' is declared by the libraries 'lib_a', 'lib_b' and 'lib_c': two libraries " +
        "cannot declare one name unless the feature library_namespaces is on. " +
        "Rename it in one of them, or load only one",
    );
  });
});

describe("two libraries declaring one name, library_namespaces off", () => {
  const error =
    "'FB_S' is declared by the libraries 'lib_a' and 'lib_b': two libraries cannot declare " +
    "one name unless the feature library_namespaces is on. Rename it in one of them, or load only one";

  it.each([false, true])(
    "is refused (test build: %s), needed or not",
    (isTestBuild) => {
      for (const body of [
        "r := 1;",
        "r := FB_USE(3);",
        "r := FA(1) + FB_USE(3);",
      ]) {
        const r = compile(program(body), { libraries: [A, B], isTestBuild });
        expect(messages(r)).toEqual([error]);
      }
    },
  );

  it("is not refused for one library loaded twice", () => {
    expect(
      messages(compile(program("r := FA(1);"), { libraries: [A, A] })),
    ).toEqual([]);
  });
});

describe("two libraries declaring one name, library_namespaces on", () => {
  it("builds a program needing one library's, in a plain and a test build", () => {
    for (const isTestBuild of [false, true]) {
      const r = compile(program("r := lib_b.FB_USE(3);"), {
        libraries: [A, B],
        isTestBuild,
        ...ON,
      });
      expect(messages(r)).toEqual([]);
      // The test build leaves out lib_a's FB_S and FA, which needs it
      expect(emittedFbS(r)).toEqual({ classes: 1, libB: true, fa: false });
    }
  });

  it("builds a program needing both, in a plain and a test build: lib_b's is renamed (item 92)", () => {
    for (const isTestBuild of [false, true]) {
      const r = compile(program("r := lib_a.FA(1) + lib_b.FB_USE(3);"), {
        libraries: [A, B],
        isTestBuild,
        ...ON,
      });
      expect(messages(r)).toEqual([]);
      expect(emittedFbS(r)).toEqual({ classes: 1, libB: true, fa: true });
      expect(r.headerCode).toMatch(/class FB_S__LIB_B\s*\{/);
      expect(r.cppCode).toMatch(/FB_S__LIB_B S;|FB_S__LIB_B S\b/);
    }
  });

  it("keeps the first loaded one in a test build when the program needs neither", () => {
    const r = compile(program("r := 1;"), {
      libraries: [A, B],
      isTestBuild: true,
      ...ON,
    });
    expect(messages(r)).toEqual([]);
    expect(emittedFbS(r)).toEqual({ classes: 1, libB: false, fa: true });
  });
});

describe.skipIf(!libsAvailable)(
  "a library's A_TRIG beside oscat-basic's",
  () => {
    const bundled = libsAvailable ? discoverStlibs(LIBS_DIR) : [];
    const trig = library(
      "lib_trig",
      `FUNCTION_BLOCK A_TRIG
VAR_INPUT IN : BOOL; END_VAR
VAR_OUTPUT Q : BOOL; END_VAR
Q := IN;
END_FUNCTION_BLOCK
`,
    );

    it("is refused without the feature, in a plain and a test build", () => {
      for (const isTestBuild of [false, true]) {
        const r = compile(program("r := 1;"), {
          libraries: [...bundled, trig],
          isTestBuild,
        });
        expect(messages(r)).toEqual([
          "'A_TRIG' is declared by the libraries 'oscat-basic' and 'lib_trig': two libraries " +
            "cannot declare one name unless the feature library_namespaces is on. " +
            "Rename it in one of them, or load only one",
        ]);
      }
    });

    it("emits one A_TRIG in a test build with the feature", () => {
      const r = compile(program("r := 1;"), {
        libraries: [...bundled, trig],
        isTestBuild: true,
        ...ON,
      });
      expect(messages(r)).toEqual([]);
      expect(r.headerCode.match(/class A_TRIG\s*[{:]/g)).toHaveLength(1);
    });

    it("leaves a default compile without errors or warnings", () => {
      for (const isTestBuild of [false, true]) {
        const r = compile(program("r := 1;"), {
          libraries: bundled,
          isTestBuild,
        });
        expect(messages(r)).toEqual([]);
        expect(r.warnings).toEqual([]);
      }
    });
  },
);
