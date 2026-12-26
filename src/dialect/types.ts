// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * Types shared by the dialect feature registry, built-in profiles and the
 * profile resolver.
 */

import type { FeatureId } from "./features.js";
import type { StlibArchive } from "../library/library-manifest.js";

/** One dialect feature's metadata; `id` equals its key in `FEATURES`. */
export interface FeatureDef {
  /** The feature id, equal to its key in `FEATURES`. */
  readonly id: string;
  /** One-line user-facing summary for docs and CLI help. */
  readonly summary: string;
  /** Markdown description for the docs feature table; defaults to {@link summary}. */
  readonly docs?: string;
  /** User-facing construct spellings used in gate messages. */
  readonly constructs: readonly string[];
  /** The library the feature loads, as a profile's `libraries` do. */
  readonly library?: string;
}

/** A named set of features a compile may enable, plus reserved semantics. */
export interface DialectProfile {
  id: string;
  name: string;
  extends?: string;
  features: FeatureId[];
  /** Names of the libraries every compile under the profile loads. */
  libraries?: string[];
  semantics: Record<string, never>;
}

export interface DialectRequest {
  /** Profile id to select, or a profile object (validated, loaded and selected). */
  dialect?: string | DialectProfile;
  /** Profile files to load; one file and no `dialect` selects it. */
  dialectFiles?: string[];
  /** Folders whose `*.json` files are all loaded and validated. */
  dialectPath?: string[];
  /** `+id`, `-id` or `id` (= `+id`), applied in order after the profile. */
  features?: string[];
}

export interface ResolvedDialect {
  /** Selected profile id, or null when none is selected. */
  id: string | null;
  features: Set<FeatureId>;
  /** Names of the libraries the profile loads, those it inherits first. */
  libraries: string[];
  /** Every profile read from files, folders or the request (never a built-in). */
  loaded: DialectProfile[];
  /**
   * Problems that did not stop the resolution: a `--dialect-path` profile
   * that is not selected and cannot be loaded, or several profile files and
   * no selection.
   */
  warnings: string[];
}

/** File access used to read profiles (fs-backed on Node). */
export interface DialectIO {
  readFile: (path: string) => string;
  /** Entry names (not paths) in a folder. */
  listDir: (dir: string) => string[];
  /** The canonical path of a file or folder, so one reached twice is loaded once. */
  realPath?: (path: string) => string;
  /** Paths differing only in letter case name one file (true on Windows). */
  foldCase?: boolean;
  /** The archives of the libraries a dialect loads; throws an Error for one it cannot find. */
  libraries?: (
    dialect: Pick<ResolvedDialect, "id" | "libraries">,
  ) => StlibArchive[];
}
