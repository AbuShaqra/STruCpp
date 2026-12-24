// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2025 Autonomy®
/**
 * STruC++ IL to ST Converter
 *
 * Converts parsed IL instructions into Structured Text source code.
 * The accumulator is the text of the expression it holds; it is written to a
 * temporary only where that expression is read again after a statement or in
 * another basic block. IL with labels/jumps becomes a CASE state machine.
 */

import type { ILCallParam, ILElement, ILInstruction } from "./il-types.js";
import { closingParen } from "./il-detector.js";
import { isPlainLiteral } from "./il-operand.js";

/** Map from IL binary operators to ST operator text. */
const BINARY_OP_MAP: Record<string, string> = {
  AND: "AND",
  ANDN: "AND NOT",
  OR: "OR",
  ORN: "OR NOT",
  XOR: "XOR",
  XORN: "XOR NOT",
  ADD: "+",
  SUB: "-",
  MUL: "*",
  DIV: "/",
  MOD: "MOD",
  EQ: "=",
  NE: "<>",
  GT: ">",
  GE: ">=",
  LT: "<",
  LE: "<=",
};

/** Conversion error. */
export interface ILConvertError {
  message: string;
  line: number;
  column: number;
}

/** Result of IL→ST conversion. */
export interface ILConvertResult {
  /** Generated ST body text */
  stBody: string;
  /** Conversion errors */
  errors: ILConvertError[];
  /** Declarations of the state and of the accumulator's temporaries */
  extraVars?: string;
  /** For each line of `stBody`, the IL source line it comes from (0: none). */
  lineSources?: number[];
  /** `stBody` with each operand marked by the IL line naming it (see markOrigin). */
  markedBody?: string;
}

/**
 * Marks around an operand or operator in generated ST: start, the IL line
 * (an operator's also the IL operand its errors point at), end of that, end.
 */
export const ORIGIN_START = "\u0001";
export const ORIGIN_LINE_END = "\u0002";
export const ORIGIN_END = "\u0003";
/** Between the IL line and the operand of an operator's mark. */
export const ORIGIN_TARGET = "\u0004";

/** After the line in the mark of what a CAL, CALC or CALCN calls. */
export const ORIGIN_CALL = "\u0005";

/** Between the line and the column of a mark that has both. */
export const ORIGIN_COLUMN = ":";

/**
 * `operand` marked with the IL line that names it, so a diagnostic at it can
 * be moved there (see il-transpiler.ts); the marks are removed from the ST.
 * Without `column` the operand is looked for on that line.
 */
function markOrigin(operand: string, line: number, column?: number): string {
  const at =
    column === undefined ? `${line}` : `${line}${ORIGIN_COLUMN}${column}`;
  return `${ORIGIN_START}${at}${ORIGIN_LINE_END}${operand}${ORIGIN_END}`;
}

/** The operator of `instr` as the source writes it. */
function writtenOperator(instr: ILInstruction): string {
  return instr.written ?? instr.operator;
}

/**
 * The ST operator `op` of IL instruction `instr`, marked so that a diagnostic
 * of the operation goes to that instruction: at its operand, else its operator.
 */
function markOperator(op: string, instr: ILInstruction): string {
  const target = instr.operand ?? writtenOperator(instr);
  const line =
    instr.operand === undefined
      ? instr.sourceLine
      : (instr.operandLine ?? instr.sourceLine);
  return `${ORIGIN_START}${line}${ORIGIN_TARGET}${target}${ORIGIN_LINE_END}${op}${ORIGIN_END}`;
}

/** `text` without the marks of {@link markOrigin} and {@link markOperator}. */
export function stripOrigins(text: string): string {
  return text.replace(
    new RegExp(
      `${ORIGIN_START}[^${ORIGIN_LINE_END}]*${ORIGIN_LINE_END}|${ORIGIN_END}`,
      "g",
    ),
    "",
  );
}

/** Generated ST lines, each with the IL source line (`at` when pushed; 0: none). */
class SourcedLines {
  readonly text: string[] = [];
  readonly from: number[] = [];
  at = 0;
  push(...lines: string[]): void {
    for (const line of lines) {
      this.text.push(line);
      this.from.push(this.at);
    }
  }
  insert(index: number, line: string, from: number): void {
    this.text.splice(index, 0, line);
    this.from.splice(index, 0, from);
  }
}

