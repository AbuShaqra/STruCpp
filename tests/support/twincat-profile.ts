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
