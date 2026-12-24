// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * Calls that leave out the EN their callee declares without an initial value:
 * it is FALSE there, so the body does not run. A METHOD's EN is new in every
 * call; a block keeps its EN, so a call of an instance whose EN is given
 * anywhere (a store, a call, an initial value) is not reported.
 */
import type {
  ASTNode,
  Expression,
  StructInitializerExpression,
  TypeDeclaration,
  VarBlock,
  VarDeclaration,
} from "../frontend/ast.js";
import type { CompileError, SourceSpan } from "../types.js";
import { walkAST } from "../ast-utils.js";

/** A call of an instance that leaves EN out, or a place that gives it. */
interface InstanceUse {
  /** The block whose variable the EN is, upper-cased. */
  owner: string;
  /** The last name on the way to the instance, upper-cased. */
  name: string;
  /** Reached through a pointer, reference or in-out: it may be any instance. */
  indirect: boolean;
}

/** An instance whose EN a library gives: its block and last name, upper-cased; `*` for any block, `THIS` for any instance. */
export interface GivenEn {
  block: string;
  instance: string;
}

export class OmittedEnCalls {
  private readonly given: InstanceUse[] = [];
  /** What the libraries give. */
  private readonly givenByLibraries: InstanceUse[] = [];
  private readonly calls: Array<InstanceUse & { warning: CompileError }> = [];
  private readonly methods: CompileError[] = [];
  /** Names some declaration makes a reference, pointer or in-out. */
  private readonly aliases = new Set<string>();
  /** Names an initial value gives an EN to. */
  private readonly initialized = new Set<string>();
  /** The default of some TYPE gives an EN. */
  private typeGivesEn = false;

  /** Read the declarations of `root`. */
  addDeclarations(root: ASTNode): void {
    walkAST(root, (node) => {
      if (node.kind === "VarBlock") {
        const block = node as VarBlock;
        if (block.blockType !== "VAR_IN_OUT") return;
        for (const n of block.declarations.flatMap((d) => d.names)) {
          this.aliases.add(n.toUpperCase());
        }
      } else if (node.kind === "VarDeclaration") {
        const { names, type, initialValue } = node as VarDeclaration;
        if ((type.referenceKind ?? "none") !== "none") {
          for (const n of names) this.aliases.add(n.toUpperCase());
        }
        const members = membersGivenEn(initialValue);
        for (const n of members === undefined ? [] : [...names, ...members]) {
          this.initialized.add(n.toUpperCase());
        }
      } else if (node.kind === "TypeDeclaration") {
        const { defaultValue } = node as TypeDeclaration;
        this.typeGivesEn ||= membersGivenEn(defaultValue) !== undefined;
      }
    });
  }

  /** The EN of the instance `path` names is given; `owner` is the block that declares it. */
  give(owner: string, path: Expression | string): void {
    this.given.push(this.use(owner, path));
  }

  /** A library's own code gives the EN of `instance`. */
  giveByLibrary({ block, instance }: GivenEn): void {
    this.givenByLibraries.push(this.use(block, instance));
  }

  /** The EN given so far, for the archive of the library. */
  givenEn(): GivenEn[] {
    const all = new Map<string, GivenEn>();
    const add = (block: string, instance: string): void => {
      all.set(`${block}.${instance}`, { block, instance });
    };
    if (this.typeGivesEn) add("*", "THIS");
    for (const name of this.initialized) add("*", name);
    for (const g of this.given) {
      add(g.owner, this.indirect(g) ? "THIS" : g.name);
    }
    return [...all.values()];
  }

  /** A call of the instance `path` of `type` leaves EN out. */
  callInstance(
    owner: string,
    path: Expression | string,
    type: string,
    span: SourceSpan,
  ): void {
    const use = this.use(owner, path);
    // A block's own body and its base's run with the EN it was called with
    if (use.name === "THIS" || use.name === "SUPER") return;
    this.calls.push({ ...use, warning: omitted(`'${type}'`, span) });
  }

  /** A call of METHOD `name` leaves EN out. */
  callMethod(name: string, span: SourceSpan): void {
    this.methods.push(omitted(`METHOD '${name}'`, span));
  }

  /** The warnings of the calls since the last time. */
  takeWarnings(): CompileError[] {
    const calls = this.calls
      .splice(0)
      .filter(
        (call) =>
          !this.typeGivesEn &&
          !this.initialized.has(call.name) &&
          ![...this.given, ...this.givenByLibraries].some(
            (g) =>
              (g.owner === call.owner || g.owner === "*") &&
              (g.name === call.name || this.indirect(g) || this.indirect(call)),
          ),
      );
    return [...calls.map((c) => c.warning), ...this.methods.splice(0)];
  }

  private indirect(use: InstanceUse): boolean {
    return use.indirect || use.name === "THIS" || this.aliases.has(use.name);
  }

  private use(owner: string, path: Expression | string): InstanceUse {
    let name: string | undefined;
    let indirect = false;
    if (typeof path === "string") {
      name = path.slice(path.lastIndexOf(".") + 1);
    } else if (path.kind === "VariableExpression") {
      name = path.fieldAccess[path.fieldAccess.length - 1] ?? path.name;
      indirect =
        path.isDereference ||
        path.accessChain?.some((s) => s.kind === "dereference") === true;
    }
    return {
      owner: owner.toUpperCase(),
      name: name?.toUpperCase() ?? "",
      indirect: indirect || name === undefined,
    };
  }
}

/** The member names of the structure initializers in `value`, when one of them names EN. */
function membersGivenEn(value: Expression | undefined): string[] | undefined {
  if (value === undefined) return undefined;
  const names: string[] = [];
  walkAST(value, (node) => {
    if (node.kind !== "StructInitializerExpression") return;
    names.push(
      ...(node as StructInitializerExpression).elements.map((e) => e.name),
    );
  });
  return names.some((n) => n.toUpperCase() === "EN") ? names : undefined;
}

function omitted(callee: string, span: SourceSpan): CompileError {
  return {
    message: `${callee} does not run in this call: its EN has no initial value, so it is FALSE when the call leaves it out; declare EN : BOOL := TRUE or pass EN`,
    line: span.startLine,
    column: span.startCol,
    severity: "warning",
    ...(span.file !== undefined ? { file: span.file } : {}),
  };
}
