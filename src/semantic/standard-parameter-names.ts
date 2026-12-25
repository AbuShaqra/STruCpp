// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * TwinCAT's names for the parameters of the standard counters, bistables and
 * string functions, rewritten to the IEC names the library declares:
 *
 *   ctu1(CU := x, RESET := y, PV := 3);  →  ctu1(CU := x, R := y, PV := 3);
 *   ctu1.RESET := TRUE;                  →  ctu1.R := TRUE;
 *   LEFT(STR := s, SIZE := 2)            →  LEFT(IN := s, L := 2)
 *
 * Only for the blocks of the standard library and the standard functions: a
 * block or function of the same name declared elsewhere keeps its own names,
 * and so does a member a derived block declares itself. Without the feature
 * standard_parameter_names each such name is refused where it stands.
 */

import type {
  AccessStep,
  Argument,
  AssignmentStatement,
  BinaryExpression,
  BinaryOperator,
  CallResultAccessExpression,
  CompilationUnit,
  Expression,
  FunctionBlockDeclaration,
  FunctionCallExpression,
  FunctionDeclaration,
  IfStatement,
  InterfaceDeclaration,
  MethodCallExpression,
  MethodDeclaration,
  ProgramDeclaration,
  PropertyDeclaration,
  RefAssignStatement,
  RefExpression,
  StructInitializerExpression,
  TestFile,
  TypeDeclaration,
  VarBlock,
  VarDeclaration,
  VariableExpression,
} from "../frontend/ast.js";
import type {
  LibraryFBEntry,
  LibraryFunctionEntry,
  LibraryInterfaceEntry,
  LibraryTypeEntry,
  LibraryVarType,
  StlibArchive,
} from "../library/library-manifest.js";
import { WORD_COUNTER_SUFFIX } from "../library/bundled-forms.js";
import type { CompileError, SourceSpan } from "../types.js";
import { walkAST } from "../ast-utils.js";
import { FEATURES } from "../dialect.js";
import { acceptedWith } from "./feature-hints.js";
import { type GivenEn, OmittedEnCalls } from "./omitted-en.js";
import { lowerDeclaredEnEno } from "./declared-en-eno.js";
import { declaredBeside } from "../library/clash-renames.js";
import {
  ELEMENTARY_TYPES,
  dereferenced,
  elementOf,
  resolveArrayElementAccessType,
  type AccessLookup,
  type AccessType,
} from "./type-utils.js";

/** The library that declares the standard function blocks. */
const STANDARD_BLOCKS = "IEC-STANDARD-FB";
/** The library that lists the standard functions. */
const STANDARD_FUNCTIONS = "IEC-STD-FUNCTIONS";

type Names = Readonly<Record<string, string>>;

const COUNTER_TYPES = [
  "",
  "_DINT",
  "_LINT",
  "_UDINT",
  "_ULINT",
  WORD_COUNTER_SUFFIX,
];

/** Standard block → TwinCAT's name → the declared name. */
const BLOCK_NAMES = new Map<string, Names>([
  ["SR", { SET1: "S1", RESET: "R" }],
  ["RS", { SET: "S", RESET1: "R1" }],
  ...COUNTER_TYPES.flatMap(
    (t): Array<[string, Names]> => [
      [`CTU${t}`, { RESET: "R" }],
      [`CTD${t}`, { LOAD: "LD" }],
      [`CTUD${t}`, { RESET: "R", LOAD: "LD" }],
    ],
  ),
]);

/** The declared name of a standard block, also of one renamed beside another library's (clash-renames.ts). */
function standardName(name: string): string {
  return declaredBeside(name, STANDARD_BLOCKS).toUpperCase();
}

/** Standard function → TwinCAT's name → the IEC name. */
const FUNCTION_NAMES = new Map<string, Names>([
  ["LEN", { STR: "IN" }],
  ["LEFT", { STR: "IN", SIZE: "L" }],
  ["RIGHT", { STR: "IN", SIZE: "L" }],
  ["MID", { STR: "IN", LEN: "L", POS: "P" }],
  ["DELETE", { STR: "IN", LEN: "L", POS: "P" }],
  ["CONCAT", { STR1: "IN1", STR2: "IN2" }],
  ["FIND", { STR1: "IN1", STR2: "IN2" }],
  ["INSERT", { STR1: "IN1", STR2: "IN2", POS: "P" }],
  ["REPLACE", { STR1: "IN1", STR2: "IN2" }],
]);

/** CONCAT takes more inputs than two: `STR3` is `IN3`. */
const EXTRA_CONCAT_INPUT = /^STR([1-9]\d*)$/;

/** A library FB by upper-cased name, resolved as a base of `fromBlock` when given. */
export type LibraryBlockLookup = (
  upper: string,
  fromLibrary?: string,
  fromBlock?: string,
) => (LibraryFBEntry & { library: string }) | undefined;

/** The message that refuses `construct`, with the feature standard_parameter_names off. */
export type ParameterNameRefusal = (construct: string) => string;

/** What a name means where an expression stands. */
interface Context {
  locals: ReadonlyMap<string, AccessType>;
  /** The function block whose body it is. */
  block?: string;
  /** The PROGRAM whose body or METHOD it is. */
  program?: string;
  /** The result of the FUNCTION, METHOD or PROPERTY whose body it is. */
  result?: { name: string; type: AccessType };
}

type LibraryMethodParameters = NonNullable<
  LibraryFBEntry["methods"]
>[number]["parameters"];

/** What a PROGRAM, block or interface offers by name. */
type Unit =
  | ProgramDeclaration
  | FunctionBlockDeclaration
  | (LibraryFBEntry & { library: string })
  | InterfaceDeclaration
  | LibraryInterfaceEntry;

/** An input or in-out of a FUNCTION, METHOD or block. */
interface Parameter {
  name: string;
  type: AccessType;
}

/** A parameter of a FUNCTION or METHOD: its name, and whether it is an output or a BOOL input. */
interface Slot {
  name: string;
  output: boolean;
  boolInput: boolean;
  /** Its declaration gives an initial value. */
  initialized?: true;
}

/** The members of a declaration: every name it takes, its values and its methods' results and parameters. */
interface Members {
  /** The declaration's name. */
  owner: string;
  /** Each METHOD's parameters in order, outputs included. */
  slots: ReadonlyMap<string, readonly Slot[]>;
  /** A PROGRAM's or block's own inputs and outputs. */
  ownSlots: readonly Slot[];
  names: ReadonlySet<string>;
  values: ReadonlyMap<string, AccessType>;
  methods: ReadonlyMap<string, AccessType | undefined>;
  parameters: ReadonlyMap<string, readonly Parameter[]>;
}

/** Starts the pseudo type name of a global variable list (`GVL` in `GVL.c`). */
const LIST_TYPE = "LIST:";

function libraryVarType(v: Omit<LibraryVarType, "name">): AccessType {
  return {
    name: v.type,
    referenceKind: v.referenceKind ?? "none",
    ...(v.referenceChain !== undefined
      ? { referenceChain: v.referenceChain }
      : {}),
    ...(v.arrayDimensions !== undefined
      ? { arrayDimensions: v.arrayDimensions }
      : {}),
    ...(v.elementTypeName !== undefined
      ? { elementTypeName: v.elementTypeName }
      : {}),
    ...(v.elementReferenceChain !== undefined
      ? { elementReferenceChain: v.elementReferenceChain }
      : {}),
  };
}

function addDeclarations(
  into: Map<string, AccessType>,
  blocks: readonly VarBlock[] | undefined,
): void {
  for (const block of blocks ?? []) {
    for (const decl of block.declarations) {
      for (const name of decl.names) into.set(name.toUpperCase(), decl.type);
    }
  }
}

function libraryResult(fn: LibraryFunctionEntry): AccessType | undefined {
  if (fn.returnType === undefined) return undefined;
  return {
    name: fn.returnType,
    referenceKind: fn.returnReferenceKind ?? "none",
    ...(fn.returnReferenceChain !== undefined
      ? { referenceChain: fn.returnReferenceChain }
      : {}),
    ...(fn.returnArray?.arrayDimensions !== undefined
      ? { arrayDimensions: fn.returnArray.arrayDimensions }
      : {}),
    ...(fn.returnArray?.elementTypeName !== undefined
      ? { elementTypeName: fn.returnArray.elementTypeName }
      : {}),
    ...(fn.returnArray?.elementReferenceChain !== undefined
      ? { elementReferenceChain: fn.returnArray.elementReferenceChain }
      : {}),
  };
}

/** The inputs and in-outs `blocks` declare, in order. */
function declaredParameters(blocks: readonly VarBlock[]): Parameter[] {
  return blocks
    .filter((b) => b.blockType === "VAR_INPUT" || b.blockType === "VAR_IN_OUT")
    .flatMap((b) => b.declarations)
    .flatMap((d) => d.names.map((name) => ({ name, type: d.type })));
}

