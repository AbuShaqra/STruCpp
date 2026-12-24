// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2025 Autonomy®
/**
 * STruC++ REPL Main Generator
 *
 * Generates a main.cpp file that bootstraps the interactive PLC test REPL.
 * Takes the AST and ProjectModel to produce variable descriptors and program
 * instantiation code.
 */

import type {
  CompilationUnit,
  TypeReference,
  VarBlock,
} from "../frontend/ast.js";
import type { ProjectModel } from "../project-model.js";
import type { SymbolTables } from "../semantic/symbol-table.js";
import {
  subrangeBounds,
  type SubrangeBounds,
  type TypeLookup,
} from "../semantic/subrange-values.js";
import {
  canonicalElementaryName,
  implicitEnumBaseName,
} from "../semantic/type-utils.js";
import type { LineMapEntry } from "../types.js";
import { getProjectNamespace, instanceMemberName } from "../project-model.js";
import { programsReachedByName } from "../semantic/program-access.js";
import {
  mangledMemberName,
  collisionsIn,
  typeShadowingMemberNames,
  userDefinedTypeNames,
} from "./member-mangling.js";
import { declarationNamed } from "../frontend/declaration-index.js";

/**
 * Escape ST source for embedding in a C++ raw string literal with delimiter STRUCPP_SRC.
 * If the source contains the closing sequence `)STRUCPP_SRC"`, replace it with a safe variant.
 */
function escapeRawStringLiteral(
  source: string,
  delimiter: string = "STRUCPP_SRC",
): string {
  // The closing delimiter is )DELIMITER" — if this appears in the source, mangle it
  let result = source;
  const closingSeq = `)${delimiter}"`;
  if (result.includes(closingSeq)) {
    result = result.replace(
      new RegExp(`\\)${delimiter}"`, "g"),
      `)${delimiter}_`,
    );
  }
  return result;
}

/**
 * Map of IEC type names to VarTypeTag enum values.
 */
const TYPE_TAG_MAP: Record<string, string> = {
  BOOL: "BOOL",
  SINT: "SINT",
  INT: "INT",
  DINT: "DINT",
  LINT: "LINT",
  USINT: "USINT",
  UINT: "UINT",
  UDINT: "UDINT",
  ULINT: "ULINT",
  REAL: "REAL",
  LREAL: "LREAL",
  BYTE: "BYTE",
  WORD: "WORD",
  DWORD: "DWORD",
  LWORD: "LWORD",
  TIME: "TIME",
  LTIME: "LTIME",
  STRING: "STRING",
};

/** The tags of the types an enumeration's values are read as. */
const INTEGER_TAGS: ReadonlySet<string> = new Set([
  "SINT",
  "INT",
  "DINT",
  "LINT",
  "USINT",
  "UINT",
  "UDINT",
  "ULINT",
  "BYTE",
  "WORD",
  "DWORD",
  "LWORD",
]);

/** A PROGRAM variable the REPL shows. */
interface ReplVar {
  name: string;
  typeName: string;
  /** VarTypeTag enumerator */
  tag: string;
  /** A const member: shown, never written */
  isConstant: boolean;
  /** The enumerators of an enumeration, as spelled in its declaration */
  members?: string[];
  /** The bounds of a subrange */
  range?: SubrangeBounds;
}

/** What the REPL reads and writes a variable as. */
type ReplType = Pick<ReplVar, "tag" | "members" | "range">;

/**
 * The elementary type a type is stored as, through aliases, subranges and
 * enumerations; OTHER for a pointer, a reference and any type without one.
 */
function replTypeOf(type: TypeReference, lookup: TypeLookup): ReplType {
  const other: ReplType = { tag: "OTHER" };
  let current = type;
  let members: string[] | undefined;
  for (let depth = 0; depth < 32; depth++) {
    if (
      current.referenceKind !== "none" ||
      current.arrayDimensions !== undefined
    ) {
      return other;
    }
    const upper = current.name.toUpperCase();
    const def = lookup(upper)?.definition;
    if (def === undefined || members !== undefined) {
      const tag = TYPE_TAG_MAP[canonicalElementaryName(upper)];
      if (tag === undefined) return other;
      if (members !== undefined) {
        return INTEGER_TAGS.has(tag) ? { tag, members } : other;
      }
      const range = subrangeBounds(type.name, lookup);
      return range !== undefined ? { tag, range } : { tag };
    }
    if (def.kind === "EnumDefinition") {
      members = def.members.map((m) => m.name);
      current = def.baseType ?? {
        ...current,
        name: implicitEnumBaseName(def.members),
      };
    } else if (def.kind === "SubrangeDefinition") {
      current = def.baseType;
    } else if (def.kind === "TypeReference") {
      current = def;
    } else {
      return other;
    }
  }
  return other;
}

