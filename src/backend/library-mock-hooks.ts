// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2025 Autonomy®
/**
 * Test-build mock hooks for library function blocks and functions.
 *
 * A `.stlib` carries each function block as pre-generated C++ (its chunk),
 * compiled without the `__mocked_` / `__mock_state_` members and the body
 * guard that a test build gives the project's own function blocks. A test
 * build adds them to every library FB chunk it emits, as text, so that
 * `MOCK`, `MOCK_VERIFY_CALLED` and `MOCK_VERIFY_CALL_COUNT` work on library
 * instances. A normal build emits the chunks unchanged.
 *
 * A function gets a pointer `NAME_mock`, null until a `MOCK_FUNCTION` sets it,
 * which its body calls first instead of running.
 *
 * The rewrite relies on the layout the library compiler emits: a line
 * `class NAME ...` closed by a line `};`, and a body opening with
 * `void NAME::__body() {` or, without one, `void NAME::operator()() {`; for a
 * function, a header `RESULT NAME(...);` and a definition `RESULT NAME(...) {`.
 * A chunk not in that layout is left as it is; {@link libraryChunkTakesMockHooks}
 * tells the test generator so it can refuse a MOCK of it with a diagnostic.
 */

import type { LibraryChunk } from "../library/library-manifest.js";

/** The mock state of a function block, taken back when the next test starts (iec_mock.hpp). */
export const MOCK_STATE_MEMBERS = [
  "    strucpp::MockFlag __mocked_;",
  "    struct { strucpp::MockCount call_count; } __mock_state_;",
] as const;

/** The members a test build adds to a function block class (as for project FBs). */
const MOCK_MEMBERS = [
  "",
  "public:",
  "    // Test mock infrastructure",
  ...MOCK_STATE_MEMBERS,
];

/** The guard a test build puts first in a function block's body. */
const MOCK_GUARD = "    if (__mocked_) { __mock_state_.call_count++; return; }";

/** Escape a name for use in a regular expression. */
function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Where the mock members and the guard go in a function block chunk, or
 * undefined when the chunk is not in the layout this module rewrites.
 */
function hookSites(chunk: LibraryChunk):
  | {
      headerLines: string[];
      classEnd: number;
      cppLines: string[];
      body: number;
    }
  | undefined {
  if (chunk.kind !== "functionBlock") return undefined;
  const name = chunk.name;
  const headerLines = chunk.header.split("\n");
  const classLine = new RegExp(`^class ${escapeRegExp(name)}\\b(?!;)`);
  const start = headerLines.findIndex((l) => classLine.test(l));
  if (start < 0) return undefined;
  const classEnd = headerLines.findIndex((l, i) => i > start && l === "};");
  if (classEnd < 0) return undefined;
  const cppLines = chunk.cpp.split("\n");
  let body = cppLines.indexOf(`void ${name}::__body() {`);
  if (body < 0) body = cppLines.indexOf(`void ${name}::operator()() {`);
  if (body < 0) return undefined;
  return { headerLines, classEnd, cppLines, body };
}

/** The class a function block chunk's class extends first, or undefined. */
export function chunkBaseClass(chunk: LibraryChunk): string | undefined {
  const line = new RegExp(
    `^class ${escapeRegExp(chunk.name)}\\b[^:;]*: (?:public|virtual public) ([\\w:]+)`,
    "m",
  );
  return line.exec(chunk.header)?.[1]?.split("::").pop();
}

/** The pointer to what replaces the library function emitted as `cppName`. */
export function functionMockName(cppName: string): string {
  return `${cppName}_mock`;
}

/** The line that defines a function chunk's function, and its C++ result type. */
function functionSite(
  chunk: LibraryChunk,
): { cppLines: string[]; body: number; result: string } | undefined {
  if (chunk.kind !== "function") return undefined;
  const name = escapeRegExp(chunk.name);
  const definition = new RegExp(`^([A-Za-z_].*?) ${name}\\(.*\\) \\{$`);
  const cppLines = chunk.cpp.split("\n");
  const body = cppLines.findIndex((l) => definition.test(l));
  if (body < 0) return undefined;
  const result = definition.exec(cppLines[body]!)![1]!;
  if (/^(?:void|template|static|inline|extern)\b/.test(result)) {
    return undefined;
  }
  return { cppLines, body, result };
}

