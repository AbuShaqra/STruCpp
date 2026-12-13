/**
 * Puts a test run under a memory limit, so that a heavy run loses a process
 * of its own instead of ending the terminal session or the host.
 *
 * Used as:
 *   - vitest's first globalSetup, here and in vscode-extension/
 *   - a command for other heavy work:
 *     node scripts/memory-cap.mjs COMMAND [ARG...]
 *
 * Moves the calling process, before its workers start, into a systemd scope:
 * half of the host's memory for one run, 65% for all runs together.
 * Does nothing without root, systemd or cgroup v2, and on CI. Where it
 * applies and fails, it throws and no test runs.
 */

import { execFileSync, spawnSync } from "child_process";
import {
  accessSync,
  constants,
  existsSync,
  readFileSync,
  readlinkSync,
  realpathSync,
  statSync,
} from "fs";
import { constants as osConstants, totalmem } from "os";
import { dirname, join, resolve } from "path";
import { fileURLToPath } from "url";

const SLICE = "testruns.slice";
const RUN_SHARE = 0.5;
const ALL_SHARE = 0.65;
const CGROUPS = "/sys/fs/cgroup";
// The kernel's fixed name of the first process id namespace.
const HOST_PIDS = "pid:[4026531836]";

/** Whether this host is one to protect. */
export function applies() {
  return (
    process.platform === "linux" &&
    !process.env.CI &&
    process.getuid() === 0 &&
    existsSync("/run/systemd/system") &&
    existsSync(join(CGROUPS, "cgroup.controllers"))
  );
}

/** This process's cgroup, without the leading slash. */
function group() {
  const text = readFileSync("/proc/self/cgroup", "utf8");
  return text.split("::")[1].split("\n")[0].replace(/^\//, "");
}

/** Whether this process stands in a limited test run. */
export function capped() {
  return group().split("/").includes(SLICE);
}

/** The smallest memory limit above this process, in bytes, or Infinity. */
export function limitOf() {
  let smallest = Infinity;
  for (let path = group(); path !== "." && path !== ""; path = dirname(path)) {
    const file = join(CGROUPS, path, "memory.max");
    const text = existsSync(file) ? readFileSync(file, "utf8").trim() : "max";
    if (text !== "max") smallest = Math.min(smallest, Number(text));
  }
  return smallest;
}

function call(command, args) {
  try {
    execFileSync(command, args, { stdio: "pipe", timeout: 30_000 });
  } catch (error) {
    const said = String(error.stderr ?? "").trim() || error.message;
    throw new Error(`no memory limit for this run: ${command}: ${said}`);
  }
}

/** Puts this process, and all it starts afterwards, under the limit. */
export function cap() {
  if (!applies() || capped()) return;
  if (readlinkSync("/proc/self/ns/pid") !== HOST_PIDS) {
    throw new Error(
      "no memory limit for this run: process ids are not the host's here (unshare --pid?); " +
        "start it as `node scripts/memory-cap.mjs unshare ...`, the limit first",
    );
  }
  const limit = Math.min(Math.floor(totalmem() * RUN_SHARE), limitOf());
  const all = Math.floor(totalmem() * ALL_SHARE);
  call("systemctl", ["set-property", "--runtime", SLICE, `MemoryMax=${all}`]);
  // prettier-ignore
  call("busctl", [
    "call", "org.freedesktop.systemd1", "/org/freedesktop/systemd1",
    "org.freedesktop.systemd1.Manager", "StartTransientUnit", "ssa(sv)a(sa(sv))",
    `testrun-${process.pid}.scope`, "fail", "5",
    "PIDs", "au", "1", String(process.pid),
    "Slice", "s", SLICE,
    "MemoryMax", "t", String(limit),
    "OOMPolicy", "s", "continue",
    "CollectMode", "s", "inactive-or-failed",
    "0",
  ]);
  // systemd answers before the move is made.
  const pause = new Int32Array(new SharedArrayBuffer(4));
  for (let i = 0; i < 100; i++) {
    if (capped() && limitOf() < Infinity) return;
    Atomics.wait(pause, 0, 0, 50);
  }
  throw new Error("no memory limit for this run: the process was not moved");
}

/** vitest globalSetup entry point. */
export default function setup() {
  cap();
}

/** The command's full path, looked up in PATH as a shell does. */
function find(command) {
  const places = command.includes("/")
    ? [resolve(command)]
    : (process.env.PATH ?? "").split(":").map((dir) => resolve(dir, command));
  return places.find((path) => {
    try {
      accessSync(path, constants.X_OK);
      return statSync(path).isFile();
    } catch {
      return false;
    }
  });
}

/** Runs the command in place of this process where node can, else as a child. */
function run(command, args) {
  if (process.execve && process.platform !== "win32") {
    const path = find(command);
    if (!path) {
      console.error(`${command}: command not found`);
      process.exit(127);
    }
    process.execve(path, [command, ...args], process.env);
  }
  const done = spawnSync(command, args, { stdio: "inherit" });
  if (done.error) {
    console.error(`${command}: ${done.error.message}`);
    process.exit(127);
  }
  process.exit(done.status ?? 128 + osConstants.signals[done.signal]);
}

function invoked() {
  try {
    return realpathSync(process.argv[1]) === fileURLToPath(import.meta.url);
  } catch {
    return false;
  }
}

if (invoked()) {
  const [command, ...args] = process.argv.slice(2);
  if (!command) {
    console.error("usage: node scripts/memory-cap.mjs COMMAND [ARG...]");
    process.exit(2);
  }
  try {
    cap();
  } catch (error) {
    console.error(error.message);
    process.exit(1);
  }
  run(command, args);
}