/** The inputs and in-outs of a library's FUNCTION or METHOD, in order. */
function libraryParameters(
  parameters: LibraryFunctionEntry["parameters"] | LibraryMethodParameters,
): Parameter[] {
  return parameters
    .filter((p) => p.direction !== "output")
    .map((p) => ({ name: p.name, type: libraryVarType(p) }));
}

function isPlainBool(type: AccessType): boolean {
  return (
    type.name.toUpperCase() === "BOOL" &&
    (type.referenceKind ?? "none") === "none" &&
    type.arrayDimensions === undefined
  );
}

function declaredSlots(blocks: readonly VarBlock[]): Slot[] {
  return blocks
    .filter((b) =>
      ["VAR_INPUT", "VAR_IN_OUT", "VAR_OUTPUT"].includes(b.blockType),
    )
    .flatMap((b) =>
      b.declarations.flatMap((d) =>
        d.names.map((name) => ({
          name: name.toUpperCase(),
          output: b.blockType === "VAR_OUTPUT",
          boolInput: b.blockType === "VAR_INPUT" && isPlainBool(d.type),
          ...(d.initialValue !== undefined ? { initialized: true } : {}),
        })),
      ),
    );
}

function librarySlots(
  parameters: LibraryFunctionEntry["parameters"] | LibraryMethodParameters,
): Slot[] {
  return parameters.map((p) => ({
    name: p.name.toUpperCase(),
    output: p.direction === "output",
    boolInput: p.direction === "input" && isPlainBool(libraryVarType(p)),
    ...(p.initialValue !== undefined ? { initialized: true } : {}),
  }));
}

function membersOf(unit: Unit): Members {
  const slots = new Map<string, readonly Slot[]>();
  const ownSlots: Slot[] = [];
  const names = new Set<string>();
  const values = new Map<string, AccessType>();
  const methods = new Map<string, AccessType | undefined>();
  const parameters = new Map<string, readonly Parameter[]>();
  const value = (name: string, type: AccessType): void => {
    const upper = name.toUpperCase();
    names.add(upper);
    if (!values.has(upper)) values.set(upper, type);
  };
  const method = (
    name: string,
    result: AccessType | undefined,
    taken: readonly Parameter[],
    all: readonly Slot[] = [],
  ): void => {
    const upper = name.toUpperCase();
    names.add(upper);
    if (methods.has(upper)) return;
    slots.set(upper, all);
    methods.set(upper, result);
    parameters.set(upper, taken);
  };
  if ("kind" in unit) {
    if (unit.kind !== "InterfaceDeclaration") {
      const own = new Map<string, AccessType>();
      addDeclarations(own, unit.varBlocks);
      for (const [name, type] of own) value(name, type);
      for (const a of unit.actions) method(a.name, undefined, []);
      ownSlots.push(...declaredSlots(unit.varBlocks));
    }
    if (unit.kind !== "ProgramDeclaration") {
      for (const p of unit.properties) value(p.name, p.type);
    }
    for (const m of unit.methods) {
      method(
        m.name,
        m.returnType,
        declaredParameters(m.varBlocks),
        declaredSlots(m.varBlocks),
      );
    }
  } else {
    if ("inputs" in unit) {
      for (const v of [
        ...unit.inputs,
        ...unit.outputs,
        ...unit.inouts,
        ...(unit.locals ?? []),
        ...(unit.temps ?? []),
      ]) {
        value(v.name, libraryVarType(v));
      }
      // An older archive does not tell which inputs have an initial value
      const recorded = unit.initialInputs !== undefined;
      const initial = new Set(unit.initialInputs?.map((n) => n.toUpperCase()));
      for (const v of unit.inputs) {
        const name = v.name.toUpperCase();
        ownSlots.push({
          name,
          output: false,
          boolInput: isPlainBool(libraryVarType(v)),
          ...(!recorded || initial.has(name) ? { initialized: true } : {}),
        });
      }
      for (const v of unit.outputs) {
        ownSlots.push({
          name: v.name.toUpperCase(),
          output: true,
          boolInput: false,
        });
      }
    }
    for (const p of unit.properties ?? []) {
      value(p.name, libraryVarType(p.type));
    }
    for (const m of unit.methods ?? []) {
      method(
        m.name,
        m.returnType === undefined ? undefined : libraryVarType(m.returnType),
        libraryParameters(m.parameters),
        librarySlots(m.parameters),
      );
    }
  }
  return {
    owner: unit.name,
    names,
    values,
    methods,
    parameters,
    slots,
    ownSlots,
  };
}

/** A type conversion, `TO_INT(x)` or `INT_TO_REAL(x)`. */
const CONVERSION = /^(?:[A-Z][A-Z0-9]*_)?TO_[A-Z][A-Z0-9]*$/i;

const LOGICAL: ReadonlySet<BinaryOperator> = new Set<BinaryOperator>([
  "AND",
  "AND_THEN",
  "OR",
  "OR_ELSE",
  "XOR",
]);
const COMPARISONS: ReadonlySet<BinaryOperator> = new Set<BinaryOperator>([
  "=",
  "<>",
  "<",
  ">",
  "<=",
  ">=",
]);

/** Two plain variables or members of one name. */
function sameVariable(a: Expression, b: Expression): boolean {
  const path = (e: Expression): string | undefined =>
    e.kind === "VariableExpression" &&
    e.subscripts.length === 0 &&
    !e.isDereference
      ? [...(e.globalDot !== undefined ? [""] : []), e.name, ...e.fieldAccess]
          .join(".")
          .toUpperCase()
      : undefined;
  return path(a) !== undefined && path(a) === path(b);
}

/** Why repeated_named_args does not leave out an earlier value. */
const LOST_CALL = "the earlier value holds a call, which would not run";

class StandardParameterNames {
  private readonly errors: CompileError[] = [];
  private readonly seen = new Set<object>();
  private readonly seenInitializers = new Set<object>();
  private readonly blocks = new Map<string, FunctionBlockDeclaration>();
  private readonly programs = new Map<string, ProgramDeclaration>();
  private readonly types = new Map<string, TypeDeclaration>();
  private readonly libraryTypes = new Map<string, LibraryTypeEntry>();
  private readonly globals = new Map<string, AccessType>();
  /** Names a bare identifier may stand for besides variables. */
  private readonly otherNames = new Set<string>();
  /** Those of `otherNames` that are values of an enumeration, and the rest. */
  private readonly enumValues = new Set<string>();
  private readonly noEnumValues = new Set<string>();
  /**
   * Bare names where an enumeration's value cannot stand (stored to, an
   * address, a BOOL), so that a base's parameter is meant.
   */
  private readonly parameterUses = new WeakSet<VariableExpression>();
  /** Expressions {@link expectBool} went through. */
  private readonly expectedBool = new WeakSet<Expression>();
  /** Whether a block has a base whose parameters have TwinCAT's names, by its upper-cased name. */
  private readonly withStandardBase = new Map<string, boolean>();
  /** The parameters of the libraries' FUNCTIONs. */
  private readonly functionParameters = new Map<string, readonly Parameter[]>();
  /** The parameters of every FUNCTION in order, outputs included. */
  private readonly functionSlots = new Map<string, readonly Slot[]>();
  /** Functions declared by the sources or by another library. */
  private readonly declaredFunctions = new Set<string>();
  /** The function results: the sources' first, then the libraries'. */
  private readonly functionResults = new Map<string, AccessType | undefined>();
  private readonly interfaces = new Map<
    string,
    InterfaceDeclaration | LibraryInterfaceEntry
  >();
  /** Each global variable list's own variables. */
  private readonly lists = new Map<string, Map<string, AccessType>>();
  /**
   * Names that are not (or not surely) the standard block of that name: a
   * TYPE, PROGRAM or INTERFACE, or another library's block.
   */
  private readonly otherMeanings = new Set<string>();
  private members = new Map<object, Members>();
  /** The calls that leave out a declared EN, reported without plain_en_eno. */
  private readonly omittedEn = new OmittedEnCalls();
  /** Every PROPERTY name, collected when first asked for. */
  private properties: Set<string> | undefined;
  private readonly lookup: AccessLookup;

