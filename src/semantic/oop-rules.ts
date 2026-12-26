// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * Rules for the members of a FUNCTION_BLOCK and an INTERFACE that need the
 * declarations only (IEC 61131-3 Ed. 3).
 */

import type {
  AssignmentStatement,
  FunctionBlockDeclaration,
  FunctionCallExpression,
  InterfaceDeclaration,
  MethodDeclaration,
  PropertyDeclaration,
  RepeatStatement,
  Statement,
  Visibility,
} from "../frontend/ast.js";
import { accessorAccess, accessorAccessText } from "./accessor-access.js";
import { walkAST } from "../ast-utils.js";
import { STATE_VARIABLE } from "../il/il-to-st.js";
import type { SourceSpan } from "../types.js";

/** A finding of these rules, located. */
export interface OopProblem {
  message: string;
  span: SourceSpan;
  severity: "error" | "warning";
}

const error = (message: string, span: SourceSpan): OopProblem => ({
  message,
  span,
  severity: "error",
});

const warning = (message: string, span: SourceSpan): OopProblem => ({
  message,
  span,
  severity: "warning",
});

/** The METHODs written in `fb`: no ACTION and no accessor. */
function ownMethods(fb: FunctionBlockDeclaration): MethodDeclaration[] {
  return fb.methods.filter(
    (m) => m.fromAction !== true && m.fromAccessor !== true,
  );
}

const kindOf = (member: MethodDeclaration | PropertyDeclaration): string =>
  member.kind === "MethodDeclaration" ? "Method" : "Property";

/** The interfaces `names` give, with the ones they extend, each once. */
export function interfacesOf(
  names: readonly string[],
  declared: ReadonlyMap<string, InterfaceDeclaration>,
): Set<InterfaceDeclaration> {
  const found = new Set<InterfaceDeclaration>();
  const add = (name: string): void => {
    const iface = declared.get(name.toUpperCase());
    if (iface === undefined || found.has(iface)) return;
    found.add(iface);
    for (const base of iface.extends ?? []) add(base);
  };
  for (const name of names) add(name);
  return found;
}

/** An INTERFACE declares its members PUBLIC, or INTERNAL to its library. */
export function interfaceDeclarationProblems(
  itf: InterfaceDeclaration,
): OopProblem[] {
  const problem = (
    what: string,
    access: Visibility,
    span: SourceSpan,
  ): OopProblem =>
    error(
      `${what} of INTERFACE '${itf.name}' is ${access}; a member of an INTERFACE is PUBLIC or INTERNAL`,
      span,
    );
  return [
    ...itf.methods
      .filter((m) => m.visibility !== "PUBLIC")
      .map((m) =>
        problem(
          `Method '${m.name}'`,
          m.visibility,
          m.prototypeAccess?.span ?? m.sourceSpan,
        ),
      ),
    ...itf.properties.flatMap((p) => {
      if (p.visibility !== "PUBLIC") {
        return [problem(`Property '${p.name}'`, p.visibility, p.sourceSpan)];
      }
      return (["getter", "setter"] as const).flatMap((accessor) => {
        const { visibility } = accessorAccess(p, accessor);
        return p[accessor] === undefined || visibility === "PUBLIC"
          ? []
          : [
              problem(
                `${accessor === "getter" ? "GET" : "SET"} of property '${p.name}'`,
                visibility,
                p.sourceSpan,
              ),
            ];
      });
    }),
  ];
}

