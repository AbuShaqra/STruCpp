// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * A FOR over a member, an element or `p^` is checked as the FOR over a plain
 * variable: the subrange of its control variable, what its body alters, and
 * the types of its bounds.
 */
import { describe, expect, it } from "vitest";
import * as fs from "fs";
import * as path from "path";
import { fileURLToPath } from "url";
import { compile } from "../../src/index.js";

const twincat = (
  JSON.parse(
    fs.readFileSync(
      path.resolve(
        path.dirname(fileURLToPath(import.meta.url)),
        "../../dialects/twincat3.json",
      ),
      "utf8",
    ),
  ) as { features: string[] }
).features;

const messages = (source: string, strict = false): string[] => {
  const r = compile(source, { features: [...twincat], strict });
  return [
    ...r.errors.map((e) => `E: ${e.message}`),
    ...r.warnings.map((e) => `W: ${e.message}`),
  ];
};

describe("the subrange of the control variable", () => {
  const over = (target: string, header: string): string[] =>
    messages(`TYPE SR : USINT(0..10); S : STRUCT u : SR; END_STRUCT END_TYPE
FUNCTION_BLOCK F VAR w : SR; END_VAR
PROPERTY P : SR GET P := w; END_GET SET w := P; END_SET END_PROPERTY
END_FUNCTION_BLOCK
PROGRAM Main
VAR v : SR; s1 : S; a : ARRAY[0..5] OF SR; p : POINTER TO SR; f1 : F; n : INT; END_VAR
p := ADR(v);
FOR ${target} := ${header} DO n := n + 1; END_FOR
END_PROGRAM
`);

  describe.each(["v", "s1.u", "a[1]", "p^", "f1.P"])("%s", (target) => {
    it.each([
      ["1 TO 300", 300],
      ["300 TO 1", 300],
      ["12 TO 3", 12],
      ["5 TO -1 BY -1", -1],
    ])("refuses %s", (header, value) => {
      const errors = over(target, header).filter((m) => m.startsWith("E"));
      expect(errors).toEqual([
        expect.stringContaining(
          `The value ${value} is outside the subrange 0..10`,
        ),
      ]);
    });

    it.each(["1 TO 10", "2 TO 10 BY 7", "0 TO 11 BY 5", "5 TO 0 BY -1"])(
      "takes %s",
      (header) => {
        expect(over(target, header)).toEqual([]);
      },
    );
  });
});

describe("what the body alters", () => {
  const altered = (header: string, body: string, strict = false): string[] =>
    messages(
      `TYPE S : STRUCT i : INT; k : INT; END_STRUCT END_TYPE
FUNCTION G : INT VAR_IN_OUT z : INT; END_VAR z := z + 1; END_FUNCTION
PROGRAM Main
VAR s1, s2 : S; a : ARRAY[0..5] OF INT; p : POINTER TO INT; i, j, n : INT; END_VAR
p := ADR(n);
FOR ${header} DO ${body} END_FOR
END_PROGRAM
`,
      strict,
    ).map((m) => m.replace(/ \(IEC 61131-3 7\.3\.3\.4\.2\).*/, ""));

  it.each([
    ["s1.i := 1 TO i", "i := 4;", "alters 'i', which"],
    ["s1.i := 1 TO 5 BY j", "j := 1;", "alters 'j', which"],
    ["p^ := 1 TO i", "i := 4;", "alters 'i', which"],
    ["s1.i := 1 TO s1.k", "s1.k := 4;", "alters 's1.k', which"],
    ["s1.i := 1 TO i", "n := G(i);", "alters 'i', which"],
    ["s1.i := 1 TO i", "FOR i := 1 TO 2 DO ; END_FOR", "alters 'i', which"],
    ["s1.i := 1 TO a[2]", "a[s1.i] := 3;", "may alter 'a[2]', which"],
    ["s1.i := 1 TO 5", "s1.i := 9;", "alters its control variable 's1.i'"],
    ["s1.i := 1 TO 5", "s1 := s2;", "alters its control variable 's1.i'"],
    ["a[1] := 1 TO 5", "a[1] := 9;", "alters its control variable 'a[1]'"],
    [
      "s1.i := 1 TO 5",
      "FOR s1.i := 1 TO 2 DO ; END_FOR",
      "alters its control variable 's1.i'",
    ],
  ])("is warned of: FOR %s, %s", (header, body, text) => {
    expect(altered(header, body)).toEqual([
      expect.stringMatching(/^W: The FOR loop /),
    ]);
    // A name is spelled as the bounds of a plain FOR spell it
    expect(altered(header, body)[0]!.toLowerCase()).toContain(
      text.toLowerCase(),
    );
    expect(altered(header, body, true)).toEqual([
      expect.stringMatching(text.startsWith("may") ? /^W: / : /^E: /),
    ]);
  });

  it.each([
    ["s1.i := 1 TO 5", "s1.k := 9; s2.i := 1;"],
    ["s1.i := 1 TO s1.k", "s2.k := 5;"],
    ["s1.i := 1 TO a[0]", "a[s1.i] := 0;"],
    ["a[1] := 1 TO 5", "a[2] := 1; a[n] := 9;"],
    ["s1.i := 1 TO s1.i + 1", "n := n + 1;"],
    ["s1.i := 1 TO 3", "FOR s1.k := 1 TO 2 DO n := n + 1; END_FOR"],
  ])("is nothing: FOR %s, %s", (header, body) => {
    expect(altered(header, body)).toEqual([]);
  });
});

describe("a character or a long time as a bound", () => {
  const graded = (
    type: string,
    target: string,
    header: string,
    strict = false,
  ): string[] =>
    messages(
      `TYPE E : (e1 := 66, e2); AC : CHAR; S : STRUCT u : ${type}; END_STRUCT END_TYPE
PROGRAM Main
VAR s1 : S; v : ${type}; c : CHAR; w : WCHAR; ac : AC; lt : LTIME; ld : LDT; e : E; n : INT; END_VAR
FOR ${target} := ${header} DO n := n + 1; END_FOR
END_PROGRAM
`,
      strict,
    );

  it.each(
    ["INT", "USINT", "LWORD"].flatMap((type) =>
      ["c", "w", "ac", "lt", "ld", "e"].flatMap((bound) =>
        [`${bound} TO 70`, `1 TO ${bound}`, `1 TO 70 BY ${bound}`].map(
          (header) => [type, header] as const,
        ),
      ),
    ),
  )(
    "of a member of type %s is graded as that of a variable: %s",
    (type, header) => {
      const plain = graded(type, "v", header);
      expect(plain.filter((m) => m.startsWith("E"))).toEqual([]);
      expect(graded(type, "s1.u", header)).toEqual(plain);
    },
  );

  it("is refused where that of a variable is", () => {
    for (const target of ["v", "s1.u"]) {
      expect(graded("INT", target, "lt TO 70", true)).toEqual([
        expect.stringMatching(/^E: /),
      ]);
    }
  });
});
