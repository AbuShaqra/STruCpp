// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * Test-file diagnostics in the DocumentManager get the workspace sources' AST,
 * as the CLI's `--test` run does: names in messages are spelled as declared,
 * not upper-cased.
 */
import { describe, it, expect } from "vitest";
import { analyze } from "strucpp";
import { DocumentManager } from "../../server/src/document-manager.js";
import type { WorkspaceFs } from "../../server/src/workspace-fs.js";

const COUNTER = `FUNCTION_BLOCK MyCounter
VAR_INPUT Step : INT; END_VAR
VAR_OUTPUT Count : INT; END_VAR
Count := Count + Step;
END_FUNCTION_BLOCK
`;

const TEST = `TEST 't'
VAR fb : MyCounter; END_VAR
fb.Count := 1;
END_TEST
`;

/** In-memory workspace with one folder `/ws`. */
function memoryFs(files: Record<string, string>): WorkspaceFs {
  return {
    realpath: (p) => (p === "/ws" ? "/ws" : null),
    readDir: (dir) =>
      dir === "/ws"
        ? Object.keys(files).map((name) => ({
            name,
            isDirectory: false,
            isSymbolicLink: false,
          }))
        : null,
    readFile: (p) => files[p.replace(/^\/ws\//, "")] ?? null,
  };
}

describe("test-file diagnostics", () => {
  it("spell the workspace's names as declared", () => {
    const dm = new DocumentManager(analyze, memoryFs({ "counter.st": COUNTER }));
    dm.setWorkspaceFolders(["/ws"]);
    const state = dm.onDocumentOpen("file:///ws/test_counter.st", TEST);
    expect(
      (state.analysisResult?.errors ?? []).map((e) => `${e.line}:${e.column} ${e.message}`),
    ).toEqual([
      "3:1 'Count' is a VAR_OUTPUT of FUNCTION_BLOCK 'MyCounter'; from outside it can be read, not written",
    ]);
  });
});