/** The members of an INTERFACE are PUBLIC, and so are the METHODs a block gives for them (its PROPERTYs: validatePropertyInterfaces). */
export function interfaceAccessProblems(
  fb: FunctionBlockDeclaration,
  interfaces: ReadonlyMap<string, InterfaceDeclaration>,
  /** An INTERNAL one is a warning: see libraryMayCloseMembers. */
  internalWarns = false,
): OopProblem[] {
  const problems: OopProblem[] = [];
  for (const iface of interfacesOf(fb.implements ?? [], interfaces)) {
    const names = new Set(iface.methods.map((m) => m.name.toUpperCase()));
    for (const member of ownMethods(fb)) {
      if (member.visibility === "PUBLIC" && member.internal !== true) continue;
      const name = member.hiddenName ?? member.name;
      if (name === "" || !names.has(name.toUpperCase())) {
        continue;
      }
      const grade = member.internal === true && internalWarns ? warning : error;
      problems.push(
        grade(
          `Method '${member.name}' of FUNCTION_BLOCK '${fb.name}' is ${member.internal === true ? "INTERNAL" : member.visibility}${unspecifiedAccess(member)}, but INTERFACE '${iface.name}' declares it, whose members are PUBLIC`,
          member.sourceSpan,
        ),
      );
    }
  }
  return problems;
}

/** A redeclared METHOD with the one of the nearest base that has it, when the block knows that one. */
export interface Redeclared {
  own: MethodDeclaration;
  base: MethodDeclaration;
  /** The block that declares `base`. */
  from: string;
}

/** Each block of a chain has its own FB_init, FB_reinit and FB_exit. */
export const isLifecycle = (member: { name: string }): boolean =>
  /^FB_((RE)?INIT|EXIT)$/i.test(member.name);

/** The METHODs of `fb` a base has too. A base's ACTION is no METHOD. */
export function redeclaredMethods(
  fb: FunctionBlockDeclaration,
  bases: readonly FunctionBlockDeclaration[],
): Redeclared[] {
  return ownMethods(fb).flatMap((own) => {
    const upper = own.name.toUpperCase();
    for (const block of bases) {
      const base = ownMethods(block).find(
        (m) => m.name.toUpperCase() === upper,
      );
      if (base !== undefined) return [{ own, base, from: block.name }];
    }
    return [];
  });
}

/** A METHOD that replaces an inherited one carries OVERRIDE; the rule of `iec-3`. */
export function missingOverrideProblems(
  fb: FunctionBlockDeclaration,
  bases: readonly FunctionBlockDeclaration[],
): OopProblem[] {
  return redeclaredMethods(fb, bases)
    .filter(
      ({ own, base }) =>
        !own.isOverride &&
        // A FINAL one is not to be replaced at all
        !base.isFinal &&
        base.visibility !== "PRIVATE" &&
        !isLifecycle(own),
    )
    .map(({ own, from }) =>
      error(
        `Method '${own.name}' of FUNCTION_BLOCK '${fb.name}' replaces the one it inherits from '${from}': IEC 61131-3 requires OVERRIDE`,
        own.sourceSpan,
      ),
    );
}

const accessText = (m: MethodDeclaration | PropertyDeclaration): string =>
  m.internal === true ? "INTERNAL" : m.visibility;

/**
 * A member that replaces a base's keeps its access specifier, written with
 * OVERRIDE or not. PRIVATE over PUBLIC is a warning outside `iec-3`.
 */
export function overrideAccessProblems(
  fb: FunctionBlockDeclaration,
  bases: readonly FunctionBlockDeclaration[],
  iec3: boolean,
  /** Members told of on their own: they replace another library's INTERNAL ones. */
  told: ReadonlySet<MethodDeclaration | PropertyDeclaration> = new Set(),
  /** Whether a program may not give another access than `base`, the text of `from`'s, says. */
  refuses: (from: string, base: string) => boolean = () => iec3,
): OopProblem[] {
  const grade = (own: string, base: string, from: string): typeof error =>
    iec3 || (!(own === "PRIVATE" && base === "PUBLIC") && refuses(from, base))
      ? error
      : warning;
  const pairs: Overridden[] = redeclaredMethods(fb, bases);
  const accessors: OopProblem[] = [];
  for (const own of fb.properties) {
    const found = accessorOverrides(fb, own, bases, grade, told.has(own));
    pairs.push(...found.pairs);
    accessors.push(...found.problems);
  }
  const members = pairs.flatMap(({ own, base, from }) => {
    if (told.has(own)) return [];
    // Under iec-3 the missing OVERRIDE is told; a PRIVATE one is not replaced
    if (own.isOverride !== true && (iec3 || base.visibility === "PRIVATE")) {
      return [];
    }
    const what = `${kindOf(own)} '${own.name}' of FUNCTION_BLOCK '${fb.name}'`;
    if (base.visibility === "PRIVATE") {
      return [
        error(
          `${what} cannot override the one of '${from}', which is PRIVATE to it`,
          own.sourceSpan,
        ),
      ];
    }
    const [ownText, baseText] = [accessText(own), accessText(base)];
    if (ownText === baseText || isLifecycle(own)) return [];
    const why = own.kind === "MethodDeclaration" ? unspecifiedAccess(own) : "";
    const message = `${what} is ${ownText}${why}, the one of '${from}' it overrides is ${baseText}: give both the same access specifier`;
    return [grade(ownText, baseText, from)(message, own.sourceSpan)];
  });
  return [...accessors, ...members];
}

