// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * What a function does to memory, which its signature does not say: the address
 * inputs it writes through and those it only reads. The checks ask for the
 * role, so a library's `SysMemCpy` gets those of the built-in MEMCPY.
 */

/** The parameters each role names; `writes` and `reads` are its addresses. */
const ROLES = {
  "memory-copy": {
    keys: ["destination", "source", "count"],
    writes: ["destination"],
    reads: ["source"],
  },
  "memory-move": {
    keys: ["destination", "source", "count"],
    writes: ["destination"],
    reads: ["source"],
  },
  "memory-set": {
    keys: ["destination", "fill", "count"],
    writes: ["destination"],
    reads: [],
  },
  "memory-compare": {
    keys: ["first", "second", "count"],
    writes: [],
    reads: ["first", "second"],
  },
} as const;

export type MemoryRole = keyof typeof ROLES;

type RoleKey = (typeof ROLES)[MemoryRole]["keys"][number];

/** A function's role and the parameter for each of its keys. */
export interface FunctionRole {
  role: MemoryRole;
  parameters: Partial<Record<RoleKey, string>>;
}

const named = (
  { parameters }: FunctionRole,
  keys: readonly RoleKey[],
): string[] =>
  keys.flatMap((k) => {
    const name = parameters[k];
    return name === undefined ? [] : [name.toUpperCase()];
  });

/** The address inputs a function of `role` writes through, upper-cased. */
export function writtenAddresses(role: FunctionRole): string[] {
  return named(role, ROLES[role.role].writes);
}

/** The address inputs a function of `role` only reads through, upper-cased. */
export function readAddresses(role: FunctionRole): string[] {
  return named(role, ROLES[role.role].reads);
}

/** All address inputs of `role`, upper-cased. */
export function addressInputs(role: FunctionRole): string[] {
  return [...writtenAddresses(role), ...readAddresses(role)];
}

/** What a call does to storage other than its parameters. */
export function memoryEffects(
  role: FunctionRole | undefined,
): { reads: boolean; writes: boolean } | undefined {
  return role === undefined
    ? undefined
    : { reads: true, writes: writtenAddresses(role).length > 0 };
}

/** The inputs of `role` that take a number, each with its built-in's type. */
export function numericInputs(role: FunctionRole): Array<[string, string]> {
  return [
    ...named(role, ["fill"]).map((n): [string, string] => [n, "USINT"]),
    ...named(role, ["count"]).map((n): [string, string] => [n, "UDINT"]),
  ];
}

const copy = { destination: "DESTADDR", source: "SRCADDR", count: "N" };

/** The roles of the built-in functions, by upper-cased name. */
export const BUILTIN_ROLES: ReadonlyMap<string, FunctionRole> = new Map<
  string,
  FunctionRole
>([
  ["MEMCPY", { role: "memory-copy", parameters: copy }],
  ["MEMMOVE", { role: "memory-move", parameters: copy }],
  [
    "MEMSET",
    {
      role: "memory-set",
      parameters: { destination: "DESTADDR", fill: "FILLBYTE", count: "N" },
    },
  ],
  [
    "MEMCMP",
    {
      role: "memory-compare",
      parameters: { first: "PBUF1", second: "PBUF2", count: "N" },
    },
  ],
]);

/** A function with a role, and its inputs and in-outs in declaration order, as positional arguments fill them; upper-cased. */
export interface MemoryFunction {
  role: FunctionRole;
  inputs: readonly string[];
}

/** The built-in `upper` as a {@link MemoryFunction}. */
export function builtinMemoryFunction(
  upper: string,
): MemoryFunction | undefined {
  const role = BUILTIN_ROLES.get(upper);
  return role === undefined
    ? undefined
    : { role, inputs: Object.values(role.parameters) };
}

/** The library FUNCTION `symbol` as one, where its manifest gives it a role. */
export function libraryMemoryFunction(
  symbol:
    | {
        memoryRole?: FunctionRole;
        parameters: ReadonlyArray<{ name: string; isOutput: boolean }>;
      }
    | undefined,
): MemoryFunction | undefined {
  return symbol?.memoryRole === undefined
    ? undefined
    : {
        role: symbol.memoryRole,
        inputs: symbol.parameters
          .filter((p) => !p.isOutput)
          .map((p) => p.name.toUpperCase()),
      };
}

const NO_ADDRESS = new Set(["STRING", "WSTRING", "BOOL", "REAL", "LREAL"]);

