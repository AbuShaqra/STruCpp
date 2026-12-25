// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * A METHOD or ACTION named like a PROPERTY its block inherits (feature
 * method_under_property): the name stays the PROPERTY, and only an INTERFACE
 * can call the METHOD. It gets a name of its own while the program is checked,
 * so that its body is checked as any other. What is generated has it only
 * where an INTERFACE has a METHOD of the name.
 */

import type {
  CompilationUnit,
  ForStatement,
  FunctionCallExpression,
  FunctionBlockDeclaration,
  MethodDeclaration,
  VariableExpression,
} from "../frontend/ast.js";
import { walkAST } from "../ast-utils.js";
import { blockNamed, declarationNamed } from "../frontend/declaration-index.js";
import type { LibraryFBEntry } from "../library/library-manifest.js";
import type { CompileError } from "../types.js";

type LibraryBlockLookup = (
  upper: string,
  fromLibrary?: string,
  fromBlock?: string,
) => (LibraryFBEntry & { library: string }) | undefined;

/** A METHOD no call on its block reaches, as declared and as renamed. */
interface HiddenMethod {
  block: FunctionBlockDeclaration;
  method: MethodDeclaration;
  declared: string;
  warning: CompileError;
}

/** The nearest base of `fb` with a PROPERTY `upper` that is known in `fb`. */
function inheritedProperty(
  ast: CompilationUnit,
  fb: FunctionBlockDeclaration,
  upper: string,
  libraryBlock: LibraryBlockLookup,
): { name: string; block: string; isAbstract: boolean } | undefined {
  const seen = new Set<string>([fb.name.toUpperCase()]);
  let base = fb.extends;
  while (base !== undefined) {
    const own = blockNamed(ast, base.toUpperCase());
    if (own === undefined) break;
    if (seen.has(own.name.toUpperCase())) return undefined;
    seen.add(own.name.toUpperCase());
    const found = declarationNamed(own.properties, upper);
    if (found !== undefined && found.visibility !== "PRIVATE") {
      return {
        name: found.name,
        block: own.name,
        isAbstract: found.isAbstract === true,
      };
    }
    base = own.extends;
  }
  let library = base === undefined ? undefined : libraryBlock(base);
  for (let depth = 0; library !== undefined && depth < 64; depth++) {
    const found = library.properties?.find(
      (p) => p.name.toUpperCase() === upper,
    );
    if (found !== undefined && found.visibility !== "PRIVATE") {
      return {
        name: found.name,
        block: library.name,
        isAbstract: found.isAbstract === true,
      };
    }
    library =
      library.extends === undefined
        ? undefined
        : libraryBlock(library.extends, library.library, library.name);
  }
  return undefined;
}

/** Give `method` the name `name`, with its result where its body names it. */
function renameMethod(method: MethodDeclaration, name: string): void {
  const upper = method.name.toUpperCase();
  // A variable of the METHOD's name still clashes with it
  for (const block of method.varBlocks) {
    for (const declaration of block.declarations) {
      declaration.names = declaration.names.map((n) =>
        n.toUpperCase() === upper ? name : n,
      );
    }
  }
  // In an ACTION the name is the PROPERTY
  for (const statement of method.fromAction === true ? [] : method.body) {
    walkAST(statement, (node) => {
      if (node.kind === "VariableExpression") {
        const variable = node as VariableExpression;
        if (
          variable.name.toUpperCase() === upper &&
          variable.globalDot === undefined &&
          variable.typedLiteral !== true
        ) {
          variable.name = name;
        }
      } else if (node.kind === "ForStatement") {
        const loop = node as ForStatement;
        if (loop.controlVariable.toUpperCase() === upper) {
          loop.controlVariable = name;
        }
      } else if (node.kind === "FunctionCallExpression") {
        // `Reset.Go()`: a call through the result
        const call = node as FunctionCallExpression;
        if (call.functionName.toUpperCase().startsWith(`${upper}.`)) {
          call.functionName = name + call.functionName.slice(upper.length);
        }
      }
    });
  }
  method.name = name;
}

/** The METHODs a PROPERTY of a base hides, each renamed, with a warning. */
export class HiddenMethods {
  private readonly hidden: HiddenMethod[] = [];

  constructor(
    private readonly ast: CompilationUnit,
    libraryBlock: LibraryBlockLookup,
    warnings: CompileError[],
  ) {
    for (const block of ast.functionBlocks) {
      for (const method of block.methods) {
        const upper = method.name.toUpperCase();
        if (
          upper === "" ||
          method.fromAccessor === true ||
          method.isAbstract ||
          declarationNamed(block.properties, upper) !== undefined
        ) {
          continue;
        }
        const from = inheritedProperty(ast, block, upper, libraryBlock);
        if (from === undefined || (from.isAbstract && !block.isAbstract)) {
          continue;
        }
        const at = method.sourceSpan;
        const warning: CompileError = {
          message: `${method.fromAction === true ? "ACTION" : "METHOD"} '${method.name}' of FUNCTION_BLOCK '${block.name}' has the name of PROPERTY '${from.name}' it inherits from '${from.block}', which hides it, so it cannot be called; rename one of them`,
          line: at.startLine,
          column: at.startCol,
          severity: "warning",
          ...(at.file ? { file: at.file } : {}),
        };
        warnings.push(warning);
        this.hidden.push({ block, method, declared: method.name, warning });
        if (method.fromAction !== true) method.hiddenName = method.name;
        renameMethod(method, `${method.name}__HIDDEN_IN_${block.name}`);
      }
    }
  }

  /** Leave the METHODs no INTERFACE names out of what is generated, and name all as declared in `problems`. */
  finish(...problems: CompileError[][]): void {
    if (this.hidden.length === 0) return;
    const required = new Set(
      this.ast.interfaces.flatMap((i) =>
        i.methods.map((m) => m.name.toUpperCase()),
      ),
    );
    for (const { block, method, warning } of this.hidden) {
      if (required.has(method.hiddenName?.toUpperCase() ?? "")) {
        warning.message = warning.message.replace(
          "so it cannot be called",
          "so only a call through an INTERFACE reaches it",
        );
        continue;
      }
      block.methods = block.methods.filter((m) => m !== method);
      // The TYPEs written inline in its declarations
      const upper = method.name.toUpperCase();
      this.ast.types = this.ast.types.filter(
        (t) => !t.name.toUpperCase().includes(upper),
      );
    }
    // The longest first: one block's name can begin another's
    const byLength = [...this.hidden].sort(
      (a, b) => b.method.name.length - a.method.name.length,
    );
    for (const problem of problems.flat()) {
      for (const { method, declared } of byLength) {
        const internal = new RegExp(method.name, "gi");
        problem.message = problem.message.replace(internal, () => declared);
        if (problem.suggestion !== undefined) {
          problem.suggestion = problem.suggestion.replace(
            internal,
            () => declared,
          );
        }
      }
    }
  }
}
