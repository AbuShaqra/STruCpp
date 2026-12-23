// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { spawnSync } from "child_process";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { hasGpp } from "../integration/test-helpers.js";

const ROOT = path.resolve(__dirname, "../..");
const SOURCE = `INTERFACE I0
PROPERTY PB : INT
GET END_GET
END_PROPERTY
END_INTERFACE
INTERFACE I1 EXTENDS I0
PROPERTY PX : DINT
GET END_GET
SET END_SET
END_PROPERTY
END_INTERFACE
FUNCTION_BLOCK F1 IMPLEMENTS I1
VAR x : DINT := 5; END_VAR
PROPERTY PB : INT
GET
PB := 3;
END_GET
END_PROPERTY
PROPERTY PX : DINT
GET
PX := x;
END_GET
SET
x := PX;
END_SET
END_PROPERTY
END_FUNCTION_BLOCK
`;
const TEST = `TEST 'through an interface'
VAR f : F1; i : I1; d : DINT; END_VAR
i := f;
ASSERT_EQ(i.PX, 5);
i.PX := 7;
d := i.PX;
ASSERT_EQ(d, 7);
ASSERT_EQ(i.PB, 3);
END_TEST
`;

describe.skipIf(!hasGpp)("a PROPERTY in a TEST body", () => {
  let dir: string;
  beforeAll(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-ip-"));
    fs.writeFileSync(path.join(dir, "src.st"), SOURCE);
    fs.writeFileSync(path.join(dir, "test.st"), TEST);
  });
  afterAll(() => {
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it("is read and written through an INTERFACE variable", () => {
    const r = spawnSync(
      process.execPath,
      [
        path.join(ROOT, "dist/node/cli.js"),
        path.join(dir, "src.st"),
        "--test",
        path.join(dir, "test.st"),
        "--dialect-file",
        path.join(ROOT, "dialects/twincat3.json"),
      ],
      { encoding: "utf8" },
    );
    expect(r.stdout + r.stderr).toContain("1 test, 1 passed, 0 failed");
    expect(r.status).toBe(0);
  }, 180_000);
});