/**
 * The temporaries of the accumulator. Declared INT here; the analysis gives
 * each the type of what it holds (semantic/il-accumulators.ts).
 */
export const ACCUMULATOR_PREFIX = "__IL_ACC";

/**
 * The temporaries of a call's arguments that stand before one given by
 * instructions with statements: read in the order written. The analysis writes
 * the argument itself back for a parameter bound by reference.
 */
export const ARGUMENT_PREFIX = `${ACCUMULATOR_PREFIX}_ARG`;

/** The number of the basic block to run next, in a body with labels or jumps. */
export const STATE_VARIABLE = "__IL_STATE";

/** What the accumulator holds. */
interface Accumulator {
  text: string;
  /** Reading it again gives the same value: made of literals, or a temporary. */
  stable: boolean;
  /** The parentheses and calls inside one another in `text`. */
  depth: number;
  /** The operations made in `text`. */
  length: number;
  /** `text` without its parentheses, when it is operations of one precedence. */
  chain?: { text: string; precedence: string };
  /** No statement has evaluated `text` yet; the instruction it comes from. */
  pending?: { line: number; call: boolean };
}

/** Beyond this depth or length an expression goes on from a temporary. */
const MAX_DEPTH = 60;
const MAX_LENGTH = 200;

/** Operators that associate from the left with one another need no parentheses. */
const PRECEDENCE: Record<string, string> = {
  AND: "AND",
  "AND NOT": "AND",
  OR: "OR",
  "OR NOT": "OR",
  XOR: "XOR",
  "XOR NOT": "XOR",
  "+": "+",
  "-": "+",
  "*": "*",
  "/": "*",
  MOD: "*",
};

/** An `OP(` whose `)` is not reached yet. */
interface Deferred {
  held: Accumulator | undefined;
  /** The ST operator. */
  op: string;
  opening: ILInstruction;
}

const NO_VALUE =
  "The accumulator holds no value here: load one first (LD) on every way to this instruction";

/**
 * Convert parsed IL instructions to ST body text.
 *
 * For straight-line IL (no jumps/labels), uses expression threading.
 * For IL with jumps/labels, generates a CASE-based state machine;
 * `endLabels` are the labels at the end of the body, `hasAccessors` tells
 * that a bare name may be a PROPERTY.
 */
export function convertILToST(
  elements: ILElement[],
  hasControlFlow: boolean,
  endLabels: readonly string[] = [],
  hasAccessors = false,
): ILConvertResult {
  const errors: ILConvertError[] = [];
  const lines = new SourcedLines();
  const names = new Temporaries();
  if (hasControlFlow) {
    convertWithStateMachine(
      elements,
      endLabels,
      lines,
      names,
      errors,
      hasAccessors,
    );
  } else {
    new BlockConverter(lines, names, errors, "  ", hasAccessors).run(
      elements,
      false,
    );
  }
  const declared = [
    ...(hasControlFlow ? [`    ${STATE_VARIABLE} : INT := 0;`] : []),
    ...names.used.map((name) => `    ${name} : INT;`),
  ];
  return {
    stBody: stripOrigins(lines.text.join("\n")),
    markedBody: lines.text.join("\n"),
    errors,
    ...(declared.length > 0 ? { extraVars: declared.join("\n") } : {}),
    lineSources: lines.from,
  };
}

/** The accumulator's temporaries of one body. */
class Temporaries {
  readonly used: string[] = [];
  next(prefix = ACCUMULATOR_PREFIX): string {
    const name = `${prefix}${this.used.length + 1}`;
    this.used.push(name);
    return name;
  }
}

/** How an instruction treats the accumulator it finds. */
function accumulatorUse(elem: ILElement): "reads" | "replaces" | "ignores" {
  if ("kind" in elem && elem.kind === "closeParen") return "reads";
  const instr = elem as ILInstruction;
  switch (instr.operator) {
    case "LD":
    case "LDN":
      return "replaces";
    case "CAL":
    case "JMP":
    case "RET":
      return "ignores";
    case "FUNC_CALL":
      return instr.formalCall === true ? "replaces" : "reads";
    default:
      return "reads";
  }
}

