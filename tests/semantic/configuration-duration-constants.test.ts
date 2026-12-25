// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/** The value of a CONFIGURATION's duration constant, read by a VAR_EXTERNAL as the LTIME preset of a timer. */
import { describe, expect, it } from "vitest";
import * as fs from "fs";
import * as path from "path";
import { fileURLToPath } from "url";
import { compile } from "../../src/index.js";
import { loadStlibArchive } from "../../src/library/library-loader.js";

const libraries = [
  loadStlibArchive(
    JSON.parse(
      fs.readFileSync(
        path.resolve(
          path.dirname(fileURLToPath(import.meta.url)),
          "../../libs/iec-standard-fb.stlib",
        ),
        "utf8",
      ),
    ),
  ),
];

const check = (
  options: object,
  where: string,
  globals: string,
  before = "",
) => {
  const list = `VAR_GLOBAL CONSTANT ${globals} END_VAR`;
  const r = compile(
    `${before}
CONFIGURATION C
${where === "CONFIGURATION" ? list : ""}
RESOURCE R ON PLC
${where === "RESOURCE" ? list : ""}
TASK T(INTERVAL := T#10ms, PRIORITY := 1); PROGRAM P WITH T : Main;
END_RESOURCE
END_CONFIGURATION
FUNCTION_BLOCK FB
VAR_EXTERNAL CONSTANT K : LTIME; END_VAR
VAR tt : TOF; END_VAR
tt(IN := TRUE, PT := K);
END_FUNCTION_BLOCK
PROGRAM Main
VAR_EXTERNAL CONSTANT K : LTIME; END_VAR
VAR tt : TON; f : FB; END_VAR
tt(IN := TRUE, PT := K);
f();
END_PROGRAM
`,
    { ...options, libraries },
  );
  const start = (m: { message: string }) => m.message.split(" (whole")[0];
  return { errors: r.errors.map(start), warnings: r.warnings.map(start) };
};

describe.each([
  ["the default set", {}],
  ["iec-3", { dialect: "iec-3" }],
])("a duration constant of a CONFIGURATION, in %s", (_, options) => {
  describe.each(["CONFIGURATION", "RESOURCE"])("of the %s", (where) => {
    it.each([
      ["a literal", "K : LTIME := LTIME#2s;", ""],
      [
        "another constant of it",
        "K0 : LTIME := LTIME#1s; K : LTIME := K0 + LTIME#1s;",
        "",
      ],
      [
        "a constant of the file",
        "K : LTIME := G * 2;",
        "VAR_GLOBAL CONSTANT G : LTIME := LTIME#1s; END_VAR",
      ],
    ])("takes a value that fits: %s", (_name, globals, before) => {
      expect(check(options, where, globals, before)).toEqual({
        errors: [],
        warnings: [],
      });
    });

    it("refuses one that does not fit", () => {
      expect(check(options, where, "K : LTIME := LTIME#1500us;")).toEqual({
        errors: [
          "The LTIME preset PT of a TON does not fit a TIME",
          "The LTIME preset PT of a TOF does not fit a TIME",
        ],
        warnings: [],
      });
    });
  });
});
