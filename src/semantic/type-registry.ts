// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2025 Autonomy®
/**
 * STruC++ Type Registry
 *
 * This module provides a registry for user-defined types (TYPE...END_TYPE blocks).
 * It handles type storage, lookup, dependency resolution, and validation.
 */

import type {
  TypeDeclaration,
  TypeDefinition,
  StructDefinition,
  EnumDefinition,
  ArrayDefinition,
  SubrangeDefinition,
  TypeReference,
  VarDeclaration,
} from "../frontend/ast.js";

/** What a type's C++ needs of other types (upper-case names). */
interface DeclarationNeeds {
  /** Those emitted before it: held by value, or a `using` it names. */
  before: Set<string>;
  /** The STRUCTs and UNIONs it names, for which a declaration is enough. */
  declared: Set<string>;
}

/**
 * Result of type registry validation
 */
export interface ValidationResult {
  isValid: boolean;
  errors: ValidationError[];
  warnings: ValidationWarning[];
}

/**
 * Validation error
 */
export interface ValidationError {
  typeName: string;
  message: string;
}

/**
 * Validation warning
 */
export interface ValidationWarning {
  typeName: string;
  message: string;
}

import { isBaseTypeName } from "./iec-types-data.js";
import {
  typeNamesHeldByTypeDefinition,
  typeNamesHeldByValue,
} from "./type-utils.js";
import { walkAST } from "../ast-utils.js";
import type {
  ASTNode,
  LiteralExpression,
  VariableExpression,
} from "../frontend/ast.js";

/**
 * Check if a type name is an elementary type
 *
 * Delegates to the canonical IEC type registry
 * (`./iec-types-data.ts`), which is also the source emitted as
 * `libs/iec-types.json`. Single source of truth — adding a new
 * elementary type happens in one place.
 */
export function isElementaryType(name: string): boolean {
  return isBaseTypeName(name);
}

/**
 * Type Registry for managing user-defined types
 */
export class TypeRegistry {
  private types: Map<string, TypeDeclaration> = new Map();

  /**
   * Register a user-defined type
   */
  registerType(type: TypeDeclaration): void {
    this.types.set(type.name, type);
  }

  /**
   * Register multiple types at once
   */
  registerTypes(types: TypeDeclaration[]): void {
    for (const type of types) {
      this.registerType(type);
    }
  }

  /**
   * Look up a type by name
   */
  lookupType(name: string): TypeDeclaration | undefined {
    return this.types.get(name);
  }

  /**
   * Check if a type exists
   */
  hasType(name: string): boolean {
    return this.types.has(name);
  }

  /**
   * Get all registered types
   */
  getAllTypes(): TypeDeclaration[] {
    return Array.from(this.types.values());
  }

  /**
   * Get the number of registered types
   */
  get size(): number {
    return this.types.size;
  }

  /**
   * Clear all registered types
   */
  clear(): void {
    this.types.clear();
  }

  /**
   * Get types in dependency order (topological sort)
   * Types that depend on other types come after their dependencies.
   * This is essential for C++ code generation where types must be declared
   * before they are used.
   */
  getTypesInDependencyOrder(): TypeDeclaration[] {
    const visited = new Set<string>();
    const result: TypeDeclaration[] = [];
    const visiting = new Set<string>();

    const visit = (typeName: string): void => {
      if (visited.has(typeName)) return;
      if (visiting.has(typeName)) {
        return;
      }

      const type = this.types.get(typeName);
      if (!type) return;

      visiting.add(typeName);

      const dependencies = this.getTypeDependencies(type);
      // A STRUCT field `ARRAY[..] OF T` holds T itself: T comes first
      if (type.definition.kind === "StructDefinition") {
        for (const field of type.definition.fields) {
          const element = field.type.elementTypeName;
          if (element !== undefined && field.type.referenceKind === "none") {
            dependencies.push(element);
          }
        }
      }
      for (const dep of dependencies) {
        if (this.types.has(dep)) {
          visit(dep);
        }
      }

      visiting.delete(typeName);
      visited.add(typeName);
      result.push(type);
    };

    for (const typeName of this.types.keys()) {
      visit(typeName);
    }

    return result;
  }