/** Whether a test build gives this library function chunk its mock pointer. */
export function libraryFunctionTakesMock(chunk: LibraryChunk): boolean {
  return functionSite(chunk) !== undefined;
}

/** The chunk of a function with its mock pointer; one not in the expected layout as it is. */
export function withFunctionMockHook(chunk: LibraryChunk): LibraryChunk {
  const site = functionSite(chunk);
  if (site === undefined) return chunk;
  const { cppLines, body, result } = site;
  const mock = functionMockName(chunk.name);
  return {
    ...chunk,
    header: `${chunk.header.trimEnd()}\nextern ${result} (*${mock})();\n`,
    cpp: [
      ...cppLines.slice(0, body),
      `${result} (*${mock})() = nullptr;`,
      cppLines[body]!,
      `    if (${mock} != nullptr) return ${mock}();`,
      ...cppLines.slice(body + 1),
    ].join("\n"),
  };
}

/** Whether a chunk already has the hooks (an archive compiled as a test build). */
function hasMockHooks(chunk: LibraryChunk): boolean {
  return /\b__mocked_\b/.test(chunk.header);
}

/**
 * Whether a test build can give this library function block chunk its mock
 * hooks. False for a chunk that is not a function block, or whose C++ is not
 * in the layout the library compiler emits (an archive from another compiler).
 */
export function libraryChunkTakesMockHooks(chunk: LibraryChunk): boolean {
  return hasMockHooks(chunk) || hookSites(chunk) !== undefined;
}

/**
 * The chunk with the test-build mock hooks of a function block: the
 * `__mocked_` / `__mock_state_` members at the end of its class, the guard
 * first in its body, and both members copied by a copy constructor and
 * assignment the chunk defines. Any other chunk, one that has them already
 * or one not in the expected layout, comes back unchanged. `inherited`: its
 * base class has the members, so the chunk gets the guard alone.
 */
export function withLibraryMockHooks(
  chunk: LibraryChunk,
  inherited = false,
): LibraryChunk {
  if (hasMockHooks(chunk)) return chunk;
  const sites = hookSites(chunk);
  if (sites === undefined) return chunk;
  const { headerLines, classEnd, cppLines, body } = sites;
  if (inherited) {
    const guarded = [...cppLines];
    guarded.splice(body + 1, 0, MOCK_GUARD);
    return { ...chunk, cpp: guarded.join("\n") };
  }
  const header = [
    ...headerLines.slice(0, classEnd),
    ...MOCK_MEMBERS,
    ...headerLines.slice(classEnd),
  ].join("\n");

  const name = escapeRegExp(chunk.name);
  const copyCtor = new RegExp(`^${name}::${name}\\(const ${name}& __o\\)$`);
  const assign = new RegExp(
    `^${name}& ${name}::operator=\\(const ${name}& __o\\) \\{$`,
  );
  const cpp: string[] = [];
  let inAssign = false;
  for (let i = 0; i < cppLines.length; i++) {
    const line = cppLines[i]!;
    const prev = i > 0 ? cppLines[i - 1]! : "";
    if (copyCtor.test(prev) && line.startsWith("    : ")) {
      // A self-bound copy lists its members; the mock state goes along.
      cpp.push(
        `${line}, __mocked_(__o.__mocked_), __mock_state_(__o.__mock_state_)`,
      );
      continue;
    }
    if (assign.test(line)) inAssign = true;
    if (inAssign && line === "    return *this;") {
      cpp.push("    __mocked_ = __o.__mocked_;");
      cpp.push("    __mock_state_ = __o.__mock_state_;");
      inAssign = false;
    }
    cpp.push(line);
    if (i === body) cpp.push(MOCK_GUARD);
  }
  return { ...chunk, header, cpp: cpp.join("\n") };
}
