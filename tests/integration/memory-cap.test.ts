import { spawnSync } from "child_process";
import { existsSync, readFileSync } from "fs";
import { totalmem } from "os";
import { resolve } from "path";
import { describe, expect, it } from "vitest";

import { applies } from "../../scripts/memory-cap.mjs";

const root = resolve(__dirname, "../..");
const script = resolve(root, "scripts/memory-cap.mjs");
const half = Math.floor(totalmem() * 0.5);
const show =
  `import(${JSON.stringify(script)}).then((m) => ` +
  `console.log(m.capped(), m.limitOf()))`;

/** Runs a command in a fresh unit, outside this run's own limit. */
function unit(command: string[], props: string[] = []) {
  const done = spawnSync(
    "systemd-run",
    [
      "--quiet",
      "--wait",
      "--pipe",
      "--collect",
      ...props.map((p) => `--property=${p}`),
      ...command,
    ],
    { encoding: "utf8", timeout: 60_000 },
  );
  return { out: done.stdout.trim(), err: done.stderr, status: done.status };
}

/** The limit in `true <bytes>`, as printed by `show`. */
function limitIn(out: string): number {
  expect(out).toMatch(/^true \d+$/);
  return Number(out.split(" ")[1]);
}

describe("the memory limit is wired in", () => {
  it("the script has no first line that a CRLF checkout breaks", () => {
    expect(readFileSync(script, "utf8").startsWith("#!")).toBe(false);
  });

  it.each(["vitest.config.ts", "vscode-extension/vitest.config.mts"])(
    "%s runs it first",
    (config) => {
      const text = readFileSync(resolve(root, config), "utf8");
      expect(text).toMatch(/globalSetup: \["\.\.?\/scripts\/memory-cap\.mjs"/);
    },
  );
});

/** A host to protect, decided without the script's own `applies`. */
const here =
  process.platform === "linux" &&
  !process.env.CI &&
  process.getuid?.() === 0 &&
  existsSync("/run/systemd/system") &&
  existsSync("/sys/fs/cgroup/cgroup.controllers");

describe.skipIf(!here)("the memory limit", { timeout: 60_000 }, () => {
  const node = process.execPath;

  it("applies here, and not on CI or without root", () => {
    expect(applies()).toBe(true);
    const ask =
      `import(${JSON.stringify(script)}).then((m) => ` +
      `{ m.cap(); console.log(m.applies(), m.capped()); })`;
    const ci = unit(["/usr/bin/env", "CI=1", node, "-e", ask]);
    expect(ci.out).toBe("false false");
    const other = `process.getuid = () => 1000; ` + ask;
    expect(unit([node, "-e", other]).out).toBe("false false");
  });

  it("gives way to the command it starts", () => {
    const pid = "console.log(process.pid, process.ppid)";
    const code =
      `const { spawnSync } = require("child_process"); ` +
      `const r = spawnSync(${JSON.stringify(node)}, [${JSON.stringify(script)}, ` +
      `${JSON.stringify(node)}, "-e", ${JSON.stringify(pid)}]); ` +
      `console.log(r.pid, process.pid, String(r.stdout).trim());`;
    const [started, parent, seen, seenParent] = unit([
      node,
      "-e",
      code,
    ]).out.split(" ");
    expect([seen, seenParent]).toEqual([started, parent]);
  });

  it("says when there is no such command", () => {
    const done = unit([node, script, "no-such-command"]);
    expect(done.status).toBe(127);
    expect(done.err).toContain("no-such-command: command not found");
  });

  it("holds this run and all runs together", () => {
    expect(readFileSync("/proc/self/cgroup", "utf8")).toContain(
      "/testruns.slice/",
    );
    const all = Number(
      readFileSync("/sys/fs/cgroup/testruns.slice/memory.max", "utf8"),
    );
    expect(Math.abs(all - totalmem() * 0.65)).toBeLessThanOrEqual(4096);
  });

  it("holds what the command form starts", () => {
    const limit = limitIn(unit([node, script, node, "-e", show]).out);
    expect(Math.abs(limit - half)).toBeLessThanOrEqual(4096);
  });

  it.each([
    ["300M", 300 * 2 ** 20],
    ["90%", half],
  ])("keeps the smaller of its own and an outer %s", (outer, expected) => {
    const props = [`MemoryMax=${outer}`, "OOMPolicy=stop"];
    const limit = limitIn(unit([node, script, node, "-e", show], props).out);
    expect(Math.abs(limit - expected)).toBeLessThanOrEqual(4096);
  });

  it("loses only the child that goes over it", () => {
    const eat = "const b = []; for (;;) b.push(Buffer.alloc(2 ** 24, 1));";
    const code =
      `const r = require("child_process").spawnSync(${JSON.stringify(node)}, ` +
      `["-e", ${JSON.stringify(eat)}]); console.log(r.signal);`;
    const done = unit(
      [node, script, node, "-e", code],
      ["MemoryMax=300M", "OOMPolicy=stop"],
    );
    expect(done.out).toBe("SIGKILL");
    expect(done.status).toBe(0);
  });

  it("refuses a namespace with process ids of its own", () => {
    const apart = [
      "unshare",
      "--pid",
      "--fork",
      "--kill-child",
      "--mount-proc",
    ];
    const inner = [node, script, node, "-e", show];
    const refused = unit([...apart, ...inner]);
    expect(refused.status).toBe(1);
    expect(refused.err).toContain("process ids are not the host's");
    limitIn(unit([node, script, ...apart, ...inner]).out);
  });

  it("starts nothing without the limit", () => {
    const done = unit([
      "/usr/bin/env",
      "PATH=/nowhere",
      node,
      script,
      node,
      "-e",
      "console.log(1)",
    ]);
    expect(done.status).toBe(1);
    expect(done.out).toBe("");
  });

  it("passes the command's exit code on", () => {
    expect(unit([node, script, node, "-e", "process.exit(7)"]).status).toBe(7);
  });
});
