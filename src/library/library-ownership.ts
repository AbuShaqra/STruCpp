// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * Top-level declaration and chunk ownership for shared multi-library group
 * compiles. Ownership comes only from explicit logical-file metadata or an
 * already-tagged declaration, never from a file name or basename.
 */

import type { CompilationUnit, VarBlock } from "../frontend/ast.js";
import type { CompileError, SourceSpan } from "../types.js";
import { extractChunkSlices } from "./library-chunks.js";
import type { LibraryGroupCompileMetadata } from "./library-group.js";

/** Kinds of top-level declarations in a shared group compile. */
export type LibraryTopLevelKind =
  | "program"
  | "function"
  | "functionBlock"
  | "interface"
  | "type"
  | "global"
  | "configuration"
  | "action"
  | "globalList";

/** One owned top-level declaration. */
export interface LibraryDeclarationOwner {
  kind: LibraryTopLevelKind;
  /** Declared name (upper-cased by the parser, except synthesized names). */
  name: string;
  library: string;
  fileName?: string;
  line: number;
  column: number;
}

/** Chunk marker kinds emitted by code generation. */
export type LibraryChunkKind =
  | "function"
  | "functionBlock"
  | "type"
  | "inlineGlobal";

/** One owned emitted chunk candidate. */
export interface LibraryChunkOwnership {
  kind: LibraryChunkKind;
  name: string;
  library: string;
  declarationKind: LibraryTopLevelKind;
  declarationName: string;
}

/** Reusable ownership API for phase 3 chunk and manifest partitioning. */
export interface LibraryGroupOwnership {
  readonly libraries: readonly string[];
  readonly sourceOwners: ReadonlyMap<string, string>;
  readonly declarations: readonly LibraryDeclarationOwner[];
  readonly chunks: readonly LibraryChunkOwnership[];
  ownerOfFile(fileName: string | undefined): string | undefined;
  ownerOfDeclaration(
    kind: LibraryTopLevelKind,
    name: string,
  ): string | undefined;
  ownerOfChunk(kind: string, name: string): string | undefined;
  declarationsOwnedBy(library: string): readonly LibraryDeclarationOwner[];
  chunksOwnedBy(library: string): readonly LibraryChunkOwnership[];
}

/** Concrete ownership index. */
export class LibraryOwnershipIndex implements LibraryGroupOwnership {
  private readonly declarationIndex = new Map<
    string,
    LibraryDeclarationOwner
  >();
  private readonly chunkIndex = new Map<string, LibraryChunkOwnership>();

  constructor(
    public readonly libraries: readonly string[],
    public readonly sourceOwners: ReadonlyMap<string, string>,
    public readonly declarations: readonly LibraryDeclarationOwner[],
    public readonly chunks: readonly LibraryChunkOwnership[] = [],
  ) {
    for (const declaration of declarations) {
      const key = `${declaration.kind}:${declaration.name.toUpperCase()}`;
      if (!this.declarationIndex.has(key)) {
        this.declarationIndex.set(key, declaration);
      }
    }
    for (const chunk of chunks) {
      this.chunkIndex.set(`${chunk.kind}:${chunk.name.toUpperCase()}`, chunk);
    }
  }

  ownerOfFile(fileName: string | undefined): string | undefined {
    return fileName === undefined ? undefined : this.sourceOwners.get(fileName);
  }

  ownerOfDeclaration(
    kind: LibraryTopLevelKind,
    name: string,
  ): string | undefined {
    return this.declarationIndex.get(`${kind}:${name.toUpperCase()}`)?.library;
  }

  declarationForChunk(
    kind: string,
    name: string,
  ): LibraryDeclarationOwner | undefined {
    const upper = name.toUpperCase();
    if (kind === "function") {
      return this.declarationIndex.get(`function:${upper}`);
    }
    if (kind === "functionBlock") {
      if (upper.startsWith("PROGRAM_")) {
        const program = this.declarationIndex.get(
          `program:${upper.slice("PROGRAM_".length)}`,
        );
        if (program !== undefined) return program;
      }
      return this.declarationIndex.get(`functionBlock:${upper}`);
    }
    if (kind === "type") {
      return (
        this.declarationIndex.get(`type:${upper}`) ??
        this.declarationIndex.get(`interface:${upper}`)
      );
    }
    if (kind === "inlineGlobal") {
      return this.declarationIndex.get(`global:${upper}`);
    }
    return undefined;
  }

