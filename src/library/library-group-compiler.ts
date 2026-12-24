// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * Shared compilation of a multi-library group: all member sources compile in
 * one `compile()` call with explicit source ownership, sibling namespace
 * resolution and per-declaration/per-chunk ownership.
 */

import { analyze, compile } from "../index.js";
import type { CompileError, CompileOptions, CompileResult } from "../types.js";
import type { LibraryCompileError } from "./library-manifest.js";
import type { CompileLibrariesOptions } from "./library-compiler.js";
import { nativeLanguageFor } from "./native-sources.js";
import {
  libraryGroupCompileMetadata,
  validateLibraryGroupSources,
  type LibraryGroupCompileMetadata,
  type LibraryGroupManifest,
  type LibraryGroupSourceFile,
} from "./library-group.js";
import {
  LibraryOwnershipIndex,
  type LibraryChunkOwnership,
  type LibraryDeclarationOwner,
  type LibraryGroupOwnership,
} from "./library-ownership.js";

// Keep the compiler's exported type names available from this module too.
export type { LibraryGroupSourceFile } from "./library-group.js";

/** Internal options for compiling a multi-library group. */
export type LibraryGroupCompileOptions = CompileLibrariesOptions & {
  /** C++ names for declarations that cannot keep their declared name. */
  ownCppNames?: Readonly<Record<string, string>>;
  /** Parse and analyse only: no C++, so no chunks and no declaration owners. */
  analyzeOnly?: boolean;
};

/** Result of the shared multi-library group compile. */
export interface LibraryGroupCompileResult {
  success: boolean;
  /** Validated manifest, present when manifest and source coverage were valid. */
  manifest?: LibraryGroupManifest;
  /** Raw shared compile result (AST, symbol tables, code, diagnostics). */
  compileResult: CompileResult;
  /** Alias of {@link compileResult}. */
  raw: CompileResult;
  /** Ownership API for archive partitioning. */
  ownership: LibraryGroupOwnership;
  /** Explicit logical source file -> owning library name. */
  fileOwners: ReadonlyMap<string, string>;
  /** Every top-level declaration and its owning library. */
  declarations: readonly LibraryDeclarationOwner[];
  /** Every emitted chunk candidate and its owning library. */
  chunks: readonly LibraryChunkOwnership[];
  errors: LibraryCompileError[];
  warnings: LibraryCompileError[];
}

function emptyCompileResult(errors: CompileError[] = []): CompileResult {
  return {
    success: false,
    cppFiles: [],
    cppCode: "",
    headerCode: "",
    lineMap: new Map(),
    headerLineMap: new Map(),
    errors,
    warnings: [],
  };
}

function sourceOwnersMap(
  metadata: LibraryGroupCompileMetadata,
): Map<string, string> {
  const owners = new Map<string, string>();
  for (const entry of metadata.sourceOwners)
    owners.set(entry.fileName, entry.library);
  return owners;
}

function emptyOwnership(
  metadata: LibraryGroupCompileMetadata,
): LibraryOwnershipIndex {
  return new LibraryOwnershipIndex(
    metadata.libraries.map((library) => library.name),
    sourceOwnersMap(metadata),
    [],
  );
}

function toGroupError(
  error: CompileError,
  ownership: LibraryGroupOwnership | undefined,
): LibraryCompileError {
  const entry: LibraryCompileError = {
    message: error.message,
    line: error.line,
    column: error.column,
  };
  if (error.file !== undefined) entry.file = error.file;
  if (error.suggestion !== undefined) entry.suggestion = error.suggestion;
  if (error.library !== undefined) entry.library = error.library;
  else {
    const library = ownership?.ownerOfFile(error.file);
    if (library !== undefined) entry.library = library;
  }
  return entry;
}

function compileOptionsForGroup(
  primary: LibraryGroupSourceFile,
  additional: readonly LibraryGroupSourceFile[],
  metadata: LibraryGroupCompileMetadata,
  options: LibraryGroupCompileOptions,
): Partial<CompileOptions> {
  const compileOpts: Partial<CompileOptions> = {
    fileName: primary.fileName,
    emitChunkMarkers: true,
    cppNamesAsDeclared: true,
    libraryGroup: metadata,
  };
  if (additional.length > 0) {
    compileOpts.additionalSources = additional.map((source) => ({
      fileName: source.fileName,
      source: source.source,
    }));
  }
  if (options.strict === true) compileOpts.strict = true;
  if (options.dialect !== undefined) compileOpts.dialect = options.dialect;
  if (options.dialectFiles) compileOpts.dialectFiles = options.dialectFiles;
  if (options.dialectPath) compileOpts.dialectPath = options.dialectPath;
  if (options.features) compileOpts.features = options.features;
  if (options.dialectIO) compileOpts.dialectIO = options.dialectIO;
  if (options.pragmaDefines) compileOpts.pragmaDefines = options.pragmaDefines;
  if (options.dependencies !== undefined) {
    compileOpts.libraries = options.dependencies;
  }
  if (options.globalConstants) {
    compileOpts.globalConstants = options.globalConstants;
  }
  if (options.ownCppNames !== undefined) {
    compileOpts.ownCppNames = options.ownCppNames;
  }
  return compileOpts;
}

