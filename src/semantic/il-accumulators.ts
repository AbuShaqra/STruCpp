// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * The types of the temporaries an IL body keeps its accumulator in.
 *
 * il-to-st.ts writes `__IL_ACC1 := a + b;` and declares `__IL_ACC1 : INT`: it
 * works on text and knows no types. Here, with the symbol tables built and
 * before anything reads the declarations, each temporary gets the type of the
 * values assigned to it. C++ calculates in 32 bits and in double: a temporary
 * that holds a calculation of a smaller type is declared DINT or LREAL, so it
 * keeps what `d := a + b` stores, and reads as the type ST gives it
 * (`calculatedAs`).
 *
 * A value no variable can hold (an instance) is written where it is read.
 */

import type {
  ASTNode,
  AssignmentStatement,
  Argument,
  CompilationUnit,
  ElementaryType,
  Expression,
  FunctionCallExpression,
  IECType,
  IfStatement,
  Statement,
  TypeReference,
  VarBlock,
  VarDeclaration,
  VariableExpression,
} from "../frontend/ast.js";
import type { SourceSpan } from "../types.js";
import { walkAST, withoutParentheses } from "../ast-utils.js";
import { blockNamed } from "../frontend/declaration-index.js";
import { ACCUMULATOR_PREFIX, ARGUMENT_PREFIX } from "../il/il-to-st.js";
import { INTEGER_TYPES, commonIntegerType } from "./calculation-type.js";
import type { IntegerType } from "./calculation-type.js";
import type { Scope, SymbolTables } from "./symbol-table.js";
import type { HeldType, TypeChecker } from "./type-checker.js";
import {
  ELEMENTARY_TYPES,
  canonicalElementaryName,
  getCommonType,
  typeNamesHeldByValue,
  typesHoldingFunctionBlocks,
  type AccessType,
} from "./type-utils.js";
import { untypedIntegerConstant } from "../literal-utils.js";

/** Rounds until the types of temporaries that depend on one another settle. */
const MAX_ROUNDS = 16;

interface Temporary {
  name: string;
  decl: VarDeclaration;
  /** The values assigned to it. */
  values: Expression[];
  held?: Held | undefined;
}

interface Held {
  type: AccessType;
  /** Holds a calculation, which C++ makes in 32 bits or in double. */
  wide: boolean;
  /** Only literals so far, which any type that takes them may hold. */
  literal: boolean;
  /** Its values have no type in common. */
  mixed?: true;
}

interface Body {
  varBlocks: VarBlock[];
  body: Statement[];
}

/** The temporary a bare variable names, upper-cased. */
function temporaryName(e: Expression): string | undefined {
  return e.kind === "VariableExpression" &&
    e.name.startsWith(ACCUMULATOR_PREFIX)
    ? e.name.toUpperCase()
    : undefined;
}

/**
 * Write an IL call's argument back where `byValue` does not say that the
 * parameter takes a copy of it: a VAR_IN_OUT is bound to the variable itself.
 */
function restoreArguments(
  pou: Body,
  byValue: (call: FunctionCallExpression, arg: Argument) => boolean,
): void {
  const bound = new Set<string>();
  eachNode(pou.body, (node) => {
    if (node.kind !== "FunctionCallExpression") return;
    const call = node as FunctionCallExpression;
    for (const arg of call.arguments) {
      const name = temporaryName(arg.value);
      if (name?.startsWith(ARGUMENT_PREFIX) === true && !byValue(call, arg)) {
        bound.add(name);
      }
    }
  });
  if (bound.size === 0) return;
  const values = new Map<string, Expression>();
  eachNode(pou.body, (node) => {
    if (node.kind !== "AssignmentStatement") return;
    const { target, value } = node as AssignmentStatement;
    const name = temporaryName(target);
    if (name !== undefined && bound.has(name)) values.set(name, value);
  });
  for (const [name, value] of values) writeInPlace(pou, name, value);
}

/** Write each IL argument for a parameter named as one of `names` (upper-cased) back into its call. */
export function restoreArgumentsNamed(
  ast: CompilationUnit,
  names: ReadonlySet<string>,
): void {
  if (names.size === 0) return;
  for (const pou of [
    ...ast.programs,
    ...ast.functions,
    ...ast.functionBlocks,
  ]) {
    restoreArguments(
      pou,
      (_, arg) => arg.name === undefined || !names.has(arg.name.toUpperCase()),
    );
  }
}