  constructor(
    private readonly ast: CompilationUnit,
    private readonly libraries: readonly StlibArchive[],
    private readonly libraryBlock: LibraryBlockLookup,
    constantNames: readonly string[],
    /** Where a repeated parameter is a warning (feature repeated_named_args); otherwise it is an error. */
    private readonly repeatWarnings?: CompileError[],
    /** Refuses TwinCAT's names where the feature is off; the sources' and then each test file's. */
    private refusal?: ParameterNameRefusal,
  ) {
    for (const t of ast.types) this.types.set(t.name.toUpperCase(), t);
    for (const p of ast.programs) {
      const upper = p.name.toUpperCase();
      if (!this.programs.has(upper)) this.programs.set(upper, p);
    }
    for (const fb of ast.functionBlocks) {
      const upper = fb.name.toUpperCase();
      if (!this.blocks.has(upper)) this.blocks.set(upper, fb);
    }
    for (const i of ast.interfaces) {
      this.interfaces.set(i.name.toUpperCase(), i);
    }
    for (const f of ast.functions) {
      const upper = f.name.toUpperCase();
      this.declaredFunctions.add(upper);
      this.functionResults.set(upper, f.returnType);
      this.functionParameters.set(upper, declaredParameters(f.varBlocks));
      this.functionSlots.set(upper, declaredSlots(f.varBlocks));
    }
    for (const n of [
      ...this.types.keys(),
      ...this.programs.keys(),
      ...this.interfaces.keys(),
    ]) {
      this.otherMeanings.add(n);
    }
    for (const { manifest } of libraries) this.addLibrary(manifest);
    for (const c of ast.configurations) {
      addDeclarations(this.globals, c.varBlocks);
    }
    addDeclarations(this.globals, ast.globalVarBlocks);
    for (const block of ast.globalVarBlocks) {
      if (block.globalListName === undefined) continue;
      const upper = block.globalListName.toUpperCase();
      const list = this.lists.get(upper) ?? new Map<string, AccessType>();
      addDeclarations(list, [block]);
      this.lists.set(upper, list);
    }
    for (const n of [
      ...constantNames.map((c) => c.toUpperCase()),
      ...this.otherMeanings,
      ...this.blocks.keys(),
      ...this.declaredFunctions,
      ...this.lists.keys(),
    ]) {
      this.otherNames.add(n);
      this.noEnumValues.add(n);
    }
    this.collectEnumMembers(ast, new Set());
    this.lookup = {
      field: (type, name): { type: AccessType } | undefined => {
        const found = this.member(type, name);
        return found === undefined ? undefined : { type: found };
      },
      arrayElement: (name): AccessType | undefined => this.arrayElement(name),
    };
  }

  private addLibrary(manifest: StlibArchive["manifest"]): void {
    for (const given of manifest.givenEn ?? []) {
      this.omittedEn.giveByLibrary(given);
    }
    const library = manifest.name.toUpperCase();
    for (const t of manifest.types) {
      const upper = t.name.toUpperCase();
      this.otherMeanings.add(upper);
      if (!this.libraryTypes.has(upper)) this.libraryTypes.set(upper, t);
      for (const m of t.members ?? []) {
        this.otherNames.add(m.name.toUpperCase());
        this.enumValues.add(m.name.toUpperCase());
      }
    }
    for (const i of manifest.interfaces ?? []) {
      const upper = i.name.toUpperCase();
      this.otherMeanings.add(upper);
      if (!this.interfaces.has(upper)) this.interfaces.set(upper, i);
    }
    for (const fb of manifest.functionBlocks) {
      const upper = fb.name.toUpperCase();
      this.otherNames.add(upper);
      this.noEnumValues.add(upper);
      if (library !== STANDARD_BLOCKS) this.otherMeanings.add(upper);
    }
    for (const g of manifest.globals ?? []) {
      const upper = g.name.toUpperCase();
      if (!this.globals.has(upper)) this.globals.set(upper, libraryVarType(g));
    }
    for (const f of manifest.functions) {
      const upper = f.name.toUpperCase();
      if (!this.functionParameters.has(upper)) {
        this.functionParameters.set(upper, libraryParameters(f.parameters));
        this.functionSlots.set(upper, librarySlots(f.parameters));
      }
    }
    if (library === STANDARD_FUNCTIONS) return;
    for (const f of manifest.functions) {
      const upper = f.name.toUpperCase();
      this.declaredFunctions.add(upper);
      if (!this.functionResults.has(upper)) {
        this.functionResults.set(upper, libraryResult(f));
      }
    }
  }

  /** The values of every enumeration of the sources, inline ones included. */
  private collectEnumMembers(root: unknown, seen: Set<object>): void {
    const stack: unknown[] = [root];
    while (stack.length > 0) {
      const node = stack.pop();
      if (node === null || typeof node !== "object" || seen.has(node)) {
        continue;
      }
      seen.add(node);
      const { kind, name } = node as { kind?: unknown; name?: unknown };
      if (kind === "EnumMember" && typeof name === "string") {
        this.otherNames.add(name.toUpperCase());
        this.enumValues.add(name.toUpperCase());
      }
      for (const child of Object.values(node)) stack.push(child);
    }
  }

  // ---------------------------------------------------------------------------
  // Types
  // ---------------------------------------------------------------------------

  private arrayElement(name: string): AccessType | undefined {
    const own = resolveArrayElementAccessType(name, this.ast);
    if (own !== undefined) return own;
    const entry = this.libraryTypes.get(name.toUpperCase());
    return entry?.elementTypeName !== undefined
      ? { name: entry.elementTypeName, referenceKind: "none" }
      : undefined;
  }

  /** `type` with the aliases it is named by replaced by what they stand for. */
  private unaliased(type: AccessType): AccessType {
    let current = type;
    for (let depth = 0; depth < 32; depth++) {
      if (
        current.referenceKind !== "none" ||
        current.arrayDimensions !== undefined
      ) {
        return current;
      }
      const upper = current.name.toUpperCase();
      const own = this.types.get(upper);
      let next: AccessType | undefined;
      if (own !== undefined) {
        if (own.definition.kind === "TypeReference") next = own.definition;
      } else {
        const entry = this.libraryTypes.get(upper);
        if (entry?.kind === "alias") next = this.libraryAlias(entry);
      }
      if (next === undefined || next.name.toUpperCase() === upper) {
        return next !== undefined && next.referenceKind !== "none"
          ? next
          : current;
      }
      current = next;
    }
    return current;
  }

  private libraryAlias(entry: LibraryTypeEntry): AccessType | undefined {
    if (entry.referenceArray !== undefined) {
      return libraryVarType(entry.referenceArray);
    }
    if (entry.pointerTarget !== undefined) {
      return { name: entry.pointerTarget, referenceKind: "pointer_to" };
    }
    if (entry.refTarget !== undefined) {
      return { name: entry.refTarget, referenceKind: "ref_to" };
    }
    if (entry.referenceTarget !== undefined) {
      return { name: entry.referenceTarget, referenceKind: "reference_to" };
    }
    return entry.baseType !== undefined
      ? { name: entry.baseType, referenceKind: "none" }
      : undefined;
  }

  /** The value a variable of `type` is used as: aliases and REFERENCE TO resolved. */
  private value(type: AccessType): AccessType {
    const plain = this.unaliased(type);
    return plain.referenceKind === "reference_to"
      ? this.unaliased(dereferenced(plain))
      : plain;
  }

  private membersOf(unit: Unit): Members {
    let found = this.members.get(unit);
    if (found === undefined) {
      found = membersOf(unit);
      this.members.set(unit, found);
    }
    return found;
  }

  /**
   * Walk the block `name` and its bases until `visit` returns something. A
   * library block is entered only when nothing else has its name.
   */
  private walkBlocks<T>(
    name: string,
    visit: (members: Members, library?: LibraryFBEntry) => T | undefined,
  ): T | undefined {
    const seen = new Set<string>();
    let current: string | undefined = name.toUpperCase();
    let fb = this.blocks.get(current);
    while (fb !== undefined) {
      if (seen.has(current)) return undefined;
      seen.add(current);
      const found = visit(this.membersOf(fb));
      if (found !== undefined) return found;
      current = fb.extends?.toUpperCase();
      if (current === undefined) return undefined;
      fb = this.blocks.get(current);
    }
    let entry = this.libraryEntry(current);
    for (let depth = 0; entry !== undefined && depth < 32; depth++) {
      const standard = entry.library.toUpperCase() === STANDARD_BLOCKS;
      const found = visit(this.membersOf(entry), standard ? entry : undefined);
      if (found !== undefined) return found;
      entry =
        entry.extends === undefined
          ? undefined
          : this.libraryBlock(
              entry.extends.toUpperCase(),
              entry.library,
              entry.name,
            );
    }
    return undefined;
  }

  /** The library block a source names, unless the name may mean something else. */
  private libraryEntry(
    upper: string,
  ): (LibraryFBEntry & { library: string }) | undefined {
    if (
      this.types.has(upper) ||
      this.programs.has(upper) ||
      this.interfaces.has(upper) ||
      this.libraryTypes.has(upper)
    ) {
      return undefined;
    }
    const entry = this.libraryBlock(upper);
    return entry?.library.toUpperCase() === STANDARD_BLOCKS &&
      this.otherMeanings.has(upper)
      ? undefined
      : entry;
  }

  /** Walk the interface `name` and those it EXTENDS. */
  private walkInterfaces<T>(
    name: string,
    visit: (members: Members) => T | undefined,
    seen = new Set<string>(),
  ): T | undefined {
    const upper = name.toUpperCase();
    const entry = this.interfaces.get(upper);
    if (entry === undefined || seen.has(upper)) return undefined;
    seen.add(upper);
    const found = visit(this.membersOf(entry));
    if (found !== undefined) return found;
    for (const base of entry.extends ?? []) {
      const inherited = this.walkInterfaces(base, visit, seen);
      if (inherited !== undefined) return inherited;
    }
    return undefined;
  }

