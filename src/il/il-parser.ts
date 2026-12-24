// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2025 Autonomy®
/**
 * STruC++ IL Parser
 *
 * Parses IL body text into a sequence of ILInstruction objects.
 * IL is line-oriented: each line contains at most one instruction,
 * optionally preceded by a label. Only the parameter list of a call spans
 * several lines. Every operand and argument is checked to be one ST operand.
 */

import type {
  ILCallParam,
  ILInstruction,
  ILElement,
  ILOperator,
} from "./il-types.js";
import { IL_OPERATORS } from "./il-types.js";
import { closingParen, maskComments } from "./il-detector.js";
import { operandError, type OperandUse } from "./il-operand.js";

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
  /** The labels no instruction follows: a jump there ends the body. */
  endLabels: string[];
}

/** The operators a parenthesis may follow, whose operand is then computed first. */
const DEFERRABLE: ReadonlySet<ILOperator> = new Set<ILOperator>([
  ...(["AND", "ANDN", "OR", "ORN", "XOR", "XORN"] as const),
  ...(["ADD", "SUB", "MUL", "DIV", "MOD"] as const),
  ...(["EQ", "NE", "GT", "GE", "LT", "LE"] as const),
]);

/** The operators whose operand is read; the others write to theirs. */
const READS: ReadonlySet<ILOperator> = new Set<ILOperator>([
  ...DEFERRABLE,
  "LD",
  "LDN",
]);

const JUMPS: ReadonlySet<ILOperator> = new Set<ILOperator>([
  "JMP",
  "JMPC",
  "JMPCN",
]);

const RETURNS: ReadonlySet<ILOperator> = new Set<ILOperator>([
  "RET",
  "RETC",
  "RETCN",
]);

const CALLS: ReadonlySet<ILOperator> = new Set<ILOperator>([
  "CAL",
  "CALC",
  "CALCN",
]);