interface Overridden {
  own: MethodDeclaration | PropertyDeclaration;
  base: MethodDeclaration | PropertyDeclaration;
  from: string;
}

/**
 * Each GET and SET of `own` against the nearest one it replaces: the problems
 * of those with a specifier of their own, and the PROPERTYs to compare for the
 * others, one for each different access.
 */
function accessorOverrides(
  fb: FunctionBlockDeclaration,
  own: PropertyDeclaration,
  bases: readonly FunctionBlockDeclaration[],
  grade: (own: string, base: string, from: string) => typeof error,
  /** Only what a PRIVATE accessor refuses is still to be told. */
  privateOnly: boolean,
): { problems: OopProblem[]; pairs: Overridden[] } {
  const problems: OopProblem[] = [];
  const pairs: Overridden[] = [];
  for (const accessor of ["getter", "setter"] as const) {
    if (own[accessor] === undefined) continue;
    const has = (p: PropertyDeclaration): boolean =>
      p.name.toUpperCase() === own.name.toUpperCase() &&
      p[accessor] !== undefined;
    const from = bases.find((b) => b.properties.some(has));
    const base = from?.properties.find(has);
    if (from === undefined || base === undefined) continue;
    const specifier = accessor === "getter" ? "getterAccess" : "setterAccess";
    if (own[specifier] === undefined && base[specifier] === undefined) {
      if (!pairs.some((p) => p.from === from.name)) {
        pairs.push({ own, base, from: from.name });
      }
      continue;
    }
    const ownText = accessorAccessText(accessorAccess(own, accessor));
    const baseText = accessorAccessText(accessorAccess(base, accessor));
    const name = accessor === "getter" ? "GET" : "SET";
    const what = `${name} of property '${own.name}' of FUNCTION_BLOCK '${fb.name}'`;
    const at = own[specifier]?.span ?? own.sourceSpan;
    if (baseText === "PRIVATE") {
      // Refused already against the INTERNAL one further up
      if (
        privateOnly &&
        grade("PUBLIC", "INTERNAL", from.name) === error &&
        bases.some((b) =>
          b.properties.some(
            (p) => has(p) && accessorAccess(p, accessor).internal === true,
          ),
        )
      ) {
        continue;
      }
      problems.push(
        error(
          `${what} cannot override the one of '${from.name}', which is PRIVATE to it`,
          at,
        ),
      );
    } else if (ownText !== baseText && !privateOnly) {
      problems.push(
        grade(
          ownText,
          baseText,
          from.name,
        )(
          `${what} is ${ownText}, the one of '${from.name}' it overrides is ${baseText}: give both the same access specifier`,
          at,
        ),
      );
    }
  }
  // OVERRIDE names the PROPERTY itself, also where no accessor is shared
  if (own.isOverride === true && pairs.length + problems.length === 0) {
    const named = (p: PropertyDeclaration): boolean =>
      p.name.toUpperCase() === own.name.toUpperCase();
    const from = bases.find((b) => b.properties.some(named));
    const base = from?.properties.find(named);
    if (from !== undefined && base?.visibility === "PRIVATE") {
      pairs.push({ own, base, from: from.name });
    }
  }
  return { problems, pairs };
}