/** The TYPEs of the sources, then those the symbol tables hold of the libraries. */
function typeLookup(ast: CompilationUnit, tables?: SymbolTables): TypeLookup {
  return (upper) =>
    declarationNamed(ast.types, upper) ??
    tables?.lookupType(upper)?.declaration;
}

/**
 * Collect variable names and types from var blocks (only VAR, VAR_INPUT, VAR_OUTPUT).
 */
function collectVarsFromBlocks(
  varBlocks: VarBlock[],
  lookup: TypeLookup,
): ReplVar[] {
  const vars: ReplVar[] = [];
  for (const block of varBlocks) {
    // Include VAR, VAR_INPUT, VAR_OUTPUT — skip VAR_EXTERNAL, VAR_TEMP, VAR_IN_OUT
    if (
      block.blockType === "VAR" ||
      block.blockType === "VAR_INPUT" ||
      block.blockType === "VAR_OUTPUT"
    ) {
      for (const decl of block.declarations) {
        for (const name of decl.names) {
          vars.push({
            name,
            typeName: decl.type.name,
            ...replTypeOf(decl.type, lookup),
            // The host writes a located constant, so its member is not const
            isConstant: block.isConstant && decl.address === undefined,
          });
        }
      }
    }
  }
  return vars;
}

/**
 * Options for REPL main generation.
 */
export interface ReplMainGenOptions {
  /** Header filename to include (default: "generated.hpp") */
  headerFileName: string;
  /** Original ST source to embed in the binary for the `code` command */
  stSource?: string;
  /** Generated C++ implementation code to embed for side-by-side display */
  cppCode?: string;
  /** Generated C++ header code to embed for side-by-side display */
  headerCode?: string;
  /** Line mapping from ST to C++ implementation for side-by-side alignment */
  lineMap?: Map<number, LineMapEntry>;
  /** Line mapping from ST to C++ header for side-by-side alignment */
  headerLineMap?: Map<number, LineMapEntry>;
  /** The compile's symbol tables, for variables of a library's types */
  symbolTables?: SymbolTables;
}

/**
 * Generate main.cpp source code for the interactive REPL.
 */
export function generateReplMain(
  ast: CompilationUnit,
  projectModel: ProjectModel,
  options: ReplMainGenOptions = { headerFileName: "generated.hpp" },
): string {
  const lines: string[] = [];
  const ns = getProjectNamespace(projectModel);

  // The program's header last: it undefines the C macros its names take (SIGINT)
  lines.push('#include "iec_repl.hpp"');
  lines.push('#include "iec_cyclic.hpp"');
  lines.push(`#include "${options.headerFileName}"`);
  lines.push("");
  lines.push(`using namespace ${ns};`);
  lines.push("using strucpp::VarTypeTag;");
  lines.push("using strucpp::VarDescriptor;");
  lines.push("using strucpp::ProgramDescriptor;");
  lines.push("using strucpp::STLineMap;");
  lines.push("");

  // Embed ST source as raw string literal
  if (options.stSource) {
    const safeSource = escapeRawStringLiteral(options.stSource);
    lines.push(
      `static const char* g_st_source = R"STRUCPP_SRC(${safeSource})STRUCPP_SRC";`,
    );
  } else {
    lines.push("static const char* g_st_source = nullptr;");
  }
  lines.push("");

  // Embed C++ source as raw string literal (header + implementation combined)
  if (options.headerCode || options.cppCode) {
    const headerPart = options.headerCode ?? "";
    const cppPart = options.cppCode ?? "";
    const combined = headerPart + (headerPart && cppPart ? "\n" : "") + cppPart;
    const safeCpp = escapeRawStringLiteral(combined, "STRUCPP_CPP");
    lines.push(
      `static const char* g_cpp_source = R"STRUCPP_CPP(${safeCpp})STRUCPP_CPP";`,
    );
  } else {
    lines.push("static const char* g_cpp_source = nullptr;");
  }
  lines.push("");

  // Build merged line map (header lines + offset implementation lines)
  const headerLineCount = options.headerCode
    ? options.headerCode.split("\n").length
    : 0;
  const offset = headerLineCount > 0 && options.cppCode ? headerLineCount : 0;

  const mergedEntries: Array<
    [number, { cppStartLine: number; cppEndLine: number }]
  > = [];

  // Add header line map entries (no offset needed)
  if (options.headerLineMap) {
    for (const [stLine, entry] of options.headerLineMap) {
      mergedEntries.push([
        stLine,
        { cppStartLine: entry.cppStartLine, cppEndLine: entry.cppEndLine },
      ]);
    }
  }

  // Add implementation line map entries (with offset): a line in both maps has
  // two ranges, as the lines between them belong to others
  if (options.lineMap) {
    for (const [stLine, entry] of options.lineMap) {
      mergedEntries.push([
        stLine,
        {
          cppStartLine: entry.cppStartLine + offset,
          cppEndLine: entry.cppEndLine + offset,
        },
      ]);
    }
  }

  mergedEntries.sort((a, b) => a[0] - b[0]);

  // Embed merged line map as C struct array
  if (mergedEntries.length > 0) {
    lines.push("static STLineMap g_line_map[] = {");
    for (const [stLine, entry] of mergedEntries) {
      lines.push(
        `    {${stLine}, ${entry.cppStartLine}, ${entry.cppEndLine}},`,
      );
    }
    lines.push("};");
    lines.push(`static size_t g_line_map_count = ${mergedEntries.length};`);
  } else {
    lines.push("static STLineMap* g_line_map = nullptr;");
    lines.push("static size_t g_line_map_count = 0;");
  }
  lines.push("");

  const hasConfigurations = projectModel.configurations.length > 0;

  const lookup = typeLookup(ast, options.symbolTables);
  if (hasConfigurations) {
    generateWithConfiguration(lines, ast, projectModel, lookup);
  } else {
    generateStandalone(lines, ast, projectModel, lookup);
  }

  return lines.join("\n");
}

