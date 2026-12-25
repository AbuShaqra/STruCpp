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
import {
  calleeLength,
  closingParen,
  commentLineEnds,
  isILBody,
  maskComments,
} from "./il-detector.js";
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

/** An operator with a sign in it. */
const SIGN_TOKEN = /^(?:ST\?(?=$|[\s(])|&N(?=$|[\s(])|&)/i;

/** The operator, function or method `line` starts with; undefined for none. */
function operatorToken(line: string): string | undefined {
  const sign = SIGN_TOKEN.exec(line)?.[0];
  if (sign !== undefined) return sign;
  const length = calleeLength(line);
  return length > 0 && /^(?:$|[\s(])/.test(line.slice(length))
    ? line.slice(0, length)
    : undefined;
}

/** The operators whose name is a standard function's too. */
const FUNCTION_NAMES: ReadonlySet<string> = new Set([
  ...["AND", "OR", "XOR", "NOT", "ADD", "SUB", "MUL", "DIV", "MOD"],
  ...["EQ", "NE", "GT", "GE", "LT", "LE"],
]);

/** The operators written as signs. */
const SIGNS: ReadonlyMap<string, ILOperator> = new Map([
  ["&", "AND"],
  ["&N", "ANDN"],
]);

/** An instance: `f`, `s.f`, `fbs[i, 1]`, `p^`, `THIS^.f`. */
const INSTANCE = /^[A-Za-z_]\w*(?:\s*\.\s*\w+|\s*\^|\s*\[.*\])*$/;

/** A 1-based source line and column. */
interface Place {
  line: number;
  column: number;
}

/** The source line and column of an offset in an operand's text. */
type PositionAt = (offset: number) => Place;

/** A call's parenthesised text, which may go on over the following lines. */
interface CallText {
  /** The text between the parentheses, each line end a space. */
  inner: string;
  /** The lines `inner` was read from. */
  lines: BodyLines;
  /** The source position of each offset of `inner`. */
  at: PositionAt;
  /** The text after the closing parenthesis, on its line. */
  after: string;
  /** The index of the last line read. */
  last: number;
}

/** A line that begins with an operator, so with an instruction. */
const OPERATOR_AHEAD = new RegExp(
  `^\\s*(?:${[...IL_OPERATORS].filter((op) => /^\w+$/.test(op)).join("|")})(?![\\w.^\\[])(?!\\s*:)`,
  "i",
);

/** Whether `text`, an instruction or its end, asks for nothing more: no operand, argument or closing bracket. */
function isFinished(text: string): boolean {
  const written = text.trim().replace(/^\w+\s*:(?!=)\s*/, "");
  if (/[,[&=]$/.test(written)) return false;
  const open = (written.match(/\[/g) ?? []).length;
  if (open > (written.match(/\]/g) ?? []).length) return false;
  const word = written.toUpperCase();
  return !IL_OPERATORS.has(word) || /^RET(?:C|CN)?$/.test(word);
}

/** The lines of a body, some of them continued by a comment over their end. */
class BodyLines {
  constructor(
    readonly lines: readonly string[],
    private readonly startLine: number,
    private readonly continued: ReadonlySet<number>,
  ) {}

  /** Line `first` with those it goes on with, each line end a space. */
  joined(first: number): { text: string; last: number; at: PositionAt } {
    const { text, last } = this.toCommentFree(this.lines[first]!, first);
    return { text, last, at: this.from(first, 0) };
  }

  /** The text of the call whose `(` is at `column` (from 0) of line `first`; undefined when never closed. */
  call(first: number, column: number): CallText | undefined {
    let text = this.lines[first]!.slice(column);
    for (let last = first; ; ) {
      const close = closingParen(text, 0);
      if (close >= 0) {
        const at = this.from(first, column);
        const rest = this.toCommentFree(text.slice(close + 1), last);
        return {
          inner: text.slice(1, close),
          lines: this,
          at: (offset) => at(offset + 1),
          after: rest.text.trim(),
          last: rest.last,
        };
      }
      last++;
      if (last >= this.lines.length) return undefined;
      // The generated ST is laid out line by line: a call takes one
      text += ` ${this.lines[last]!}`;
    }
  }

  /** The text from place `start` to `end`, not included, as a body of its own. */
  between(
    start: Place,
    end: Place,
  ): { text: string; startLine: number; continued: Set<number> } {
    const first = start.line - this.startLine;
    const last = end.line - this.startLine;
    const lines = this.lines.slice(first, last + 1);
    lines[last - first] = lines[last - first]!.slice(0, end.column - 1);
    lines[0] = " ".repeat(start.column - 1) + lines[0]!.slice(start.column - 1);
    return {
      text: lines.join("\n"),
      startLine: start.line,
      continued: new Set(
        [...lines.keys()].filter((i) => this.continued.has(first + i)),
      ),
    };
  }

  /** `text`, the end of line `index`, with the lines a comment continues it on. */
  private toCommentFree(
    text: string,
    index: number,
  ): { text: string; last: number } {
    let last = index;
    while (this.continued.has(last) && last + 1 < this.lines.length) {
      if (isFinished(text) && OPERATOR_AHEAD.test(this.lines[last + 1]!)) break;
      last++;
      text += ` ${this.lines[last]!}`;
    }
    return { text, last };
  }

  /** The position of each offset of the text that starts at `column` (from 0) of line `first`. */
  private from(first: number, column: number): PositionAt {
    return (offset) => {
      let line = first;
      let rest = column + offset;
      while (line + 1 < this.lines.length && rest > this.lines[line]!.length) {
        rest -= this.lines[line]!.length + 1;
        line++;
      }
      return { line: this.startLine + line, column: rest + 1 };
    };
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

/**
 * The instructions in the value `( ... )` of the named input `param` in
 * `call`, on lines of their own; undefined when it is one ST expression.
 */
function instructionsOf(
  param: ILCallParam,
  call: CallText,
): { found: ILElement[]; errors: ILParseError[] } | undefined {
  const { name, value, start = 0 } = param;
  if (
    name === undefined ||
    param.isOutput ||
    !value.startsWith("(") ||
    closingParen(value, 0) !== value.length - 1
  ) {
    return undefined;
  }
  const opening = call.at(start);
  const closing = call.at(start + value.length - 1);
  if (opening.line === closing.line) return undefined;
  const { text, startLine, continued } = call.lines.between(
    { line: opening.line, column: opening.column + 1 },
    closing,
  );
  // What follows a call tells IL from ST: here it is always an instruction
  if (
    !isILBody(`${text}\nLD 0`) ||
    operandError(value, name, "value") === undefined
  ) {
    return undefined;
  }
  const parsed = parseILBody(text, startLine, continued);
  const jump = parsed.instructions.find(
    (e): e is ILInstruction =>
      e.kind !== "closeParen" &&
      (JUMPS.has(e.operator) ||
        RETURNS.has(e.operator) ||
        CALLS.has(e.operator)),
  );
  const [label] = parsed.labels;
  if (jump === undefined && label === undefined) {
    return { found: parsed.instructions, errors: parsed.errors };
  }
  const refused =
    label !== undefined && (jump === undefined || label.line <= jump.sourceLine)
      ? {
          what: `Label '${label.name}'`,
          line: label.line,
          column: label.column,
        }
      : {
          what: jump!.operator,
          line: jump!.sourceLine,
          column:
            text.split("\n")[jump!.sourceLine - startLine]!.search(/\S/) + 1,
        };
  return {
    found: [],
    errors: [
      {
        message: `${refused.what} cannot stand in the instructions that give the value of '${name}'`,
        line: refused.line,
        column: refused.column,
      },
    ],
  };
}

/** The lines of `text`, from 0, whose line end lies in a comment. */
function commentLines(text: string): Set<number> {
  return new Set(
    commentLineEnds(text).map(
      (end) => text.slice(0, end).split("\n").length - 1,
    ),
  );
}

/** Whether one of the arguments in `text` is named: `x := v`, `q => v`. */
function namesArguments(text: string): boolean {
  return splitCallParams(text).some((p) =>
    /^\s*(?:NOT\s+)?\w+\s*(?::=|=>)/i.test(p.text),
  );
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
 * @param continuedLines - The lines, from 0, that a comment of the source continues on the next one
 */
export function parseILBody(
  bodyText: string,
  startLine: number = 1,
  continuedLines?: ReadonlySet<number>,
): ILParseResult {
  const instructions: ILElement[] = [];
  const errors: ILParseError[] = [];
  const body = new BodyLines(
    maskComments(bodyText).replace(/\r/g, " ").split("\n"),
    startLine,
    continuedLines ?? commentLines(bodyText),
  );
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
  const refuseInGroup = (what: string, place: Place): void => {
    const group = groups[groups.length - 1];
    group?.misplaced.push({
      message: `${what} cannot stand between '${group.opening}(' and its ')'`,
      ...place,
    });
  };

  for (let i = 0; i < body.lines.length; i++) {
    const { text: fullLine, last, at: placeOf } = body.joined(i);
    i = last;
    let line = fullLine.trim();
    if (line.length === 0) continue;
    /** The offset in the line of `text`, its end part. */
    const offsetOf = (text: string): number =>
      Math.max(fullLine.trimEnd().length - text.length, 0);
    /** An error at `text`, the end part of the line. */
    const errorAt = (message: string, text = line): void => {
      errors.push({ message, ...placeOf(offsetOf(text)) });
    };
    /** Whether `text` at offset `from` is one operand of `operator`; else an error. */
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
        ...placeOf(from + error.offset),
      });
      return false;
    };
    /**
     * Whether each of `params` is one operand, or in `call` instructions that
     * give one; `at` places offsets of their list.
     */
    const areOperands = (
      params: readonly ILCallParam[],
      operator: string,
      at: PositionAt,
      call?: CallText,
    ): boolean => {
      for (const p of params) {
        if (p.value === "") continue;
        const list = call === undefined ? undefined : instructionsOf(p, call);
        if (list !== undefined) {
          p.instructions = list.found;
          errors.push(...list.errors);
          if (list.errors.length > 0) return false;
          continue;
        }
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
      closeGroup(placeOf(offsetOf(line)).line);
      opened = undefined;
      continue;
    }

    // Check for label: "name:" at start of line
    const labelMatch = /^(\w+)\s*:(?!=)\s*/.exec(line);
    if (labelMatch) {
      const name = labelMatch[1]!;
      if (/^\d/.test(name)) {
        errorAt(
          `'${name}' is no label: a label is an identifier, not a number`,
        );
      } else if (
        labels.some((l) => l.name.toUpperCase() === name.toUpperCase())
      ) {
        errorAt(`Label '${name}' is already declared in this body`);
      }
      const place = placeOf(offsetOf(line));
      labels.push({ name, ...place });
      refuseInGroup(`Label '${name}'`, place);
      pending.push(name);
      hasControlFlow = true;
      line = line.substring(labelMatch[0].length);
      if (line.length === 0) continue;
    }
    const { line: sourceLine } = placeOf(offsetOf(line));

    const found = operatorToken(line);
    const token = found ?? "";
    let rest = line.substring(token.length).trim();
    /** The call whose `(` starts `text`, the end part of the line. */
    const callAt = (text: string): CallText | undefined => {
      const { line, column } = placeOf(offsetOf(text));
      return body.call(line - startLine, column - 1);
    };
    const sign = SIGNS.get(token.toUpperCase());
    const known =
      sign !== undefined ||
      (IL_OPERATORS.has(token.toUpperCase()) &&
        // `ADD(IN1 := a, IN2 := b)` is the call of the function ADD
        !(
          FUNCTION_NAMES.has(token.toUpperCase()) &&
          rest.startsWith("(") &&
          namesArguments(callAt(rest)?.inner ?? "")
        ));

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
            offsetOf(line),
          )
        ) {
          written.operand = line;
          written.operandLine = sourceLine;
        }
        continue;
      }
    }
    opened = undefined;

    if (found === undefined) {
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
      refuseInGroup(operator, placeOf(offsetOf(line)));
    }
    // Kept also after an error, so that the labels stay where they are
    instructions.push(instr);

    if (CALLS.has(operator)) {
      const open = instanceEnd(rest);
      const instance = rest.slice(0, open).trim();
      let params: ILCallParam[] | undefined = [];
      let at: PositionAt = () => ({ line: sourceLine, column: 1 });
      let call: CallText | undefined;
      if (open < rest.length) {
        call = callAt(rest.slice(open));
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
        isOperand(instance, operator, "instance", offsetOf(rest)) &&
        areOperands(params, operator, at, call)
      ) {
        instr.operand = instance;
        const { line: at } = placeOf(offsetOf(rest));
        if (at !== sourceLine) instr.operandLine = at;
        if (params.length > 0) instr.callParams = params;
      }
      continue;
    }

    if (operator === "FUNC_CALL") {
      if (
        /[[^]/.test(token) &&
        !isOperand(token, token, "instance", offsetOf(line))
      ) {
        continue;
      }
      instr.functionName = token;
      const from = offsetOf(rest);
      let at: PositionAt = (offset) => placeOf(from + offset);
      let formal: CallText | undefined;
      if (rest.startsWith("(")) {
        const call = callAt(rest);
        if (call === undefined) {
          errorAt(`Missing ')' of the call: ${line}`, rest);
          cutShort = true;
          break;
        }
        if (call.after === "") {
          i = call.last;
          rest = call.inner.trim() === "" ? "" : call.inner;
          at = call.at;
          formal = call;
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
      } else if (areOperands(params, token, at, formal)) {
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
    const from = offsetOf(rest) - closed;
    const place = placeOf(from);
    if (place.line !== sourceLine) instr.operandLine = place.line;
    if (JUMPS.has(operator)) {
      instr.operand = rest;
      jumps.push({ target: rest, ...place });
      continue;
    }
    const use = READS.has(operator) ? "value" : "target";
    if (isOperand(rest, named, use, from)) instr.operand = rest;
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
