// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * What the EXTENDS and IMPLEMENTS clauses of FUNCTION_BLOCKs and INTERFACEs
 * name, METHODs and PROPERTYs declared twice, and SUPER without a base.
 */
import { walkAST } from "../ast-utils.js";
import type {
  CompilationUnit,
  FunctionBlockDeclaration,
  FunctionCallExpression,
  InterfaceDeclaration,
  MethodDeclaration,
  PropertyDeclaration,
  VariableExpression,
} from "../frontend/ast.js";
import type { SourceSpan } from "../types.js";

type Report = (message: string, span: SourceSpan) => void;

/**
 * Write the FUNCTION_BLOCK or INTERFACE a TYPE alias stands for into the
 * EXTENDS and IMPLEMENTS clauses naming the alias, so every later pass finds
 * the base. `libraryAlias` gives what a library's alias names, by its
 * upper-case name. An alias of anything else stays as written.
 */
export function resolveClauseAliases(
  ast: CompilationUnit,
  libraryAlias: (upper: string) => string | undefined,
  isLibraryPou: (upper: string) => boolean,
): void {
  const pous = new Map(
    [...ast.functionBlocks, ...ast.interfaces].map((d) => [
      d.name.toUpperCase(),
      d.name,
    ]),
  );
  const types = new Map(ast.types.map((t) => [t.name.toUpperCase(), t]));
  const resolve = (written: string): string => {
    let name = written;
    const seen = new Set<string>();
    for (;;) {
      const upper = name.toUpperCase();
      if (pous.has(upper)) return seen.size === 0 ? written : name;
      if (seen.has(upper)) return written;
      seen.add(upper);
      const type = types.get(upper);
      if (type !== undefined) {
        const def = type.definition;
        if (
          def.kind !== "TypeReference" ||
          def.arrayDimensions !== undefined ||
          (def.referenceKind ?? "none") !== "none"
        ) {
          return written;
        }
        name = def.name;
        continue;
      }
      const target = libraryAlias(upper);
      if (target === undefined) return isLibraryPou(upper) ? name : written;
      // A name of the sources hides the library's own
      if (pous.has(target.toUpperCase()) || types.has(target.toUpperCase())) {
        return written;
      }
      name = target;
    }
  };
  for (const fb of ast.functionBlocks) {
    if (fb.extends !== undefined) fb.extends = resolve(fb.extends);
    if (fb.implements !== undefined) {
      fb.implements = fb.implements.map(resolve);
    }
  }
  for (const itf of ast.interfaces) {
    if (itf.extends !== undefined) itf.extends = itf.extends.map(resolve);
  }
}

/** What a name in a clause is, as a message says it. */
export type ClauseKind =
  | "FUNCTION_BLOCK"
  | "INTERFACE"
  | "PROGRAM"
  | "STRUCT"
  | "TYPE"
  | "elementary type";

function withArticle(kind: ClauseKind): string {
  return `${/^[AEIOU]/i.test(kind) ? "an" : "a"} ${kind}`;
}

/** A clause naming what cannot stand there; `kindOf` gives undefined for a name it does not know. */
export function refuseClauseKinds(
  decl: FunctionBlockDeclaration | InterfaceDeclaration,
  kindOf: (name: string) => ClauseKind | undefined,
  report: Report,
): void {
  const isBlock = decl.kind === "FunctionBlockDeclaration";
  const own: ClauseKind = isBlock ? "FUNCTION_BLOCK" : "INTERFACE";
  const bases =
    typeof decl.extends === "string" ? [decl.extends] : (decl.extends ?? []);
  for (const base of bases) {
    const kind = kindOf(base);
    if (kind === undefined || kind === own) continue;
    report(
      `${own} '${decl.name}' cannot extend '${base}', ${withArticle(kind)}: the base must be ${withArticle(own)}`,
      decl.sourceSpan,
    );
  }
  if (!isBlock) return;
  for (const name of decl.implements ?? []) {
    const kind = kindOf(name);
    if (kind === undefined || kind === "INTERFACE") continue;
    report(
      `FUNCTION_BLOCK '${decl.name}' cannot implement '${name}', ${withArticle(kind)}: only an INTERFACE is implemented`,
      decl.sourceSpan,
    );
  }
}

/** Two METHODs or two PROPERTYs of one name in one block, PROGRAM or INTERFACE. */
export function refuseRepeatedMembers(
  owner: {
    name: string;
    methods: readonly MethodDeclaration[];
    properties?: readonly PropertyDeclaration[];
  },
  what: "FUNCTION_BLOCK" | "PROGRAM" | "INTERFACE",
  report: Report,
): void {
  const check = (
    kind: "METHOD" | "PROPERTY",
    members: ReadonlyArray<MethodDeclaration | PropertyDeclaration>,
  ): void => {
    const seen = new Set<string>();
    for (const member of members) {
      const upper = member.name.toUpperCase();
      if (upper === "") continue;
      if (seen.has(upper)) {
        report(
          `${kind} '${member.name}' is defined twice in ${what} '${owner.name}'`,
          member.sourceSpan,
        );
      }
      seen.add(upper);
    }
  };
  // A second ACTION is refused where actions become METHODs
  check(
    "METHOD",
    owner.methods.filter((m) => m.fromAction !== true),
  );
  check("PROPERTY", owner.properties ?? []);
}

/** `SUPER` in a block that extends nothing: there is no base to reach. */
export function refuseSuperWithoutBase(
  fb: FunctionBlockDeclaration,
  report: Report,
): void {
  if (fb.extends !== undefined || fb.circularExtends !== undefined) return;
  const reported = new Set<string>();
  walkAST(fb, (node) => {
    const name =
      node.kind === "VariableExpression"
        ? (node as VariableExpression).name
        : node.kind === "FunctionCallExpression"
          ? (node as FunctionCallExpression).functionName.split(".")[0]
          : undefined;
    if (name?.toUpperCase() !== "SUPER") return;
    const { startLine, startCol } = node.sourceSpan;
    const at = `${startLine}:${startCol}`;
    if (reported.has(at)) return;
    reported.add(at);
    report(
      `SUPER has no base here: FUNCTION_BLOCK '${fb.name}' extends nothing`,
      node.sourceSpan,
    );
  });
}
