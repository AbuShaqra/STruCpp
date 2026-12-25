// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * Top-level declaration and chunk ownership for shared multi-library group
 * compiles. Ownership comes only from explicit logical-file metadata or an
 * already-tagged declaration, never from a file name or basename.
 */

import type { CompilationUnit, VarBlock } from "../frontend/ast.js";
import type { CompileError, SourceSpan } from "../types.js";
import { libraryGlobalsFbInitName } from "../semantic/fb-init.js";
import { staticDefinitionsBlock } from "../semantic/static-variables.js";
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

/** How an emitted chunk arose: a declaration, a PROGRAM C++ class, or a synthesized global FB_init function. */
export type LibraryChunkOrigin = "declaration" | "program" | "fbInitGlobals";

/** One owned emitted chunk candidate. */
export interface LibraryChunkOwnership {
  kind: LibraryChunkKind;
  name: string;
  library: string;
  declarationKind: LibraryTopLevelKind;
  declarationName: string;
  origin: LibraryChunkOrigin;
}

/** Reusable ownership API for chunk and manifest partitioning. */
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
      const key = `${chunk.kind}:${chunk.name}`;
      if (!this.chunkIndex.has(key)) this.chunkIndex.set(key, chunk);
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
    const exact = this.chunkIndex.get(`${kind}:${name}`);
    if (exact !== undefined) return exact.library;
    const upper = `${kind}:${name.toUpperCase()}`;
    const matches = this.chunks.filter(
      (chunk) => `${chunk.kind}:${chunk.name.toUpperCase()}` === upper,
    );
    if (matches.length === 1) return matches[0]!.library;
    if (matches.length > 1) return undefined;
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
 * Refuse a name one member library exports more than once at top level.
 * A name several member libraries declare is allowed (each archive owns its
 * own declaration under a library-scoped C++ name); same-library duplicates
 * stay refused.
 */
