// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * Lower direct addresses without a name to located variables.
 *
 *   VAR AT %IW6 : INT; END_VAR   x := %IW6;   %QW2 := 1;
 *     →  VAR __DIRECT_IW6 AT %IW6 : INT; END_VAR   x := __DIRECT_IW6;   ...
 *
 * An address in a body is the variable declared there (of the PROGRAM, or a
 * CONFIGURATION global, an element of a located array included). One declared
 * nowhere becomes a CONFIGURATION global of the size's bit-string type, which
 * each POU using it names by VAR_EXTERNAL, so all of them share one location;
 * without a CONFIGURATION, a variable of the one PROGRAM using it.
 *
 * Runs once on the merged unit, before the ACTIONs are methods.
 */

import type {
  ASTNode,
  CompilationUnit,
  FunctionBlockDeclaration,
  FunctionDeclaration,
  LiteralExpression,
  ProgramDeclaration,
  TypeReference,
  VarBlock,
  VarDeclaration,
  VariableExpression,
} from "../frontend/ast.js";
import type { CompileError, SourceSpan } from "../types.js";
import { walkAST } from "../ast-utils.js";
import {
  bankKey,
  firstSlot,
  invalidAddressMessage,
  isWildcardAddress,
  parseAddress,
  type ParsedAddress,
} from "./located-addresses.js";
import { arrayDimSize, resolveArrayShape } from "./type-utils.js";

const PREFIX = "__DIRECT_";

/** The type of a direct address no declaration gives another one. */
const SIZE_TYPES: Readonly<Record<ParsedAddress["size"], string>> = {
  X: "BOOL",
  B: "BYTE",
  W: "WORD",
  D: "DWORD",
  L: "LWORD",
};

type Pou = ProgramDeclaration | FunctionDeclaration | FunctionBlockDeclaration;

/** A located declaration and the slots of its bank it takes. */
interface Located {
  name: string;
  decl: VarDeclaration;
  block: VarBlock;
  bank: string;
  start: number;
  /** Slots taken; the first ARRAY index is that of the first slot. */
  slots: number;
  lowerBound?: number;
}

function generatedName(address: ParsedAddress): string {
  const { area, size, byteIndex, bitIndex } = address;
  return `${PREFIX}${area}${size}${byteIndex}${size === "X" ? `_${bitIndex}` : ""}`;
}

/** Each generated name in the messages as the address it stands for. */
export function displayDirectAddresses(diagnostics: CompileError[]): void {
  for (const d of diagnostics) {
    d.message = d.message.replace(
      /(?<![A-Za-z0-9_])__DIRECT_([IQM][XBWDL]\d+)(?:_(\d+))?(?![A-Za-z0-9_])/gi,
      (_whole: string, address: string, bit?: string) =>
        `%${address.toUpperCase()}${bit !== undefined ? `.${bit}` : ""}`,
    );
  }
}

function kindOf(pou: Pou): string {
  return pou.kind === "ProgramDeclaration"
    ? "PROGRAM"
    : pou.kind === "FunctionDeclaration"
      ? "FUNCTION"
      : "FUNCTION_BLOCK";
}

function typeReference(name: string, sourceSpan: SourceSpan): TypeReference {
  return {
    kind: "TypeReference",
    sourceSpan,
    name,
    isReference: false,
    referenceKind: "none",
  };
}

function varBlock(
  blockType: VarBlock["blockType"],
  declaration: VarDeclaration,
  isConstant = false,
): VarBlock {
  return {
    kind: "VarBlock",
    sourceSpan: declaration.sourceSpan,
    blockType,
    isConstant,
    isRetain: false,
    isNonRetain: false,
    declarations: [declaration],
  };
}

function integerLiteral(
  value: number,
  sourceSpan: SourceSpan,
): LiteralExpression {
  return {
    kind: "LiteralExpression",
    sourceSpan,
    literalType: "INT",
    value,
    rawValue: String(value),
  };
}

/** Names `blocks` declare, upper-cased, with the block of each. */
function declared(blocks: readonly VarBlock[]): Map<string, VarBlock> {
  const names = new Map<string, VarBlock>();
  for (const block of blocks) {
    for (const decl of block.declarations) {
      for (const name of decl.names) names.set(name.toUpperCase(), block);
    }
  }
  return names;
}

/**
 * Lower the direct addresses of `ast`; returns the errors. `onBodyUse` is
 * called once per POU and address used in it.
 */