/** Give each accumulator temporary of the unit's IL bodies its type. */
export function typeAccumulators(
  ast: CompilationUnit,
  tables: SymbolTables,
  newChecker: () => TypeChecker,
  report: (message: string, span: SourceSpan) => void,
): void {
  let typer: AccumulatorTyper | undefined;
  const type = (pou: Body, scope: Scope | undefined, fbName?: string): void => {
    const found = pou.varBlocks.some((b) =>
      b.declarations.some((d) => d.names[0]?.startsWith(ACCUMULATOR_PREFIX)),
    );
    if (!found || scope === undefined) return;
    typer ??= new AccumulatorTyper(ast, tables, newChecker(), report);
    typer.run(pou, scope, fbName);
  };
  for (const p of ast.programs) type(p, tables.getProgramScope(p.name));
  for (const f of ast.functions) type(f, tables.getFunctionScope(f.name));
  for (const fb of ast.functionBlocks) {
    type(fb, tables.getFBScope(fb.name), fb.name);
  }
}

class AccumulatorTyper {
  private readonly holdingBlocks: ReadonlySet<string>;

  constructor(
    private readonly ast: CompilationUnit,
    private readonly tables: SymbolTables,
    private readonly checker: TypeChecker,
    private readonly report: (message: string, span: SourceSpan) => void,
  ) {
    this.holdingBlocks = typesHoldingFunctionBlocks(ast.types, (upper) =>
      this.isBlock(upper),
    );
  }

  run(pou: Body, scope: Scope, fbName: string | undefined): void {
    restoreArguments(pou, (call, arg) =>
      this.checker.takesValueOf(structuredClone(call), arg.name, scope, fbName),
    );
    const temporaries = new Map<string, Temporary>();
    for (const decl of pou.varBlocks.flatMap((b) => b.declarations)) {
      const name = decl.names[0] ?? "";
      if (!name.startsWith(ACCUMULATOR_PREFIX)) continue;
      temporaries.set(name.toUpperCase(), { name, decl, values: [] });
    }
    /** What each temporary is stored in as it is. */
    const targets = new Map<string, Expression>();
    eachNode(pou.body, (node) => {
      if (node.kind !== "AssignmentStatement") return;
      const { target, value } = node as AssignmentStatement;
      temporaries.get(temporaryName(target) ?? "")?.values.push(value);
      const read = temporaryName(withoutParentheses(value));
      if (read !== undefined && !targets.has(read)) targets.set(read, target);
    });

    for (let round = 0, changed = true; changed && round < MAX_ROUNDS; ) {
      changed = false;
      round++;
      for (const t of temporaries.values()) {
        for (const value of t.values) {
          const held = this.heldBy(value, temporaries, scope, fbName);
          if (held === undefined) continue;
          const joined = t.held === undefined ? held : join(t.held, held);
          if (t.held !== undefined && same(t.held, joined)) continue;
          t.held = joined;
          this.declare(t, scope);
          changed = true;
        }
      }
    }

    for (const t of temporaries.values()) {
      if (
        t.held?.literal === true ||
        t.held?.mixed === true ||
        (t.held === undefined && t.values.length !== 1)
      ) {
        this.takeTargetType(t, targets, scope, fbName);
      }
      if (t.held !== undefined && this.canHold(t.held.type)) continue;
      const [value, second] = t.values;
      if (t.held === undefined && !isRead(pou, t.name)) {
        // Left as it is, for the checks that say what is wrong with it
        continue;
      }
      if (value !== undefined && second === undefined) {
        writeInPlace(pou, t.name, value);
        t.held = {
          type: { name: "LINT", referenceKind: "none" },
          wide: false,
          literal: false,
        };
        this.declare(t, scope);
      } else if (t.held !== undefined && value !== undefined) {
        this.report(
          "The accumulator cannot carry this value to a label or past a jump: no variable holds a copy of it",
          value.sourceSpan,
        );
      }
    }
  }

  private isBlock(upper: string): boolean {
    return (
      blockNamed(this.ast, upper) !== undefined ||
      this.tables.lookupFunctionBlock(upper) !== undefined
    );
  }

  /** Whether a variable of `type` can be assigned a value of it. */
  private canHold(type: AccessType): boolean {
    const names = typeNamesHeldByValue(referenceTo(type, NO_SPAN));
    return ![type.name, ...names].some((name) => {
      const upper = name.toUpperCase();
      return (
        upper === "ARRAY" ||
        upper.startsWith("__VLA_") ||
        (type.referenceKind === "none" &&
          (this.isBlock(upper) || this.holdingBlocks.has(upper)))
      );
    });
  }

