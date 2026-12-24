// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2025 Autonomy®
/**
 * STruC++ IL Parser
 *
 * Parses IL body text into a sequence of ILInstruction objects.
 * IL is line-oriented: each line contains at most one instruction,
 * optionally preceded by a label.
 */

import type {
  ILCallParam,
  ILInstruction,
  ILElement,
  ILCloseParen,
  ILOperator,
} from "./il-types.js";
import { IL_OPERATORS } from "./il-types.js";

/** Parse error from IL parsing. */
export interface ILParseError {
  message: string;
  line: number;
  column: number;
}

/** Result of parsing an IL body. */
export interface ILParseResult {
  instructions: ILElement[];
  errors: ILParseError[];
  /** Whether any labels or jump instructions were found */
  hasControlFlow: boolean;
  /** Each label as written, where it is written (1-based line and column). */
  labels: Array<{ name: string; line: number; column: number }>;
}

/**
 * Parse IL body text into a sequence of instructions.
 *
 * @param bodyText - The raw IL body (between END_VAR and END_*)
 * @param startLine - The 1-based line number where the body starts in the original source
 */
export function parseILBody(
  bodyText: string,
  startLine: number = 1,
): ILParseResult {
  const instructions: ILElement[] = [];
  const errors: ILParseError[] = [];
  const lines = bodyText.split("\n");
  // The line itself, or the lines of a formal call that ends further down
  const codeLines = withoutComments(lines);
  const labels: ILParseResult["labels"] = [];
  let hasControlFlow = false;

  for (let i = 0; i < lines.length; i++) {
    const sourceLine = startLine + i;
    let line = codeLines[i]!.trim();
    if (line.length === 0) continue;

    // Check for closing paren line: ")"
    if (/^\)\s*$/.test(line)) {
      const cp: ILCloseParen = { kind: "closeParen", sourceLine };
      instructions.push(cp);
      continue;
    }

    // Check for label: "name:" at start of line
    let label: string | undefined;
    const labelMatch = line.match(/^(\w+)\s*:\s*/);
    if (labelMatch) {
      label = labelMatch[1]!;
      const column = (lines[i] ?? "").search(
        new RegExp(`(?<![A-Za-z0-9_])${label}\\s*:`),
      );
      labels.push({ name: label, line: sourceLine, column: column + 1 });
      line = line.substring(labelMatch[0].length).trim();

      if (label) hasControlFlow = true;

      // Label-only line (no instruction after the label)
      if (line.length === 0) {
        // Emit a placeholder — the label is attached to the next instruction
        // For now, store as an LD with no operand that gets skipped in codegen
        // Actually, we'll handle label-only lines by attaching the label
        // to the next parsed instruction. Store it for now.
        instructions.push({
          label,
          operator: "LD" as ILOperator, // placeholder — will be replaced
          operand: undefined,
          sourceLine,
          _labelOnly: true,
        } as ILInstruction & { _labelOnly?: boolean });
        continue;
      }
    }

    // Parse operator: first token
    const tokenMatch = line.match(/^(ST\?|\w+)(\()?/i);
    if (!tokenMatch) {
      errors.push({
        message: `Unexpected IL syntax: ${line}`,
        line: sourceLine,
        column: 1,
      });
      continue;
    }

    const operatorStr = tokenMatch[1]!.toUpperCase();
    const openParen = tokenMatch[2] === "(";

    let operator: ILOperator;
    let funcCallName: string | undefined;

    if (IL_OPERATORS.has(operatorStr)) {
      operator = operatorStr as ILOperator;
    } else {
      // Treat unrecognized identifiers as inline function calls.
      // In IL, a function name in operator position applies the function
      // to the accumulator: e.g., BCD_TO_INT → acc = BCD_TO_INT(acc)
      operator = "FUNC_CALL";
      funcCallName = tokenMatch[1]!; // preserve original case
    }

    // Track control flow operators
    if (
      operator === "JMP" ||
      operator === "JMPC" ||
      operator === "JMPCN" ||
      operator === "RET" ||
      operator === "RETC" ||
      operator === "RETCN"
    ) {
      hasControlFlow = true;
    }

    // Parse operand: everything after the operator
    const rest = line.substring(tokenMatch[0].length).trim();

    // A call whose list goes on over the next lines, up to its `)`
    const isCall =
      operator === "CAL" || operator === "CALC" || operator === "CALCN";
    let callText = rest;
    let inCall = openParen && operator === "FUNC_CALL";
    if (inCall) callText = `(${rest}`;
    else if (isCall) inCall = rest.includes("(");
    if (inCall) {
      let last = i;
      while (openParens(callText) > 0 && last + 1 < lines.length) {
        callText += `\n${codeLines[++last]!}`;
      }
      if (openParens(callText) > 0) {
        errors.push({
          message: `Missing ')' of the call: ${line}`,
          line: sourceLine,
          column: 1,
        });
        continue;
      }
      i = last;
    }

    if (operator === "FUNC_CALL") {
      const instr: ILInstruction = {
        operator,
        functionName: funcCallName,
        sourceLine,
      };
      if (label) instr.label = label;
      if (openParen) {
        const list = /^\(([^]*)\)\s*$/.exec(callText);
        const params =
          list === null ? undefined : parseCallParams(list[1]!, sourceLine);
        if (params === undefined) {
          errors.push({
            message: `Invalid call syntax: ${line}`,
            line: sourceLine,
            column: 1,
          });
          continue;
        }
        // Without a name the first value and the accumulator would both be the first input
        if (
          params.some((p) => p.name === undefined && !p.value.includes("=>"))
        ) {
          errors.push({
            message: `'${funcCallName}(...)' names each input ('IN := value'); by position the accumulator is the first input and the others follow without parentheses: '${funcCallName} value'`,
            line: sourceLine,
            column: 1,
          });
          continue;
        }
        if (params.length > 0) instr.callParams = params;
      } else if (rest.length > 0) {
        instr.operands = splitCallParams(rest).map((p) => p.trim());
      }
      instructions.push(instr);
      continue;
    }

    // For CAL/CALC/CALCN, parse function block call with parameters
    if (isCall) {
      const instr = parseCALInstruction(operator, callText, label, sourceLine);
      if (instr) {
        instructions.push(instr);
      } else {
        errors.push({
          message: `Invalid CAL syntax: ${line}`,
          line: sourceLine,
          column: 1,
        });
      }
      continue;
    }

    // For operators that don't take operands
    if (
      operator === "NOT" ||
      operator === "RET" ||
      operator === "RETC" ||
      operator === "RETCN"
    ) {
      instructions.push({
        label,
        operator,
        operand: rest.length > 0 ? rest : undefined,
        sourceLine,
      });
      continue;
    }

    // Standard operator with operand
    const operand = rest.length > 0 ? rest : undefined;

    const instr: ILInstruction = {
      operator,
      operand,
      sourceLine,
    };
    if (label) instr.label = label;
    if (openParen) instr.openParen = true;
    instructions.push(instr);
  }

  // Post-process: attach labels from label-only lines to the next instruction
  for (let i = 0; i < instructions.length - 1; i++) {
    const elem = instructions[i]!;
    if (
      "_labelOnly" in elem &&
      (elem as ILInstruction & { _labelOnly?: boolean })._labelOnly
    ) {
      const next = instructions[i + 1];
      if (next && !("kind" in next)) {
        next.label = (elem as ILInstruction).label;
      }
      instructions.splice(i, 1);
      i--; // re-examine this index
    }
  }
  // Remove any remaining label-only placeholders at the end
  while (
    instructions.length > 0 &&
    "_labelOnly" in instructions[instructions.length - 1]!
  ) {
    instructions.pop();
  }

  return { instructions, errors, hasControlFlow, labels };
}