export function lowerDirectAddresses(
  ast: CompilationUnit,
  onBodyUse: (address: string, span: SourceSpan) => void = () => {},
): CompileError[] {
  const errors: CompileError[] = [];
  const refuse = (message: string, span: SourceSpan): void => {
    errors.push({
      message,
      line: span.startLine,
      column: span.startCol,
      severity: "error",
      ...(span.file !== undefined ? { file: span.file } : {}),
    });
  };

  // Declarations without a name
  const nameDeclarations = (blocks: readonly VarBlock[]): void => {
    for (const block of blocks) {
      for (const decl of block.declarations) {
        const written = decl.names[0];
        if (written === undefined || !written.startsWith("%")) continue;
        const address = parseAddress(written);
        if (address !== null) {
          decl.names = [generatedName(address)];
          continue;
        }
        refuse(
          isWildcardAddress(written)
            ? `A variable at the partly specified address ${written} needs a name`
            : invalidAddressMessage(written),
          decl.sourceSpan,
        );
        decl.names = [`${PREFIX}${written.replace(/[^A-Za-z0-9]/g, "_")}`];
        delete decl.address;
      }
    }
  };
  const pous: Pou[] = [
    ...ast.programs,
    ...ast.functions,
    ...ast.functionBlocks,
  ];
  for (const pou of pous) {
    nameDeclarations(pou.varBlocks);
    if (pou.kind === "FunctionDeclaration") continue;
    for (const method of pou.methods) nameDeclarations(method.varBlocks);
    if (pou.kind === "ProgramDeclaration") continue;
    for (const property of pou.properties) {
      nameDeclarations(property.getterVarBlocks ?? []);
      nameDeclarations(property.setterVarBlocks ?? []);
    }
  }
  for (const config of ast.configurations) nameDeclarations(config.varBlocks);
  for (const block of ast.globalVarBlocks) {
    for (const decl of block.declarations) {
      const written = decl.names[0];
      if (written?.startsWith("%") !== true) continue;
      refuse(
        `The variable at ${written} has no name; only a PROGRAM or a CONFIGURATION declares one without a name`,
        decl.sourceSpan,
      );
    }
    nameDeclarations([block]);
  }
  for (const { name, definition } of ast.types) {
    if (definition.kind !== "StructDefinition") continue;
    for (const field of definition.fields) {
      const written = field.names[0];
      if (written?.startsWith("%") !== true) continue;
      refuse(
        `A field of '${name}' at ${written} has no name`,
        field.sourceSpan,
      );
      field.names = [`${PREFIX}${written.replace(/[^A-Za-z0-9]/g, "_")}`];
      delete field.address;
    }
  }

  // The addresses each POU uses
  const uses = new Map<Pou, VariableExpression[]>();
  for (const pou of pous) {
    const found: VariableExpression[] = [];
    const upper = pou.name.toUpperCase();
    const actions =
      pou.kind === "FunctionDeclaration"
        ? []
        : [
            ...pou.actions,
            ...ast.actions.filter((a) => a.owner?.toUpperCase() === upper),
          ];
    for (const root of [pou, ...actions.flatMap((a) => a.body)]) {
      walkAST(root, (node) => {
        if (
          node.kind === "VariableExpression" &&
          (node as VariableExpression).name.startsWith("%")
        ) {
          found.push(node as VariableExpression);
        }
      });
    }
    if (found.length > 0) uses.set(pou, found);
  }
  if (uses.size === 0) return errors;

  const locatedIn = (blocks: readonly VarBlock[]): Located[] =>
    blocks.flatMap((block) =>
      block.blockType !== "VAR" && block.blockType !== "VAR_GLOBAL"
        ? []
        : block.declarations.flatMap((decl) => {
            const address = parseAddress(decl.address ?? "");
            const name = decl.names[0];
            if (address === null || name === undefined) return [];
            const shape = resolveArrayShape(decl.type, ast);
            const dim = shape?.dims.length === 1 ? shape.dims[0] : undefined;
            return [
              {
                name,
                decl,
                block,
                bank: bankKey(address),
                start: firstSlot(address),
                slots: dim ? (arrayDimSize(dim) ?? 1) : 1,
                ...(dim ? { lowerBound: dim.start } : {}),
              },
            ];
          }),
    );
  const covering = (
    located: readonly Located[],
    address: ParsedAddress,
  ): Located | undefined => {
    const slot = firstSlot(address);
    return located.find(
      (l) =>
        l.bank === bankKey(address) &&
        l.start <= slot &&
        slot < l.start + l.slots,
    );
  };

  const globals = locatedIn(ast.configurations.flatMap((c) => c.varBlocks));
  const programs = ast.programs.map((program) => ({
    program,
    located: locatedIn(program.varBlocks),
  }));

  /** Make `node` the variable `target`, or its element at `address`. */
  const replace = (
    node: VariableExpression,
    target: Located,
    address: ParsedAddress,
  ): void => {
    node.name = target.name;
    if (target.lowerBound === undefined) return;
    const index = integerLiteral(
      target.lowerBound + firstSlot(address) - target.start,
      node.sourceSpan,
    );
    node.subscripts = [index, ...node.subscripts];
    node.accessChain = [
      { kind: "subscript", indices: [index] },
      ...(node.accessChain ?? []),
    ];
  };

  for (const [pou, nodes] of uses) {
    const where = `${kindOf(pou)} '${pou.name}'`;
    const own = programs.find(({ program }) => program === pou)?.located ?? [];
    const reported = new Set<string>();
    for (const node of nodes) {
      const written = node.name;
      const address = parseAddress(written);
      const first = !reported.has(written);
      reported.add(written);
      if (address === null) {
        node.name = `${PREFIX}${written.replace(/[^A-Za-z0-9]/g, "_")}`;
        pou.varBlocks.push(unplaced(node.name, node.sourceSpan));
        refuse(
          isWildcardAddress(written)
            ? `The partly specified address ${written} names no one location; only a declaration takes it`
            : invalidAddressMessage(written),
          node.sourceSpan,
        );
        continue;
      }
      if (first) onBodyUse(written, node.sourceSpan);

      let target = covering(own, address);
      let external = false;
      if (target === undefined) {
        target = covering(globals, address);
        external = target !== undefined;
      }
      if (target === undefined) {
        const other = programs.find(
          ({ located }) => covering(located, address) !== undefined,
        );
        const users = [...uses].filter(([, used]) =>
          used.some((u) => {
            const a = parseAddress(u.name);
            return a !== null && generatedName(a) === generatedName(address);
          }),
        );
        let problem: string | undefined;
        if (other !== undefined) {
          const variable = covering(other.located, address)!.name;
          const what = variable.startsWith(PREFIX) ? "" : ` as '${variable}'`;
          problem = `PROGRAM '${other.program.name}' declares it${what}; declare it in the VAR_GLOBAL of the CONFIGURATION instead`;
        } else if (
          ast.configurations.length === 0 &&
          (pou.kind !== "ProgramDeclaration" || users.length > 1)
        ) {
          problem =
            "without a CONFIGURATION, only the body of one PROGRAM can use an address";
        }
        const name = generatedName(address);
        const decl: VarDeclaration = {
          kind: "VarDeclaration",
          sourceSpan: node.sourceSpan,
          names: [name],
          type: typeReference(SIZE_TYPES[address.size], node.sourceSpan),
          address: written,
          addressKind: "direct",
          addressSpan: node.sourceSpan,
        };
        if (problem !== undefined) {
          if (first) {
            refuse(`${written} in ${where}: ${problem}`, node.sourceSpan);
          }
          // Named all the same, so that its uses are not reported again
          if (!declared(pou.varBlocks).has(name)) {
            delete decl.address;
            delete decl.addressKind;
            delete decl.addressSpan;
            pou.varBlocks.push(varBlock("VAR", decl));
          }
          node.name = name;
          continue;
        }
        const local = ast.configurations.length === 0;
        const block = varBlock(local ? "VAR" : "VAR_GLOBAL", decl);
        const [created] = locatedIn([block]);
        target = created!;
        if (local) {
          pou.varBlocks.push(block);
          own.push(target);
        } else {
          ast.configurations[0]!.varBlocks.push(block);
          globals.push(target);
          external = true;
        }
      }

      const key = target.name.toUpperCase();
      const hiding = hidesInPou(pou, node, key, external);
      if (hiding !== undefined) {
        if (first) {
          refuse(
            `${written} in ${where} is the variable '${target.name}', which a variable of ${hiding} hides; rename that variable`,
            node.sourceSpan,
          );
        }
      } else if (external && !declared(pou.varBlocks).has(key)) {
        pou.varBlocks.push(
          varBlock(
            "VAR_EXTERNAL",
            {
              kind: "VarDeclaration",
              sourceSpan: node.sourceSpan,
              names: [target.name],
              type: structuredClone(target.decl.type),
            },
            target.block.isConstant,
          ),
        );
      }
      replace(node, target, address);
    }
  }
  return errors;
}