/** Why a METHOD written without an access specifier is PROTECTED; empty for any other. */
export function unspecifiedAccess(
  method: MethodDeclaration | undefined,
): string {
  return method?.defaultAccess === true && method.visibility === "PROTECTED"
    ? " (it has no access specifier, which IEC 61131-3 reads as PROTECTED)"
    : "";
}

/** The kind and name of a member, as a message gives them. */
function memberText(member: MethodDeclaration | PropertyDeclaration): string {
  const kind =
    member.kind === "PropertyDeclaration"
      ? "PROPERTY"
      : member.fromAction === true
        ? "ACTION"
        : "METHOD";
  return `${kind} '${member.name}'`;
}

/**
 * One name for a PROPERTY and a METHOD or ACTION, in one block or in a block
 * and its bases. A base's PRIVATE member is not known in the block, and an
 * ABSTRACT one given as another kind is refused with the members to provide.
 * With `propertyHides` a PROPERTY hides a METHOD of a base, with a warning.
 */
export function memberKindClashes(
  fb: FunctionBlockDeclaration,
  bases: readonly FunctionBlockDeclaration[],
  propertyHides: boolean,
): OopProblem[] {
  const problems: OopProblem[] = [];
  const members = (
    block: FunctionBlockDeclaration,
  ): Array<MethodDeclaration | PropertyDeclaration> => [
    ...block.methods.filter((m) => m.fromAccessor !== true),
    ...block.properties,
  ];
  const seen = new Set<string>();
  for (const own of members(fb)) {
    const upper = own.name.toUpperCase();
    if (upper === "" || seen.has(upper)) continue;
    const clash = (m: MethodDeclaration | PropertyDeclaration): boolean =>
      m.name.toUpperCase() === upper && m.kind !== own.kind;
    const beside = members(fb).find(clash);
    if (beside !== undefined) {
      seen.add(upper);
      problems.push(
        error(
          `FUNCTION_BLOCK '${fb.name}' has both ${memberText(own)} and ${memberText(beside)}; rename one of them`,
          beside.sourceSpan,
        ),
      );
      continue;
    }
    for (const base of bases) {
      const inherited = members(base).find(
        (m) => clash(m) && m.visibility !== "PRIVATE",
      );
      if (inherited === undefined) continue;
      if (inherited.isAbstract === true && !fb.isAbstract) break;
      const hides =
        propertyHides &&
        own.kind === "PropertyDeclaration" &&
        inherited.kind === "MethodDeclaration" &&
        inherited.fromAction !== true;
      problems.push(
        (hides ? warning : error)(
          `${memberText(own)} of FUNCTION_BLOCK '${fb.name}' has the name of ${memberText(inherited)} it inherits from '${base.name}'${hides ? ", which it hides" : ""}; rename one of them`,
          own.sourceSpan,
        ),
      );
      break;
    }
  }
  return problems;
}

/**
 * A member named like a variable the block inherits: a PROPERTY is refused, a
 * METHOD hides the variable outside the base. `inherited` gives the block
 * that declares each variable, by upper-case name.
 */
export function inheritedVariableClashes(
  fb: FunctionBlockDeclaration,
  inherited: ReadonlyMap<string, string>,
): OopProblem[] {
  return [...ownMethods(fb), ...fb.properties].flatMap((member) => {
    const from = inherited.get(member.name.toUpperCase());
    if (from === undefined) return [];
    const at = member.sourceSpan;
    const message = `${memberText(member)} of FUNCTION_BLOCK '${fb.name}' has the name of a variable it inherits from '${from}', which it hides; rename one of them`;
    return [
      member.kind === "PropertyDeclaration"
        ? error(message, at)
        : warning(message, at),
    ];
  });
}

