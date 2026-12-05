// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * S20 item 7: a generated matrix of SEL/MUX selections over pointer, REF_TO,
 * ADR, REF and integer operands, in assignment, call-argument and dereference
 * contexts, checked through the CLI (bundled libraries) in default and strict
 * mode. Every accepted statement is built with g++ in one translation unit per
 * mode. Invariants: (a) an accepted statement builds; (b) at most one error
 * per statement; (c) both input orders get the same verdict.
 *
 * A ratchet: the violations development already had before item 7 are listed
 * in cli-s20-selection-matrix.baseline.json. Any other violation fails, and so
 * does a baseline entry that no longer occurs. `UPDATE_S20_MATRIX_BASELINE=1`
 * rewrites the file from the current run.
 */
import { describe, it, expect } from "vitest";
import { spawnSync } from "child_process";
import {
  closeSync,
  mkdtempSync,
  openSync,
  readFileSync,
  writeFileSync,
} from "fs";
import { resolve, join } from "path";
import { tmpdir } from "os";
import {
  hasGpp,
  CXX_STD,
  RUNTIME_INCLUDE_PATH,
} from "../integration/test-helpers.js";

const CLI_PATH = resolve(__dirname, "../../dist/node/cli.js");
const DIR = mkdtempSync(join(tmpdir(), "strucpp-cli-s20-matrix-"));

const HEADER = `TYPE SP : STRUCT p : POINTER TO DINT; x : DINT; END_STRUCT END_TYPE
FUNCTION FP : POINTER TO DINT
VAR_INPUT a : POINTER TO DINT; END_VAR
FP := a;
END_FUNCTION
FUNCTION FR : REF_TO DINT
VAR_INPUT a : REF_TO DINT; END_VAR
FR := a;
END_FUNCTION
FUNCTION FPD : DINT
VAR_INPUT a : POINTER TO DINT; END_VAR
FPD := 0;
END_FUNCTION
FUNCTION FRD : DINT
VAR_INPUT a : REF_TO DINT; END_VAR
FRD := 0;
END_FUNCTION
PROGRAM MAIN
VAR
  x : DINT; i : INT; s : SP; ax : ARRAY[0..2] OF DINT; ap : ARRAY[0..1] OF POINTER TO DINT;
  p, pd, px : POINTER TO DINT; pp : POINTER TO POINTER TO DINT; r, rd : REF_TO DINT;
  ri : REF_TO INT; pi, pint : POINTER TO INT; lw, n : LWORD; g : BOOL; k : INT; out : DINT;
END_VAR
`;
const FOOTER = "END_PROGRAM\n";

/** Selection inputs: DINT pointers and references in every form, an integer and two INT pointers. */
const OPERANDS = [
  "p",
  "s.p",
  "ap[0]",
  "pp^",
  "ADR(x)",
  "ADR(s.x)",
  "ADR(ax[1])",
  "ADR(px^)",
  "r",
  "REF(x)",
  "n",
  "FP(p)",
  "FR(r)",
  "pint",
  "ADR(i)",
];

/** Where a selection is used; `E` is replaced by the selection. */
const CONTEXTS = [
  "pd := E;",
  "pi := E;",
  "rd := E;",
  "ri := E;",
  "lw := E;",
  "out := FPD(E);",
  "out := FRD(E);",
  "out := E^;",
];

/** Violations that predate item 7, by mode: `(a|b|c) statement`. Open in HANDOFF.md. */
const BASELINE_PATH = resolve(
  __dirname,
  "cli-s20-selection-matrix.baseline.json",
);
const BASELINE = JSON.parse(readFileSync(BASELINE_PATH, "utf-8")) as Record<
  Mode,
  string[]
>;

type Mode = "default" | "strict";

interface Case {
  stmt: string;
  /** Statement with the two inputs swapped. */
  swapped: string;
}

function cases(): Case[] {
  const out: Case[] = [];
  for (let a = 0; a < OPERANDS.length; a++) {
    for (let b = 0; b < OPERANDS.length; b++) {
      if (a === b) continue;
      const A = OPERANDS[a];
      const B = OPERANDS[b];
      const sel = (u: string, v: string): string => `SEL(g, ${u}, ${v})`;
      const mux = (u: string, v: string): string =>
        `MUX(k, ${u}, ${v}, ADR(x))`;
      for (const ctx of CONTEXTS) {
        out.push({
          stmt: ctx.replace("E", sel(A, B)),
          swapped: ctx.replace("E", sel(B, A)),
        });
        out.push({
          stmt: ctx.replace("E", mux(A, B)),
          swapped: ctx.replace("E", mux(B, A)),
        });
      }
    }
  }
  return out;
}

interface Diagnostic {
  line?: number;
  severity: string;
  message: string;
}

type Verdict = "ok" | "warning" | "error";

interface ModeResult {
  cases: number;
  accepted: number;
  refused: number;
  /** Violation key (`(a) statement`) to its detail. */
  violations: Map<string, string>;
}

const HEADER_LINES = HEADER.split("\n").length - 1;