  ownerOfChunk(kind: string, name: string): string | undefined {
    const stored = this.chunkIndex.get(`${kind}:${name.toUpperCase()}`);
    if (stored !== undefined) return stored.library;
    return this.declarationForChunk(kind, name)?.library;
  }

  declarationsOwnedBy(library: string): readonly LibraryDeclarationOwner[] {
    const upper = library.toUpperCase();
    return this.declarations.filter((d) => d.library.toUpperCase() === upper);
  }

  chunksOwnedBy(library: string): readonly LibraryChunkOwnership[] {
    const upper = library.toUpperCase();
    return this.chunks.filter((c) => c.library.toUpperCase() === upper);
  }
}

/** An ownership diagnostic at a declaration or source span. */
function atSpan(
  message: string,
  span: SourceSpan,
  library?: string,
): CompileError {
  return {
    message,
    line: span.startLine,
    column: span.startCol,
    severity: "error",
    ...(span.file !== undefined && span.file !== "" ? { file: span.file } : {}),
    ...(library !== undefined ? { library } : {}),
  };
}

interface OwnershipAssignment {
  ownership: LibraryOwnershipIndex;
  errors: CompileError[];
}

/**
 * Tag every top-level declaration with its explicit owning library and
 * build the ownership index. Reports a hard diagnostic at each declaration
 * or source whose owner cannot be determined or conflicts.
 */