  /**
   * The types in an order C++ accepts, and the STRUCTs and UNIONs to declare
   * ahead of them. Dependency order when that is one already; else, for types
   * pointing at each other, only what a type needs complete (or a `using`
   * needs declared) comes before it. `announced`: upper-case names the caller
   * declares itself.
   */
  getTypesInDeclarationOrder(announced: ReadonlySet<string> = new Set()): {
    ordered: TypeDeclaration[];
    forward: string[];
  } {
    const byName = new Map(
      [...this.types.values()].map((t) => [t.name.toUpperCase(), t]),
    );
    const isStruct = (name: string): boolean =>
      byName.get(name)?.definition.kind === "StructDefinition";
    const needs = new Map<string, DeclarationNeeds>();
    for (const [name, type] of byName) {
      needs.set(name, this.declarationNeeds(type, byName));
    }

    let ordered = this.getTypesInDependencyOrder();
    const position = (): Map<string, number> =>
      new Map(ordered.map((t, i) => [t.name.toUpperCase(), i]));
    let at = position();
    const inOrder = ordered.every((t) => {
      const own = at.get(t.name.toUpperCase())!;
      return [...needs.get(t.name.toUpperCase())!.before].every(
        (n) => (at.get(n) ?? -1) < own,
      );
    });
    if (!inOrder) {
      const done = new Set<string>();
      const result: TypeDeclaration[] = [];
      const visit = (name: string): void => {
        const type = byName.get(name);
        if (type === undefined || done.has(name)) return;
        done.add(name);
        needs.get(name)!.before.forEach(visit);
        result.push(type);
      };
      ordered.forEach((t) => visit(t.name.toUpperCase()));
      ordered = result;
      at = position();
    }

    const forward = new Set<string>();
    for (const t of ordered) {
      const own = at.get(t.name.toUpperCase())!;
      for (const name of needs.get(t.name.toUpperCase())!.declared) {
        // A STRUCT names itself inside its own definition
        if (isStruct(name) && !announced.has(name) && at.get(name)! > own) {
          forward.add(byName.get(name)!.name);
        }
      }
    }
    return { ordered, forward: [...forward] };
  }

  /** What `type`'s C++ needs of the other types of `byName` (upper-case names). */
  private declarationNeeds(
    type: TypeDeclaration,
    byName: ReadonlyMap<string, TypeDeclaration>,
  ): DeclarationNeeds {
    const before = new Set<string>();
    const declared = new Set<string>();
    const name = (n: string): void => {
      const upper = n.toUpperCase();
      const kind = byName.get(upper)?.definition.kind;
      if (kind === undefined) return;
      if (kind === "StructDefinition") declared.add(upper);
      else before.add(upper);
    };
    // Complete: the STRUCT itself, through aliases and arrays of it
    const completed = new Set<string>();
    const complete = (n: string): void => {
      const upper = n.toUpperCase();
      const def = byName.get(upper)?.definition;
      if (def === undefined || completed.has(upper)) return;
      completed.add(upper);
      before.add(upper);
      if (def.kind !== "StructDefinition") {
        typeNamesHeldByTypeDefinition(def).forEach(complete);
      }
    };
    const named = (t: TypeReference): string[] =>
      t.elementTypeName !== undefined ? [t.elementTypeName] : [t.name];
    const def = type.definition;
    switch (def.kind) {
      case "StructDefinition":
        for (const field of def.fields) {
          named(field.type).forEach(name);
          typeNamesHeldByValue(field.type).forEach(complete);
          if (field.initialValue !== undefined) {
            sizeofTypeOperands(field.initialValue).forEach(complete);
            this.enumerationsNamedBy(field.initialValue).forEach(complete);
          }
        }
        break;
      case "ArrayDefinition":
        named(def.elementType).forEach(name);
        break;
      case "TypeReference":
        named(def).forEach(name);
        break;
      case "EnumDefinition":
        if (def.baseType !== undefined) name(def.baseType.name);
        break;
      case "SubrangeDefinition":
        name(def.baseType.name);
        break;
    }
    if (type.defaultValue !== undefined) {
      this.enumerationsNamedBy(type.defaultValue).forEach(complete);
    }
    const own = type.name.toUpperCase();
    before.delete(own);
    declared.delete(own);
    return { before, declared };
  }