/**
 * Unified program info for REPL code generation.
 */
interface ProgramInfo {
  /** Display name for ProgramDescriptor */
  displayName: string;
  /** C++ expression for instance pointer (e.g. "prog_Main" or "config_Cfg.inst1") */
  instanceExpr: string;
  /** Name for the VarDescriptor array */
  varsDescName: string;
  /** Variables to expose in the REPL */
  vars: ReplVar[];
  /** The PROGRAM type, whose renamed variables the member names follow */
  programType?: string;
  /** Task interval in nanoseconds (0 = REPL applies 20ms default) */
  intervalNs: number;
  /** Its task is never started. */
  notStarted?: true;
  /** The task that runs the program, named in a run-time fault */
  task?: string;
}

/**
 * Emit VarDescriptor arrays for each program.
 */
function emitVarDescriptors(
  lines: string[],
  programs: ProgramInfo[],
  ast: CompilationUnit,
): void {
  // Program variables only, and a PROGRAM implements no interfaces, so the
  // name-matches-its-own-type collision is the only one that can apply.
  const userTypes = userDefinedTypeNames(ast);
  const ctx = {
    isUserDefinedType: (typeName: string): boolean =>
      userTypes.has(typeName.toUpperCase()),
    shadowingNames: typeShadowingMemberNames(ast),
  };
  for (const prog of programs) {
    if (prog.vars.length > 0) {
      const descriptors: string[] = [];
      prog.vars.forEach((v, index) => {
        // The address must name the member as codegen declared it — a variable
        // named after its own type is emitted with a trailing underscore (see
        // member-mangling.ts). The descriptor's display name stays the ST name,
        // which is what the user types at the REPL prompt.
        const member = mangledMemberName(v.name, v.typeName, {
          ...ctx,
          collisions: collisionsIn(ast, prog.programType),
        });
        const object = `${prog.instanceExpr}.${member}`;
        const fields = [
          `"${v.name}"`,
          `VarTypeTag::${v.tag}`,
          v.isConstant
            ? `const_cast<void*>(static_cast<const void*>(&${object}))`
            : `&${object}`,
        ];
        const isString = v.tag === "STRING";
        const { members, range } = v;
        if (v.isConstant || isString || members || range) {
          fields.push(String(v.isConstant));
        }
        if (isString) fields.push(`strucpp::declared_length(${object})`);
        if (members) {
          const table = `${prog.varsDescName}_members_${index}`;
          lines.push(`static const strucpp::EnumMember ${table}[] = {`);
          for (const name of members) {
            lines.push(
              `    {"${name}", static_cast<uint64_t>(strucpp::enum_type_of<decltype(${object})>::${name})},`,
            );
          }
          lines.push("};");
          fields.push("0", table, String(members.length));
        } else if (range) {
          const bits = (value: bigint): string =>
            `${BigInt.asUintN(64, value)}ULL`;
          fields.push("0", "nullptr", "0", "true");
          fields.push(bits(range.lo), bits(range.hi));
        }
        descriptors.push(`    {${fields.join(", ")}},`);
      });
      lines.push(`static VarDescriptor ${prog.varsDescName}[] = {`);
      lines.push(...descriptors);
      lines.push("};");
    } else {
      lines.push(`static VarDescriptor* ${prog.varsDescName} = nullptr;`);
    }
    lines.push("");
  }
}

