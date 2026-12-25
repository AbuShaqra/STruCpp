// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * INTERNAL declarations of a library (IEC 61131-3 Ed. 3, 6.9.2): open to
 * their own library only. Only a name the compiled source writes is checked,
 * never one a loaded library's declaration has: a block whose base, field or
 * parameter is INTERNAL to its library is used as before. A library that
 * names another library's is warned with the feature library_internal_access.
 * An archive older than the record (`internal`) refuses nothing.
 */

import type { ASTNode, CompilationUnit, TestFile } from "../frontend/ast.js";
import type { StlibArchive } from "../library/library-manifest.js";
import { STD_FUNCTIONS_LIBRARY } from "../library/library-manifest.js";
import { librarySpelling } from "../library/override-library.js";
import { withLibraryOverrides } from "../library/override-library.js";
import { withYieldedFunctions } from "../library/yield-library.js";
import type { CompileError } from "../types.js";
import type { NameLocator } from "./iec3-rules.js";
import {
  libraryStNamespace,
  type SiblingLibraryNamespace,
} from "./library-namespaces.js";
import {
  collectTestFileUses,
  collectUses,
  declaredNames,
  ownedBy,
  testFileDeclaredNames,
  UseCollector,
  type NamePosition,
  type NameRule,
} from "./library-name-uses.js";

type Kind = "function" | "type" | "global" | "enumeration value";

/** One declaration of a library, as far as its access goes. */
interface Declared {
  name: string;
  /** `INTERNAL FUNCTION 'F'`, `value 'e' of INTERNAL TYPE 'E'`, for the message. */
  what: string;
  kind: Kind;
  library: string;
  namespace: string;
  internal: boolean;
  /** Its name as the library's sources spell it, when `name` may not be. */
  archive?: StlibArchive;
}

/** Upper-cased name → the libraries' declarations of it, in load order. */
type Declarations = Map<string, Declared[]>;

function add(to: Declarations, declared: Declared): void {
  const upper = declared.name.toUpperCase();
  const list = to.get(upper) ?? [];
  list.push(declared);
  to.set(upper, list);
}

/** What `archives` declare, as analysis sees them. */
function archiveDeclarations(archives: readonly StlibArchive[]): Declarations {
  const result: Declarations = new Map();
  const effective = withLibraryOverrides(
    withYieldedFunctions(archives),
  ).archives;
  for (const archive of effective) {
    const m = archive.manifest;
    if (m.name === STD_FUNCTIONS_LIBRARY) continue;
    const at = {
      library: m.name,
      namespace: libraryStNamespace(archive),
      archive,
    };
    const all = (
      kind: Kind,
      what: string,
      entries: ReadonlyArray<{ name: string; internal?: true }>,
    ): void => {
      for (const e of entries) {
        add(result, {
          ...at,
          kind,
          what: `INTERNAL ${what} '${e.name}'`,
          name: e.name,
          internal: e.internal === true,
        });
      }
    };
    all("function", "FUNCTION", m.functions);
    all("type", "FUNCTION_BLOCK", m.functionBlocks);
    all("type", "INTERFACE", m.interfaces ?? []);
    all("type", "TYPE", m.types);
    all("global", "global variable", m.globals ?? []);
    for (const t of m.types) {
      if (t.qualifiedOnly === true) continue;
      for (const member of t.members ?? []) {
        add(result, {
          ...at,
          kind: "enumeration value",
          what: `value '${member.name}' of INTERNAL TYPE '${t.name}'`,
          name: member.name,
          internal: t.internal === true,
        });
      }
    }
  }
  return result;
}

/** What the libraries of a group declare. */
function groupDeclarations(
  ast: CompilationUnit,
  siblings: readonly SiblingLibraryNamespace[],
  ownerOf: (node: ASTNode) => string | undefined,
): Declarations {
  const result: Declarations = new Map();
  for (const sibling of siblings) {
    const own = ownedBy(ast, sibling.name.toUpperCase(), ownerOf);
    const at = { library: sibling.name, namespace: sibling.stNamespace };
    for (const [what, nodes] of [
      ["FUNCTION", own.functions],
      ["FUNCTION_BLOCK", own.functionBlocks],
      ["INTERFACE", own.interfaces],
      ["PROGRAM", own.programs],
      ["TYPE", own.types],
    ] as const) {
      for (const node of nodes) {
        const internal = node.access?.specifier === "INTERNAL";
        add(result, {
          ...at,
          kind: what === "FUNCTION" ? "function" : "type",
          what: `INTERNAL ${what} '${node.name}'`,
          name: node.name,
          internal,
        });
        if (
          node.kind !== "TypeDeclaration" ||
          node.definition.kind !== "EnumDefinition" ||
          node.qualifiedOnly === true
        ) {
          continue;
        }
        for (const member of node.definition.members) {
          add(result, {
            ...at,
            kind: "enumeration value",
            what: `value '${member.name}' of INTERNAL TYPE '${node.name}'`,
            name: member.name,
            internal,
          });
        }
      }
    }
  }
  return result;
}