  private heldBy(
    value: Expression,
    temporaries: ReadonlyMap<string, Temporary>,
    scope: Scope,
    fbName: string | undefined,
  ): Held | undefined {
    let known = true;
    walkAST(value, (node) => {
      const name = temporaryName(node as Expression);
      if (name !== undefined && temporaries.get(name)?.held === undefined) {
        known = false;
      }
    });
    if (!known) return undefined;
    const bare = withoutParentheses(value);
    const copied = temporaries.get(temporaryName(bare) ?? "")?.held;
    if (copied !== undefined) return copied;
    const constant = untypedIntegerConstant(value)?.value;
    if (constant !== undefined) {
      const holding = commonIntegerType([INTEGER_TYPES["INT"], constant]);
      return {
        type: { name: integerName(holding), referenceKind: "none" },
        wide: false,
        literal: true,
      };
    }
    const found: HeldType | undefined = this.checker.heldType(
      structuredClone(value),
      scope,
      fbName,
    );
    if (found === undefined) return undefined;
    return {
      type: found.type,
      wide: found.calculated && calculates(value, temporaries),
      literal: bare.kind === "LiteralExpression" && !bare.typePrefix,
    };
  }

  /** Declare `t` as what it holds. */
  private declare(t: Temporary, scope: Scope): void {
    const { type, wide } = t.held!;
    const name = canonicalElementaryName(type.name);
    const wider = wide ? widerType(name) : undefined;
    delete t.decl.calculatedAs;
    if (wider !== undefined) {
      t.decl.calculatedAs = ELEMENTARY_TYPES[name]!;
      retype(t.decl.type, { name: wider, referenceKind: "none" });
    } else {
      retype(t.decl.type, type);
    }
    const symbol = scope.lookup(t.name);
    if (symbol?.kind !== "variable") return;
    symbol.type =
      this.tables.lookupType(t.decl.type.name)?.resolvedType ??
      ({
        typeKind: "elementary",
        name: t.decl.type.name,
        sizeBits: 0,
      } as ElementaryType);
  }

  /** Literals alone, values of unlike types, or nothing known: as the variable the temporary is stored in. */
  private takeTargetType(
    t: Temporary,
    targets: ReadonlyMap<string, Expression>,
    scope: Scope,
    fbName: string | undefined,
  ): void {
    let target = targets.get(t.name.toUpperCase());
    for (let depth = 0; target !== undefined && depth < MAX_ROUNDS; depth++) {
      const next = temporaryName(target);
      if (next === undefined) break;
      target = targets.get(next);
    }
    if (target === undefined) return;
    const found = this.checker.heldType(structuredClone(target), scope, fbName);
    if (found === undefined || !this.canHold(found.type)) return;
    if (t.held !== undefined && t.held.mixed !== true) {
      const from = kindOf(t.held.type);
      const to = kindOf(found.type);
      // `LD 0` is stored in a REAL, `LD 1.5` in no INT
      if (to === undefined || (from !== to && !(from === 1 && to === 2)))
        return;
    }
    t.held = { type: found.type, wide: false, literal: false };
    this.declare(t, scope);
  }
}

function eachNode(body: Statement[], visit: (node: ASTNode) => void): void {
  for (const stmt of body) {
    walkAST(stmt, (node) => {
      visit(node);
    });
  }
}

function isRead(pou: Body, name: string): boolean {
  const upper = name.toUpperCase();
  let found = 0;
  eachNode(pou.body, (node) => {
    if (temporaryName(node as Expression) === upper) found++;
    if (
      node.kind === "AssignmentStatement" &&
      temporaryName((node as AssignmentStatement).target) === upper
    ) {
      found--;
    }
  });
  return found > 0;
}

/** Read `value` itself where the temporary `name` was read; of a value never read only the indices. */
function writeInPlace(pou: Body, name: string, value: Expression): void {
  const upper = name.toUpperCase();
  const read = isRead(pou, name);
  const indices = read ? [] : indicesOf(value);
  const keep = (stmts: Statement[]): Statement[] =>
    stmts.flatMap((s) =>
      s.kind !== "AssignmentStatement" || temporaryName(s.target) !== upper
        ? [s]
        : indices.map((index) => ({ ...structuredClone(s), value: index })),
    );
  pou.body = keep(pou.body);
  eachNode(pou.body, (node) => {
    if (node.kind === "IfStatement") {
      const branch = node as IfStatement;
      branch.thenStatements = keep(branch.thenStatements);
    }
    if (node.kind === "CaseStatement") {
      const { cases } = node as ASTNode & {
        cases: Array<{ statements: Statement[] }>;
      };
      for (const c of cases) c.statements = keep(c.statements);
    }
  });
  if (!read) return;
  const reads: VariableExpression[] = [];
  eachNode(pou.body, (node) => {
    if (temporaryName(node as Expression) === upper) {
      reads.push(node as VariableExpression);
    }
  });
  for (const read of reads) {
    const node = read as unknown as Record<string, unknown>;
    for (const key of Object.keys(node)) delete node[key];
    Object.assign(node, structuredClone(value));
  }
}

/** The indices in the access `value`. */
function indicesOf(value: Expression): Expression[] {
  const bare = withoutParentheses(value);
  if (bare.kind !== "VariableExpression") return [];
  return bare.accessChain === undefined
    ? bare.subscripts
    : bare.accessChain.flatMap((s) =>
        s.kind === "subscript" ? s.indices : [],
      );
}

