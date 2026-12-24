// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * Rules for the members of a FUNCTION_BLOCK and an INTERFACE that need the
 * declarations only (IEC 61131-3 Ed. 3).
 */

import type {
  CaseStatement,
  ForStatement,
  FunctionBlockDeclaration,
  FunctionCallExpression,
  FunctionCallStatement,
  IfStatement,
  InterfaceDeclaration,
  MethodDeclaration,
  PropertyDeclaration,
  RepeatStatement,
  Statement,
  WhileStatement,
} from "../frontend/ast.js";
import { walkAST } from "../ast-utils.js";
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
function interfacesOf(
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

/** The members of an INTERFACE are PUBLIC, and so are the ones a block gives for them. */
export function interfaceAccessProblems(
  fb: FunctionBlockDeclaration,
  interfaces: ReadonlyMap<string, InterfaceDeclaration>,
): OopProblem[] {
  const problems: OopProblem[] = [];
  for (const iface of interfacesOf(fb.implements ?? [], interfaces)) {
    for (const [own, required] of [
      [ownMethods(fb), iface.methods],
      [fb.properties, iface.properties],
    ] as const) {
      const names = new Set(required.map((m) => m.name.toUpperCase()));
      for (const member of own) {
        if (member.visibility === "PUBLIC") continue;
        if (member.name === "" || !names.has(member.name.toUpperCase())) {
          continue;
        }
        problems.push(
          error(
            `${kindOf(member)} '${member.name}' of FUNCTION_BLOCK '${fb.name}' is ${member.visibility}${member.kind === "MethodDeclaration" ? unspecifiedAccess(member) : ""}, but INTERFACE '${iface.name}' declares it, whose members are PUBLIC`,
            member.sourceSpan,
          ),
        );
      }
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

/** The METHODs of `fb` a base has too. A base's ACTION is no METHOD. */
export function redeclaredMethods(
  fb: FunctionBlockDeclaration,
  bases: readonly FunctionBlockDeclaration[],
): Redeclared[] {
  return ownMethods(fb).flatMap((own) => {
    const upper = own.name.toUpperCase();
    // Each block of a chain has its own FB_init, FB_reinit and FB_exit
    if (/^FB_(RE)?INIT$|^FB_EXIT$/.test(upper)) return [];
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
    .filter(({ own, base }) => !own.isOverride && base.visibility !== "PRIVATE")
    .map(({ own, from }) =>
      error(
        `Method '${own.name}' of FUNCTION_BLOCK '${fb.name}' replaces the one it inherits from '${from}': IEC 61131-3 requires OVERRIDE`,
        own.sourceSpan,
      ),
    );
}

const accessText = (m: MethodDeclaration | PropertyDeclaration): string =>
  m.internal === true ? "INTERNAL" : m.visibility;

/** An OVERRIDE keeps the base's access specifier: an error in `iec-3`, a warning elsewhere. */
export function overrideAccessProblems(
  fb: FunctionBlockDeclaration,
  bases: readonly FunctionBlockDeclaration[],
  iec3: boolean,
): OopProblem[] {
  type Pair = {
    own: MethodDeclaration | PropertyDeclaration;
    base: MethodDeclaration | PropertyDeclaration;
    from: string;
  };
  const pairs: Pair[] = redeclaredMethods(fb, bases);
  for (const own of fb.properties) {
    for (const block of bases) {
      const base = block.properties.find(
        (p) => p.name.toUpperCase() === own.name.toUpperCase(),
      );
      if (base === undefined) continue;
      pairs.push({ own, base, from: block.name });
      break;
    }
  }
  return pairs.flatMap(({ own, base, from }) => {
    if (own.isOverride !== true) return [];
    const what = `${kindOf(own)} '${own.name}' of FUNCTION_BLOCK '${fb.name}'`;
    if (base.visibility === "PRIVATE") {
      return [
        error(
          `${what} cannot override the one of '${from}', which is PRIVATE to it`,
          own.sourceSpan,
        ),
      ];
    }
    if (accessText(own) === accessText(base)) return [];
    const why = own.kind === "MethodDeclaration" ? unspecifiedAccess(own) : "";
    const message = `${what} is ${accessText(own)}${why}, the one of '${from}' it overrides is ${accessText(base)}: give both the same access specifier`;
    return [(iec3 ? error : warning)(message, own.sourceSpan)];
  });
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
 */
export function memberKindClashes(
  fb: FunctionBlockDeclaration,
  bases: readonly FunctionBlockDeclaration[],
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
      problems.push(
        error(
          `${memberText(own)} of FUNCTION_BLOCK '${fb.name}' has the name of ${memberText(inherited)} it inherits from '${base.name}'; rename one of them`,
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
    for (const member of [...ownMethods(base), ...base.properties]) {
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

/** An ABSTRACT member has no body here, and a derived block can reach it to give one. */
export function abstractMemberProblems(
  fb: FunctionBlockDeclaration,
): OopProblem[] {
  const problems: OopProblem[] = [];
  for (const member of [...ownMethods(fb), ...fb.properties]) {
    if (member.isAbstract !== true) continue;
    const what = `${kindOf(member)} '${member.name}' in '${fb.name}'`;
    if (member.visibility === "PRIVATE") {
      problems.push(
        error(
          `${what} cannot be both ABSTRACT and PRIVATE: no derived block can give it a body.`,
          member.sourceSpan,
        ),
      );
    }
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
      ? [
          (owner as InterfaceDeclaration).extends,
          "EXTENDS",
          `INTERFACE '${owner.name}'`,
        ]
      : [
          (owner as FunctionBlockDeclaration).implements,
          "IMPLEMENTS",
          `FUNCTION_BLOCK '${owner.name}'`,
        ];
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
  const step = (stmt: Statement, calls: number): Calls => {
    switch (stmt.kind) {
      case "FunctionCallStatement": {
        const { call } = stmt as FunctionCallStatement;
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
        const s = stmt as IfStatement;
        return most([
          run(s.thenStatements, calls),
          ...s.elsifClauses.map((c) => run(c.statements, calls)),
          run(s.elseStatements, calls),
        ]);
      }
      case "CaseStatement": {
        const s = stmt as CaseStatement;
        return most([
          ...s.cases.map((c) => run(c.statements, calls)),
          run(s.elseStatements, calls),
        ]);
      }
      case "ForStatement":
      case "WhileStatement":
      case "RepeatStatement": {
        const { body } = stmt as
          | ForStatement
          | WhileStatement
          | RepeatStatement;
        for (const inner of body) {
          walkAST(inner, (node) => {
            if (
              node.kind === "FunctionCallExpression" &&
              isBaseBodyCall(node as FunctionCallExpression)
            ) {
              problems.push(
                error(
                  `SUPER() is not allowed in a loop: the base's body runs once in a call of FUNCTION_BLOCK '${fb.name}'`,
                  node.sourceSpan,
                ),
              );
            }
          });
        }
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