  /** The first of `pick` over the PROGRAM, block or interface `name` and its bases. */
  private find<T>(
    name: string,
    pick: (members: Members) => T | undefined,
  ): T | undefined {
    const upper = name.toUpperCase();
    const program = this.programs.get(upper);
    if (program !== undefined) return pick(this.membersOf(program));
    return this.interfaces.has(upper)
      ? this.walkInterfaces(upper, pick)
      : this.walkBlocks(upper, pick);
  }

  /** The type of member `name` of a block, STRUCT, PROGRAM, interface or global list. */
  private member(typeName: string, name: string): AccessType | undefined {
    const upper = name.toUpperCase();
    if (typeName.startsWith(LIST_TYPE)) {
      return this.lists.get(typeName.slice(LIST_TYPE.length))?.get(upper);
    }
    if (
      this.types.has(typeName.toUpperCase()) ||
      this.libraryTypes.has(typeName.toUpperCase())
    ) {
      return this.structMember(typeName, upper);
    }
    return this.find(typeName, (m) => m.values.get(upper));
  }

  private structMember(
    typeName: string,
    upper: string,
  ): AccessType | undefined {
    let current: string | undefined = typeName.toUpperCase();
    for (let depth = 0; current !== undefined && depth < 32; depth++) {
      const own = this.types.get(current);
      if (own === undefined) {
        const field = this.libraryTypes
          .get(current)
          ?.fields?.find((f) => f.name.toUpperCase() === upper);
        return field === undefined ? undefined : libraryVarType(field);
      }
      if (own.definition.kind !== "StructDefinition") return undefined;
      const found = own.definition.fields.find((d) =>
        d.names.some((n) => n.toUpperCase() === upper),
      )?.type;
      if (found !== undefined) return found;
      current = own.extends?.name.toUpperCase();
    }
    return undefined;
  }

  private hasMethod(owner: string, name: string): boolean {
    const upper = name.toUpperCase();
    return (
      this.find(owner, (m) => (m.methods.has(upper) ? true : undefined)) ??
      false
    );
  }

  /** Whether a bare call of `name` in `owner` is one of its METHODs. */
  private hasOwnMethod(owner: string, name: string): boolean {
    const past = this.blocks.get(owner.toUpperCase())?.functionsPastPrivate;
    return (
      past?.has(name.toUpperCase()) !== true && this.hasMethod(owner, name)
    );
  }

  /** The result of METHOD `name` of a PROGRAM, block or interface. */
  private methodType(owner: string, name: string): AccessType | undefined {
    const upper = name.toUpperCase();
    return this.find(owner, (m) =>
      m.methods.has(upper) ? { type: m.methods.get(upper) } : undefined,
    )?.type;
  }

  // ---------------------------------------------------------------------------
  // Names
  // ---------------------------------------------------------------------------

  /** The declared name of a standard block's parameter written as TwinCAT's. */
  private declaredName(typeName: string, name: string): string | undefined {
    const upper = name.toUpperCase();
    const derived: Members[] = [];
    return this.walkBlocks<{ name?: string }>(typeName, (members, standard) => {
      if (standard !== undefined) {
        const to = BLOCK_NAMES.get(standardName(standard.name))?.[upper];
        // A derived block's own member of the IEC name hides the parameter
        return to === undefined || derived.some((m) => m.names.has(to))
          ? {}
          : { name: to };
      }
      derived.push(members);
      return members.names.has(upper) ? {} : undefined;
    })?.name;
  }

  /** Refuse `written`, TwinCAT's name of parameter `to`, where the feature is off. */
  private refuseName(
    written: string,
    to: string,
    owner: string,
    span: SourceSpan,
  ): void {
    if (this.refusal === undefined) return;
    this.errors.push({
      message: `${this.refusal(`Parameter name '${written.toUpperCase()}' of '${owner.toUpperCase()}'`)}; write ${to}`,
      line: span.startLine,
      column: span.startCol,
      severity: "error",
      ...(span.file !== undefined ? { file: span.file } : {}),
    });
  }

  /** `declaredName` on a value that is a block instance. */
  private renamed(
    type: AccessType | undefined,
    name: string,
  ): string | undefined {
    if (type === undefined) return undefined;
    const value = this.value(type);
    return value.referenceKind === "none" && value.arrayDimensions === undefined
      ? this.declaredName(value.name, name)
      : undefined;
  }

  /**
   * `f(a := 1, a := 2)` with the feature repeated_named_args: warn, and mark
   * the earlier argument to be checked but not passed. False where that would
   * lose more than an unused value: a call in it, or an output stored elsewhere.
   */
  private dropRepeated(
    args: Argument[],
    key: string,
    later: { sourceSpan: SourceSpan },
    callee: string,
  ): boolean {
    if (this.repeatWarnings === undefined) return false;
    const first = this.repeatedArgument(args, key, later);
    if (first === undefined || typeof first === "string") return false;
    first.overridden = true;
    const span = later.sourceSpan;
    this.repeatWarnings.push({
      message: `Parameter '${key}' of '${callee}' is given more than once: only the last value is used`,
      line: span.startLine,
      column: span.startCol,
      severity: "warning",
      ...(span.file !== undefined ? { file: span.file } : {}),
    });
    return true;
  }

  /** The argument `later` repeats, or why it cannot be left out; undefined where there is none. */
  private repeatedArgument(
    args: Argument[],
    key: string,
    later: { sourceSpan: SourceSpan },
  ): Argument | string | undefined {
    const last = args.find((a) => a === later);
    const first = args.find(
      (a) =>
        a !== last && a.overridden !== true && a.name?.toUpperCase() === key,
    );
    if (first === undefined || last === undefined) return undefined;
    if ((first.isOutput === true) !== (last.isOutput === true)) {
      return undefined;
    }
    if (last.isOutput === true) {
      return sameVariable(first.value, last.value)
        ? first
        : "both captures would have to name one plain variable";
    }
    return this.callsAnything(first.value) ? LOST_CALL : first;
  }

  /** The note on the error for the repeated argument `later`: the feature that accepts it, or why it does not. */
  private repeatNote(
    args: Argument[],
    key: string,
    later: { sourceSpan: SourceSpan },
  ): { suggestion?: string } {
    const first = this.repeatedArgument(args, key, later);
    const off = this.repeatWarnings === undefined;
    if (first === undefined || off === (typeof first === "string")) return {};
    return {
      suggestion:
        typeof first === "string"
          ? first
          : acceptedWith(FEATURES.repeated_named_args),
    };
  }

  /**
   * With repeated_named_args, mark the earlier of two elements of a structure
   * initializer for one member as overridden; a PROPERTY keeps both, as each
   * runs its setter. False where leaving it out could lose a call.
   */
  private dropRepeatedElement(
    parts: Array<{ name?: string; value?: Expression; overridden?: true }>,
    key: string,
    later: { sourceSpan: SourceSpan },
    typeName: string,
  ): boolean {
    if (this.repeatWarnings === undefined) return false;
    if (!this.namesProperty(key)) {
      const first = parts.find(
        (e) => e.name?.toUpperCase() === key && e.overridden !== true,
      );
      if (first?.value === undefined || this.callsAnything(first.value)) {
        return false;
      }
      first.overridden = true;
    }
    const span = later.sourceSpan;
    this.repeatWarnings.push({
      message: `Member '${key}' of '${typeName}' is given more than once: the last value is kept`,
      line: span.startLine,
      column: span.startCol,
      severity: "warning",
      ...(span.file !== undefined ? { file: span.file } : {}),
    });
    return true;
  }

  /** As {@link repeatNote}, for an element of a structure initializer. */
  private repeatedElementNote(
    parts: ReadonlyArray<{ name?: string; value?: Expression }>,
    key: string,
  ): { suggestion?: string } {
    const first = parts.find((e) => e.name?.toUpperCase() === key);
    const lost =
      !this.namesProperty(key) &&
      (first?.value === undefined || this.callsAnything(first.value));
    if (lost === (this.repeatWarnings === undefined)) return {};
    return {
      suggestion: lost ? LOST_CALL : acceptedWith(FEATURES.repeated_named_args),
    };
  }

  /**
   * Whether `value` calls more than conversions, or may read a PROPERTY, so
   * leaving it out may change something.
   */
  private callsAnything(value: Expression): boolean {
    let found = false;
    walkAST(value, (node) => {
      if (node.kind === "VariableExpression") {
        const { name, fieldAccess } = node as VariableExpression;
        found ||= [name, ...fieldAccess].some((n) => this.namesProperty(n));
        return;
      }
      if (!/Call|New/.test(node.kind)) return;
      const name = (node as Partial<FunctionCallExpression>).functionName;
      found ||=
        name === undefined ||
        !CONVERSION.test(name) ||
        this.declaredFunctions.has(name.toUpperCase());
    });
    return found;
  }

