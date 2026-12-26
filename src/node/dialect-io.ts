// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2025 Autonomy®
/**
 * File-system access for dialect profiles (`--dialect-file`, `--dialect-path`)
 * and the libraries they load.
 */
import { readFileSync, readdirSync, realpathSync } from "fs";
import { resolve } from "path";
import type { DialectIO } from "../dialect.js";
import { loadDialectLibraries } from "./library-loader.js";

export const nodeDialectIO: DialectIO = {
  readFile: (path) => readFileSync(path, "utf-8"),
  listDir: (dir) => readdirSync(dir),
  realPath: (path) => realpathSync.native(resolve(path)),
  foldCase: process.platform === "win32",
  libraries: (dialect) => loadDialectLibraries(dialect),
};