/** A variable standing for a refused address, so that its uses are not reported again. */
function unplaced(name: string, sourceSpan: SourceSpan): VarBlock {
  return varBlock("VAR", {
    kind: "VarDeclaration",
    sourceSpan,
    names: [name],
    type: typeReference("WORD", sourceSpan),
  });
}

/** The POU or METHOD around `node` that declares another variable `key` than the located one. */
function hidesInPou(
  pou: Pou,
  node: VariableExpression,
  key: string,
  external: boolean,
): string | undefined {
  if (external) {
    const block = declared(pou.varBlocks).get(key);
    if (block !== undefined && block.blockType !== "VAR_EXTERNAL") {
      return `${kindOf(pou)} '${pou.name}'`;
    }
  }
  if (pou.kind === "FunctionDeclaration") return undefined;
  const holds = (roots: readonly ASTNode[]): boolean => {
    let inside = false;
    for (const root of roots) {
      walkAST(root, (n) => {
        if (n === node) inside = true;
        return !inside;
      });
    }
    return inside;
  };
  const hides = (blocks: readonly VarBlock[]): boolean => {
    const block = declared(blocks).get(key);
    return block !== undefined && block.blockType !== "VAR_EXTERNAL";
  };
  for (const method of pou.methods) {
    if (hides(method.varBlocks) && holds([method])) {
      return `METHOD '${pou.name}.${method.name}'`;
    }
  }
  if (pou.kind === "ProgramDeclaration") return undefined;
  for (const property of pou.properties) {
    if (
      (hides(property.getterVarBlocks ?? []) && holds(property.getter ?? [])) ||
      (hides(property.setterVarBlocks ?? []) && holds(property.setter ?? []))
    ) {
      return `PROPERTY '${pou.name}.${property.name}'`;
    }
  }
  return undefined;
}