/** A variable named like a METHOD or PROPERTY the block inherits hides it. */
export function inheritedMemberClashes(
  fb: FunctionBlockDeclaration,
  bases: readonly FunctionBlockDeclaration[],
): OopProblem[] {
  const inherited = new Map<string, string>();
  for (const base of bases) {
    const methods = base.methods.filter((m) => m.fromAccessor !== true);
    for (const member of [...methods, ...base.properties]) {
      const upper = member.name.toUpperCase();
      if (member.visibility === "PRIVATE" || inherited.has(upper)) continue;
      inherited.set(
        upper,
        `${memberText(member)} it inherits from '${base.name}'`,
      );
    }
  }
  if (inherited.size === 0) return [];
  return fb.varBlocks
    .filter((b) => b.blockType !== "VAR_EXTERNAL")
    .flatMap((b) => b.declarations)
    .flatMap((d) =>
      d.names.flatMap((name, i) => {
        const what = inherited.get(name.toUpperCase());
        return what === undefined
          ? []
          : [
              warning(
                `'${name}' of FUNCTION_BLOCK '${fb.name}' has the name of ${what}, which it hides; rename one of them`,
                d.nameSpans?.[i] ?? d.sourceSpan,
              ),
            ];
      }),
    );
}

/** An ABSTRACT member has no body here. */
export function abstractMemberProblems(
  fb: FunctionBlockDeclaration,
): OopProblem[] {
  const problems: OopProblem[] = [];
  for (const member of [...ownMethods(fb), ...fb.properties]) {
    if (member.isAbstract !== true) continue;
    const what = `${kindOf(member)} '${member.name}' in '${fb.name}'`;
    const body =
      member.kind === "MethodDeclaration"
        ? member.body
        : [...(member.getter ?? []), ...(member.setter ?? [])];
    if (body.length > 0) {
      problems.push(
        error(
          `${what} is ABSTRACT and has statements: a derived block gives it its body.`,
          member.sourceSpan,
        ),
      );
    }
  }
  return problems;
}

/** A PROPERTY of a block has an accessor, as one of an INTERFACE. */
export function accessorlessPropertyProblems(
  fb: FunctionBlockDeclaration,
): OopProblem[] {
  return fb.properties
    .filter(
      (p) => p.name !== "" && p.getter === undefined && p.setter === undefined,
    )
    .map((p) =>
      error(
        `Property '${p.name}' in FUNCTION_BLOCK '${fb.name}' declares no accessor: declare GET and/or SET`,
        p.sourceSpan,
      ),
    );
}

const PROTOTYPE_SECTIONS: readonly string[] = [
  "VAR_INPUT",
  "VAR_OUTPUT",
  "VAR_IN_OUT",
];

/** A METHOD prototype has parameters only. */
export function prototypeProblems(iface: InterfaceDeclaration): OopProblem[] {
  return iface.methods.flatMap((method) =>
    method.varBlocks
      .filter(
        (b) =>
          b.declarations.length > 0 &&
          !PROTOTYPE_SECTIONS.includes(b.blockType),
      )
      .map((b) =>
        error(
          `Method '${method.name}' in INTERFACE '${iface.name}' has a ${b.blockType} section: a prototype declares VAR_INPUT, VAR_OUTPUT and VAR_IN_OUT only`,
          b.sourceSpan,
        ),
      ),
  );
}

/** An INTERFACE named again in one IMPLEMENTS or EXTENDS list adds nothing. */
export function repeatedInterfaceProblems(
  owner: FunctionBlockDeclaration | InterfaceDeclaration,
  interfaces: ReadonlyMap<string, InterfaceDeclaration>,
): OopProblem[] {
  const [names, clause, what] =
    owner.kind === "InterfaceDeclaration"
      ? [owner.extends, "EXTENDS", `INTERFACE '${owner.name}'`]
      : [owner.implements, "IMPLEMENTS", `FUNCTION_BLOCK '${owner.name}'`];
  const seen = new Set<InterfaceDeclaration | string>();
  const problems: OopProblem[] = [];
  for (const name of names ?? []) {
    const upper = name.toUpperCase();
    const key = interfaces.get(upper) ?? upper;
    if (seen.has(key)) {
      problems.push(
        warning(
          `${what} names INTERFACE '${name}' twice in ${clause}; once is enough`,
          owner.sourceSpan,
        ),
      );
    }
    seen.add(key);
  }
  return problems;
}

