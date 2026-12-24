// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * The files a CLI run writes: their names, and the check that none of them is
 * one of the files it reads.
 */
import { statSync } from "node:fs";
import { basename, dirname, extname, join, resolve } from "node:path";

/** The files a compile writes, as absolute paths. */
export interface CompileOutputs {
  cpp: string;
  header: string;
  /** With `--build` only. */
  build?: { main: string; object: string; binary: string };
}

function withoutExtension(path: string): string {
  const ext = extname(path);
  return ext === "" ? path : path.slice(0, -ext.length);
}

/**
 * The files compiling `input` writes. `output` is the `-o` value: the C++ goes
 * there, the header and the binary beside it under its name without the
 * extension. For a build a name without one is the binary's, the C++ gets `.cpp`.
 */
export function compileOutputs(
  input: string,
  output: string | undefined,
  build: boolean,
): CompileOutputs {
  const named = resolve(output ?? input);
  const stem = withoutExtension(named);
  const cpp =
    output === undefined || (build && stem === named) ? `${stem}.cpp` : named;
  const header = `${stem}.hpp`;
  if (!build) return { cpp, header };
  const folder = dirname(cpp);
  const main =
    basename(cpp).toLowerCase() === "main.cpp" ? "main_repl.cpp" : "main.cpp";
  return {
    cpp,
    header,
    build: {
      main: join(folder, main),
      object: join(folder, "isocline.o"),
      binary: process.platform === "win32" ? `${stem}.exe` : stem,
    },
  };
}

/** What identifies the file at `path`, links followed; undefined when there is none. */
function fileIdentity(path: string): string | undefined {
  try {
    const { dev, ino } = statSync(path, { bigint: true });
    return `${dev}:${ino}`;
  } catch {
    return undefined;
  }
}

/**
 * Why a run that reads `inputs` cannot write `outputs`: one of them is an input
 * (also through a link or another spelling), or two of them are one file.
 */
export function outputProblem(
  inputs: readonly string[],
  outputs: readonly string[],
): string | undefined {
  const read = new Map<string, string>();
  for (const input of inputs) {
    const id = fileIdentity(resolve(input));
    if (id !== undefined) read.set(id, input);
  }
  const written = new Set<string>();
  for (const output of outputs) {
    const id = fileIdentity(output);
    const input = id === undefined ? undefined : read.get(id);
    if (input !== undefined) {
      return `the output ${output} would overwrite the input file '${input}'`;
    }
    const key = output.toLowerCase();
    if (written.has(key)) {
      return `the output ${output} would be written twice, with different contents`;
    }
    written.add(key);
  }
  return undefined;
}