/**
 * Emit ProgramDescriptor array and main() function.
 */
function emitProgramDescriptorsAndMain(
  lines: string[],
  programs: ProgramInfo[],
): void {
  lines.push(`static ProgramDescriptor programs[] = {`);
  for (const prog of programs) {
    lines.push(
      `    {"${prog.displayName}", &${prog.instanceExpr}, ${prog.varsDescName}, ${prog.vars.length}, ${prog.intervalNs}LL${prog.task !== undefined ? `, "${prog.task}"${prog.notStarted === true ? ", true" : ""}` : ""}},`,
    );
  }
  lines.push("};");
  lines.push("");

  lines.push("int main(int argc, char* argv[]) {");
  lines.push("    bool cyclic = false;");
  lines.push("    bool print_vars = false;");
  lines.push("    for (int i = 1; i < argc; ++i) {");
  lines.push('        if (std::string(argv[i]) == "--cyclic") cyclic = true;');
  lines.push(
    '        if (std::string(argv[i]) == "--print-vars") print_vars = true;',
  );
  lines.push("    }");
  lines.push("");
  // The exit status is 1 when a task faulted
  lines.push("    if (cyclic) {");
  lines.push(
    `        return strucpp::cyclic_run(programs, ${programs.length}, print_vars);`,
  );
  lines.push("    }");
  lines.push(
    `    return strucpp::repl_run(programs, ${programs.length}, g_st_source, g_cpp_source, g_line_map, g_line_map_count);`,
  );
  lines.push("}");
  lines.push("");
}

/**
 * Generate main.cpp for standalone programs (no CONFIGURATION).
 */
function generateStandalone(
  lines: string[],
  ast: CompilationUnit,
  _projectModel: ProjectModel,
  lookup: TypeLookup,
): void {
  const programs: ProgramInfo[] = ast.programs.map((prog) => {
    const instanceVar = `prog_${prog.name}`;
    return {
      displayName: prog.name,
      programType: prog.name,
      instanceExpr: instanceVar,
      varsDescName: `${instanceVar}_vars`,
      vars: collectVarsFromBlocks(prog.varBlocks, lookup),
      intervalNs: 0,
    };
  });

  // Emit static program instances; a reached program's is its shared one
  const reached = programsReachedByName(ast);
  for (const prog of ast.programs) {
    lines.push(
      reached.has(prog.name.toUpperCase())
        ? `static Program_${prog.name}& prog_${prog.name} = __program_${prog.name};`
        : `static Program_${prog.name} prog_${prog.name};`,
    );
  }
  lines.push("");

  emitVarDescriptors(lines, programs, ast);
  emitProgramDescriptorsAndMain(lines, programs);
}

/**
 * Generate main.cpp with CONFIGURATION (creates configuration instance,
 * extracts program instances from resources/tasks).
 */
function generateWithConfiguration(
  lines: string[],
  ast: CompilationUnit,
  projectModel: ProjectModel,
  lookup: TypeLookup,
): void {
  const config = projectModel.configurations[0];
  if (!config) return;

  const configInstanceVar = `config_${config.name}`;

  // Emit configuration instance
  lines.push(`static Configuration_${config.name} ${configInstanceVar};`);
  lines.push("");

  // Collect all program instances from resources/tasks
  const programs: ProgramInfo[] = [];
  for (const resource of config.resources) {
    // Of the tasks due together the one with the lowest PRIORITY number runs first
    const byPriority = [...resource.tasks].sort(
      (a, b) => (a.priority ?? 0) - (b.priority ?? 0),
    );
    for (const task of byPriority) {
      const intervalNs = task.interval?.nanoseconds ?? 0;
      for (const inst of task.programInstances) {
        const astProg = declarationNamed(
          ast.programs,
          inst.programType.toUpperCase(),
        );
        programs.push({
          displayName: instanceMemberName(inst),
          programType: inst.programType,
          instanceExpr: `${configInstanceVar}.${instanceMemberName(inst)}`,
          varsDescName: `vars_${instanceMemberName(inst)}`,
          vars: astProg ? collectVarsFromBlocks(astProg.varBlocks, lookup) : [],
          intervalNs,
          ...(task.notStarted === true ? { notStarted: true as const } : {}),
          task: task.name,
        });
      }
    }
  }

  emitVarDescriptors(lines, programs, ast);
  emitProgramDescriptorsAndMain(lines, programs);
}
