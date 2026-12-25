/**
 * `ANY_TO_<type>(x)`, TwinCAT's other name of the overloaded conversion
 * `TO_<type>(x)` (feature any_to_conversions).
 */

import type {
  CompilationUnit,
  FunctionBlockDeclaration,
  FunctionCallExpression,
  VarBlock,
} from "../frontend/ast.js";
import type { TestFile } from "../testing/test-model.js";
import type { CompileError } from "../types.js";
import {
  BYTE_ORDER_FUNCTIONS,
  StdFunctionRegistry,
} from "./std-function-registry.js";

const STD = new StdFunctionRegistry();
const PREFIX = "ANY_TO_";

/** Names of the date and time types TwinCAT has no conversion under, and the one it has. */
const UNKNOWN_TO_TWINCAT: ReadonlyMap<string, string> = new Map([
  ["TIMEOFDAY", "TOD"],
  ["TIME_OF_DAY", "TOD"],
  ["DATEANDTIME", "DT"],
  ["DATE_AND_TIME", "DT"],
]);

/** The `TO_<type>` that `ANY_TO_<type>` stands for, or undefined for any other name. */
function conversionNamed(upper: string): string | undefined {
  if (!upper.startsWith(PREFIX)) return undefined;
  const type = upper.slice(PREFIX.length);
  const target = `TO_${UNKNOWN_TO_TWINCAT.get(type) ?? type}`;
  if (BYTE_ORDER_FUNCTIONS.has(target)) return undefined;
  // TO_WSTRING is a function of the runtime, not in the registry
  return target === "TO_WSTRING" || STD.lookup(target)?.isConversion === true
    ? target
    : undefined;
}

/** A block of a library, as far as its names count here. */
export interface LibraryBlockNames {
  names: readonly string[];
  extends?: string | undefined;
  library?: string | undefined;
}

/** What `lowerAnyConversions` asks about the rest of the compile. */
export interface AnyConversionOptions {
  /** Whether a FUNCTION outside the lowered tree has this upper-case name. */
  isFunction: (upper: string) => boolean;
  /** The library block of this name, for the members a block inherits. */
  libraryBlock?: (
    name: string,
    fromLibrary?: string,
    fromBlock?: string,
  ) => LibraryBlockNames | undefined;
  /** Set without the feature: the message for `construct`. */
  refusal?: ((construct: string) => string) | undefined;
}

/** The names declared in a scope, and the scope around it. */
interface Scope {
  names: ReadonlySet<string>;
  outer?: Scope;
}

/** `names` as a scope inside `outer`, or `outer` where none can be a conversion. */
function scopeOf(names: Iterable<string>, outer?: Scope): Scope | undefined {
  const own = new Set<string>();
  for (const name of names) {
    const upper = name.toUpperCase();
    if (upper.startsWith(PREFIX)) own.add(upper);
  }
  if (own.size === 0) return outer;
  return { names: own, ...(outer !== undefined ? { outer } : {}) };
}

function isDeclared(scope: Scope | undefined, upper: string): boolean {
  for (let s = scope; s !== undefined; s = s.outer) {
    if (s.names.has(upper)) return true;
  }
  return false;
}

function variableNames(blocks: readonly VarBlock[] | undefined): string[] {
  return (blocks ?? []).flatMap((b) => b.declarations.flatMap((d) => d.names));
}

/** Rename the calls under `root`; `scopeAt` gives the scope a node opens inside the one around it. */
function lowerCalls(
  root: unknown,
  rootScope: Scope | undefined,
  scopeAt: (node: object, outer: Scope | undefined) => Scope | undefined,
  options: AnyConversionOptions,
  found: CompileError[],
): void {
  const seen = new Set<object>();
  const pending: Array<[unknown, Scope | undefined]> = [[root, rootScope]];
  while (pending.length > 0) {
    const [value, outer] = pending.pop()!;
    if (value === null || typeof value !== "object" || seen.has(value)) {
      continue;
    }
    seen.add(value);
    const scope = scopeAt(value, outer);
    if ((value as { kind?: unknown }).kind === "FunctionCallExpression") {
      lowerCall(value as FunctionCallExpression, scope, options, found);
    }
    // Taken from the end: reversed, so that messages keep the order of the source
    for (const part of (Object.values(value) as unknown[]).reverse()) {
      if (part !== null && typeof part === "object")
        pending.push([part, scope]);
    }
  }
}