/** An IL operator, a function (`F`, `NS.F`) or a method (`fb.M`). */
const OPERATOR_TOKEN =
  /^(ST\?(?=$|[\s(])|&N(?=$|[\s(])|&|[A-Za-z_]\w*(?:\.[A-Za-z_]\w*)*(?=$|[\s(]))/i;

/** The operators written as signs. */
const SIGNS: ReadonlyMap<string, ILOperator> = new Map([
  ["&", "AND"],
  ["&N", "ANDN"],
]);

/** An instance: `f`, `s.f`, `fbs[i, 1]`, `p^`, `THIS^.f`. */
const INSTANCE = /^[A-Za-z_]\w*(?:\s*\.\s*\w+|\s*\^|\s*\[.*\])*$/;

/** The 1-based source line and column of an offset in an operand's text. */
type PositionAt = (offset: number) => { line: number; column: number };

/** A call's parenthesised text, which may go on over the following lines. */
interface CallText {
  /** The text between the parentheses. */
  inner: string;
  /** The source position of each offset of `inner`. */
  at: PositionAt;
  /** The text after the closing parenthesis, on its line. */
  after: string;
  /** The index of the last line read. */
  last: number;
}

/** The text of the call whose `(` starts `rest`, at `column` of line `index`; undefined when never closed. */
function readCall(
  rest: string,
  column: number,
  lines: readonly string[],
  index: number,
  startLine: number,
): CallText | undefined {
  let text = rest;
  const breaks: number[] = [];
  for (let last = index; ; ) {
    const close = closingParen(text, 0);
    if (close >= 0) {
      return {
        inner: text.slice(1, close),
        at: (offset) => {
          const passed = breaks.filter((b) => b < offset + 1);
          const from = passed[passed.length - 1];
          return {
            line: startLine + index + passed.length,
            column:
              from === undefined ? column + offset + 1 : offset + 1 - from,
          };
        },
        after: text.slice(close + 1).trim(),
        last,
      };
    }
    last++;
    if (last >= lines.length) return undefined;
    breaks.push(text.length);
    // The generated ST is laid out line by line: a call takes one
    text += ` ${lines[last]!.replace(/\r/g, " ")}`;
  }
}

/**
 * The arguments in `text`: `x := v`, `q => v`, `NOT q => v` or a positional
 * value. Undefined when one of them is missing (`a, , b`); a last empty one is
 * kept as a trailing comma, which the ST parser judges by the dialect.
 */
function parseArguments(
  text: string,
  at: PositionAt,
): ILCallParam[] | undefined {
  const params: ILCallParam[] = [];
  if (text.trim() === "") return params;
  const parts = splitCallParams(text);
  for (const [i, part] of parts.entries()) {
    const written = part.text.trim();
    if (written === "") {
      if (i === 0 || i < parts.length - 1) return undefined;
      params.push({ value: "", isOutput: false, ...at(part.start) });
      break;
    }
    const start = part.start + part.text.search(/\S/);
    const named = /^(?:(NOT)\s+(?=\w+\s*=>))?(\w+)\s*(:=|=>)\s*/i.exec(written);
    params.push({
      ...(named !== null
        ? {
            name: named[2]!,
            nameAt: at(
              start +
                (named[1] === undefined
                  ? 0
                  : /^NOT\s+/i.exec(written)![0].length),
            ),
          }
        : {}),
      value: written.slice(named?.[0].length ?? 0),
      isOutput: named?.[3] === "=>",
      ...(named?.[1] !== undefined ? { negated: true as const } : {}),
      ...at(start + (named?.[0].length ?? 0)),
      start: start + (named?.[0].length ?? 0),
    });
  }
  return params;
}

/** Whether a `(` of `text` is not closed in it (`open`) or a `)` closes none (`close`). */
function unbalanced(text: string): "open" | "close" | undefined {
  const at = text.search(/\S/);
  // As one pair around the whole: closed early by a `)` too many
  const close = closingParen(`(${text})`, 0);
  if (at < 0 || close === text.length + 1) return undefined;
  return close < 0 ? "open" : "close";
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
  const lines = maskComments(bodyText).split("\n");
  const labels: ILParseResult["labels"] = [];
  const jumps: Array<{ target: string; line: number; column: number }> = [];
  let hasControlFlow = false;
  /** A call that is never closed took the rest of the body. */
  let cutShort = false;
  /** Labels waiting for the instruction they mark. */
  let pending: string[] = [];
  /** An `OP(` without an operand on its line. */
  let opened: ILInstruction | undefined;
  /** The `OP(` not closed yet, each with the labels and jumps found in it. */
  const groups: Array<{ opening: string; misplaced: ILParseError[] }> = [];
  const closeGroup = (sourceLine: number): void => {
    instructions.push({ kind: "closeParen", sourceLine });
    errors.push(...(groups.pop()?.misplaced ?? []));
  };
  /** `what` at a place no jump may lead to or from: between `OP(` and its `)`. */
  const refuseInGroup = (what: string, line: number, column: number): void => {
    const group = groups[groups.length - 1];
    group?.misplaced.push({
      message: `${what} cannot stand between '${group.opening}(' and its ')'`,
      line,
      column,
    });
  };

  for (let i = 0; i < lines.length; i++) {
    const sourceLine = startLine + i;
    const fullLine = lines[i]!;
    let line = fullLine.trim();
    if (line.length === 0) continue;
    /** The column of `text`, the end part of the line. */
    const columnOf = (text: string): number =>
      Math.max(fullLine.trimEnd().length - text.length + 1, 1);
    /** An error at `text`, the end part of the line. */
    const errorAt = (message: string, text = line): void => {
      errors.push({ message, line: sourceLine, column: columnOf(text) });
    };
    /** Whether `text` at column `from` is one operand of `operator`; else an error. */
    const isOperand = (
      text: string,
      operator: string,
      use: OperandUse,
      from: number,
    ): boolean => {
      const error = operandError(text, operator, use);
      if (error === undefined) return true;
      errors.push({
        message: error.message,
        line: sourceLine,
        column: from + error.offset,
      });
      return false;
    };
    /** Whether each of `params` is one operand; `at` places offsets of their list. */
    const areOperands = (
      params: readonly ILCallParam[],
      operator: string,
      at: PositionAt,
    ): boolean => {
      for (const p of params) {
        if (p.value === "") continue;
        const error = operandError(
          p.value,
          operator,
          p.isOutput ? "target" : "value",
        );
        if (error === undefined) continue;
        errors.push({
          message: error.message,
          ...at((p.start ?? 0) + error.offset),
        });
        return false;
      }
      return true;
    };

    // Check for closing paren line: ")"
    if (line === ")") {
      closeGroup(sourceLine);
      opened = undefined;
      continue;
    }

    // Check for label: "name:" at start of line
    const labelMatch = /^(\w+)\s*:(?!=)\s*/.exec(line);
    if (labelMatch) {
      const name = labelMatch[1]!;
      if (labels.some((l) => l.name.toUpperCase() === name.toUpperCase())) {
        errorAt(`Label '${name}' is already declared in this body`);
      }
      labels.push({
        name,
        line: sourceLine,
        column: fullLine.search(/\S/) + 1,
      });
      refuseInGroup(`Label '${name}'`, sourceLine, fullLine.search(/\S/) + 1);
      pending.push(name);
      hasControlFlow = true;
      line = line.substring(labelMatch[0].length);
      if (line.length === 0) continue;
    }

    const tokenMatch = OPERATOR_TOKEN.exec(line);
    const token = tokenMatch?.[1] ?? "";
    const sign = SIGNS.get(token.toUpperCase());
    const known = sign !== undefined || IL_OPERATORS.has(token.toUpperCase());

    // The operand of `AND(` on the line below it
    if (opened !== undefined && !labelMatch && !known) {
      const written = opened;
      opened = undefined;
      const rest = line.slice(token.length).trim();
      if (token === "" || rest === "" || rest.startsWith("(")) {
        if (unbalanced(line) !== undefined) {
          errorAt("Unbalanced parentheses in an IL operand");
        } else if (
          isOperand(
            line,
            written.written ?? written.operator,
            "value",
            columnOf(line),
          )
        ) {
          written.operand = line;
          written.operandLine = sourceLine;
        }
        continue;
      }
    }
    opened = undefined;

    if (tokenMatch === null) {
      errorAt(`Unexpected IL syntax: ${line}`);
      continue;
    }

    // An identifier that is no operator is a function, which takes the
    // accumulator as its first argument: `BCD_TO_INT`, `LIMIT 4, 10`
    const operator =
      sign ?? (known ? (token.toUpperCase() as ILOperator) : "FUNC_CALL");
    /** The operator as messages name it. */
    const named = sign === undefined ? operator : token.toUpperCase();
    const instr: ILInstruction = { operator, operand: undefined, sourceLine };
    if (sign !== undefined) instr.written = named;
    if (pending.length > 0) {
      instr.label = pending[0];
      if (pending.length > 1) instr.moreLabels = pending.slice(1);
      pending = [];
    }
    if (JUMPS.has(operator) || RETURNS.has(operator)) {
      hasControlFlow = true;
      refuseInGroup(operator, sourceLine, columnOf(line));
    }
    // Kept also after an error, so that the labels stay where they are
    instructions.push(instr);

    let rest = line.substring(token.length).trim();

    if (CALLS.has(operator)) {
      const open = instanceEnd(rest);
      const instance = rest.slice(0, open).trim();
      let params: ILCallParam[] | undefined = [];
      let at: PositionAt = () => ({ line: sourceLine, column: 1 });
      if (open < rest.length) {
        const call = readCall(
          rest.slice(open),
          columnOf(rest) + open,
          lines,
          i,
          startLine,
        );
        if (call === undefined) {
          errorAt(`Missing ')' of the call: ${line}`, rest);
          cutShort = true;
          break;
        }
        i = call.last;
        at = call.at;
        params = call.after === "" ? parseArguments(call.inner, at) : undefined;
      }
      if (instance === "") {
        errorAt(`${operator} needs a function block instance`);
      } else if (!INSTANCE.test(instance) || params === undefined) {
        errorAt(`Invalid ${operator} syntax: ${line}`);
      } else if (
        isOperand(instance, operator, "instance", columnOf(rest)) &&
        areOperands(params, operator, at)
      ) {
        instr.operand = instance;
        if (params.length > 0) instr.callParams = params;
      }
      continue;
    }

    if (operator === "FUNC_CALL") {
      instr.functionName = token;
      const from = columnOf(rest);
      let at: PositionAt = (offset) => ({
        line: sourceLine,
        column: from + offset,
      });
      if (rest.startsWith("(")) {
        const call = readCall(rest, from, lines, i, startLine);
        if (call === undefined) {
          errorAt(`Missing ')' of the call: ${line}`, rest);
          cutShort = true;
          break;
        }
        if (call.after === "") {
          i = call.last;
          rest = call.inner.trim() === "" ? "" : call.inner;
          at = call.at;
          instr.formalCall = true;
        }
      }
      const params = rest === "" ? [] : parseArguments(rest, at);
      if (
        params === undefined ||
        unbalanced(rest) !== undefined ||
        /^(:=|\?=)/.test(rest)
      ) {
        errorAt(
          `${instr.formalCall === true ? "Invalid call" : "Unexpected IL"} syntax: ${line}`,
        );
      } else if (
        instr.formalCall === true &&
        params.some((p) => p.name === undefined && p.value !== "")
      ) {
        // Without a name the first value and the accumulator would both be the first input
        errorAt(
          `'${token}(...)' names each input ('IN := value'); by position the accumulator is the first input and the others follow without parentheses: '${token} value'`,
        );
      } else if (areOperands(params, token, at)) {
        instr.callParams = params;
      }
      continue;
    }

    if (operator === "NOT" || RETURNS.has(operator)) {
      if (rest !== "") errorAt(`${operator} takes no operand`, rest);
      continue;
    }

    /** What follows the operand on its line: the end of `ADD( b )`. */
    let closed = 0;
    if (DEFERRABLE.has(operator) && rest.startsWith("(")) {
      const close = closingParen(rest, 0);
      if (close < 0) {
        instr.openParen = true;
        groups.push({ opening: named, misplaced: [] });
        rest = rest.slice(1).trim();
        if (rest === "") {
          opened = instr;
          continue;
        }
      } else if (close === rest.length - 1) {
        const inner = rest.slice(1, close);
        closed = 1 + inner.length - inner.trimEnd().length;
        rest = inner.trim();
      }
    }

    if (rest === "") {
      errorAt(
        `${named} needs ${JUMPS.has(operator) ? "a label" : "an operand"}`,
      );
      continue;
    }
    const balance = unbalanced(rest);
    if (balance !== undefined) {
      errorAt(
        balance === "open"
          ? `The parenthesis in the operand of ${named} is not closed on its line`
          : `Unexpected closing parenthesis: write it on a line of its own`,
        rest,
      );
      if (balance === "close") {
        closeGroup(sourceLine);
      }
      continue;
    }
    const column = fullLine.trimEnd().length - rest.length - closed + 1;
    if (JUMPS.has(operator)) {
      instr.operand = rest;
      jumps.push({ target: rest, line: sourceLine, column });
      continue;
    }
    const use = READS.has(operator) ? "value" : "target";
    if (isOperand(rest, named, use, column)) instr.operand = rest;
  }

  const declared = new Set(labels.map((l) => l.name.toUpperCase()));
  for (const jump of cutShort ? [] : jumps) {
    if (declared.has(jump.target.toUpperCase())) continue;
    errors.push({
      message: `Undefined label '${jump.target}'`,
      line: jump.line,
      column: jump.column,
    });
  }

  return { instructions, errors, hasControlFlow, labels, endLabels: pending };
}

/** The offset of the `(` that opens the parameter list of a CAL, or the end of `text`. */
function instanceEnd(text: string): number {
  let depth = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!;
    if (c === "[") depth++;
    else if (c === "]") depth--;
    else if (c === "(" && depth <= 0) return i;
  }
  return text.length;
}

/**
 * Split a CAL parameter list on top-level commas, respecting nested
 * parentheses, square brackets, and string literals. Used to keep nested
 * function calls or array indices intact: `x := MAX(1, 2), y := arr[i, j]`
 * splits to two parts, not four. Each part has its offset in `s`.
 */
function splitCallParams(s: string): Array<{ text: string; start: number }> {
  const parts: Array<{ text: string; start: number }> = [];
  let depth = 0;
  let inString: string | null = null;
  let start = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s[i]!;
    if (inString !== null) {
      // `$` escapes the character after it
      if (c === "$") i++;
      else if (c === inString) inString = null;
      continue;
    }
    if (c === "'" || c === '"') inString = c;
    else if (c === "(" || c === "[") depth++;
    else if (c === ")" || c === "]") depth = Math.max(0, depth - 1);
    else if (c === "," && depth === 0) {
      parts.push({ text: s.substring(start, i), start });
      start = i + 1;
    }
  }
  parts.push({ text: s.substring(start), start });
  return parts;
}