/** Records `roles` (library.json) on `functions`; what does not fit them comes back as messages. */
export function giveRoles(
  functions: ReadonlyArray<{
    name: string;
    parameters: ReadonlyArray<{
      name: string;
      direction: string;
      type: string;
      referenceKind?: string;
    }>;
    role?: FunctionRole;
  }>,
  roles: Readonly<Record<string, FunctionRole>>,
): string[] {
  const problems: string[] = [];
  const given = new Set<unknown>();
  for (const [name, role] of Object.entries(roles)) {
    const fn = functions.find(
      (f) => f.name.toUpperCase() === name.toUpperCase(),
    );
    if (fn === undefined) {
      problems.push(`roles: the library has no FUNCTION '${name}'`);
      continue;
    }
    const missing = Object.values(role.parameters).filter(
      (p) =>
        !fn.parameters.some(
          (q) =>
            q.direction === "input" && q.name.toUpperCase() === p.toUpperCase(),
        ),
    );
    if (missing.length > 0) {
      problems.push(`roles: '${name}' has no input '${missing[0]}'`);
      continue;
    }
    if (given.has(fn)) {
      problems.push(`roles: '${name}' has two roles`);
      continue;
    }
    given.add(fn);
    const addresses = addressInputs(role);
    const noAddress = fn.parameters.find(
      (p) =>
        addresses.includes(p.name.toUpperCase()) &&
        (p.referenceKind ?? "none") === "none" &&
        NO_ADDRESS.has(p.type.toUpperCase()),
    );
    if (noAddress !== undefined) {
      problems.push(
        `roles: the input '${noAddress.name}' of '${name}' is a ${noAddress.type}, which holds no address`,
      );
      continue;
    }
    fn.role = role;
  }
  return problems;
}

/** The FUNCTIONs of `archives` with a role, by upper-cased name; the first of a name counts. */
export function libraryMemoryFunctions(
  archives: ReadonlyArray<{
    manifest: {
      functions: ReadonlyArray<{
        name: string;
        role?: FunctionRole;
        parameters: ReadonlyArray<{ name: string; direction: string }>;
      }>;
    };
  }>,
): Map<string, MemoryFunction> {
  const found = new Map<string, MemoryFunction>();
  for (const { manifest } of archives) {
    for (const { name, role: raw, parameters } of manifest.functions) {
      const role = recordedRole(raw);
      const upper = name.toUpperCase();
      if (role === undefined || found.has(upper)) continue;
      found.set(upper, {
        role,
        inputs: parameters
          .filter((p) => p.direction !== "output")
          .map((p) => p.name.toUpperCase()),
      });
    }
  }
  return found;
}

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

/** `raw` (`{"role": "memory-copy", "destination": ...}`) as a role; a text says what is wrong. */
export function parseFunctionRole(raw: unknown): FunctionRole | string {
  if (!isRecord(raw) || typeof raw.role !== "string") {
    return "needs an object with a 'role'";
  }
  const role = (Object.keys(ROLES) as MemoryRole[]).find((r) => r === raw.role);
  if (role === undefined) {
    return `has the unknown role '${raw.role}' (known: ${Object.keys(ROLES).join(", ")})`;
  }
  const keys: readonly RoleKey[] = ROLES[role].keys;
  const parameters: Partial<Record<RoleKey, string>> = {};
  for (const key of keys) {
    const name = raw[key];
    if (typeof name !== "string" || name === "") {
      return `needs '${key}', the name of a parameter, for the role '${role}'`;
    }
    const other = keys.find(
      (k) => parameters[k]?.toUpperCase() === name.toUpperCase(),
    );
    if (other !== undefined) {
      return `gives '${name}' as '${other}' and as '${key}'`;
    }
    parameters[key] = name;
  }
  const extra = Object.keys(raw).find(
    (k) => k !== "role" && !keys.some((known) => known === k),
  );
  return extra === undefined
    ? { role, parameters }
    : `has '${extra}', which the role '${role}' does not have`;
}

/** The role in a manifest's `role`, which may come from a newer compiler: undefined when not known. */
export function recordedRole(raw: unknown): FunctionRole | undefined {
  if (!isRecord(raw) || !isRecord(raw.parameters)) return undefined;
  const parsed = parseFunctionRole({ role: raw.role, ...raw.parameters });
  return typeof parsed === "string" ? undefined : parsed;
}