  /**
   * Get the direct dependencies of a type (other user-defined types it references)
   */
  getTypeDependencies(type: TypeDeclaration): string[] {
    const deps: string[] = [];
    this.collectDependencies(type.definition, deps);
    if (type.defaultValue !== undefined) {
      for (const name of this.enumerationsNamedBy(type.defaultValue)) {
        if (name !== type.name && !deps.includes(name)) deps.push(name);
      }
    }
    return deps.filter((dep) => !isElementaryType(dep));
  }

  /**
   * Recursively collect type dependencies from a type definition
   */
  private collectDependencies(def: TypeDefinition, deps: string[]): void {
    switch (def.kind) {
      case "StructDefinition":
        this.collectStructDependencies(def, deps);
        break;
      case "EnumDefinition":
        this.collectEnumDependencies(def, deps);
        break;
      case "ArrayDefinition":
        this.collectArrayDependencies(def, deps);
        break;
      case "SubrangeDefinition":
        this.collectSubrangeDependencies(def, deps);
        break;
      case "TypeReference":
        this.collectTypeRefDependencies(def, deps);
        break;
    }
  }

  private collectStructDependencies(
    def: StructDefinition,
    deps: string[],
  ): void {
    for (const field of def.fields) {
      this.collectVarDeclDependencies(field, deps);
    }
  }

  private collectVarDeclDependencies(
    decl: VarDeclaration,
    deps: string[],
  ): void {
    if (!deps.includes(decl.type.name)) {
      deps.push(decl.type.name);
    }
    if (decl.initialValue !== undefined) {
      for (const name of sizeofTypeOperands(decl.initialValue)) {
        // A default that measures a type needs that type complete first
        const declared = [...this.types.keys()].find(
          (k) => k.toUpperCase() === name.toUpperCase(),
        );
        if (declared !== undefined && !deps.includes(declared)) {
          deps.push(declared);
        }
      }
      for (const name of this.enumerationsNamedBy(decl.initialValue)) {
        if (!deps.includes(name)) deps.push(name);
      }
    }
  }

  /**
   * The registered enumerations a default value names: `E.V`, `E#V`, or a
   * bare `V` (every enumeration that has it).
   */
  private enumerationsNamedBy(expr: ASTNode): string[] {
    const heads = new Set<string>();
    const bare = new Set<string>();
    walkAST(expr, (node) => {
      if (node.kind === "VariableExpression") {
        const v = node as VariableExpression;
        (v.fieldAccess.length > 0 ? heads : bare).add(v.name.toUpperCase());
      } else if (node.kind === "LiteralExpression") {
        const prefix = (node as LiteralExpression).typePrefix;
        if (prefix !== undefined) heads.add(prefix.toUpperCase());
      }
    });
    if (heads.size === 0 && bare.size === 0) return [];
    return [...this.types]
      .filter(
        ([name, { definition }]) =>
          definition.kind === "EnumDefinition" &&
          (heads.has(name.toUpperCase()) ||
            definition.members.some((m) => bare.has(m.name.toUpperCase()))),
      )
      .map(([name]) => name);
  }

  private collectEnumDependencies(def: EnumDefinition, deps: string[]): void {
    if (def.baseType && !deps.includes(def.baseType.name)) {
      deps.push(def.baseType.name);
    }
  }

  private collectArrayDependencies(def: ArrayDefinition, deps: string[]): void {
    if (!deps.includes(def.elementType.name)) {
      deps.push(def.elementType.name);
    }
  }