const hasInternal = (declarations: Declarations): boolean =>
  [...declarations.values()].some((list) => list.some((d) => d.internal));

/** The kinds a name may be of at each position. */
const KINDS: Record<NamePosition, readonly Kind[]> = {
  type: ["type"],
  call: ["function"],
  path: ["type", "global"],
  value: ["type", "global", "function", "enumeration value"],
};

/** Tells of the uses of an INTERNAL declaration by `user`, a library other than `user` declaring it. */
function internalRule(
  declarations: Declarations,
  user: string | undefined,
): NameRule {
  const candidates = (upper: string, position: NamePosition): Declared[] =>
    (declarations.get(upper) ?? []).filter(
      (d) =>
        KINDS[position].includes(d.kind) &&
        d.library.toUpperCase() !== user?.toUpperCase(),
    );
  const message = (d: Declared, hint = ""): string =>
    (user === undefined
      ? `${d.what} of library '${d.library}' cannot be used: it is open to '${d.library}' only`
      : `Library '${user}' uses ${d.what} of library '${d.library}', which is open to '${d.library}' only`) +
    hint;
  const isValue = (d: Declared): boolean => d.kind === "enumeration value";
  return {
    bare: (upper, position) => {
      const list = candidates(upper, position);
      // The type a value is for chooses among enumerations: an open one may be meant
      if (list.some((d) => isValue(d) && !d.internal)) return undefined;
      const used = list.find((d) => !isValue(d)) ?? list[0];
      if (used?.internal !== true) return undefined;
      const open = list.find((d) => !d.internal);
      if (open === undefined) return message(used);
      const name =
        open.archive === undefined
          ? open.name
          : librarySpelling(open.archive, upper);
      return message(
        used,
        `. Write ${open.namespace}.${name} for that of '${open.library}'`,
      );
    },
    qualified: (namespace, upper, position) => {
      const named = candidates(upper, position).filter(
        (d) => d.namespace.toUpperCase() === namespace,
      );
      const [first] = named;
      return first !== undefined && named.every((d) => d.internal)
        ? message(first)
        : undefined;
    },
  };
}

/** Upper-cased namespace → the upper-cased names `NS.X` reaches, enumeration values too. */
function namespacesOf(declarations: Declarations): Map<string, Set<string>> {
  const result = new Map<string, Set<string>>();
  for (const [upper, list] of declarations) {
    for (const { namespace } of list) {
      const ns = namespace.toUpperCase();
      const names = result.get(ns) ?? new Set<string>();
      names.add(upper);
      result.set(ns, names);
    }
  }
  return result;
}

/**
 * The uses in `ast` of what `archives` declare INTERNAL. `library` is the
 * library being compiled, undefined for a program.
 */
export function internalLibraryNameUses(
  ast: CompilationUnit,
  archives: readonly StlibArchive[],
  library: string | undefined,
  locate?: NameLocator,
): CompileError[] {
  const declarations = archiveDeclarations(archives);
  if (!hasInternal(declarations)) return [];
  const c = new UseCollector(
    internalRule(declarations, library),
    namespacesOf(declarations),
    declaredNames(ast),
    locate,
  );
  collectUses(c, ast, ast, archives);
  return c.warnings;
}

/** The uses, in a group compile, of what another library of the group or an archive declares INTERNAL. */
export function siblingInternalNameUses(
  ast: CompilationUnit,
  siblings: readonly SiblingLibraryNamespace[],
  ownerOf: (node: ASTNode) => string | undefined,
  archives: readonly StlibArchive[],
  locate?: NameLocator,
): CompileError[] {
  // A library of the group comes before an archive
  const declarations = groupDeclarations(ast, siblings, ownerOf);
  for (const list of archiveDeclarations(archives).values()) {
    for (const d of list) add(declarations, d);
  }
  if (!hasInternal(declarations)) return [];
  const namespaces = namespacesOf(declarations);
  return siblings.flatMap((sibling) => {
    const view = ownedBy(ast, sibling.name.toUpperCase(), ownerOf);
    const c = new UseCollector(
      internalRule(declarations, sibling.name),
      namespaces,
      declaredNames(view),
      locate,
    );
    collectUses(c, view, ast, archives);
    return c.warnings;
  });
}

/** The same uses in a `--test` file, which is outside every loaded library. */
export function testFileInternalNameUses(
  testFile: TestFile,
  archives: readonly StlibArchive[],
  sourceAst: CompilationUnit | undefined,
  locate?: NameLocator,
): CompileError[] {
  const declarations = archiveDeclarations(archives);
  if (!hasInternal(declarations)) return [];
  const c = new UseCollector(
    internalRule(declarations, undefined),
    namespacesOf(declarations),
    testFileDeclaredNames(testFile, sourceAst),
    locate,
  );
  collectTestFileUses(c, testFile);
  return c.warnings;
}
