// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * Multi-library group manifest parsing/validation and compileLibraries
 * archive partitioning.
 */
import { describe, it, expect } from "vitest";
import {
  parseLibraryGroupManifest,
  validateLibraryGroupManifest,
  type LibraryGroupManifest,
} from "../../src/library/library-group.js";
import { compileLibraries } from "../../src/index.js";

function validate(raw: unknown): LibraryGroupManifest {
  return validateLibraryGroupManifest(raw, "group.json");
}

function oneLibrary(overrides: Record<string, unknown> = {}): unknown {
  return {
    libraries: [{ name: "LibA", files: ["src/a.st"], ...overrides }],
  };
}

describe("validateLibraryGroupManifest", () => {
  it("fills defaults and sanitizes the default namespace", () => {
    const parsed = validate({
      libraries: [
        {
          name: "My-Lib",
          files: ["src/a.st", "src/a_more.st"],
        },
      ],
    });
    expect(parsed).toEqual({
      libraries: [
        {
          name: "My-Lib",
          version: "1.0.0",
          namespace: "My_Lib",
          stNamespace: "My_Lib",
          files: ["src/a.st", "src/a_more.st"],
        },
      ],
    });
  });

  it("keeps explicit version, namespace and stNamespace", () => {
    const parsed = validate(
      oneLibrary({
        version: "2.3.4",
        namespace: "custom_ns",
        stNamespace: "CustomNS",
      }),
    );
    expect(parsed.libraries[0]).toMatchObject({
      version: "2.3.4",
      namespace: "custom_ns",
      stNamespace: "CustomNS",
    });
  });

  it("allows the same basename in different folders", () => {
    const parsed = validate({
      libraries: [
        { name: "LibA", files: ["a/shared.st"] },
        { name: "LibB", files: ["b/shared.st"] },
      ],
    });
    expect(parsed.libraries.map((l) => l.files)).toEqual([
      ["a/shared.st"],
      ["b/shared.st"],
    ]);
  });

  it("preserves absolute file paths", () => {
    const parsed = validate(
      oneLibrary({ files: ["/abs/path/a.st", "src/b.st"] }),
    );
    expect(parsed.libraries[0]?.files).toEqual(["/abs/path/a.st", "src/b.st"]);
  });

  it("rejects malformed JSON with the source label", () => {
    expect(() => parseLibraryGroupManifest("{ not json", "group.json")).toThrow(
      /group\.json.*invalid JSON/,
    );
  });

  it("parses valid JSON", () => {
    const parsed = parseLibraryGroupManifest(
      JSON.stringify({ libraries: [{ name: "LibA", files: ["a.st"] }] }),
      "group.json",
    );
    expect(parsed.libraries).toHaveLength(1);
  });

  it.each([
    ["null", null],
    ["an array", []],
    ["a string", "x"],
  ])("rejects a top-level %s", (_label, raw) => {
    expect(() => validate(raw)).toThrow(/top-level value must be an object/);
  });

  it("rejects missing, non-array and empty libraries", () => {
    expect(() => validate({})).toThrow(/libraries/);
    expect(() => validate({ libraries: {} })).toThrow(/libraries/);
    expect(() => validate({ libraries: [] })).toThrow(/libraries/);
  });

  it("rejects unknown fields at the top level and in a library", () => {
    expect(() =>
      validate({ libraries: [{ name: "LibA", files: ["a.st"] }], extra: 1 }),
    ).toThrow(/unknown field "extra"/);
    expect(() =>
      validate({
        libraries: [{ name: "LibA", files: ["a.st"], description: "x" }],
      }),
    ).toThrow(/unknown field "description"/);
  });

  it("rejects malformed library entries and names", () => {
    expect(() => validate({ libraries: [null] })).toThrow(/libraries\[0\]/);
    expect(() => validate({ libraries: [{ files: ["a.st"] }] })).toThrow(
      /"name"/,
    );
    expect(() =>
      validate({ libraries: [{ name: "", files: ["a.st"] }] }),
    ).toThrow(/"name"/);
    expect(() =>
      validate({ libraries: [{ name: "   ", files: ["a.st"] }] }),
    ).toThrow(/"name"/);
    expect(() =>
      validate({ libraries: [{ name: 4, files: ["a.st"] }] }),
    ).toThrow(/"name"/);
  });

  it("rejects duplicate library names case-insensitively", () => {
    expect(() =>
      validate({
        libraries: [
          { name: "LibA", files: ["a.st"] },
          { name: "liba", files: ["b.st"] },
        ],
      }),
    ).toThrow(/duplicate library name/i);
  });

  it("rejects duplicate stNamespace across libraries case-insensitively", () => {
    expect(() =>
      validate({
        libraries: [
          { name: "LibA", stNamespace: "SharedNS", files: ["a.st"] },
          { name: "LibB", stNamespace: "sharedns", files: ["b.st"] },
        ],
      }),
    ).toThrow(/duplicate stNamespace.*LibA|duplicate stNamespace.*"LibA"/);
  });

  it("rejects a non-identifier explicit stNamespace and sanitized collisions", () => {
    expect(() => validate(oneLibrary({ stNamespace: "My-Lib" }))).toThrow(
      /stNamespace.*identifier/i,
    );
    expect(() =>
      validate({
        libraries: [
          { name: "My-Lib", files: ["a.st"] },
          { name: "My_Lib", files: ["b.st"] },
        ],
      }),
    ).toThrow(/duplicate stNamespace/i);
    expect(
      validate({
        libraries: [
          { name: "Lib-A", files: ["a.st"] },
          { name: "Lib_B", files: ["b.st"] },
        ],
      }).libraries.map((l) => l.stNamespace),
    ).toEqual(["Lib_A", "Lib_B"]);
    expect(
      validate({ libraries: [{ name: "123Lib", files: ["a.st"] }] })
        .libraries[0]?.stNamespace,
    ).toBe("_123Lib");
    expect(() =>
      validate(oneLibrary({ name: "123Lib", stNamespace: "123Lib" })),
    ).toThrow(/stNamespace.*identifier/i);
  });

  it("rejects bad optional metadata values", () => {
    expect(() => validate(oneLibrary({ version: "" }))).toThrow(/"version"/);
    expect(() => validate(oneLibrary({ version: 1 }))).toThrow(/"version"/);
    expect(() => validate(oneLibrary({ namespace: " " }))).toThrow(
      /"namespace"/,
    );
    expect(() => validate(oneLibrary({ stNamespace: 3 }))).toThrow(
      /"stNamespace"/,
    );
  });

  it("rejects missing, empty and malformed files lists", () => {
    expect(() => validate({ libraries: [{ name: "LibA" }] })).toThrow(
      /"files"/,
    );
    expect(() => validate(oneLibrary({ files: "a.st" }))).toThrow(/"files"/);
    expect(() => validate(oneLibrary({ files: [] }))).toThrow(/"files"/);
    expect(() => validate(oneLibrary({ files: [1] }))).toThrow(/files\[0\]/);
    expect(() => validate(oneLibrary({ files: [""] }))).toThrow(/files\[0\]/);
    expect(() => validate(oneLibrary({ files: ["   "] }))).toThrow(
      /files\[0\]/,
    );
  });

  it.each([".", "..", "./", "src/", "src/..", "src/.", "../..", "/", "C:\\"])(
    "rejects a directory or empty file entry %s",
    (file) => {
      expect(() => validate(oneLibrary({ files: [file] }))).toThrow(
        /must name a file/,
      );
    },
  );

  it("rejects duplicate file paths within and across libraries", () => {
    expect(() =>
      validate(oneLibrary({ files: ["src/a.st", "src/a.st"] })),
    ).toThrow(/duplicate source file/);
    expect(() =>
      validate(oneLibrary({ files: ["src/a.st", "./src/sub/../a.st"] })),
    ).toThrow(/duplicate source file/);
    expect(() =>
      validate({
        libraries: [
          { name: "LibA", files: ["src/a.st"] },
          { name: "LibB", files: ["src\\a.st"] },
        ],
      }),
    ).toThrow(/duplicate source file/);
  });
});

