// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * `Tc2_Standard.TON`: the bundled standard blocks and FUNCTIONs stand for the
 * ones a declaration pack of the vendor's standard library leaves out.
 */
import { describe, expect, it } from "vitest";
import * as fs from "fs";
import { compile } from "../../src/index.js";
import { compileStlib } from "../../src/library/library-compiler.js";
import { loadStlibArchive } from "../../src/library/library-loader.js";
import type { StlibArchive } from "../../src/library/library-manifest.js";

const FEATURES = ["+library_namespaces"];

const bundled = ["iec-standard-fb", "iec-std-functions"].map((name) =>
  loadStlibArchive(
    JSON.parse(
      fs.readFileSync(
        new URL(`../../libs/${name}.stlib`, import.meta.url),
        "utf8",
      ),
    ) as StlibArchive,
  ),
);

const pack = (name: string): StlibArchive =>
  compileStlib(
    [
      {
        fileName: `${name}.st`,
        source: "FUNCTION STD_X : INT\nSTD_X := 4;\nEND_FUNCTION\n",
      },
    ],
    { name, version: "1.0.0", namespace: "pack", stNamespace: name },
  ).archive;

const errorsOf = (library: string, features = FEATURES): string[] =>
  compile(
    `PROGRAM Main
VAR t : ${library}.TON; n : INT; END_VAR
t(IN := TRUE, PT := T#1S);
n := ${library}.LEN('abc') + ${library}.STD_X();
END_PROGRAM`,
    {
      features,
      headerFileName: "generated.hpp",
      libraries: [...bundled, pack(library)],
    },
  ).errors.map((e) => e.message);

describe("standard names behind the standard library's namespace", () => {
  it.each(["Tc2_Standard", "Standard"])("takes %s.TON and .LEN", (library) => {
    expect(errorsOf(library)).toEqual([]);
  });

  it.each(["ABS(n)", "ADR(n)"])("refuses %s, which it lacks", (call) => {
    expect(
      compile(
        `PROGRAM Main\nVAR n : INT; END_VAR\nTc2_Standard.${call};\nEND_PROGRAM`,
        {
          features: FEATURES,
          headerFileName: "generated.hpp",
          libraries: [...bundled, pack("Tc2_Standard")],
        },
      ).errors.map((e) => e.message),
    ).toContain(
      `Library Tc2_Standard (namespace 'Tc2_Standard') declares no '${call.slice(0, 3)}'`,
    );
  });

  it("refuses a block another library puts in the place of the bundled one", () => {
    const other = compileStlib(
      [
        {
          fileName: "o.st",
          source:
            "FUNCTION_BLOCK TON\nVAR_INPUT IN : BOOL; PT : TIME; END_VAR\n;\nEND_FUNCTION_BLOCK\n",
        },
      ],
      { name: "Other", version: "1.0.0", namespace: "other" },
    ).archive;
    expect(
      compile(
        "PROGRAM Main\nVAR t : Tc2_Standard.TON; END_VAR\nt(IN := TRUE);\nEND_PROGRAM",
        {
          features: FEATURES,
          headerFileName: "generated.hpp",
          libraries: [...bundled, pack("Tc2_Standard"), other],
        },
      ).errors.map((e) => e.message),
    ).toContain(
      "Library Tc2_Standard (namespace 'Tc2_Standard') declares no 'TON'",
    );
  });

  it("refuses them behind another library's namespace", () => {
    expect(errorsOf("Other")).toContain(
      "Library Other (namespace 'Other') declares no 'TON'",
    );
  });

  it("refuses a qualified name with the feature off", () => {
    expect(errorsOf("Tc2_Standard", ["-library_namespaces"])).not.toEqual([]);
  });
});