  private collectSubrangeDependencies(
    def: SubrangeDefinition,
    deps: string[],
  ): void {
    if (!deps.includes(def.baseType.name)) {
      deps.push(def.baseType.name);
    }
  }

  private collectTypeRefDependencies(def: TypeReference, deps: string[]): void {
    if (!deps.includes(def.name)) {
      deps.push(def.name);
    }
  }

  /**
   * Validate all registered types
   * Checks for:
   * - Undefined type references
   * - Circular dependencies
   * - Invalid type definitions
   */
  validate(): ValidationResult {
    const errors: ValidationError[] = [];
    const warnings: ValidationWarning[] = [];

    for (const type of this.types.values()) {
      this.validateType(type, errors, warnings);
    }

    const cycleErrors = this.detectCycles();
    errors.push(...cycleErrors);

    return {
      isValid: errors.length === 0,
      errors,
      warnings,
    };
  }

  /**
   * Validate a single type declaration
   */
  private validateType(
    type: TypeDeclaration,
    errors: ValidationError[],
    warnings: ValidationWarning[],
  ): void {
    const deps = this.getTypeDependencies(type);

    for (const dep of deps) {
      if (!isElementaryType(dep) && !this.types.has(dep)) {
        errors.push({
          typeName: type.name,
          message: `References undefined type '${dep}'`,
        });
      }
    }

    this.validateTypeDefinition(type.name, type.definition, errors, warnings);
  }

  /**
   * Validate a type definition
   */
  private validateTypeDefinition(
    typeName: string,
    def: TypeDefinition,
    errors: ValidationError[],
    _warnings: ValidationWarning[],
  ): void {
    switch (def.kind) {
      case "StructDefinition":
        if (def.fields.length === 0) {
          errors.push({
            typeName,
            message: "Structure has no fields",
          });
        }
        break;
      case "EnumDefinition":
        if (def.members.length === 0) {
          errors.push({
            typeName,
            message: "Enumeration has no members",
          });
        }
        break;
      case "ArrayDefinition":
        if (def.dimensions.length === 0) {
          errors.push({
            typeName,
            message: "Array has no dimensions",
          });
        }
        break;
    }
  }

  /**
   * Detect circular dependencies in type definitions
   */
  private detectCycles(): ValidationError[] {
    const errors: ValidationError[] = [];
    const visited = new Set<string>();
    const visiting = new Set<string>();

    const visit = (typeName: string, path: string[]): boolean => {
      if (visited.has(typeName)) return false;
      if (visiting.has(typeName)) {
        const cycleStart = path.indexOf(typeName);
        const cycle = path.slice(cycleStart).concat(typeName);
        errors.push({
          typeName: path[0] ?? typeName,
          message: `Circular dependency detected: ${cycle.join(" -> ")}`,
        });
        return true;
      }

      const type = this.types.get(typeName);
      if (!type) return false;

      visiting.add(typeName);
      path.push(typeName);

      const deps = this.getTypeDependencies(type);
      for (const dep of deps) {
        if (this.types.has(dep)) {
          if (visit(dep, path)) {
            visiting.delete(typeName);
            path.pop();
            return true;
          }
        }
      }

      visiting.delete(typeName);
      visited.add(typeName);
      path.pop();
      return false;
    };

    for (const typeName of this.types.keys()) {
      if (!visited.has(typeName)) {
        visit(typeName, []);
      }
    }

    return errors;
  }
}

/**
 * The types an expression measures with `SIZEOF(T)` / `XSIZEOF(T)`: operands
 * the analyzer marked as naming a type.
 */
export function sizeofTypeOperands(expr: ASTNode): string[] {
  const names: string[] = [];
  walkAST(expr, (node) => {
    if (
      node.kind === "VariableExpression" &&
      (node as VariableExpression).namesType === true
    ) {
      names.push((node as VariableExpression).name);
    }
  });
  return names;
}