/** `lines` without their comments; one of `(* *)` may go over several lines. */
function withoutComments(lines: readonly string[]): string[] {
  let inComment = false;
  return lines.map((text) => {
    let code = "";
    let quote: string | undefined;
    for (let i = 0; i < text.length; i++) {
      const c = text[i]!;
      const two = text.slice(i, i + 2);
      if (inComment) {
        if (two !== "*)") continue;
        inComment = false;
        i++;
      } else if (quote !== undefined) {
        code += c === "$" ? two : c;
        if (c === "$") i++;
        else if (c === quote) quote = undefined;
      } else if (two === "(*") {
        inComment = true;
        i++;
      } else if (two === "//") {
        break;
      } else {
        if (c === "'" || c === '"') quote = c;
        code += c;
      }
    }
    return code;
  });
}

/** How many `(` of `text` are not closed, string literals aside. */
function openParens(text: string): number {
  const code = text.replace(/'(?:\$.|[^'$])*'|"(?:\$.|[^"$])*"/g, "");
  return code.split("(").length - code.split(")").length;
}

/**
 * Split a CAL parameter list on top-level commas, respecting nested
 * parentheses, square brackets, and string literals. Used to keep nested
 * function calls or array indices intact: `x := MAX(1, 2), y := arr[i, j]`
 * splits to two parts, not four.
 */
