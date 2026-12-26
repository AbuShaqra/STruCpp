// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * METHODs and PROPERTYs whose C++ types differ from those of the INTERFACE
 * member they stand for, or of the base block's member they redeclare, and
 * METHODs with inputs or outputs the INTERFACE's does not have. Such an
 * interface member is overridden in an adapter class between the interface and
 * the block, which converts the values and gives the others; a result type that differs is told
 * apart by a defaulted `own_type<T>` parameter, as C++ does not overload on it.
 */

import type {
  CompilationUnit,
  InterfaceDeclaration,
  MethodDeclaration,
  PropertyDeclaration,
  TypeReference,
} from "../frontend/ast.js";
import {
  matchedParameters,
  signatureParams,
} from "../semantic/differing-signatures.js";

type Block = CompilationUnit["functionBlocks"][number];

/** A block's base, nearest first; a library's as its archive records it. */
export interface BlockAncestor {
  name: string;
  cppName: string;
  methods: readonly MethodDeclaration[];
  properties: readonly PropertyDeclaration[];
  implements?: readonly string[];
}

/** An interface member that a block provides with other types. */
export type AdaptedMember =
  | {
      kind: "method";
      wanted: MethodDeclaration;
      provided: MethodDeclaration;
      from: BlockAncestor;
    }
  | {
      kind: "property";
      wanted: PropertyDeclaration;
      /** GET and SET may come from two levels. */
      getter?: ProvidedAccessor;
      setter?: ProvidedAccessor;
    };

/** The nearest declaration of an accessor. */
export interface ProvidedAccessor {
  provided: PropertyDeclaration;
  from: BlockAncestor;
}

export interface SignatureAdapter {
  /** The interface in the block's base clause. */
  base: string;
  /** More of them, whose members it overrides too. */
  others?: string[];
  /** It derives from the block's base as well, which overrides the same members. */
  onBlock?: true;
  members: Array<{ owner: InterfaceDeclaration; member: AdaptedMember }>;
}

export interface SignaturePlan {
  /** `M.NAME` and `P.NAME` of the members with more than one result type. */
  tagged: ReadonlySet<string>;
  /** By upper-cased block name. */
  adapters: ReadonlyMap<string, SignatureAdapter[]>;
}