  /** Whether any block, PROGRAM or interface has a PROPERTY `name`. */
  private namesProperty(name: string): boolean {
    this.properties ??= new Set(
      [
        ...this.ast.functionBlocks,
        ...this.interfaces.values(),
        ...this.libraries.flatMap((l) => l.manifest.functionBlocks),
      ].flatMap((owner) =>
        (owner.properties ?? []).map((p) => p.name.toUpperCase()),
      ),
    );
    return this.properties.has(name.toUpperCase());
  }

  private renameAll(
    type: AccessType,
    parts: Array<{ name?: string; value?: Expression; sourceSpan: SourceSpan }>,
    /** The same list, when it is a call's. */
    args?: Argument[],
  ): void {
    const given = new Map<string, string>();
    for (const part of [...parts]) {
      if (part.name === undefined) continue;
      const written = part.name;
      const to = this.renamed(type, written);
      if (to !== undefined) {
        this.refuseName(written, to, this.value(type).name, part.sourceSpan);
        part.name = to;
      }
      const key = part.name.toUpperCase();
      const before = given.get(key);
      if (
        before !== undefined &&
        !(args
          ? this.dropRepeated(args, key, part, this.value(type).name)
          : this.dropRepeatedElement(parts, key, part, this.value(type).name))
      ) {
        const span = part.sourceSpan;
        this.errors.push({
          message:
            `Parameter '${key}' of '${this.value(type).name}' is given more than once` +
            (before.toUpperCase() === written.toUpperCase()
              ? ""
              : `: '${before}' and '${written}' are the same parameter`),
          line: span.startLine,
          column: span.startCol,
          severity: "error",
          ...(span.file !== undefined ? { file: span.file } : {}),
          ...(args
            ? this.repeatNote(args, key, part)
            : this.repeatedElementNote(parts, key)),
        });
      }
      if (before === undefined) given.set(key, written);
    }
  }

  /** A named argument given more than once where no type renames its parameters. */
  private reportDuplicates(parts: Argument[], callee: string): void {
    const given = new Set<string>();
    for (const part of [...parts]) {
      if (part.name === undefined) continue;
      const key = part.name.toUpperCase();
      if (given.has(key)) {
        // TwinCAT counts the inputs of a FUNCTION or METHOD call (C0040)
        if (
          part.isOutput === true &&
          this.dropRepeated(parts, key, part, callee)
        ) {
          continue;
        }
        const span = part.sourceSpan;
        this.errors.push({
          message: `Parameter '${key}' of '${callee}' is given more than once`,
          line: span.startLine,
          column: span.startCol,
          severity: "error",
          ...(span.file !== undefined ? { file: span.file } : {}),
          ...(part.isOutput === true ? this.repeatNote(parts, key, part) : {}),
        });
        continue;
      }
      given.add(key);
    }
  }

  // ---------------------------------------------------------------------------
  // Expressions
  // ---------------------------------------------------------------------------

  private variable(
    name: string,
    ctx: Context,
    result = true,
    /** `.name`: past the local names */
    dotted = false,
  ): AccessType | undefined {
    const upper = name.toUpperCase();
    if (dotted) return this.globalType(name);
    if (ctx.block !== undefined) {
      if (upper === "THIS") return { name: ctx.block, referenceKind: "none" };
      if (upper === "SUPER") {
        const base = this.blocks.get(ctx.block.toUpperCase())?.extends;
        return base === undefined
          ? undefined
          : { name: base, referenceKind: "none" };
      }
    }
    return (
      ctx.locals.get(upper) ??
      (result && ctx.result?.name.toUpperCase() === upper
        ? ctx.result.type
        : undefined) ??
      (ctx.block !== undefined ? this.member(ctx.block, name) : undefined) ??
      this.globalType(name)
    );
  }

  /** The type of what `name` is outside every POU. */
  private globalType(name: string): AccessType | undefined {
    const upper = name.toUpperCase();
    return (
      this.globals.get(upper) ??
      (this.programs.has(upper)
        ? { name, referenceKind: "none" }
        : undefined) ??
      (this.lists.has(upper)
        ? { name: `${LIST_TYPE}${upper}`, referenceKind: "none" }
        : undefined)
    );
  }

  /** Follow `steps` from `base`, renaming each member; `renamedField` hears of the n-th field's. */
  private follow(
    base: AccessType | undefined,
    steps: readonly AccessStep[],
    renamedField: (index: number, name: string) => void,
    /** Where the steps stand in the source. */
    span?: SourceSpan,
  ): AccessType | undefined {
    let current = base;
    let fields = 0;
    for (const step of steps) {
      if (current === undefined) return undefined;
      if (step.kind === "dereference") {
        const pointer = this.unaliased(current);
        if (
          pointer.referenceKind !== "pointer_to" &&
          pointer.referenceKind !== "ref_to"
        ) {
          const target = this.value(current);
          if (
            target.referenceKind !== "pointer_to" &&
            target.referenceKind !== "ref_to"
          ) {
            return undefined;
          }
          current = dereferenced(target);
        } else {
          current = dereferenced(pointer);
        }
        continue;
      }
      const value = this.value(current);
      if (value.referenceKind !== "none") {
        // `p[1]` of a pointer is what it points to
        if (step.kind !== "subscript") return undefined;
        current = dereferenced(value);
        continue;
      }
      if (step.kind === "subscript") {
        current = elementOf(value, this.lookup);
        continue;
      }
      const to = this.renamed(value, step.name);
      if (to !== undefined) {
        if (span !== undefined) {
          this.refuseName(step.name, to, value.name, span);
        }
        step.name = to;
        renamedField(fields, to);
      }
      fields++;
      current = this.member(value.name, step.name);
    }
    return current;
  }

  /** The type of `expr`, its members renamed on the way. */
  private typeOf(expr: Expression, ctx: Context): AccessType | undefined {
    switch (expr.kind) {
      case "VariableExpression":
        return this.variableType(expr, ctx);
      case "FunctionCallExpression":
        return this.callResult(expr, ctx);
      case "MethodCallExpression":
        return this.methodResult(expr, ctx);
      case "CallResultAccessExpression":
        return this.callAccess(expr, ctx);
      default:
        return undefined;
    }
  }

  private variableType(
    expr: VariableExpression,
    ctx: Context,
  ): AccessType | undefined {
    const upper = expr.name.toUpperCase();
    const dotted = expr.globalDot !== undefined;
    let base = this.variable(expr.name, ctx, true, dotted);
    if (
      base === undefined &&
      !dotted &&
      ctx.block !== undefined &&
      expr.typedLiteral !== true &&
      (!this.otherNames.has(upper) || this.parameterUses.has(expr))
    ) {
      // A base's parameter by its bare name, in a block derived from it
      const to = this.declaredName(ctx.block, expr.name);
      if (to !== undefined) {
        this.refuseName(expr.name, to, ctx.block, expr.sourceSpan);
        expr.writtenName = expr.name;
        base = this.member(ctx.block, to);
        if (
          ctx.locals.has(to) ||
          ctx.result?.name.toUpperCase() === to.toUpperCase()
        ) {
          // A METHOD's own variable of the IEC name: `THIS.R` is the input
          expr.name = "THIS";
          expr.fieldAccess.unshift(to);
          expr.accessChain?.unshift({ kind: "field", name: to });
          return base;
        }
        expr.name = to;
      }
    }
    let steps: AccessStep[] = expr.accessChain ?? [
      ...(expr.subscripts.length > 0
        ? [{ kind: "subscript" as const, indices: expr.subscripts }]
        : []),
      ...expr.fieldAccess.map((name) => ({ kind: "field" as const, name })),
      ...(expr.isDereference ? [{ kind: "dereference" as const }] : []),
    ];
    if (
      (upper === "THIS" || upper === "SUPER") &&
      steps[0]?.kind === "dereference"
    ) {
      steps = steps.slice(1);
    }
    return this.follow(
      base,
      steps,
      (i, name) => {
        if (i < expr.fieldAccess.length) expr.fieldAccess[i] = name;
      },
      expr.sourceSpan,
    );
  }

  private callResult(
    call: FunctionCallExpression,
    ctx: Context,
  ): AccessType | undefined {
    if (call.instance !== undefined) return undefined;
    const upper = call.functionName.toUpperCase();
    const dot = upper.lastIndexOf(".");
    if (dot < 0) {
      const owner = ctx.block ?? ctx.program;
      return owner !== undefined && this.hasOwnMethod(owner, upper)
        ? this.methodType(owner, upper)
        : this.functionResults.get(upper);
    }
    const owner = this.pathType(
      call.functionName.slice(0, dot),
      ctx,
      call.globalDot !== undefined,
    );
    return owner === undefined
      ? undefined
      : this.methodType(this.value(owner).name, upper.slice(dot + 1));
  }

  private methodResult(
    call: MethodCallExpression,
    ctx: Context,
  ): AccessType | undefined {
    const object = this.typeOf(call.object, ctx);
    return object === undefined
      ? undefined
      : this.methodType(this.value(object).name, call.methodName);
  }