export function assignLibraryGroupOwnership(
  ast: CompilationUnit,
  metadata: LibraryGroupCompileMetadata,
): OwnershipAssignment {
  const errors: CompileError[] = [];
  const canonicalByUpper = new Map<string, string>();
  for (const library of metadata.libraries) {
    canonicalByUpper.set(library.name.toUpperCase(), library.name);
  }

  const sourceOwners = new Map<string, string>();
  for (const owner of metadata.sourceOwners) {
    const canonical = canonicalByUpper.get(owner.library.toUpperCase());
    if (canonical === undefined) {
      errors.push({
        message: `Source file '${owner.fileName}' names unknown library '${owner.library}' in a multi-library group compile`,
        line: 1,
        column: 1,
        severity: "error",
        file: owner.fileName,
      });
      continue;
    }
    const prior = sourceOwners.get(owner.fileName);
    if (
      prior !== undefined &&
      prior.toUpperCase() !== canonical.toUpperCase()
    ) {
      errors.push({
        message: `Source file '${owner.fileName}' has conflicting owning libraries '${prior}' and '${canonical}' in a multi-library group compile`,
        line: 1,
        column: 1,
        severity: "error",
        file: owner.fileName,
      });
      continue;
    }
    sourceOwners.set(owner.fileName, canonical);
  }

  const declarations: LibraryDeclarationOwner[] = [];
  const resolveOwner = (
    node: { sourceSpan: SourceSpan; libraryOwner?: string },
    description: string,
  ): string | undefined => {
    const span = node.sourceSpan;
    const fileOwner =
      span.file !== undefined ? sourceOwners.get(span.file) : undefined;
    const tagged = node.libraryOwner;
    const canonicalTagged =
      tagged === undefined
        ? undefined
        : canonicalByUpper.get(tagged.toUpperCase());
    if (tagged !== undefined && canonicalTagged === undefined) {
      errors.push(
        atSpan(
          `Top-level ${description} names unknown owning library '${tagged}' in a multi-library group compile`,
          span,
        ),
      );
      return undefined;
    }
    if (
      canonicalTagged !== undefined &&
      fileOwner !== undefined &&
      canonicalTagged.toUpperCase() !== fileOwner.toUpperCase()
    ) {
      errors.push(
        atSpan(
          `Top-level ${description} is owned by library '${canonicalTagged}' but its source file is owned by '${fileOwner}'`,
          span,
          fileOwner,
        ),
      );
      return canonicalTagged;
    }
    if (canonicalTagged !== undefined) {
      node.libraryOwner = canonicalTagged;
      return canonicalTagged;
    }
    if (fileOwner !== undefined) {
      node.libraryOwner = fileOwner;
      return fileOwner;
    }
    if (span.file !== undefined && !sourceOwners.has(span.file)) {
      errors.push(
        atSpan(
          `Source file '${span.file}' has no owning library in a multi-library group compile (top-level ${description})`,
          span,
        ),
      );
    } else {
      errors.push(
        atSpan(
          `Cannot determine owning library for top-level ${description} in a multi-library group compile`,
          span,
        ),
      );
    }
    return undefined;
  };

  const pushDeclaration = (
    owner: string,
    kind: LibraryTopLevelKind,
    name: string,
    span: SourceSpan,
  ): void => {
    declarations.push({
      kind,
      name,
      library: owner,
      ...(span.file !== undefined && span.file !== ""
        ? { fileName: span.file }
        : {}),
      line: span.startLine,
      column: span.startCol,
    });
  };
  const addDeclaration = (
    node: { sourceSpan: SourceSpan; libraryOwner?: string },
    kind: LibraryTopLevelKind,
    name: string,
    span: SourceSpan = node.sourceSpan,
  ): void => {
    const owner = resolveOwner(node, `${kind} '${name}'`);
    if (owner === undefined) return;
    pushDeclaration(owner, kind, name, span);
  };

  for (const program of ast.programs) {
    addDeclaration(program, "program", program.name);
  }
  for (const fn of ast.functions) {
    addDeclaration(fn, "function", fn.name);
  }
  for (const fb of ast.functionBlocks) {
    addDeclaration(fb, "functionBlock", fb.name);
  }
  for (const iface of ast.interfaces) {
    if (iface.library !== undefined) continue;
    addDeclaration(iface, "interface", iface.name);
  }
  for (const type of ast.types) {
    if (type.systemType === true) continue;
    addDeclaration(type, "type", type.name);
  }
  for (const type of ast.referenceArrayAliases ?? []) {
    addDeclaration(type, "type", type.name);
  }
  for (const config of ast.configurations) {
    addDeclaration(config, "configuration", config.name);
  }
  for (const action of ast.actions) {
    addDeclaration(
      action,
      "action",
      action.owner !== undefined
        ? `${action.owner}.${action.name}`
        : action.name,
    );
  }

  const seenLists = new Set<string>();
  const addGlobals = (blocks: readonly VarBlock[]): void => {
    for (const block of blocks) {
      const blockOwner = resolveOwner(block, "global variable block");
      if (block.globalListName !== undefined && blockOwner !== undefined) {
        const key = `${block.globalListName.toUpperCase()}\u0000${blockOwner.toUpperCase()}`;
        if (!seenLists.has(key)) {
          seenLists.add(key);
          pushDeclaration(
            blockOwner,
            "globalList",
            block.globalListName,
            block.sourceSpan,
          );
        }
      }
      for (const decl of block.declarations) {
        const owner = resolveOwner(
          decl,
          `global declaration '${decl.names.join(", ")}'`,
        );
        if (owner === undefined) continue;
        decl.names.forEach((name, index) => {
          const span = decl.nameSpans?.[index] ?? decl.sourceSpan;
          pushDeclaration(owner, "global", name, span);
        });
      }
    }
  };
  addGlobals(ast.globalVarBlocks);
  for (const config of ast.configurations) {
    addGlobals(config.varBlocks);
  }

  const ownership = new LibraryOwnershipIndex(
    metadata.libraries.map((library) => library.name),
    sourceOwners,
    declarations,
  );
  return { ownership, errors };
}

const DUPLICATE_EXPORT_KINDS: ReadonlySet<LibraryTopLevelKind> = new Set([
  "program",
  "function",
  "functionBlock",
  "interface",
  "type",
  "global",
  "configuration",
]);