function splitCallParams(s: string): string[] {
  const parts: string[] = [];
  let depthParen = 0;
  let depthBracket = 0;
  let inString: "'" | '"' | null = null;
  let start = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s[i]!;
    if (inString) {
      if (c === "$" && i + 1 < s.length) {
        i++;
        continue;
      }
      if (c === inString) inString = null;
      continue;
    }
    if (c === "'" || c === '"') {
      inString = c;
      continue;
    }
    if (c === "(") depthParen++;
    else if (c === ")") depthParen = Math.max(0, depthParen - 1);
    else if (c === "[") depthBracket++;
    else if (c === "]") depthBracket = Math.max(0, depthBracket - 1);
    else if (c === "," && depthParen === 0 && depthBracket === 0) {
      parts.push(s.substring(start, i));
      start = i + 1;
    }
  }
  parts.push(s.substring(start));
  return parts;
}

/**
 * The arguments of the list `text` that starts on `sourceLine`, or undefined
 * when one is left out (`a, , b`). What is no `name := value`,
 * `name => value` or `NOT name => value` is passed on as written: a value by
 * position.
 */
function parseCallParams(
  text: string,
  sourceLine: number,
): ILCallParam[] | undefined {
  const params: ILCallParam[] = [];
  if (text.trim() === "") return params;
  let line = sourceLine;
  for (const part of splitCallParams(text)) {
    const trimmed = part.trim();
    if (trimmed.length === 0) return undefined;
    const at = line + part.slice(0, part.search(/\S/)).split("\n").length - 1;
    line += part.split("\n").length - 1;
    const formal = /^(?:(NOT)\s+(?=\w+\s*=>))?(\w+)\s*(:=|=>)\s*([^]+)$/i.exec(
      trimmed,
    );
    params.push(
      formal === null
        ? { value: trimmed, isOutput: false, sourceLine: at }
        : {
            name: formal[2]!,
            value: formal[4]!.trim(),
            isOutput: formal[3] === "=>",
            ...(formal[1] !== undefined ? { negated: true as const } : {}),
            sourceLine: at,
          },
    );
  }
  return params;
}

/**
 * Parse a CAL instruction with optional formal parameters.
 * Formats:
 *   CAL fb_name
 *   CAL fb_name(IN:=value, OUT=>var)
 *   CAL fb_name(value, value)
 *
 * Parameter values may contain nested calls, array indices, and string
 * literals. The splitter respects all three so commas inside those don't
 * fragment the assignments.
 */
function parseCALInstruction(
  operator: ILOperator,
  rest: string,
  label: string | undefined,
  sourceLine: number,
): ILInstruction | null {
  // Match: fb_name or fb_name(params). Use a non-greedy outer paren capture
  // and rely on the rest-of-line anchor; the inner content is split with a
  // bracket-aware splitter below.
  const match = rest.match(/^(\w[\w.]*)(?:\s*\(([^]*)\))?\s*$/);
  if (!match) return null;

  const fbName = match[1]!;
  const paramsStr = match[2];

  const callParams = parseCallParams(paramsStr ?? "", sourceLine);
  if (callParams === undefined) return null;

  const result: ILInstruction = {
    operator,
    operand: fbName,
    sourceLine,
  };
  if (label) result.label = label;
  if (callParams.length > 0) result.callParams = callParams;
  return result;
}