  private callAccess(
    expr: CallResultAccessExpression,
    ctx: Context,
  ): AccessType | undefined {
    return this.follow(
      this.typeOf(expr.call, ctx),
      expr.accessChain,
      () => undefined,
      expr.sourceSpan,
    );
  }

  /** The type of a dotted path of plain names. */
  private pathType(
    path: string,
    ctx: Context,
    dotted = false,
  ): AccessType | undefined {
    const [root, ...fields] = path.split(".");
    return this.follow(
      this.variable(root!, ctx, false, dotted),
      fields.map((name) => ({ kind: "field" as const, name })),
      () => undefined,
    );
  }

  /** Whether a bare name in `ctx` may be a standard block's parameter: its block derives from one. */
  private mayNameParameter(ctx: Context): boolean {
    const block = ctx.block?.toUpperCase();
    if (block === undefined) return false;
    let found = this.withStandardBase.get(block);
    if (found === undefined) {
      found =
        this.walkBlocks(block, (_members, standard) =>
          standard !== undefined && BLOCK_NAMES.has(standardName(standard.name))
            ? true
            : undefined,
        ) ?? false;
      this.withStandardBase.set(block, found);
    }
    return found;
  }

  /** `expr` is stored to or its address is taken: no value of an enumeration. */
  private expectVariable(expr: Expression, ctx: Context): void {
    let e = expr;
    while (e.kind === "ParenthesizedExpression") e = e.expression;
    if (e.kind === "VariableExpression" && this.mayNameParameter(ctx)) {
      this.parameterUses.add(e);
    }
  }

  /** `expr` stands where a BOOL is needed: its operands are no values of an enumeration. */
  private expectBool(expr: Expression, ctx: Context): void {
    if (!this.mayNameParameter(ctx)) return;
    const stack = [expr];
    while (stack.length > 0) {
      const e = stack.pop()!;
      if (this.expectedBool.has(e)) continue;
      this.expectedBool.add(e);
      if (e.kind === "ParenthesizedExpression") stack.push(e.expression);
      else if (e.kind === "UnaryExpression" && e.operator === "NOT") {
        stack.push(e.operand);
      } else if (e.kind === "BinaryExpression" && LOGICAL.has(e.operator)) {
        // `IF w AND x`: a condition may be a bit string
        if (this.isBool(e.right, ctx) !== false) stack.push(e.left);
        if (this.isBool(e.left, ctx) !== false) stack.push(e.right);
      } else if (e.kind === "VariableExpression") {
        const upper = e.name.toUpperCase();
        if (this.enumValues.has(upper) && !this.noEnumValues.has(upper)) {
          this.parameterUses.add(e);
        }
      }
    }
  }

  /** Whether `expr` is a BOOL; undefined when not known. */
  private isBool(
    expr: Expression,
    ctx: Context,
    depth = 0,
  ): boolean | undefined {
    if (depth > 32) return undefined;
    switch (expr.kind) {
      case "ParenthesizedExpression":
        return this.isBool(expr.expression, ctx, depth + 1);
      case "LiteralExpression":
        return expr.literalType === "BOOL";
      case "UnaryExpression":
        return expr.operator === "NOT"
          ? this.isBool(expr.operand, ctx, depth + 1)
          : false;
      case "BinaryExpression":
        if (LOGICAL.has(expr.operator)) {
          return (
            this.isBool(expr.right, ctx, depth + 1) ??
            this.isBool(expr.left, ctx, depth + 1)
          );
        }
        return COMPARISONS.has(expr.operator);
      default: {
        const type = this.typeOf(expr, ctx);
        return type === undefined ? undefined : this.isBoolType(type);
      }
    }
  }

  private isBoolType(type: AccessType): boolean {
    const value = this.value(type);
    return (
      value.referenceKind === "none" &&
      value.arrayDimensions === undefined &&
      value.name.toUpperCase() === "BOOL"
    );
  }

  /** `a = b`, `a OR b`: an operand beside a BOOL is one too. */
  private expectOperands(expr: BinaryExpression, ctx: Context): void {
    if (
      !this.mayNameParameter(ctx) ||
      !(
        LOGICAL.has(expr.operator) ||
        expr.operator === "=" ||
        expr.operator === "<>"
      )
    ) {
      return;
    }
    if (this.isBool(expr.right, ctx) === true) this.expectBool(expr.left, ctx);
    if (this.isBool(expr.left, ctx) === true) this.expectBool(expr.right, ctx);
  }

  /** The arguments of a call that a variable or a BOOL is needed for. */
  private expectArguments(
    args: readonly Argument[],
    ctx: Context,
    typeOfNamed: (name: string) => AccessType | undefined,
    positional: readonly Parameter[] = [],
  ): void {
    if (!this.mayNameParameter(ctx)) return;
    for (const [i, arg] of args.entries()) {
      if (arg.isOutput) {
        this.expectVariable(arg.value, ctx);
        continue;
      }
      const type =
        arg.name === undefined ? positional[i]?.type : typeOfNamed(arg.name);
      if (type !== undefined && this.isBoolType(type)) {
        this.expectBool(arg.value, ctx);
      }
    }
  }

  /** {@link expectArguments} for a FUNCTION's or METHOD's `parameters`. */
  private expectParameters(
    args: readonly Argument[],
    ctx: Context,
    parameters: readonly Parameter[] | undefined,
  ): void {
    const taken = parameters ?? [];
    this.expectArguments(
      args,
      ctx,
      (name) =>
        taken.find((p) => p.name.toUpperCase() === name.toUpperCase())?.type,
      taken,
    );
  }

  /** The parameters of METHOD `name` of a PROGRAM, block or interface. */
  private methodParameters(
    owner: string,
    name: string,
  ): readonly Parameter[] | undefined {
    const upper = name.toUpperCase();
    return this.find(owner, (m) => m.parameters.get(upper));
  }

  /** What the arguments of `call` stand for, before they are visited. */
  private expectCall(call: FunctionCallExpression, ctx: Context): void {
    if (call.arguments.length === 0 || !this.mayNameParameter(ctx)) return;
    const upper = call.functionName.toUpperCase();
    const only = call.arguments.length === 1 ? call.arguments[0] : undefined;
    if (call.instance === undefined && only !== undefined) {
      const name =
        only.value.kind === "VariableExpression"
          ? only.value.name.toUpperCase()
          : "";
      // ADR of a FUNCTION is a callback's address
      if (upper === "ADR" && !this.declaredFunctions.has(name)) {
        this.expectVariable(only.value, ctx);
      } else if (/^BOOL_TO_[A-Z]+$/.test(upper)) {
        this.expectBool(only.value, ctx);
      }
    }
    const callee =
      call.instance !== undefined
        ? this.typeOf(call.instance, ctx)
        : this.pathType(call.functionName, ctx, call.globalDot !== undefined);
    if (callee !== undefined) {
      const block = this.value(callee).name;
      this.expectArguments(call.arguments, ctx, (name) =>
        this.member(block, this.declaredName(block, name) ?? name),
      );
      return;
    }
    const dot = upper.lastIndexOf(".");
    const owner =
      dot < 0
        ? (ctx.block ?? ctx.program)
        : this.pathOwner(call.functionName.slice(0, dot), ctx, call);
    this.expectParameters(
      call.arguments,
      ctx,
      (owner !== undefined
        ? this.methodParameters(owner, upper.slice(dot + 1))
        : undefined) ??
        (dot < 0 ? this.functionParameters.get(upper) : undefined),
    );
  }

  /** The type name of the object `path` a METHOD is called on. */
  private pathOwner(
    path: string,
    ctx: Context,
    call: FunctionCallExpression,
  ): string | undefined {
    const owner = this.pathType(path, ctx, call.globalDot !== undefined);
    return owner === undefined ? undefined : this.value(owner).name;
  }

  /** Mark the arguments of a FUNCTION's or METHOD's call that bind an EN or ENO it declares. */
  private markCall(args: readonly Argument[], slots: readonly Slot[]): void {
    if (!slots.some((s) => s.name === "EN" || s.name === "ENO")) return;
    const plain = this.ast.plainEnEno === true;
    const named = new Set(args.map((a) => a.name?.toUpperCase()));
    const free = slots.filter((s) => !named.has(s.name));
    let place = 0;
    for (const arg of args) {
      const name = arg.name?.toUpperCase();
      const slot =
        name === undefined ? free[place++] : slots.find((s) => s.name === name);
      if (slot === undefined) continue;
      if (slot.name === "EN" && slot.boolInput && !arg.isOutput) {
        arg.declaredEnEno = plain ? "PLAIN" : "EN";
      } else if (
        slot.name === "ENO" &&
        slot.output &&
        (name === undefined || arg.isOutput)
      ) {
        arg.declaredEnEno = plain ? "PLAIN" : "ENO";
      }
    }
  }

  /** Mark the named EN and ENO of a call of an instance of `type` that declares them. */
  private markInstanceCall(args: readonly Argument[], type: AccessType): void {
    if (!args.some((a) => /^ENO?$/i.test(a.name ?? ""))) return;
    const slots: Slot[] = [];
    this.find(this.value(type).name, (m) => {
      slots.push(...m.ownSlots);
      return undefined;
    });
    this.markCall(
      args.filter((a) => a.name !== undefined),
      slots,
    );
  }