/**
 * Compile every library of a group in one shared compile pass and return the
 * raw compile result plus declaration/chunk ownership. Archive packaging is
 * not performed here.
 */
export function compileLibraryGroup(
  manifest: unknown,
  sources: readonly LibraryGroupSourceFile[],
  options: LibraryGroupCompileOptions = {},
): LibraryGroupCompileResult {
  const validation = validateLibraryGroupSources(manifest, sources);
  if (validation.manifest === undefined || validation.errors.length > 0) {
    const metadata: LibraryGroupCompileMetadata = {
      libraries: [],
      sourceOwners: [],
    };
    const ownership = emptyOwnership(metadata);
    const raw = emptyCompileResult();
    return {
      success: false,
      compileResult: raw,
      raw,
      ownership,
      fileOwners: ownership.sourceOwners,
      declarations: [],
      chunks: [],
      errors: validation.errors,
      warnings: [],
    };
  }

  const group = validation.manifest;
  const metadata = libraryGroupCompileMetadata(group);
  const sourceByKey = new Map(
    sources.map((source) => [
      `${source.library.toUpperCase()}\u0000${source.fileName}`,
      source,
    ]),
  );
  const ordered: LibraryGroupSourceFile[] = [];
  for (const library of group.libraries) {
    for (const fileName of library.files) {
      const source = sourceByKey.get(
        `${library.name.toUpperCase()}\u0000${fileName}`,
      );
      if (source !== undefined) ordered.push(source);
    }
  }
  const nativeFile = ordered.find(
    (source) => nativeLanguageFor(source.fileName) !== null,
  );
  if (nativeFile !== undefined) {
    const metadataForNative = libraryGroupCompileMetadata(group);
    const ownership = emptyOwnership(metadataForNative);
    const raw = emptyCompileResult();
    return {
      success: false,
      manifest: group,
      compileResult: raw,
      raw,
      ownership,
      fileOwners: ownership.sourceOwners,
      declarations: [],
      chunks: [],
      errors: [
        {
          message:
            `native source file '${nativeFile.fileName}' of library ` +
            `'${nativeFile.library}' is not supported in a multi-library group compile`,
          file: nativeFile.fileName,
          library: nativeFile.library,
        },
      ],
      warnings: [],
    };
  }
  if (ordered.length === 0) {
    const ownership = emptyOwnership(metadata);
    const raw = emptyCompileResult();
    return {
      success: false,
      manifest: group,
      compileResult: raw,
      raw,
      ownership,
      fileOwners: ownership.sourceOwners,
      declarations: [],
      chunks: [],
      errors: [
        { message: "multi-library compilation has no source files to compile" },
      ],
      warnings: [],
    };
  }

  const primary = ordered[0]!;
  const additional = ordered.slice(1);
  const compileOptions = compileOptionsForGroup(
    primary,
    additional,
    metadata,
    options,
  );
  let compileResult: CompileResult;
  if (options.analyzeOnly === true) {
    const { errors, warnings } = analyze(primary.source, compileOptions);
    compileResult = { ...emptyCompileResult(errors), warnings };
    compileResult.success = errors.length === 0;
  } else {
    compileResult = compile(primary.source, compileOptions);
  }

  let ownership: LibraryOwnershipIndex;
  if (compileResult.libraryOwnership !== undefined) {
    const existing = compileResult.libraryOwnership;
    ownership =
      existing instanceof LibraryOwnershipIndex
        ? existing
        : new LibraryOwnershipIndex(
            existing.libraries,
            existing.sourceOwners,
            existing.declarations,
            existing.chunks,
          );
  } else {
    ownership = emptyOwnership(metadata);
  }

  const errors = compileResult.errors.map((error) =>
    toGroupError(error, ownership),
  );
  const warnings = compileResult.warnings.map((warning) =>
    toGroupError(warning, ownership),
  );
  const success = compileResult.success && errors.length === 0;
  compileResult.libraryOwnership = ownership;
  return {
    success,
    manifest: group,
    compileResult,
    raw: compileResult,
    ownership,
    fileOwners: ownership.sourceOwners,
    declarations: ownership.declarations,
    chunks: ownership.chunks,
    errors,
    warnings,
  };
}