/** `SUPER()`; the vendor form `SUPER^()` is not held to the standard's rule. */
function isBaseBodyCall(call: FunctionCallExpression): boolean {
  return call.functionName.toUpperCase() === "SUPER" && !call.bareCaret;
}

/** A basic block of an IL body, and the blocks that can run after it. */
interface IlBlock {
  statements: Statement[];
  next: number[];
}

/** The basic blocks of an IL body with jumps, by number, when `loop` runs them. */
function ilBlocks(loop: RepeatStatement): Map<number, IlBlock> | undefined {
  const [select] = loop.body;
  if (
    select?.kind !== "CaseStatement" ||
    select.selector.kind !== "VariableExpression" ||
    select.selector.name.toUpperCase() !== STATE_VARIABLE
  ) {
    return undefined;
  }
  const blocks = new Map<number, IlBlock>();
  for (const { labels, statements } of select.cases) {
    const id = labels[0]?.start;
    if (id?.kind !== "LiteralExpression") return undefined;
    const next: number[] = [];
    for (const stmt of statements) {
      walkAST(stmt, (node) => {
        if (node.kind !== "AssignmentStatement") return;
        const { target, value } = node as AssignmentStatement;
        if (
          target.kind === "VariableExpression" &&
          target.name.toUpperCase() === STATE_VARIABLE &&
          value.kind === "LiteralExpression"
        ) {
          next.push(Number(value.value));
        }
      });
    }
    blocks.set(Number(id.value), { statements, next });
  }
  return blocks;
}

/** Whether block `id` can run again after it has run. */
function runsAgain(id: number, blocks: ReadonlyMap<number, IlBlock>): boolean {
  const seen = new Set<number>();
  const open = [...(blocks.get(id)?.next ?? [])];
  for (let at = open.pop(); at !== undefined; at = open.pop()) {
    if (at === id) return true;
    if (seen.has(at)) continue;
    seen.add(at);
    open.push(...(blocks.get(at)?.next ?? []));
  }
  return false;
}

/**
 * `SUPER()` runs the base's body from the block's own body only, once and not
 * in a loop. Calls on branches that exclude each other count as one.
 */