function locationOf(owner: LibraryDeclarationOwner): string {
  const prefix = owner.fileName !== undefined ? `${owner.fileName}:` : "";
  return `${prefix}${owner.line}:${owner.column}`;
}

/**
 * Refuse a name two member libraries export at top level. Same-library
 * duplicate names stay for semantic analysis to report as before.
 */
export function libraryGroupDuplicateExportErrors(
  ownership: LibraryGroupOwnership,
): CompileError[] {
  const errors: CompileError[] = [];
  const firstByName = new Map<string, LibraryDeclarationOwner>();
  for (const declaration of ownership.declarations) {
    if (!DUPLICATE_EXPORT_KINDS.has(declaration.kind)) continue;
    const key = declaration.name.toUpperCase();
    const first = firstByName.get(key);
    if (first === undefined) {
      firstByName.set(key, declaration);
      continue;
    }
    if (first.library.toUpperCase() === declaration.library.toUpperCase()) {
      continue;
    }
    errors.push({
      message:
        `Library '${declaration.library}' declares '${declaration.name}', which is already exported by library '${first.library}' ` +
        `(${locationOf(first)}); the conflicting declaration is at ${locationOf(declaration)}`,
      line: declaration.line,
      column: declaration.column,
      severity: "error",
      ...(declaration.fileName !== undefined
        ? { file: declaration.fileName }
        : {}),
      library: declaration.library,
    });
  }
  return errors;
}

/** Add owning-library attribution to diagnostics whose source file is known. */
export function attributeLibraryGroupDiagnostics(
  diagnostics: CompileError[],
  ownership: LibraryGroupOwnership | undefined,
): void {
  if (ownership === undefined) return;
  for (const diagnostic of diagnostics) {
    if (diagnostic.library !== undefined) continue;
    const library = ownership.ownerOfFile(diagnostic.file);
    if (library !== undefined) diagnostic.library = library;
  }
}

/** Markers' generated line (1-based) for a chunk candidate, 0 when not found. */
function markerLine(
  code: string,
  kind: string,
  name: string,
  lineEnding: string,
): number {
  const marker = `//@chunk:begin:${kind}:${name}`;
  const lines = code.split(lineEnding);
  const index = lines.findIndex((line) => line.trim() === marker);
  return index >= 0 ? index + 1 : 0;
}

/**
 * Map every emitted chunk candidate in `headerCode`/`cppCode` to its owning
 * library. A chunk with no determinable owner is a hard diagnostic.
 */
export function collectLibraryChunkOwnership(
  ownership: LibraryOwnershipIndex,
  headerCode: string,
  cppCode: string,
  lineEnding = "\n",
): { chunks: LibraryChunkOwnership[]; errors: CompileError[] } {
  const header = extractChunkSlices(headerCode, lineEnding);
  const cpp = extractChunkSlices(cppCode, lineEnding);
  const keys = [
    ...header.slices.keys(),
    ...[...cpp.slices.keys()].filter((key) => !header.slices.has(key)),
  ];
  const chunks: LibraryChunkOwnership[] = [];
  const errors: CompileError[] = [];
  for (const key of keys) {
    const slice = header.slices.get(key) ?? cpp.slices.get(key);
    if (slice === undefined) continue;
    const declaration = ownership.declarationForChunk(slice.kind, slice.name);
    if (declaration === undefined) {
      const line =
        markerLine(headerCode, slice.kind, slice.name, lineEnding) ||
        markerLine(cppCode, slice.kind, slice.name, lineEnding);
      errors.push({
        message: `Cannot determine owning library for emitted ${slice.kind} chunk '${slice.name}' in a multi-library group compile`,
        line,
        column: line > 0 ? 1 : 0,
        severity: "error",
      });
      continue;
    }
    chunks.push({
      kind: slice.kind,
      name: slice.name,
      library: declaration.library,
      declarationKind: declaration.kind,
      declarationName: declaration.name,
    });
  }
  return { chunks, errors };
}
