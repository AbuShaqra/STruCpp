// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2025 Autonomy®
/**
 * STruC++ Instruction List (IL) — Type Definitions
 *
 * Defines the intermediate representation for IL instructions used by
 * the IL→ST transpiler pipeline.
 */

/** IL operator keywords (case-insensitive in source, stored uppercase). */
export type ILOperator =
  // Load / Store
  | "LD"
  | "LDN"
  | "ST"
  | "STN"
  | "ST?"
  // Boolean
  | "AND"
  | "ANDN"
  | "OR"
  | "ORN"
  | "XOR"
  | "XORN"
  | "NOT"
  // Arithmetic
  | "ADD"
  | "SUB"
  | "MUL"
  | "DIV"
  | "MOD"
  // Comparison
  | "EQ"
  | "NE"
  | "GT"
  | "GE"
  | "LT"
  | "LE"
  // Control flow
  | "JMP"
  | "JMPC"
  | "JMPCN"
  | "RET"
  | "RETC"
  | "RETCN"
  // Function block calls
  | "CAL"
  | "CALC"
  | "CALCN"
  // Set / Reset
  | "S"
  | "R"
  // Implicit FB invocation operators (assign accumulator to named input, call FB)
  | "S1"
  | "R1"
  | "CLK"
  | "CU"
  | "CD"
  | "PV"
  | "IN"
  | "PT"
  // Inline function call: function name as operator, applies to accumulator
  | "FUNC_CALL";

/** Set of all valid IL operator strings for quick lookup. */
export const IL_OPERATORS = new Set<string>([
  "LD",
  "LDN",
  "ST",
  "STN",
  "ST?",
  "AND",
  "ANDN",
  "OR",
  "ORN",
  "XOR",
  "XORN",
  "NOT",
  "ADD",
  "SUB",
  "MUL",
  "DIV",
  "MOD",
  "EQ",
  "NE",
  "GT",
  "GE",
  "LT",
  "LE",
  "JMP",
  "JMPC",
  "JMPCN",
  "RET",
  "RETC",
  "RETCN",
  "CAL",
  "CALC",
  "CALCN",
  "S",
  "R",
  "S1",
  "R1",
  "CLK",
  "CU",
  "CD",
  "PV",
  "IN",
  "PT",
]);

/** One argument of a CAL or a function. */
export interface ILCallParam {
  /** Absent for a positional argument. */
  name?: string;
  /** Where `name` is written. */
  nameAt?: { line: number; column: number };
  value: string;
  /** The value given as `( instructions )`: what they leave in the accumulator. */
  instructions?: ILElement[];
  isOutput: boolean;
  /** `NOT q => x` */
  negated?: true;
  /** The line and column the value starts at. */
  line: number;
  column?: number;
  /** The offset of the value in the text of the arguments. */
  start?: number;
}

/** A single parsed IL instruction. */
export interface ILInstruction {
  /** Optional label preceding this instruction (e.g., "loop_start") */
  label?: string | undefined;
  /** The IL operator */
  operator: ILOperator;
  /** The operator as the source writes it, when that is a sign: `&`, `&N`. */
  written?: string;
  /** Labels directly after `label`, on lines of their own. */
  moreLabels?: string[];
  /** Optional operand (variable name, literal, label name for jumps) */
  operand?: string | undefined;
  /** The line of the operand, when it is not the operator's: below `AND(`, or behind a comment. */
  operandLine?: number;
  /** The arguments of a CAL or of a function. */
  callParams?: ILCallParam[];
  /** Opening parenthesis after operator: e.g., AND( */
  openParen?: boolean | undefined;
  /** For FUNC_CALL: the original function name (e.g., "BCD_TO_INT") */
  functionName?: string | undefined;
  /** For FUNC_CALL: written `F(a := 1)`, which does not take the accumulator. */
  formalCall?: true;
  /** Line number in the original IL source */
  sourceLine: number;
}

/** Closing parenthesis pseudo-instruction. */
export interface ILCloseParen {
  kind: "closeParen";
  sourceLine: number;
}

/** A parsed element is either an instruction or a closing paren. */
export type ILElement = (ILInstruction & { kind?: undefined }) | ILCloseParen;

/** A POU region identified in the source text. */
export interface POURegion {
  /** Start offset in the original source (byte index of POU keyword) */
  startOffset: number;
  /** End offset (byte index after END_*) */
  endOffset: number;
  /** The POU header text (from the POU keyword through the declarations before the body) */
  headerText: string;
  /** The body text, its comments as spaces */
  bodyText: string;
  /** The ACTIONs after the body, and the closing keyword (END_PROGRAM, etc.) */
  closingText: string;
  /** Start line of the body in the original source (1-based) */
  bodyStartLine: number;
  /** The lines of the body, from 0, whose line end lies in a comment. */
  continuedLines: ReadonlySet<number>;
  /** Whether this body was detected as IL */
  isIL: boolean;
}

/** An IL body in the generated ST; both texts have the same lines. */
export interface ILBodyRange {
  /** The first line, and the first column of the body on it. */
  startLine: number;
  startColumn: number;
  /** The last line, and the column after the body on it. */
  endLine: number;
  endColumn: number;
  /** The column after the body on the last line in the original source. */
  ilEndColumn: number;
}

/** Result of the IL transpilation process. */
export interface ILTranspileResult {
  /** Whether any IL was detected and transpiled */
  hasIL: boolean;
  /** The output source (ST, with IL bodies replaced) */
  stSource: string;
  /** Where each IL body starts in the original source, with its POU's name. */
  ilBodies?: Array<{ pou: string; line: number; column: number }>;
  /** Each label an IL body declares, as written, where it is written in the original source. */
  ilLabels?: Array<{ name: string; line: number; column: number }>;
  /**
   * Each IL operand and `operator` in the generated ST (`line`, `column`,
   * `length`) and the IL line and column a diagnostic at it belongs to: the
   * operand's own, for an operator those of the operand it applies.
   */
  operandOrigins?: Array<{
    line: number;
    column: number;
    length: number;
    ilLine: number;
    ilColumn: number;
    operator?: boolean;
    /** What a CAL, CALC or CALCN calls. */
    called?: boolean;
  }>;
  /** Where each IL body lies, in the generated ST and in the original source. */
  bodyRanges?: ILBodyRange[];
  /** The pragmas of the IL bodies, which the generated ST leaves out. */
  pragmas?: Array<{ text: string; line: number; column: number }>;
  /** Transpilation errors */
  errors: Array<{
    message: string;
    line: number;
    column: number;
    severity: "error" | "warning";
    file?: string | undefined;
  }>;
  // Line numbers refer to the original source: the generated ST of an IL
  // body is laid out on the lines of the IL instructions it comes from.
}