export function baseBodyCallProblems(
  fb: FunctionBlockDeclaration,
): OopProblem[] {
  if (fb.extends === undefined) return [];
  const problems: OopProblem[] = [];
  const members: Array<[string, Statement[]]> = [
    ...fb.methods.map((m): [string, Statement[]] => [
      m.fromAction === true
        ? `ACTION '${m.name}'`
        : m.fromAccessor === true
          ? `PROPERTY '${m.name.replace(/^__[GS]ET_/, "").slice(fb.name.length + 1)}'`
          : `METHOD '${m.name}'`,
      m.body,
    ]),
    ...fb.actions.map((a): [string, Statement[]] => [
      `ACTION '${a.name}'`,
      a.body,
    ]),
    ...fb.properties.map((p): [string, Statement[]] => [
      `PROPERTY '${p.name}'`,
      [...(p.getter ?? []), ...(p.setter ?? [])],
    ]),
  ];
  for (const [where, body] of members) {
    for (const stmt of body) {
      walkAST(stmt, (node) => {
        if (node.kind !== "FunctionCallExpression") return;
        if (!isBaseBodyCall(node as FunctionCallExpression)) return;
        problems.push(
          error(
            `SUPER() is allowed in the body of FUNCTION_BLOCK '${fb.name}' only, not in its ${where}`,
            node.sourceSpan,
          ),
        );
      });
    }
  }

  // The most calls a path has made before a statement; undefined: none goes on
  type Calls = number | undefined;
  const most = (paths: readonly Calls[]): Calls => {
    const open = paths.filter((p): p is number => p !== undefined);
    return open.length === 0 ? undefined : Math.max(...open);
  };
  const run = (stmts: readonly Statement[], before: Calls): Calls => {
    let calls = before;
    for (const stmt of stmts) {
      if (calls === undefined) return undefined;
      calls = step(stmt, calls);
    }
    return calls;
  };
  /** Refuse each SUPER() in `body`, which runs again and again. */
  const refuseInLoop = (body: readonly Statement[]): boolean => {
    let found = false;
    for (const inner of body) {
      walkAST(inner, (node) => {
        if (
          node.kind !== "FunctionCallExpression" ||
          !isBaseBodyCall(node as FunctionCallExpression)
        ) {
          return;
        }
        found = true;
        problems.push(
          error(
            `SUPER() is not allowed in a loop: the base's body runs once in a call of FUNCTION_BLOCK '${fb.name}'`,
            node.sourceSpan,
          ),
        );
      });
    }
    return found;
  };
  /** The paths of an IL body follow its jumps; only a jump back makes a loop. */
  const runBlocks = (
    blocks: ReadonlyMap<number, IlBlock>,
    calls: number,
  ): Calls => {
    const calling = [...blocks].filter(([, { statements }]) => {
      let found = false;
      for (const stmt of statements) {
        walkAST(stmt, (node) => {
          found ||=
            node.kind === "FunctionCallExpression" &&
            isBaseBodyCall(node as FunctionCallExpression);
        });
      }
      return found;
    });
    if (calling.length === 0) return calls;
    let looped = false;
    for (const [id, { statements }] of calling) {
      if (runsAgain(id, blocks)) looped = refuseInLoop(statements) || looped;
    }
    if (looped) return calls;
    // No block with a call runs twice, so the counts settle
    const before = new Map<number, number>([[0, calls]]);
    const open = [0];
    const reported = problems.length;
    for (let id = open.pop(); id !== undefined; id = open.pop()) {
      const block = blocks.get(id);
      if (block === undefined) continue;
      const after = run(block.statements, before.get(id));
      if (after === undefined) continue;
      for (const next of block.next) {
        const known = before.get(next);
        if (known !== undefined && known >= after) continue;
        before.set(next, after);
        open.push(next);
      }
    }
    problems.length = reported;
    for (const [id, { statements }] of calling) {
      run(statements, before.get(id) ?? 0);
    }
    // The last block leaves the loop
    return before.get(Math.max(...blocks.keys()));
  };
  const step = (stmt: Statement, calls: number): Calls => {
    switch (stmt.kind) {
      case "FunctionCallStatement": {
        const { call } = stmt;
        if (call.kind !== "FunctionCallExpression" || !isBaseBodyCall(call)) {
          return calls;
        }
        if (calls > 0) {
          problems.push(
            error(
              `SUPER() is called twice in the body of FUNCTION_BLOCK '${fb.name}'; the base's body runs once in a call`,
              call.sourceSpan,
            ),
          );
        }
        return calls + 1;
      }
      case "IfStatement": {
        const s = stmt;
        return most([
          run(s.thenStatements, calls),
          ...s.elsifClauses.map((c) => run(c.statements, calls)),
          run(s.elseStatements, calls),
        ]);
      }
      case "CaseStatement": {
        const s = stmt;
        return most([
          ...s.cases.map((c) => run(c.statements, calls)),
          run(s.elseStatements, calls),
        ]);
      }
      case "ForStatement":
      case "WhileStatement":
      case "RepeatStatement": {
        const blocks =
          stmt.kind === "RepeatStatement" ? ilBlocks(stmt) : undefined;
        if (blocks !== undefined) return runBlocks(blocks, calls);
        refuseInLoop(stmt.body);
        return calls;
      }
      case "ReturnStatement":
        return undefined;
      default:
        return calls;
    }
  };
  run(fb.body, 0);
  return problems;
}