export function libraryGroupDuplicateExportErrors(
  ownership: LibraryGroupOwnership,
): CompileError[] {
  const byLibraryName = new Map<string, LibraryDeclarationOwner[]>();
  const byName = new Map<string, LibraryDeclarationOwner[]>();
  for (const declaration of ownership.declarations) {
    if (!DUPLICATE_EXPORT_KINDS.has(declaration.kind)) continue;
    const upper = declaration.name.toUpperCase();
    const key = `${declaration.library.toUpperCase()}\u0000${upper}`;
    const list = byLibraryName.get(key) ?? [];
    list.push(declaration);
    byLibraryName.set(key, list);
    const all = byName.get(upper) ?? [];
    all.push(declaration);
    byName.set(upper, all);
  }
  const errors: CompileError[] = [];
  for (const list of byLibraryName.values()) {
    if (list.length < 2) continue;
    // Global type/value namespace separation lets one library declare a global
    // beside a TYPE or FUNCTION_BLOCK of the same name.
    if (
      list.length === 2 &&
      list.some((d) => d.kind === "global") &&
      list.some((d) => d.kind === "type" || d.kind === "functionBlock")
    ) {
      continue;
    }
    const first = list[0]!;
    for (const declaration of list.slice(1)) {
      errors.push({
        message:
          `Library '${declaration.library}' declares '${declaration.name}', which it already exports ` +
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
  }
  // PROGRAM and CONFIGURATION names are not part of the shared-declaration
  // model: a cross-library duplicate of either keeps the earlier refusal.
  for (const list of byName.values()) {
    if (!list.some((d) => d.kind === "program" || d.kind === "configuration")) {
      continue;
    }
    const first = list[0]!;
    for (const declaration of list.slice(1)) {
      if (declaration.library.toUpperCase() === first.library.toUpperCase()) {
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

/** The first generated line (1-based) of each chunk's begin marker, by `kind:name`. */
function markerLines(code: string, lineEnding: string): Map<string, number> {
  const prefix = "//@chunk:begin:";
  const lines = new Map<string, number>();
  code.split(lineEnding).forEach((line, i) => {
    const text = line.trim();
    if (!text.startsWith(prefix)) return;
    const key = text.slice(prefix.length);
    if (!lines.has(key)) lines.set(key, i + 1);
  });
  return lines;
}

/** Extra compiler facts needed to resolve chunks without inferring origins from names. */
export interface LibraryChunkOwnershipOptions {
  /** Emitted AST (names after runtime-collision renaming, group ownership tags). */
  ast?: CompilationUnit;
  /** Libraries whose synthesized global FB_init chunks code generation emitted. */
  fbInitGlobalsLibraries?: readonly string[];
}

interface ChunkOriginCandidate extends LibraryChunkOwnership {
  fileName?: string;
  line: number;
  column: number;
}

function describeChunkCandidate(candidate: ChunkOriginCandidate): string {
  if (candidate.origin === "program") {
    return `program '${candidate.declarationName}'`;
  }
  if (candidate.origin === "fbInitGlobals") {
    return "synthesized global FB_init function";
  }
  return `${candidate.declarationKind} '${candidate.declarationName}'`;
}

function buildChunkOriginCandidates(
  ownership: LibraryOwnershipIndex,
  options: LibraryChunkOwnershipOptions | undefined,
): {
  byUpper: Map<string, ChunkOriginCandidate[]>;
  collisionKeys: Set<string>;
  errors: CompileError[];
} {
  const byUpper = new Map<string, ChunkOriginCandidate[]>();
  const errors: CompileError[] = [];
  const add = (candidate: ChunkOriginCandidate): void => {
    const key = `${candidate.kind}:${candidate.name.toUpperCase()}`;
    const list = byUpper.get(key) ?? [];
    list.push(candidate);
    byUpper.set(key, list);
  };
  const spanOf = (
    span: SourceSpan,
  ): { fileName?: string; line: number; column: number } => ({
    ...(span.file !== undefined && span.file !== ""
      ? { fileName: span.file }
      : {}),
    line: span.startLine,
    column: span.startCol,
  });
  const addDecl = (
    kind: LibraryChunkKind,
    name: string,
    declarationKind: LibraryTopLevelKind,
    declarationName: string,
    library: string | undefined,
    span: SourceSpan,
    origin: LibraryChunkOrigin = "declaration",
  ): void => {
    if (library === undefined) return;
    add({
      kind,
      name,
      library,
      declarationKind,
      declarationName,
      origin,
      ...spanOf(span),
    });
  };
  const ast = options?.ast;
  if (ast !== undefined) {
    const ownerOf = (
      node: { sourceSpan: SourceSpan; libraryOwner?: string },
      kind: LibraryTopLevelKind,
      name: string,
    ): string | undefined =>
      node.libraryOwner ?? ownership.ownerOfDeclaration(kind, name);
    for (const fn of ast.functions) {
      addDecl(
        "function",
        fn.name,
        "function",
        fn.name,
        ownerOf(fn, "function", fn.name),
        fn.sourceSpan,
      );
    }
    for (const fb of ast.functionBlocks) {
      addDecl(
        "functionBlock",
        fb.name,
        "functionBlock",
        fb.name,
        ownerOf(fb, "functionBlock", fb.name),
        fb.sourceSpan,
      );
    }
    for (const program of ast.programs) {
      const owner = ownerOf(program, "program", program.name);
      addDecl(
        "functionBlock",
        `Program_${program.name}`,
        "program",
        program.name,
        owner,
        program.sourceSpan,
        "program",
      );
    }
    for (const type of ast.types) {
      if (type.systemType === true) continue;
      addDecl(
        "type",
        type.name,
        "type",
        type.name,
        ownerOf(type, "type", type.name),
        type.sourceSpan,
      );
    }
    for (const itf of ast.interfaces) {
      if (itf.library !== undefined) continue;
      addDecl(
        "type",
        itf.name,
        "interface",
        itf.name,
        ownerOf(itf, "interface", itf.name),
        itf.sourceSpan,
      );
    }
    for (const block of ast.globalVarBlocks) {
      for (const decl of block.declarations) {
        for (let index = 0; index < decl.names.length; index++) {
          const name = decl.names[index]!;
          const owner =
            decl.libraryOwner ??
            block.libraryOwner ??
            ownership.ownerOfDeclaration("global", name);
          addDecl(
            "inlineGlobal",
            name,
            "global",
            name,
            owner,
            decl.nameSpans?.[index] ?? decl.sourceSpan,
          );
        }
      }
    }
  } else {
    for (const declaration of ownership.declarations) {
      if (declaration.kind === "function") {
        add({
          kind: "function",
          name: declaration.name,
          library: declaration.library,
          declarationKind: "function",
          declarationName: declaration.name,
          origin: "declaration",
          ...(declaration.fileName !== undefined
            ? { fileName: declaration.fileName }
            : {}),
          line: declaration.line,
          column: declaration.column,
        });
      } else if (declaration.kind === "functionBlock") {
        add({
          kind: "functionBlock",
          name: declaration.name,
          library: declaration.library,
          declarationKind: "functionBlock",
          declarationName: declaration.name,
          origin: "declaration",
          ...(declaration.fileName !== undefined
            ? { fileName: declaration.fileName }
            : {}),
          line: declaration.line,
          column: declaration.column,
        });
      } else if (declaration.kind === "program") {
        add({
          kind: "functionBlock",
          name: `Program_${declaration.name}`,
          library: declaration.library,
          declarationKind: "program",
          declarationName: declaration.name,
          origin: "program",
          ...(declaration.fileName !== undefined
            ? { fileName: declaration.fileName }
            : {}),
          line: declaration.line,
          column: declaration.column,
        });
      } else if (
        declaration.kind === "type" ||
        declaration.kind === "interface"
      ) {
        add({
          kind: "type",
          name: declaration.name,
          library: declaration.library,
          declarationKind: declaration.kind,
          declarationName: declaration.name,
          origin: "declaration",
          ...(declaration.fileName !== undefined
            ? { fileName: declaration.fileName }
            : {}),
          line: declaration.line,
          column: declaration.column,
        });
      } else if (declaration.kind === "global") {
        add({
          kind: "inlineGlobal",
          name: declaration.name,
          library: declaration.library,
          declarationKind: "global",
          declarationName: declaration.name,
          origin: "declaration",
          ...(declaration.fileName !== undefined
            ? { fileName: declaration.fileName }
            : {}),
          line: declaration.line,
          column: declaration.column,
        });
      }
    }
  }
  for (const library of options?.fbInitGlobalsLibraries ?? []) {
    const name = libraryGlobalsFbInitName(library);
    add({
      kind: "function",
      name,
      library,
      declarationKind: "function",
      declarationName: name,
      origin: "fbInitGlobals",
      line: 0,
      column: 0,
    });
  }

  const collisionKeys = new Set<string>();
  for (const [key, list] of byUpper) {
    if (list.length < 2) continue;
    collisionKeys.add(key);
    const first = list[0]!;
    for (const other of list.slice(1)) {
      const diagnostic =
        first.origin === "fbInitGlobals" && other.origin !== "fbInitGlobals"
          ? other
          : other.origin === "fbInitGlobals" && first.origin !== "fbInitGlobals"
            ? first
            : other;
      errors.push({
        message:
          `Emitted chunk key '${first.kind}:${first.name}' ` +
          `(${describeChunkCandidate(first)} of library '${first.library}') ` +
          `collides case-insensitively with '${other.kind}:${other.name}' ` +
          `(${describeChunkCandidate(other)} of library '${other.library}') ` +
          "in a multi-library group compile",
        line: diagnostic.line,
        column: diagnostic.column,
        severity: "error",
        ...(diagnostic.fileName !== undefined
          ? { file: diagnostic.fileName }
          : {}),
        library: diagnostic.library,
      });
    }
  }
  return { byUpper, collisionKeys, errors };
}

/**
 * Map every emitted chunk candidate in `headerCode`/`cppCode` to its owning
 * library. A chunk with no explicit origin or determinable owner is a hard
 * diagnostic; duplicate chunk keys are refused before partitioning.
 */
export function collectLibraryChunkOwnership(
  ownership: LibraryOwnershipIndex,
  headerCode: string,
  cppCode: string,
  lineEnding = "\n",
  options?: LibraryChunkOwnershipOptions,
): { chunks: LibraryChunkOwnership[]; errors: CompileError[] } {
  const header = extractChunkSlices(headerCode, lineEnding);
  const cpp = extractChunkSlices(cppCode, lineEnding);
  const candidates = buildChunkOriginCandidates(ownership, options);
  const errors = [...candidates.errors];

  for (const duplicate of [...header.duplicates, ...cpp.duplicates]) {
    const upper = `${duplicate.kind}:${duplicate.name.toUpperCase()}`;
    if (candidates.collisionKeys.has(upper)) continue;
    const candidate = candidates.byUpper.get(upper)?.[0];
    errors.push({
      message:
        `Duplicate emitted ${duplicate.kind} chunk '${duplicate.name}' ` +
        "in a multi-library group compile",
      line: duplicate.line,
      column: 1,
      severity: "error",
      ...(candidate !== undefined ? { library: candidate.library } : {}),
    });
  }

  const keys = [
    ...header.slices.keys(),
    ...[...cpp.slices.keys()].filter((key) => !header.slices.has(key)),
  ];
  const headerMarkers = markerLines(headerCode, lineEnding);
  const cppMarkers = markerLines(cppCode, lineEnding);
  const slicesByUpper = new Map<
    string,
    Array<{ kind: string; name: string; line: number }>
  >();
  for (const key of keys) {
    const slice = header.slices.get(key) ?? cpp.slices.get(key);
    if (slice === undefined) continue;
    const upper = `${slice.kind}:${slice.name.toUpperCase()}`;
    const line = headerMarkers.get(key) ?? cppMarkers.get(key) ?? 0;
    const list = slicesByUpper.get(upper) ?? [];
    list.push({ kind: slice.kind, name: slice.name, line });
    slicesByUpper.set(upper, list);
  }
  for (const [upper, entries] of slicesByUpper) {
    if (entries.length < 2 || candidates.collisionKeys.has(upper)) continue;
    candidates.collisionKeys.add(upper);
    const first = entries[0]!;
    const second = entries[1]!;
    const owners = candidates.byUpper.get(upper) ?? [];
    const firstOwner = owners[0]?.library;
    const secondOwner = owners[1]?.library;
    errors.push({
      message:
        `Emitted chunk keys '${first.kind}:${first.name}' ` +
        `(library '${firstOwner ?? "unknown"}') and ` +
        `'${second.kind}:${second.name}' ` +
        `(library '${secondOwner ?? "unknown"}') collide ` +
        "case-insensitively in a multi-library group compile",
      line: second.line,
      column: 1,
      severity: "error",
      ...(secondOwner !== undefined ? { library: secondOwner } : {}),
    });
  }
  if (errors.length > 0) return { chunks: [], errors };

  const chunks: LibraryChunkOwnership[] = [];
  for (const key of keys) {
    const slice = header.slices.get(key) ?? cpp.slices.get(key);
    if (slice === undefined) continue;
    const upper = `${slice.kind}:${slice.name.toUpperCase()}`;
    // The definitions of a block's VAR_STAT variables belong to the block
    const block =
      slice.kind === "inlineGlobal"
        ? staticDefinitionsBlock(slice.name)
        : undefined;
    const list = candidates.byUpper.get(
      block === undefined ? upper : `functionBlock:${block.toUpperCase()}`,
    );
    const candidate = list?.length === 1 ? list[0] : undefined;
    if (candidate === undefined) {
      const line = headerMarkers.get(key) ?? cppMarkers.get(key) ?? 0;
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
      library: candidate.library,
      declarationKind: candidate.declarationKind,
      declarationName: candidate.declarationName,
      origin: candidate.origin,
    });
  }
  return { chunks, errors };
}