describe("compileLibraries", () => {
  const manifest = {
    libraries: [{ name: "LibA", files: ["src/a.st"] }],
  };

  it("validates the manifest and returns errors", () => {
    const result = compileLibraries({ libraries: [] }, []);
    expect(result.success).toBe(false);
    expect(result.archives).toEqual([]);
    expect(result.errors.length).toBeGreaterThan(0);
    expect(result.errors[0]?.message).toMatch(/libraries/);
  });

  it("compiles a valid group into one archive per library", () => {
    const result = compileLibraries(manifest, [
      {
        library: "LibA",
        fileName: "src/a.st",
        source: "FUNCTION F : INT\nF := 1;\nEND_FUNCTION\n",
      },
    ]);
    expect(result.errors).toEqual([]);
    expect(result.success).toBe(true);
    expect(result.archives).toHaveLength(1);
    expect(result.archives[0]?.manifest.name).toBe("LibA");
    expect(result.archives[0]?.manifest.functions.map((f) => f.name)).toEqual([
      "F",
    ]);
  });

  it("rejects missing, duplicate and unknown source entries", () => {
    const missing = compileLibraries(manifest, []);
    expect(missing.success).toBe(false);
    expect(missing.errors[0]?.message).toMatch(/missing source/);

    const duplicate = compileLibraries(manifest, [
      { library: "LibA", fileName: "src/a.st", source: "x" },
      { library: "LibA", fileName: "src/a.st", source: "y" },
    ]);
    expect(duplicate.errors[0]?.message).toMatch(/duplicate source/);

    const unknown = compileLibraries(manifest, [
      { library: "LibA", fileName: "src/a.st", source: "x" },
      { library: "LibA", fileName: "src/b.st", source: "y" },
    ]);
    expect(unknown.errors.some((e) => /not listed/.test(e.message))).toBe(true);
  });
});
