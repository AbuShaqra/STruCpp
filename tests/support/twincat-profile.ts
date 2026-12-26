// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/** The compile options that select `dialects/twincat3.json` itself: `iec-3` with its features also keeps the rules of iec-3. */
import { fileURLToPath } from "node:url";
import type { CompileOptions } from "../../src/index.js";
import { nodeDialectIO } from "../../src/node/dialect-io.js";

export const TWINCAT_PROFILE = {
  dialect: "twincat3",
  dialectFiles: [
    fileURLToPath(new URL("../../dialects/twincat3.json", import.meta.url)),
  ],
  dialectIO: nodeDialectIO,
} satisfies Partial<CompileOptions>;

/** The same profile without its libraries: the names mean the bundled IEC blocks, as before it loaded any. */
export const TWINCAT_WITHOUT_LIBRARIES = {
  ...TWINCAT_PROFILE,
  dialectIO: {
    ...nodeDialectIO,
    readFile: (path: string): string =>
      JSON.stringify({
        ...(JSON.parse(nodeDialectIO.readFile(path)) as object),
        libraries: [],
      }),
  },
} satisfies Partial<CompileOptions>;
