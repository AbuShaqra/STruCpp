// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * Libraries that only declare functions the C++ runtime defines. They hold no
 * code, so they are part of the compiler and need no file: a compile without
 * file access has them too. Which one a program sees is its dialect's choice.
 */
import { BUILTIN_ROLES, type FunctionRole } from "../semantic/memory-roles.js";
import {
  STD_FUNCTIONS_LIBRARY,
  type LibraryFunctionEntry,
  type StlibArchive,
} from "./library-manifest.js";

/** The memory functions of TwinCAT's Tc2_System. */
export const MEMORY_LIBRARY = "twincat3-memory";

const memoryFunction = (
  name: string,
  returnType: string,
  inputs: ReadonlyArray<readonly [name: string, type: string]>,
): LibraryFunctionEntry => {
  const role: FunctionRole | undefined = BUILTIN_ROLES.get(name);
  return {
    name,
    returnType,
    cppName: name,
    parameters: inputs.map(([input, type]) => ({
      name: input.toUpperCase(),
      type,
      direction: "input",
    })),
    ...(role !== undefined ? { role } : {}),
  };
};

const COPY = [
  ["destAddr", "__XWORD"],
  ["srcAddr", "__XWORD"],
  ["n", "UDINT"],
] as const;

const MEMORY: StlibArchive = {
  formatVersion: 1,
  manifest: {
    name: MEMORY_LIBRARY,
    version: "1.0.0",
    parameterShapes: true,
    stringLengthsRecorded: true,
    namespace: "strucpp",
    functions: [
      memoryFunction("MEMCPY", "UDINT", COPY),
      memoryFunction("MEMMOVE", "UDINT", COPY),
      memoryFunction("MEMSET", "UDINT", [
        ["destAddr", "__XWORD"],
        ["fillByte", "USINT"],
        ["n", "UDINT"],
      ]),
      memoryFunction("MEMCMP", "DINT", [
        ["pBuf1", "__XWORD"],
        ["pBuf2", "__XWORD"],
        ["n", "UDINT"],
      ]),
    ],
    functionBlocks: [],
    types: [],
    globals: [],
    headers: [],
    isBuiltin: true,
    standsFor: ["Tc2_System"],
  },
  chunks: [],
  dependencies: [],
};

/** `archive` is one of these, not a library of that name with code of its own: no archive needs to record its use. */
export function isRuntimeLibrary({ manifest, chunks }: StlibArchive): boolean {
  return manifest.name === MEMORY_LIBRARY && chunks.length === 0;
}

/** `archives` without these functions in the bundled list of standard functions, where older compilers wrote them. */
export function withoutRuntimeFunctions(
  archives: readonly StlibArchive[],
): StlibArchive[] {
  return archives.map((archive) => {
    const { manifest } = archive;
    if (
      manifest.name !== STD_FUNCTIONS_LIBRARY ||
      !manifest.functions.some((f) => BUILTIN_ROLES.has(f.name.toUpperCase()))
    ) {
      return archive;
    }
    const functions = manifest.functions.filter(
      (f) => !BUILTIN_ROLES.has(f.name.toUpperCase()),
    );
    return { ...archive, manifest: { ...manifest, functions } };
  });
}

/** The library `name`, where it is one of these; a copy, which the caller may change. */
export function runtimeLibrary(name: string): StlibArchive | undefined {
  return name.toUpperCase() === MEMORY_LIBRARY.toUpperCase()
    ? structuredClone(MEMORY)
    : undefined;
}