  /** The EN : BOOL input the block `type` or a base of it declares, and which of them. */
  private declaredEn(type: string): { owner: string; slot: Slot } | undefined {
    return this.find(type, (m) => {
      const slot = m.ownSlots.find((s) => s.name === "EN" && s.boolInput);
      return slot === undefined ? undefined : { owner: m.owner, slot };
    });
  }

  /** Note whether a call of the instance `path` of `type` gives the EN its block declares. */
  private noteInstanceEn(
    args: readonly Argument[],
    type: AccessType,
    path: Expression | string,
    span: SourceSpan,
  ): void {
    const block = this.value(type).name;
    const en = this.declaredEn(block);
    if (en === undefined) return;
    // Arguments by place give every input
    if (
      args.some((a) => a.name === undefined || a.name.toUpperCase() === "EN")
    ) {
      this.omittedEn.give(en.owner, path);
    } else if (en.slot.initialized !== true) {
      this.omittedEn.callInstance(en.owner, path, block, span);
    }
  }

  /** Note a METHOD call that leaves out the EN of `slots`; markCall marked its arguments. */
  private noteMethodEn(
    name: string,
    args: readonly Argument[],
    slots: readonly Slot[],
    span: SourceSpan,
  ): void {
    const en = slots.find((s) => s.name === "EN" && s.boolInput);
    if (en === undefined || en.initialized === true) return;
    if (args.some((a) => a.declaredEnEno === "EN")) return;
    this.omittedEn.callMethod(name, span);
  }

  /** `b.EN` anywhere, or a store to a block's own EN: that instance's EN is given. */
  private noteEnAccess(
    expr: VariableExpression,
    ctx: Context,
    stored: boolean,
  ): void {
    const last = expr.fieldAccess[expr.fieldAccess.length - 1];
    if (last === undefined) {
      if (
        stored &&
        ctx.block !== undefined &&
        expr.name.toUpperCase() === "EN" &&
        !ctx.locals.has("EN")
      ) {
        const en = this.declaredEn(ctx.block);
        if (en !== undefined) this.omittedEn.give(en.owner, "THIS");
      }
      return;
    }
    if (last.toUpperCase() !== "EN") return;
    const path: VariableExpression = {
      ...expr,
      fieldAccess: expr.fieldAccess.slice(0, -1),
      ...(expr.accessChain !== undefined
        ? { accessChain: expr.accessChain.slice(0, -1) }
        : {}),
    };
    const type = this.typeOf(path, ctx);
    const en =
      type === undefined ? undefined : this.declaredEn(this.value(type).name);
    if (en !== undefined) this.omittedEn.give(en.owner, path);
  }

  /** The parameters of METHOD `name` of `owner`, outputs included. */
  private methodSlots(owner: string, name: string): readonly Slot[] {
    const upper = name.toUpperCase();
    return this.find(owner, (m) => m.slots.get(upper)) ?? [];
  }

  /** The parameters of the FUNCTION or METHOD `call` names, outputs included. */
  private calledSlots(
    call: FunctionCallExpression,
    ctx: Context,
  ): { slots: readonly Slot[]; method?: string } {
    const name = call.functionName;
    const dot = name.lastIndexOf(".");
    const owner =
      dot < 0
        ? (ctx.block ?? ctx.program)
        : this.pathOwner(name.slice(0, dot), ctx, call);
    if (
      owner !== undefined &&
      (dot < 0
        ? this.hasOwnMethod(owner, name)
        : this.hasMethod(owner, name.slice(dot + 1)))
    ) {
      const method = name.slice(dot + 1);
      return { slots: this.methodSlots(owner, method), method };
    }
    return {
      slots: dot < 0 ? (this.functionSlots.get(name.toUpperCase()) ?? []) : [],
    };
  }

  private callArguments(call: FunctionCallExpression, ctx: Context): void {
    this.markArguments(call, ctx);
    if (!call.arguments.some((a) => a.name !== undefined)) return;
    const callee =
      call.instance !== undefined
        ? this.typeOf(call.instance, ctx)
        : this.pathType(call.functionName, ctx, call.globalDot !== undefined);
    // A variable that is no instance (`f := F(...)`) hides no FUNCTION
    if (callee !== undefined && !this.holdsData(callee)) {
      this.renameAll(callee, call.arguments, call.arguments);
      return;
    }
    if (call.instance !== undefined) {
      this.reportDuplicates(call.arguments, call.functionName);
      return;
    }
    const upper = call.functionName.toUpperCase();
    const names = FUNCTION_NAMES.get(upper);
    const owner = ctx.block ?? ctx.program;
    if (
      names === undefined ||
      this.declaredFunctions.has(upper) ||
      (owner !== undefined && this.hasOwnMethod(owner, upper))
    ) {
      this.reportDuplicates(call.arguments, call.functionName);
      return;
    }
    for (const arg of call.arguments) this.functionArgument(upper, names, arg);
  }

  private markArguments(call: FunctionCallExpression, ctx: Context): void {
    const instance =
      call.instance !== undefined
        ? this.typeOf(call.instance, ctx)
        : this.pathType(call.functionName, ctx, call.globalDot !== undefined);
    if (instance !== undefined && !this.holdsData(instance)) {
      this.markInstanceCall(call.arguments, instance);
      this.noteInstanceEn(
        call.arguments,
        instance,
        call.instance ?? call.functionName,
        call.sourceSpan,
      );
    } else if (call.instance === undefined) {
      const { slots, method } = this.calledSlots(call, ctx);
      this.markCall(call.arguments, slots);
      if (method !== undefined) {
        this.noteMethodEn(method, call.arguments, slots, call.sourceSpan);
      }
    }
  }

  /** Whether `type` is elementary, an ARRAY, a STRUCT or an enumeration: nothing a call can name. */
  private holdsData(type: AccessType): boolean {
    const value = this.value(type);
    const upper = value.name.toUpperCase();
    return (
      value.arrayDimensions !== undefined ||
      ELEMENTARY_TYPES[upper] !== undefined ||
      this.types.has(upper) ||
      this.libraryTypes.has(upper)
    );
  }

  private functionArgument(fn: string, names: Names, arg: Argument): void {
    if (arg.name === undefined) return;
    const upper = arg.name.toUpperCase();
    const extra = fn === "CONCAT" ? EXTRA_CONCAT_INPUT.exec(upper) : null;
    const to = names[upper] ?? (extra ? `IN${extra[1]!}` : undefined);
    if (to === undefined) return;
    this.refuseName(arg.name, to, fn, arg.sourceSpan);
    arg.name = to;
  }

  /** An initial value of `type`: the members its structure initializers name. */
  private initializer(type: AccessType, value: Expression | undefined): void {
    if (value === undefined) return;
    const plain = this.value(type);
    if (value.kind === "ArrayLiteralExpression") {
      const element = elementOf(plain, this.lookup);
      for (const e of [
        ...value.elements,
        ...(value.fillRest !== undefined ? [value.fillRest] : []),
      ]) {
        const row =
          element === undefined ||
          (e.kind === "ArrayLiteralExpression" &&
            elementOf(this.value(element), this.lookup) === undefined);
        this.initializer(row ? plain : element, e);
      }
      return;
    }
    if (value.kind === "StructInitializerExpression") {
      this.structInitializer(plain, value);
    }
  }

  private structInitializer(
    type: AccessType,
    value: StructInitializerExpression,
  ): void {
    if (this.seenInitializers.has(value)) return;
    this.seenInitializers.add(value);
    if (type.referenceKind !== "none") return;
    this.renameAll(type, value.elements);
    for (const el of value.elements) {
      const field = this.member(type.name, el.name);
      if (field !== undefined) this.initializer(field, el.value);
    }
  }

  // ---------------------------------------------------------------------------
  // Walk
  // ---------------------------------------------------------------------------