function runMode(mode: Mode): ModeResult {
  const all = cases();
  const stmts = all.map((c) => c.stmt);
  const flags = ["--feature", "+call_result_access"];
  if (mode === "strict") flags.push("--strict");

  const file = join(DIR, `${mode}.st`);
  writeFileSync(file, HEADER + stmts.join("\n") + "\n" + FOOTER, "utf-8");
  // The report goes to a file: the CLI exits before a large piped stdout drains.
  const json = join(DIR, `${mode}.json`);
  const fd = openSync(json, "w");
  spawnSync("node", [CLI_PATH, "--check", "--json", file, ...flags], {
    stdio: ["ignore", fd, "inherit"],
    timeout: 300000,
  });
  closeSync(fd);
  const report = JSON.parse(readFileSync(json, "utf-8")) as {
    diagnostics: Diagnostic[];
  };
  const byLine = new Map<number, Diagnostic[]>();
  for (const d of report.diagnostics) {
    const idx = (d.line ?? 0) - HEADER_LINES - 1;
    if (idx < 0 || idx >= stmts.length) {
      throw new Error(
        `${mode}: diagnostic outside the statements: ${d.message}`,
      );
    }
    byLine.set(idx, [...(byLine.get(idx) ?? []), d]);
  }
  const verdictOf = (idx: number): Verdict => {
    const ds = byLine.get(idx) ?? [];
    if (ds.some((d) => d.severity === "error")) return "error";
    return ds.length > 0 ? "warning" : "ok";
  };
  const index = new Map(stmts.map((s, i) => [s, i]));
  const violations = new Map<string, string>();

  stmts.forEach((s, i) => {
    const errors = (byLine.get(i) ?? []).filter((d) => d.severity === "error");
    if (errors.length > 1) {
      violations.set(
        `(b) ${s}`,
        `${errors.length} errors: ${errors.map((e) => e.message).join(" | ")}`,
      );
    }
    const j = index.get(all[i]!.swapped);
    if (j !== undefined && j > i) {
      const vi = verdictOf(i);
      const vj = verdictOf(j);
      if (vi !== vj) {
        violations.set(`(c) ${s}`, `${vi} vs ${vj}: ${all[i]!.swapped}`);
      }
    }
  });

  // Accepted statements only, at their original lines, built until g++ is clean.
  const live = stmts.map((s, i) => verdictOf(i) !== "error");
  const accepted = live.filter((v) => v).length;
  let clean = false;
  for (let round = 0; round < 20 && !clean; round++) {
    const body = stmts.map((s, i) => (live[i] ? s : "")).join("\n");
    const src = join(DIR, `${mode}-accepted.st`);
    const cpp = join(DIR, `${mode}-accepted.cpp`);
    writeFileSync(src, HEADER + body + "\n" + FOOTER, "utf-8");
    const c = spawnSync(
      "node",
      [CLI_PATH, src, "-o", cpp, "--line-directives", ...flags],
      { encoding: "utf-8", timeout: 300000, maxBuffer: 256 * 1024 * 1024 },
    );
    if (c.status !== 0) {
      throw new Error(
        `${mode}: accepted statements no longer compile:\n${c.stdout}${c.stderr}`,
      );
    }
    const g = spawnSync(
      "g++",
      [
        `-std=${CXX_STD}`,
        "-fsyntax-only",
        "-w",
        `-I${RUNTIME_INCLUDE_PATH}`,
        `-I${DIR}`,
        cpp,
      ],
      { encoding: "utf-8", timeout: 300000, maxBuffer: 256 * 1024 * 1024 },
    );
    if (g.status === 0) {
      clean = true;
      break;
    }
    const text = g.stdout + g.stderr;
    const failing = new Set<number>();
    for (const m of text.matchAll(
      new RegExp(`${mode}-accepted\\.st:(\\d+):`, "g"),
    )) {
      const idx = Number(m[1]) - HEADER_LINES - 1;
      if (idx >= 0 && idx < stmts.length) failing.add(idx);
    }
    if (failing.size === 0) {
      throw new Error(
        `${mode}: g++ failed outside the statements:\n${text.slice(0, 4000)}`,
      );
    }
    for (const idx of failing) {
      live[idx] = false;
      const first = text
        .split("\n")
        .find(
          (l) =>
            l.includes(`accepted.st:${idx + HEADER_LINES + 1}:`) &&
            l.includes("error"),
        );
      violations.set(`(a) ${stmts[idx]}`, first ?? "(error in a template)");
    }
  }
  if (!clean) {
    throw new Error(`${mode}: g++ still fails after 20 rounds`);
  }
  return {
    cases: stmts.length,
    accepted,
    refused: stmts.length - accepted,
    violations,
  };
}

const update = process.env.UPDATE_S20_MATRIX_BASELINE === "1";
const updated: Partial<Record<Mode, string[]>> = {};

describe.skipIf(!hasGpp)("S20 item 7 selection matrix through the CLI", () => {
  for (const mode of ["default", "strict"] as const) {
    it(`${mode}: accepted builds, one error per statement, order-independent`, () => {
      const r = runMode(mode);
      const baseline = new Set(BASELINE[mode]);
      const added = [...r.violations.keys()].filter((k) => !baseline.has(k));
      const gone = [...baseline].filter((k) => !r.violations.has(k));
      console.log(
        `[s20 matrix] ${mode}: ${r.cases} cases, ${r.accepted} accepted, ${r.refused} refused, ${r.violations.size} violations (${baseline.size} in the baseline, ${added.length} new, ${gone.length} gone)`,
      );
      for (const k of added) {
        console.log(`[s20 matrix] ${mode} ${k} :: ${r.violations.get(k)}`);
      }
      if (update) {
        updated[mode] = [...r.violations.keys()].sort();
        writeFileSync(
          BASELINE_PATH,
          JSON.stringify({ ...BASELINE, ...updated }, null, 2) + "\n",
          "utf-8",
        );
        return;
      }
      expect(added).toEqual([]);
      // A fixed violation leaves the baseline
      expect(gone).toEqual([]);
    }, 600000);
  }
});