/** Give `call` its `TO_<type>` name, unless something in scope has the one it is written with. */
function lowerCall(
  call: FunctionCallExpression,
  scope: Scope | undefined,
  options: AnyConversionOptions,
  found: CompileError[],
): void {
  const upper = call.functionName.toUpperCase();
  const target = conversionNamed(upper);
  if (
    target === undefined ||
    isDeclared(scope, upper) ||
    options.isFunction(upper)
  ) {
    return;
  }
  call.functionName = target;
  const known = UNKNOWN_TO_TWINCAT.get(upper.slice(PREFIX.length));
  if (options.refusal === undefined && known === undefined) return;
  const { startLine, startCol, file } = call.sourceSpan;
  found.push({
    message:
      options.refusal !== undefined
        ? `${options.refusal(upper)}; write ${target}`
        : `TwinCAT does not know ${upper}; write ${PREFIX}${known}`,
    line: startLine,
    column: startCol,
    severity: options.refusal !== undefined ? "error" : "warning",
    ...(file !== undefined ? { file } : {}),
  });
}

/**
 * Lower every `ANY_TO_<type>(x)` of `ast` to `TO_<type>(x)` where the name is
 * no declared one. Returns the warnings, and the refusals without the feature.
 */
export function lowerAnyConversions(
  ast: CompilationUnit,
  options: AnyConversionOptions,
): CompileError[] {
  const blocks = new Map(
    ast.functionBlocks.map((fb) => [fb.name.toUpperCase(), fb]),
  );
  const own = (
    pou: Pick<FunctionBlockDeclaration, "methods" | "varBlocks">,
  ): string[] => [
    ...pou.methods.map((m) => m.name),
    ...variableNames(pou.varBlocks),
  ];
  /** The members of a block and of its bases, in the sources and the libraries. */
  const memberNames = (fb: FunctionBlockDeclaration): string[] => {
    const names = own(fb);
    const seen = new Set([fb.name.toUpperCase()]);
    let base = fb.extends;
    let library: string | undefined;
    let from: string | undefined;
    while (base !== undefined && !seen.has(base.toUpperCase())) {
      const upper = base.toUpperCase();
      seen.add(upper);
      const source = library === undefined ? blocks.get(upper) : undefined;
      if (source !== undefined) {
        names.push(...own(source));
        base = source.extends;
        continue;
      }
      const lib = options.libraryBlock?.(base, library, from);
      if (lib === undefined) break;
      names.push(...lib.names);
      library = lib.library;
      from = upper;
      base = lib.extends;
    }
    return names;
  };
  const globals = scopeOf([
    ...ast.functions.map((f) => f.name),
    ...variableNames(ast.globalVarBlocks),
    ...ast.configurations.flatMap((c) => variableNames(c.varBlocks)),
  ]);
  const pouScopes = new Map<string, Scope | undefined>();
  for (const program of ast.programs) {
    pouScopes.set(program.name.toUpperCase(), scopeOf(own(program), globals));
  }
  for (const fb of ast.functionBlocks) {
    pouScopes.set(fb.name.toUpperCase(), scopeOf(memberNames(fb), globals));
  }
  for (const fn of ast.functions) {
    pouScopes.set(
      fn.name.toUpperCase(),
      scopeOf(variableNames(fn.varBlocks), globals),
    );
  }
  const scopeAt = (
    node: object,
    outer: Scope | undefined,
  ): Scope | undefined => {
    const { kind, name, owner, varBlocks, getterVarBlocks, setterVarBlocks } =
      node as {
        kind?: unknown;
        name?: string;
        owner?: string;
        varBlocks?: VarBlock[];
        getterVarBlocks?: VarBlock[];
        setterVarBlocks?: VarBlock[];
      };
    switch (kind) {
      case "ProgramDeclaration":
      case "FunctionBlockDeclaration":
      case "FunctionDeclaration":
        return pouScopes.get(name!.toUpperCase()) ?? globals;
      case "ActionDeclaration":
        return owner === undefined
          ? outer
          : (pouScopes.get(owner.toUpperCase()) ?? outer);
      case "MethodDeclaration":
        return scopeOf(variableNames(varBlocks), outer);
      case "PropertyDeclaration":
        return scopeOf(
          [
            ...variableNames(getterVarBlocks),
            ...variableNames(setterVarBlocks),
          ],
          outer,
        );
      default: {
        const pou = (node as { inlineScope?: { pou?: string } }).inlineScope
          ?.pou;
        return pou === undefined
          ? outer
          : (pouScopes.get(pou.toUpperCase()) ?? outer);
      }
    }
  };
  const found: CompileError[] = [];
  lowerCalls(ast, globals, scopeAt, options, found);
  return found;
}

/** The same for a test file: its SETUP's names count in every test, a test's own in that test. */
export function lowerTestAnyConversions(
  testFile: TestFile,
  options: AnyConversionOptions,
): CompileError[] {
  const found: CompileError[] = [];
  const setup = scopeOf(variableNames(testFile.setup?.varBlocks));
  const lower = (root: unknown, scope: Scope | undefined): void =>
    lowerCalls(root, scope, (_node, outer) => outer, options, found);
  lower(testFile.setup, setup);
  lower(testFile.teardown, setup);
  for (const test of testFile.testCases) {
    lower(test, scopeOf(variableNames(test.varBlocks), setup));
  }
  return found;
}