  private visit(node: unknown, ctx: Context): void {
    if (node === null || typeof node !== "object" || this.seen.has(node)) {
      return;
    }
    if (Array.isArray(node)) {
      for (const child of node) this.visit(child, ctx);
      return;
    }
    const { kind } = node as { kind?: unknown };
    let inner = ctx;
    switch (kind) {
      case "ProgramDeclaration": {
        const program = node as ProgramDeclaration;
        inner = {
          ...this.scope(program.varBlocks, undefined),
          program: program.name,
        };
        break;
      }
      case "FunctionDeclaration": {
        const fn = node as FunctionDeclaration;
        inner = {
          ...this.scope(fn.varBlocks, undefined),
          ...(fn.returnType !== undefined
            ? { result: { name: fn.name, type: fn.returnType } }
            : {}),
        };
        break;
      }
      case "FunctionBlockDeclaration":
        inner = {
          locals: new Map(),
          block: (node as FunctionBlockDeclaration).name,
        };
        break;
      case "MethodDeclaration": {
        const method = node as MethodDeclaration;
        inner = {
          ...this.scope(method.varBlocks, ctx),
          ...(method.returnType !== undefined
            ? { result: { name: method.name, type: method.returnType } }
            : {}),
        };
        break;
      }
      case "PropertyDeclaration":
        this.property(node as PropertyDeclaration, ctx);
        return;
      case "VarDeclaration": {
        const decl = node as VarDeclaration;
        this.initializer(decl.type, decl.initialValue);
        if (
          decl.initialValue !== undefined &&
          this.mayNameParameter(ctx) &&
          this.isBoolType(decl.type)
        ) {
          this.expectBool(decl.initialValue, ctx);
        }
        break;
      }
      case "TypeDeclaration": {
        const decl = node as TypeDeclaration;
        this.initializer(
          { name: decl.name, referenceKind: "none" },
          decl.defaultValue,
        );
        break;
      }
      case "AssignmentStatement": {
        const { target, value } = node as AssignmentStatement;
        this.expectVariable(target, ctx);
        if (target.kind === "VariableExpression") {
          this.noteEnAccess(target, ctx, true);
        }
        if (this.mayNameParameter(ctx) && this.isBool(target, ctx) === true) {
          this.expectBool(value, ctx);
        }
        break;
      }
      case "RefAssignStatement": {
        const { target, source } = node as RefAssignStatement;
        this.expectVariable(target, ctx);
        this.expectVariable(source, ctx);
        break;
      }
      case "RefExpression":
        this.expectVariable((node as RefExpression).operand, ctx);
        break;
      case "IfStatement":
      case "ElsifClause":
      case "WhileStatement":
      case "RepeatStatement":
        this.expectBool((node as IfStatement).condition, ctx);
        break;
      case "BinaryExpression":
        this.expectOperands(node as BinaryExpression, ctx);
        break;
      case "FunctionCallExpression":
        this.expectCall(node as FunctionCallExpression, ctx);
        this.callArguments(node as FunctionCallExpression, ctx);
        break;
      case "MethodCallExpression":
        this.methodArguments(node as MethodCallExpression, ctx);
        break;
      case "VariableExpression":
        this.typeOf(node as Expression, ctx);
        this.noteEnAccess(node as VariableExpression, ctx, false);
        break;
      case "CallResultAccessExpression":
        this.typeOf(node as Expression, ctx);
        break;
      default:
        break;
    }
    this.seen.add(node);
    if (kind === "BinaryExpression") {
      // Fold a left-nested chain iteratively (a few thousand terms)
      const rights: unknown[] = [];
      let cur: unknown = (node as { left?: unknown }).left;
      rights.push((node as { right?: unknown }).right);
      while (cur !== null && typeof cur === "object") {
        if (this.seen.has(cur)) {
          cur = undefined;
          break;
        }
        if ((cur as { kind?: unknown }).kind !== "BinaryExpression") break;
        this.seen.add(cur);
        this.expectOperands(cur as BinaryExpression, inner);
        rights.push((cur as { right?: unknown }).right);
        cur = (cur as { left?: unknown }).left;
      }
      if (cur !== undefined) this.visit(cur, inner);
      for (let i = rights.length - 1; i >= 0; i--) this.visit(rights[i], inner);
      return;
    }
    for (const [key, child] of Object.entries(node)) {
      if (key !== "sourceSpan") this.visit(child, inner);
    }
  }

  private methodArguments(call: MethodCallExpression, ctx: Context): void {
    const object = this.typeOf(call.object, ctx);
    if (object === undefined) {
      this.reportDuplicates(call.arguments, call.methodName);
      return;
    }
    const value = this.value(object);
    if (value.referenceKind !== "none") {
      this.reportDuplicates(call.arguments, call.methodName);
      return;
    }
    // `a.b.ctu(…)`: the "method" is an instance
    const instance = this.member(value.name, call.methodName);
    if (instance !== undefined) {
      const block = this.value(instance).name;
      this.expectArguments(call.arguments, ctx, (name) =>
        this.member(block, this.declaredName(block, name) ?? name),
      );
      this.markInstanceCall(call.arguments, instance);
      this.noteInstanceEn(
        call.arguments,
        instance,
        call.methodName,
        call.sourceSpan,
      );
      this.renameAll(instance, call.arguments, call.arguments);
      return;
    }
    const slots = this.methodSlots(value.name, call.methodName);
    this.markCall(call.arguments, slots);
    this.noteMethodEn(call.methodName, call.arguments, slots, call.sourceSpan);
    this.expectParameters(
      call.arguments,
      ctx,
      this.methodParameters(value.name, call.methodName),
    );
    if (call.arguments.some((a) => a.name !== undefined)) {
      this.reportDuplicates(call.arguments, call.methodName);
    }
  }

  private property(prop: PropertyDeclaration, ctx: Context): void {
    for (const [blocks, body] of [
      [prop.getterVarBlocks, prop.getter],
      [prop.setterVarBlocks, prop.setter],
    ] as const) {
      const inner = {
        ...this.scope(blocks ?? [], ctx),
        result: { name: prop.name, type: prop.type },
      };
      this.visit(blocks, inner);
      this.visit(body, inner);
    }
  }

  private scope(
    blocks: readonly VarBlock[],
    outer: Context | undefined,
  ): Context {
    const locals = new Map(outer?.locals);
    addDeclarations(locals, blocks);
    return { ...outer, locals };
  }

  private takeErrors(): CompileError[] {
    return this.errors.splice(0);
  }

  /** The warnings of the calls lowered since the last time. */
  takeWarnings(): CompileError[] {
    const warnings = this.omittedEn.takeWarnings();
    return this.ast.plainEnEno === true ? [] : warnings;
  }

  givenEn(): GivenEn[] {
    return this.omittedEn.givenEn();
  }

  lowerSources(): CompileError[] {
    this.omittedEn.addDeclarations(this.ast);
    this.visit(this.ast, { locals: new Map() });
    return this.takeErrors();
  }

  lowerTestFile(
    file: TestFile,
    refusal: ParameterNameRefusal | undefined,
  ): CompileError[] {
    this.refusal = refusal;
    // Passes after this one may have added declarations
    this.members = new Map();
    const shared = this.scope(file.setup?.varBlocks ?? [], undefined);
    for (const block of [
      ...(file.setup?.varBlocks ?? []),
      ...file.testCases.flatMap((test) => test.varBlocks),
    ]) {
      this.omittedEn.addDeclarations(block);
    }
    this.visit(file.setup, shared);
    this.visit(file.teardown, shared);
    for (const test of file.testCases) {
      this.visit(test, this.scope(test.varBlocks, shared));
    }
    return this.takeErrors();
  }
}

/** The pass that lowered each unit, for the test files analyzed against it. */
const passes = new WeakMap<CompilationUnit, StandardParameterNames>();

/**
 * Rewrite TwinCAT's parameter names of standard blocks and functions in `ast`.
 * Returns an error for each parameter given under both of its names; adds a
 * warning to `warnings` for each call that leaves out a declared EN.
 */
export function lowerStandardParameterNames(
  ast: CompilationUnit,
  libraries: readonly StlibArchive[],
  libraryBlock: LibraryBlockLookup,
  constantNames: readonly string[] = [],
  repeatWarnings?: CompileError[],
  refusal?: ParameterNameRefusal,
  warnings?: CompileError[],
): CompileError[] {
  const pass = new StandardParameterNames(
    ast,
    libraries,
    libraryBlock,
    constantNames,
    repeatWarnings,
    refusal,
  );
  passes.set(ast, pass);
  const errors = pass.lowerSources();
  warnings?.push(...pass.takeWarnings());
  lowerDeclaredEnEno(ast);
  return errors;
}

/** The instances whose EN the sources of `ast` give, once lowered. */
export function givenEnOf(ast: CompilationUnit): GivenEn[] {
  return passes.get(ast)?.givenEn() ?? [];
}

/** Take out the arguments and structure elements a later one of the same name overrides, once they are checked. */
export function dropOverriddenArguments(ast: CompilationUnit): void {
  walkAST(ast, (node) => {
    if (node.kind === "StructInitializerExpression") {
      const list = node as StructInitializerExpression;
      if (list.elements.some((e) => e.overridden === true)) {
        list.elements = list.elements.filter((e) => e.overridden !== true);
      }
    }
    const call = node as { arguments?: Argument[] };
    if (call.arguments?.some((a) => a.overridden === true) === true) {
      call.arguments = call.arguments.filter((a) => a.overridden !== true);
    }
  });
}

/** The same in a test file, against the sources `ast` was compiled from. */
export function lowerTestFileParameterNames(
  testFile: TestFile,
  ast: CompilationUnit | undefined,
  refusal?: ParameterNameRefusal,
  warnings?: CompileError[],
): CompileError[] {
  const pass = ast && passes.get(ast);
  if (pass === undefined) return [];
  const errors = pass.lowerTestFile(testFile, refusal);
  warnings?.push(...pass.takeWarnings());
  return errors;
}