export function planSignatures(
  ast: CompilationUnit,
  ancestorsOf: (fb: Block) => BlockAncestor[],
  /** The interfaces in the block's C++ base clause. */
  ownInterfaces: (fb: Block) => string[],
  cppType: (type: TypeReference) => string,
): SignaturePlan {
  const interfaces = new Map(
    ast.interfaces.map((i) => [i.name.toUpperCase(), i]),
  );
  /** `roots` with the interfaces they extend, each once. */
  const reach = (roots: readonly string[]): InterfaceDeclaration[] => {
    const found = new Set<InterfaceDeclaration>();
    const visit = (name: string): void => {
      const itf = interfaces.get(name.toUpperCase());
      if (itf === undefined || found.has(itf)) return;
      found.add(itf);
      (itf.extends ?? []).forEach(visit);
    };
    roots.forEach(visit);
    return [...found];
  };
  const tagged = new Set<string>();
  const adapters = new Map<string, SignatureAdapter[]>();
  for (const fb of ast.functionBlocks) {
    if (fb.extends === undefined && fb.implements === undefined) continue;
    const chain: BlockAncestor[] = [
      { ...fb, cppName: fb.name },
      ...ancestorsOf(fb),
    ];
    const results = new Map<string, string>();
    const result = (key: string, type: TypeReference | undefined): void => {
      const text = type === undefined ? "void" : cppType(type);
      const known = results.get(key);
      if (known === undefined) results.set(key, text);
      else if (known !== text) tagged.add(key);
    };
    for (const owner of [
      ...chain,
      ...reach(chain.flatMap((c) => c.implements ?? [])),
    ]) {
      for (const m of owner.methods) {
        if (m.fromAction === true || m.fromAccessor === true) continue;
        result(`M.${m.name.toUpperCase()}`, m.returnType);
      }
      for (const p of owner.properties) {
        result(`P.${p.name.toUpperCase()}`, p.type);
      }
    }

    const done = new Set<object>();
    /** Whether a base stands for `owner` and provides the member: its override is the one there is. */
    const settled = (
      owner: InterfaceDeclaration,
      provides: (c: BlockAncestor) => boolean,
    ): boolean =>
      chain.slice(1).some((c) => reach(c.implements ?? []).includes(owner)) &&
      chain.slice(1).some(provides);
    const own: SignatureAdapter[] = [];
    for (const base of ownInterfaces(fb)) {
      const members: SignatureAdapter["members"] = [];
      for (const owner of reach([base])) {
        for (const wanted of owner.methods) {
          const upper = wanted.name.toUpperCase();
          const provides = (c: BlockAncestor): boolean =>
            c.methods.some(
              (m) => m.fromAction !== true && m.name.toUpperCase() === upper,
            );
          const from = chain.find(provides);
          const provided = from?.methods.find(
            (m) => m.fromAction !== true && m.name.toUpperCase() === upper,
          );
          if (from === undefined || provided === undefined) continue;
          const have = signatureParams(provided);
          const matched = matchedParameters(have, signatureParams(wanted));
          if (
            done.has(wanted) ||
            settled(owner, provides) ||
            matched === undefined ||
            have.every((p, i) => {
              const w = matched[i];
              return (
                w !== undefined &&
                (p.blockType !== "VAR_INPUT" ||
                  w.blockType !== "VAR_INPUT" ||
                  cppType(p.type) === cppType(w.type))
              );
            })
          ) {
            continue;
          }
          done.add(wanted);
          members.push({
            owner,
            member: { kind: "method", wanted, provided, from },
          });
        }
        for (const wanted of owner.properties) {
          const upper = wanted.name.toUpperCase();
          const provides = (c: BlockAncestor): boolean =>
            c.properties.some((p) => p.name.toUpperCase() === upper);
          const nearest = (
            has: "getter" | "setter",
          ): ProvidedAccessor | undefined => {
            for (const from of chain) {
              const provided = from.properties.find(
                (p) => p.name.toUpperCase() === upper && p[has] !== undefined,
              );
              if (provided !== undefined) return { provided, from };
            }
            return undefined;
          };
          const getter = wanted.getter && nearest("getter");
          const setter = wanted.setter && nearest("setter");
          if (
            done.has(wanted) ||
            settled(owner, provides) ||
            ![getter, setter].some(
              (a) =>
                a !== undefined &&
                cppType(wanted.type) !== cppType(a.provided.type),
            )
          ) {
            continue;
          }
          done.add(wanted);
          members.push({
            owner,
            member: {
              kind: "property",
              wanted,
              ...(getter !== undefined ? { getter } : {}),
              ...(setter !== undefined ? { setter } : {}),
            },
          });
        }
      }
      if (members.length > 0) own.push({ base, members });
    }
    if (own.length > 0) {
      adapters.set(
        fb.name.toUpperCase(),
        withOneOverrider(own, reach(chain.slice(1).flatMap(implementedBy))),
      );
    }
  }
  return { tagged, adapters };
}

const implementedBy = (c: BlockAncestor): readonly string[] =>
  c.implements ?? [];

/**
 * `adapters` in one class where an interface declares a member again: C++
 * wants one class to override both, after `inherited`'s of the block's base.
 */
function withOneOverrider(
  adapters: SignatureAdapter[],
  inherited: readonly InterfaceDeclaration[],
): SignatureAdapter[] {
  const keyOf = ({ kind, wanted }: AdaptedMember): string =>
    `${kind} ${wanted.name.toUpperCase()}`;
  const names = adapters.map(
    (a) => new Set(a.members.map(({ member }) => keyOf(member))),
  );
  const all = new Set(names.flatMap((n) => [...n]));
  const onBlock = inherited.some(
    (i) =>
      i.methods.some((m) => all.has(`method ${m.name.toUpperCase()}`)) ||
      i.properties.some((p) => all.has(`property ${p.name.toUpperCase()}`)),
  );
  const repeated = names.reduce((n, own) => n + own.size, 0) > all.size;
  const [first, ...rest] = adapters;
  if (first === undefined || (!onBlock && !repeated)) return adapters;
  return [
    {
      base: first.base,
      others: rest.map((a) => a.base),
      members: adapters.flatMap((a) => a.members),
      ...(onBlock ? { onBlock: true as const } : {}),
    },
  ];
}

/** The class between a block and the interface `base` of its base clause. */
export function adapterName(block: string, base: string): string {
  return `${block}__${base}`;
}