const NO_SPAN: SourceSpan = {
  file: "",
  startLine: 0,
  endLine: 0,
  startCol: 0,
  endCol: 0,
};

function referenceTo(type: AccessType, sourceSpan: SourceSpan): TypeReference {
  return {
    ...type,
    kind: "TypeReference",
    sourceSpan,
    isReference: type.referenceKind !== "none",
  };
}

/** Make `ref` the type `type`, in place: the project model shares it. */
function retype(ref: TypeReference, type: AccessType): void {
  const { sourceSpan } = ref;
  for (const key of Object.keys(ref) as Array<keyof TypeReference>) {
    delete (ref as Partial<TypeReference>)[key];
  }
  Object.assign(ref, structuredClone(referenceTo(type, sourceSpan)));
}

/** The type C++ calculates a smaller type in; undefined for one it keeps. */
function widerType(name: string): string | undefined {
  if (name === "REAL") return "LREAL";
  const integer = INTEGER_TYPES[name];
  return integer !== undefined && integer.bits < 32 ? "DINT" : undefined;
}

const SELECTIONS = /^(MAX|MIN|LIMIT|SEL|MUX|ABS)$/i;

/** Whether the value of `e` is an arithmetic operation's, a selection's included. */
function calculates(
  e: Expression,
  temporaries: ReadonlyMap<string, Temporary>,
): boolean {
  switch (e.kind) {
    case "ParenthesizedExpression":
      return calculates(e.expression, temporaries);
    case "UnaryExpression":
      return e.operator === "-";
    case "BinaryExpression":
      return (
        ["+", "-", "*", "/", "MOD", "**"].includes(e.operator) ||
        calculates(e.left, temporaries) ||
        calculates(e.right, temporaries)
      );
    case "FunctionCallExpression":
      return (
        SELECTIONS.test(e.functionName) &&
        e.arguments.some((a) => calculates(a.value, temporaries))
      );
    default:
      return temporaries.get(temporaryName(e) ?? "")?.held?.wide === true;
  }
}

function integerName(type: IntegerType | undefined): string {
  const found = Object.entries(INTEGER_TYPES).find(
    ([, t]) => t.bits === type?.bits && t.signed === type.signed,
  );
  return found?.[0] ?? "LINT";
}

/** 1 for an integer or a bit string, 2 for a real type; undefined for any other. */
function kindOf(type: AccessType): number | undefined {
  if (type.referenceKind !== "none") return undefined;
  const name = canonicalElementaryName(type.name);
  if (INTEGER_TYPES[name] !== undefined) return 1;
  return name === "REAL" || name === "LREAL" ? 2 : undefined;
}

function same(a: Held, b: Held): boolean {
  return (
    a.wide === b.wide &&
    a.literal === b.literal &&
    a.mixed === b.mixed &&
    a.type.name.toUpperCase() === b.type.name.toUpperCase() &&
    a.type.maxLength === b.type.maxLength
  );
}

/** The type that holds the values of both; `a` where they have none in common. */
function join(a: Held, b: Held): Held {
  if (a.mixed === true || b.mixed === true) return { ...a, mixed: true };
  const wide = a.wide || b.wide;
  // A literal takes the other value's type
  if (a.literal !== b.literal) {
    const [typed, literal] = a.literal ? [b, a] : [a, b];
    const kind = kindOf(typed.type);
    const other = kindOf(literal.type);
    if (kind === undefined || kind === 2 || other === undefined) {
      return { ...typed, wide };
    }
    // `LD 300` beside a SINT: held in 32 bits, as the calculation
    if (other === 1 && literal.type.name === "INT") {
      return { ...typed, wide: true };
    }
  }
  const literal = a.literal && b.literal;
  if (a.type.name.toUpperCase() === b.type.name.toUpperCase()) {
    const { maxLength: x } = a.type;
    const { maxLength: y } = b.type;
    if (x === y) return { type: a.type, wide, literal };
    const type = { ...a.type };
    // Of two STRING lengths the longer one, the longest when one is not known
    if (typeof x === "number" && typeof y === "number") {
      type.maxLength = Math.max(x, y);
    } else delete type.maxLength;
    return { type, wide, literal };
  }
  if (kindOf(a.type) !== undefined && kindOf(b.type) !== undefined) {
    const of = (t: AccessType): IECType | undefined =>
      ELEMENTARY_TYPES[canonicalElementaryName(t.name)];
    const [x, y] = [of(a.type), of(b.type)];
    const common =
      x !== undefined && y !== undefined ? getCommonType(x, y) : undefined;
    if (common?.typeKind === "elementary") {
      return {
        type: { name: (common as ElementaryType).name, referenceKind: "none" },
        wide,
        literal,
      };
    }
  }
  return { ...a, wide, mixed: true };
}