/** Whether `elem` leaves another value in the accumulator. */
function changesAccumulator(elem: ILElement): boolean {
  if ("kind" in elem && elem.kind === "closeParen") return true;
  const { operator } = elem as ILInstruction;
  return (
    ["LD", "LDN", "NOT", "FUNC_CALL"].includes(operator) ||
    BINARY_OP_MAP[operator] !== undefined
  );
}

/** `D#2020-01-02`, `DT#2020-01-02-12:30:00`: the only literals with a `-` between digits. */
const DATE_LITERAL =
  /\b(?:L?DATE_AND_TIME|L?DATE|L?DT|L?D)#\d+-\d+-\d+(?:-\d[\w.:]*)?/gi;

/** `1.5E-3`, `REAL#1E-3`; the `1E` of `16#1E-3` is no number of its own. */
const EXPONENT_LITERAL =
  /(?<![\w#.])(?:L?REAL#[-+]?|[A-Z_]\w*#[-+]?(?=\d[\d_]*\.))?\d[\d_]*(?:\.\d[\d_]*)?E[-+]?\d+/gi;

/** `INT#-5`, `T#1h2m`, `WORD#16#FF`. */
const TYPED_LITERAL = /\b[A-Z_]\w*#[-+]?(?:\d+#)?[\w.:]+/gi;

const QUOTED = /'[^']*'|"[^"]*"/g;

/** `operand` with a name in the place of each literal that can hold a sign. */
function withoutSignedLiterals(operand: string): string {
  return operand
    .replace(/\$./g, "")
    .replace(QUOTED, "x")
    .replace(DATE_LITERAL, "x")
    .replace(EXPONENT_LITERAL, "x")
    .replace(TYPED_LITERAL, "x");
}

/** `operand` is one value or access, which no operator beside it can split. */
function isSingleTerm(operand: string): boolean {
  let rest = withoutSignedLiterals(operand);
  for (let before = ""; before !== rest; ) {
    before = rest;
    rest = rest.replace(/\([^()[\]]*\)|\[[^()[\]]*\]/g, "");
  }
  return !/[-+*/=<>&]|\w\s+\w/.test(rest);
}

/** `operand` is a literal, the same at every reading. */
function isLiteral(operand: string): boolean {
  return (
    /^(?:[-+]?\d[\d_]*(?:\.[\d_]+)?|TRUE|FALSE|NULL|\d+#[0-9A-F_]+)$/i.test(
      operand,
    ) ||
    (/^(?:[-+]?\d|['"]|[A-Z_]\w*#)/i.test(operand) &&
      /^[-+]?x$/.test(withoutSignedLiterals(operand)))
  );
}

/** Whether finding the variable `target` names reads an index or a pointer, or makes a call. */
function isFoundAtRunTime(target: string): boolean {
  return /[[^(]/.test(target.replace(/\[[\s\d,]*\]/g, ""));
}

const CALL =
  /(?<!\w)(?!(?:AND|OR|XOR|NOT|MOD)\b)[A-Z_]\w*\s*\(|[\])^]\s*\(|\.\s*[A-Z_]/i;

/** Whether `text` holds a call or a member, which may be a PROPERTY. */
function mayRunCode(text: string): boolean {
  return CALL.test(stripOrigins(text).replace(/\$./g, "").replace(QUOTED, ""));
}

/** The accumulator held by the temporary `name`. */
function temporary(name: string): Accumulator {
  return { text: name, stable: true, depth: 0, length: 0 };
}

/** Converts the instructions of one basic block, all in one pass. */
class BlockConverter {
  private accumulator: Accumulator | undefined;
  private readonly deferred: Deferred[] = [];
  /** Whether the accumulator an element leaves is read after it. */
  private readAfter: boolean[] = [];

  constructor(
    private readonly lines: SourcedLines,
    private readonly names: Temporaries,
    private readonly errors: ILConvertError[],
    private readonly indent: string,
    /** A name without a path may be a PROPERTY of the POU. */
    private readonly hasAccessors: boolean,
    /** The temporary that holds the accumulator where the block starts. */
    entry?: string,
  ) {
    if (entry !== undefined) this.accumulator = temporary(entry);
  }

  /** The accumulator after `elements`; `readLater` when what follows the block reads it. */
  run(
    elements: readonly ILElement[],
    readLater: boolean,
  ): Accumulator | undefined {
    this.readAfter = [];
    let read = readLater;
    for (let i = elements.length - 1; i >= 0; i--) {
      this.readAfter[i] = read;
      const use = accumulatorUse(elements[i]!);
      if (use !== "ignores") read = use === "reads";
    }
    for (const [i, elem] of elements.entries()) {
      if ("kind" in elem && elem.kind === "closeParen") {
        this.close(elem.sourceLine);
      } else {
        this.convert(elem as ILInstruction, i);
      }
    }
    for (const { opening } of this.deferred) {
      this.error(
        `The parenthesis of ${writtenOperator(opening)} is never closed`,
        opening.sourceLine,
      );
    }
    if (!readLater) this.drop();
    return this.accumulator;
  }

  private error(message: string, line: number): void {
    this.errors.push({ message, line, column: 1 });
  }

  /** The accumulator's text for an instruction that reads it. */
  private value(line: number): string | undefined {
    if (this.accumulator === undefined) this.error(NO_VALUE, line);
    return this.accumulator?.text;
  }

  /** `held` in a temporary when reading its expression again could give another value. */
  settled(held: Accumulator): Accumulator {
    return held.stable ? held : this.kept(held);
  }

  /** `held` in a temporary. */
  private kept(held: Accumulator): Accumulator {
    const name = this.names.next();
    this.lines.push(`${this.indent}${name} := ${held.text};`);
    return temporary(name);
  }

  /** `held` in a temporary when one more operation makes it too deep or too long. */
  private bounded(held: Accumulator): Accumulator {
    if (held.depth < MAX_DEPTH && held.length < MAX_LENGTH) return held;
    this.settleDeferred();
    return this.kept(held);
  }

  /** Write statements: values still to be read are kept first. */
  private emit(index: number, build: (value: string) => string[]): void {
    this.settleHeld(index);
    this.lines.push(
      ...build(this.accumulator?.text ?? "").map((l) => this.indent + l),
    );
    this.evaluated();
  }

  /** A statement evaluated the accumulator. */
  private evaluated(): void {
    delete this.accumulator?.pending;
  }

  /**
   * The accumulator is not read again: a value no statement evaluated yet is
   * written as one, so that its calls run and its operands are checked.
   */
  private drop(): void {
    const held = this.accumulator;
    if (held?.pending === undefined) return;
    const { line, call } = held.pending;
    const at = this.lines.at;
    this.lines.at = line;
    this.settleDeferred();
    if (call) this.lines.push(`${this.indent}${held.text};`);
    else this.kept(held);
    this.lines.at = at;
    this.evaluated();
  }

  private settleDeferred(): void {
    for (const entry of this.deferred) {
      if (entry.held !== undefined) entry.held = this.settled(entry.held);
    }
  }

  private settleHeld(index: number): void {
    this.settleDeferred();
    if (this.accumulator !== undefined && this.readAfter[index] === true) {
      this.accumulator = this.settled(this.accumulator);
    }
  }

  private close(line: number): void {
    const opened = this.deferred.pop();
    if (opened === undefined) {
      this.error("Unexpected closing parenthesis", line);
      return;
    }
    let inner = this.accumulator;
    if (inner === undefined) {
      this.error(
        `The parenthesis of ${writtenOperator(opened.opening)} holds no value`,
        line,
      );
    }
    if (inner === undefined || opened.held === undefined) {
      this.accumulator = opened.held;
      return;
    }
    if (inner.depth >= MAX_DEPTH) {
      this.settleDeferred();
      opened.held = this.settled(opened.held);
      inner = this.kept(inner);
    }
    this.accumulator = this.operation(
      opened.held,
      opened.op,
      opened.opening,
      `(${inner.text})`,
      { stable: inner.stable, depth: inner.depth + 1, length: inner.length },
      line,
    );
  }

  /** `left op right`, where `term` is the text of the operand on the right. */
  private operation(
    held: Accumulator,
    op: string,
    instr: ILInstruction,
    term: string,
    right: Pick<Accumulator, "stable" | "depth" | "length">,
    line: number,
  ): Accumulator {
    const left = this.bounded(held);
    const precedence = PRECEDENCE[op];
    const chained =
      precedence !== undefined && left.chain?.precedence === precedence
        ? left.chain.text
        : undefined;
    const text = `${chained ?? this.operandText(left.text)} ${markOperator(op, instr)} ${term}`;
    return {
      text: `(${text})`,
      stable: left.stable && right.stable,
      depth: Math.max(
        chained !== undefined ? left.depth : left.depth + 1,
        right.depth + 1,
      ),
      length: left.length + right.length + 1,
      ...(precedence !== undefined ? { chain: { text, precedence } } : {}),
      pending: { line, call: false },
    };
  }

  private convert(instr: ILInstruction, index: number): void {
    const { operator: op, operand, sourceLine } = instr;
    this.lines.at = sourceLine;
    const named =
      operand === undefined
        ? undefined
        : markOrigin(operand, instr.operandLine ?? sourceLine);
    // An operand that is an expression of its own stays one term
    const term =
      operand === undefined || named === undefined || isSingleTerm(operand)
        ? named
        : `(${named})`;

    if (op === "FUNC_CALL") {
      this.callFunction(instr);
      return;
    }
    if (op === "LD" || op === "LDN") {
      if (term === undefined || operand === undefined) return;
      this.drop();
      this.accumulator = {
        text: op === "LD" ? named! : `${markOperator("NOT", instr)} ${term}`,
        stable: isLiteral(operand),
        depth: 1,
        length: 1,
        ...(op === "LD" && isPlainLiteral(operand)
          ? {}
          : { pending: { line: sourceLine, call: false } }),
      };
      return;
    }
    if (op === "CAL") {
      if (operand === undefined) return;
      if (this.readAfter[index] !== true) this.drop();
      this.emit(index, () => [this.instanceCall(instr)]);
      return;
    }
    // Handled where the block ends
    if (["JMP", "JMPC", "JMPCN", "RET", "RETC", "RETCN"].includes(op)) {
      if (op !== "JMP" && op !== "RET") {
        this.value(sourceLine);
        this.evaluated();
      }
      return;
    }

    const stOp = BINARY_OP_MAP[op];
    const value = this.value(sourceLine);
    if (stOp !== undefined && instr.openParen === true) {
      this.deferred.push({
        held: this.accumulator,
        op: stOp,
        opening: instr,
      });
      this.accumulator =
        named === undefined || operand === undefined
          ? undefined
          : {
              text: named,
              stable: isLiteral(operand),
              depth: 1,
              length: 1,
              pending: { line: instr.operandLine ?? sourceLine, call: false },
            };
      return;
    }
    if (value === undefined) return;
    if (op === "NOT") {
      const held = this.bounded(this.accumulator!);
      this.accumulator = {
        text: `${markOperator("NOT", instr)} (${held.text})`,
        stable: held.stable,
        depth: held.depth + 1,
        length: held.length + 1,
        pending: { line: sourceLine, call: false },
      };
      return;
    }
    if (operand === undefined) return;
    if (stOp !== undefined) {
      this.accumulator = this.operation(
        this.accumulator!,
        stOp,
        instr,
        term!,
        { stable: isLiteral(operand), depth: 0, length: 0 },
        sourceLine,
      );
      return;
    }

    // ST finds the target of an assignment before it calculates the value
    if (
      isFoundAtRunTime(operand) &&
      !/^(?:[SR]|CALCN?)$/.test(op) &&
      (this.hasAccessors || mayRunCode(value) || mayRunCode(operand))
    ) {
      this.settleDeferred();
      this.accumulator = this.settled(this.accumulator!);
    }
    this.emit(index, (held) => {
      switch (op) {
        case "ST":
          return [`${named} := ${held};`];
        case "ST?":
          return [`${named} ?= ${held};`];
        case "STN":
          return [`${named} := ${markOperator("NOT", instr)} (${held});`];
        case "S":
          // The mark tells the analysis which statement is a set (index.ts anchorIlOperators)
          return [
            `IF ${held} THEN ${named} := ${markOperator("TRUE", instr)}; END_IF;`,
          ];
        case "R":
          return [
            `IF ${held} THEN ${named} := ${markOperator("FALSE", instr)}; END_IF;`,
          ];
        case "CALC":
        case "CALCN":
          // The instructions of an argument run under the condition too
          this.lines.push(
            `${this.indent}IF ${op === "CALC" ? held : `NOT (${held})`} THEN`,
          );
          return [`${this.instanceCall(instr)} END_IF;`];
        default:
          // Implicit FB invocation: assign the accumulator to the named input,
          // then call the FB: `IN CMD_TMR` → CMD_TMR.IN := expr; CMD_TMR();
          // An operand with a call in it is found once
          return isFoundAtRunTime(operand) &&
            (this.hasAccessors || mayRunCode(operand))
            ? [`${named}(${op} := ${held});`]
            : [`${named}.${op} := ${held};`, `${named}();`];
      }
    });
  }

  /** `value` as the left operand of an operator: a loaded expression is one term. */
  private operandText(value: string): string {
    const text = stripOrigins(value);
    return isSingleTerm(text) || closingParen(text, 0) === text.length - 1
      ? value
      : `(${value})`;
  }

  /** The ST call a CAL, CALC or CALCN makes. */
  private instanceCall(instr: ILInstruction): string {
    const args = this.callArguments(instr.callParams ?? []);
    const at = `${instr.operandLine ?? instr.sourceLine}${ORIGIN_CALL}`;
    return `${ORIGIN_START}${at}${ORIGIN_LINE_END}${instr.operand ?? ""}${ORIGIN_END}(${args.texts.join(", ")});`;
  }

  /**
   * The ST of each argument; one given by instructions is what they leave in
   * an accumulator of their own, the statements among them written before.
   */
  private callArguments(params: readonly ILCallParam[]): {
    texts: string[];
    depth: number;
    length: number;
  } {
    const at = this.lines.at;
    let [depth, length] = [0, 0];
    const held = new Map<number, string>();
    /** The arguments a later statement may change, not held in a temporary. */
    let open: { index: number; p: ILCallParam; value: string }[] = [];
    const texts = params.map((p, index) => {
      if (p.instructions === undefined) {
        if (!p.isOutput && p.value !== "" && !isLiteral(p.value)) {
          open.push({
            index,
            p,
            value: markOrigin(p.value, p.line, p.column),
          });
        }
        return argumentText(p);
      }
      const start = this.lines.text.length;
      const known = this.errors.length;
      const value = new BlockConverter(
        this.lines,
        this.names,
        this.errors,
        this.indent,
        this.hasAccessors,
      ).run(p.instructions, true);
      if (value === undefined && this.errors.length === known) {
        this.error(
          `The instructions that give the value of '${p.name ?? ""}' leave none`,
          p.line,
        );
      }
      depth = Math.max(depth, value?.depth ?? 0);
      length += value?.length ?? 0;
      if (this.lines.text.length > start) {
        for (const [i, before] of open.entries()) {
          const name = this.names.next(ARGUMENT_PREFIX);
          const { line, column } = before.p;
          held.set(
            before.index,
            argumentText(before.p, markOrigin(name, line, column)),
          );
          this.lines.insert(
            start + i,
            `${this.indent}${name} := ${before.value};`,
            before.p.line,
          );
        }
        open = [];
      }
      if (value !== undefined && !value.stable) {
        open.push({ index, p, value: value.text });
      }
      return argumentText(p, value?.text ?? "");
    });
    for (const [index, text] of held) texts[index] = text;
    this.lines.at = at;
    return { texts, depth, length };
  }

  /** `F b, c` is F(accumulator, b, c); `F(IN := b)` leaves the accumulator out. */
  private callFunction(instr: ILInstruction): void {
    if (instr.functionName === undefined || instr.callParams === undefined) {
      return;
    }
    // The first instruction may be a function that takes no accumulator
    if (instr.formalCall === true) this.drop();
    if (instr.callParams.some((p) => p.instructions !== undefined)) {
      this.settleDeferred();
    }
    const { texts: args, ...inner } = this.callArguments(instr.callParams);
    let depth = inner.depth + 1;
    let length = inner.length + 1;
    if (instr.formalCall !== true && this.accumulator !== undefined) {
      const held = this.bounded(this.accumulator);
      args.unshift(held.text);
      depth += held.depth;
      length += held.length;
    }
    const text = `${markOrigin(instr.functionName, instr.sourceLine)}(${args.join(", ")})`;
    this.accumulator = {
      text,
      stable: false,
      depth,
      length,
      pending: { line: instr.sourceLine, call: true },
    };
  }
}

// =============================================================================
// Control flow conversion (CASE state machine)
// =============================================================================

interface BasicBlock {
  id: number;
  labels: string[];
  instructions: ILElement[];
}

/** The blocks of a body: one starts at each label and after each jump or return. */
function basicBlocks(
  instructions: readonly ILElement[],
  endLabels: readonly string[],
): BasicBlock[] {
  const blocks: BasicBlock[] = [];
  const start = (labels: string[] = []): BasicBlock => {
    const block = { id: blocks.length, labels, instructions: [] };
    blocks.push(block);
    return block;
  };
  let current = start();
  for (const instr of instructions) {
    if (instr.kind === "closeParen") {
      current.instructions.push(instr);
      continue;
    }
    if (instr.label !== undefined) {
      const labels = [instr.label, ...(instr.moreLabels ?? [])];
      if (current.instructions.length > 0) current = start(labels);
      else current.labels.push(...labels);
    }
    current.instructions.push(instr);
    if (/^(?:JMP|RET)/.test(instr.operator)) current = start();
  }
  // The end of the body, where the last block and a label there lead
  if (current.instructions.length > 0) current = start();
  current.labels.push(...endLabels);
  return blocks;
}

function convertWithStateMachine(
  instructions: readonly ILElement[],
  endLabels: readonly string[],
  lines: SourcedLines,
  names: Temporaries,
  errors: ILConvertError[],
  hasAccessors: boolean,
): void {
  const blocks = basicBlocks(instructions, endLabels);
  const exitId = blocks.length - 1;
  const byLabel = new Map<string, number>();
  for (const block of blocks) {
    for (const label of block.labels) {
      if (!byLabel.has(label.toUpperCase())) {
        byLabel.set(label.toUpperCase(), block.id);
      }
    }
  }
  const lastOf = (block: BasicBlock): ILInstruction | undefined => {
    const last = block.instructions[block.instructions.length - 1];
    return last?.kind === "closeParen" ? undefined : last;
  };
  const targetOf = (instr: ILInstruction): number =>
    byLabel.get(instr.operand?.toUpperCase() ?? "") ?? exitId;
  const successors = blocks.map((block): number[] => {
    if (block.id === exitId) return [];
    const last = lastOf(block);
    const next = block.id + 1;
    switch (last?.operator) {
      case "JMP":
        return [targetOf(last)];
      case "JMPC":
      case "JMPCN":
        return [targetOf(last), next];
      case "RET":
        return [];
      default:
        return [next];
    }
  });

  // Which blocks read the accumulator they are entered with
  const entered = new Set(successors.flat());
  const startsEmpty = !entered.has(0);
  const uses = blocks.map((block) =>
    block.instructions
      .map((instr, i) =>
        // A function that starts the body takes no accumulator
        startsEmpty &&
        block.id === 0 &&
        i === 0 &&
        instr.kind !== "closeParen" &&
        instr.operator === "FUNC_CALL"
          ? "replaces"
          : accumulatorUse(instr),
      )
      .find((use) => use !== "ignores"),
  );
  const reads = uses.map((use) => use === "reads");
  const readsLater = (id: number): boolean =>
    successors[id]!.some((s) => reads[s] === true);
  for (let changed = true; changed; ) {
    changed = false;
    for (let id = blocks.length - 1; id >= 0; id--) {
      if (reads[id] === true || uses[id] !== undefined || !readsLater(id)) {
        continue;
      }
      reads[id] = true;
      changed = true;
    }
  }

  // Blocks entered with one value share its temporary
  const parent = blocks.map((b) => b.id);
  const root = (id: number): number => {
    let at = id;
    while (parent[at] !== at) {
      parent[at] = parent[parent[at]!]!;
      at = parent[at]!;
    }
    return at;
  };
  for (const block of blocks) {
    const readers = successors[block.id]!.filter((s) => reads[s] === true);
    if (
      reads[block.id] === true &&
      !block.instructions.some((e) => changesAccumulator(e))
    ) {
      readers.push(block.id);
    }
    for (const reader of readers) parent[root(reader)] = root(readers[0]!);
  }
  const temporaries = new Map<number, string>();
  const entryOf = (id: number): string | undefined => {
    if (reads[id] !== true) return undefined;
    const key = root(id);
    let name = temporaries.get(key);
    if (name === undefined) {
      name = names.next();
      temporaries.set(key, name);
    }
    return name;
  };
  if (reads[0] === true) {
    const first = blocks
      .find((b) => reads[b.id] === true && uses[b.id] === "reads")
      ?.instructions.find((e) => accumulatorUse(e) === "reads");
    errors.push({
      message: NO_VALUE,
      line: first?.sourceLine ?? instructions[0]?.sourceLine ?? 1,
      column: 1,
    });
  }

  // __IL_STATE is declared as a VAR (persistent class member) because IEC ST
  // doesn't support stack-local declarations inside a body. We must reset it
  // to 0 at the top of each invocation; otherwise the second call sees the
  // exit state from the first call and skips the entire state machine.
  lines.push(
    `  ${STATE_VARIABLE} := 0;`,
    "  REPEAT",
    `    CASE ${STATE_VARIABLE} OF`,
  );
  const go = (id: number): string => `${STATE_VARIABLE} := ${id};`;
  for (const block of blocks) {
    if (block.id === exitId) continue;
    lines.at = 0;
    lines.push(`      ${block.id}:`);
    const last = lastOf(block);
    const entry = entryOf(block.id);
    const later = readsLater(block.id);
    const converter = new BlockConverter(
      lines,
      names,
      errors,
      "        ",
      hasAccessors,
      entry,
    );
    let left = converter.run(block.instructions, later);

    // The transition at the block's last instruction (its jump or return)
    lines.at =
      block.instructions[block.instructions.length - 1]?.sourceLine ?? 0;
    if (later && left !== undefined) {
      const kept = entryOf(successors[block.id]!.find((s) => reads[s])!)!;
      // The condition keeps its own type beside a number the label is reached with
      if (/^(?:JMPCN?|RETCN?)$/.test(last?.operator ?? "")) {
        left = converter.settled(left);
      }
      if (left.text !== kept) {
        lines.push(`        ${kept} := ${left.text};`);
      }
    }
    const value = left?.text ?? "FALSE";
    const condition =
      last?.operator === "JMPCN" || last?.operator === "RETCN"
        ? `NOT (${value})`
        : value;
    switch (last?.operator) {
      case "JMP":
        lines.push(`        ${go(targetOf(last))}`);
        break;
      case "JMPC":
      case "JMPCN":
        lines.push(
          `        IF ${condition} THEN ${go(targetOf(last))}`,
          `        ELSE ${go(block.id + 1)} END_IF;`,
        );
        break;
      case "RET":
        lines.push("        RETURN;");
        break;
      case "RETC":
      case "RETCN":
        lines.push(
          `        IF ${condition} THEN RETURN; END_IF;`,
          `        ${go(block.id + 1)}`,
        );
        break;
      default:
        lines.push(`        ${go(block.id + 1)}`);
        break;
    }
  }

  // Exit state
  lines.at = 0;
  lines.push(
    `      ${exitId}: EXIT;`,
    "    END_CASE;",
    "  UNTIL FALSE END_REPEAT;",
  );
}

// =============================================================================
// Helpers
// =============================================================================

/**
 * The ST of an argument, its value marked with the IL line naming it;
 * `computed` is the value that instructions give.
 */
function argumentText(p: ILCallParam, computed?: string): string {
  const value =
    computed ?? (p.value === "" ? "" : markOrigin(p.value, p.line, p.column));
  if (p.name === undefined) return value;
  const name =
    p.nameAt === undefined
      ? p.name
      : markOrigin(p.name, p.nameAt.line, p.nameAt.column);
  return `${p.negated === true ? "NOT " : ""}${name} ${p.isOutput ? "=>" : ":="} ${value}`;
}
