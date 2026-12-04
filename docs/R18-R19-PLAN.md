# R18 / R19 — compiler work plan (2026-12-04)

Companion to the toolkit plans in `tc-plc-toolkit/docs/superpowers/specs/2026-12-04-r18-unit-test-framework.md` and
`...-r19-st-git-diffs.md`. R18 needs compiler work; R19 needs none.

## R18 — what the fork must add

### 1. Machine-readable test results: `--test --json`
- One JSON document on stdout, no human text; diagnostics on stderr. No ANSI, stable ordering
  (test-file order, TEST declaration order), UTF-8.
- Schema (`schemaVersion: 1`):
  ```json
  {
    "schemaVersion": 1,
    "files": [{
      "path": "Tests/Counter.test.st",
      "tests": [{
        "name": "counts each call",
        "line": 6,
        "status": "passed | failed | skipped | faulted",
        "durationMs": 0,
        "failures": [{ "line": 9, "message": "...", "assertion": "ASSERT_EQ(c.count, 2)" }]
      }]
    }],
    "diagnostics": [{ "file": "src.st", "line": 3, "column": 5, "severity": "error", "message": "..." }],
    "summary": { "files": 1, "tests": 2, "passed": 1, "failed": 1, "skipped": 0, "faulted": 0 }
  }
  ```
- Exit codes: `0` all passed (skips allowed), `1` a test failed or faulted, `2` compile/usage/link failure.
- `durationMs` whole milliseconds; a run-time fault is `faulted` with the fault message and the TEST line.
- The generated C++ test runner already knows every test and assertion location (`src/testing`, the CLI test
  path `runTestMode`); JSON emission is a reporting change, not a new runner.

### 2. Discovery: `--list-tests --json`
- Parse and validate the given test files and sources without g++ or execution; same schema shape, tests without
  status/duration, plus `diagnostics`.
- Works with no C++ toolchain; exit `0` when the files parse, `2` on errors. This is what the toolkit's Test
  Explorer calls on open and on change.

### 3. Test-mode parity for internal members
- Upstream Autonomy-Logic/STruCpp does not refuse external access to an FB's internal `VAR`/`VAR_TEMP`; this fork
  does. Tests must behave like upstream without weakening production.
- In the test analysis path only (`analyzeTestFile` and the CLI `--test` compile), set an
  `allowInternalAccess` flag the analyzer/type-checker consult at the two refusal sites
  (`analyzer.ts` internal-member check and `type-checker.ts` member access).
- Scope: read **and write** internal members of POUs compiled from the project's own sources. Library FBs stay
  refused (another team's implementation; the archive exposes only its public surface). Normal `compile()` and
  library builds are unchanged.
- Generated C++ already exposes the members, so no codegen change. Colliding/mangled member names resolve through
  the ST symbol table exactly as inside the POU.

### 4. Documentation and tests
- Update `docs/TESTING.md` (test files are sidecars; internal access in tests; JSON report) and `docs/CLI.md`
  (`--json`, `--list-tests`).
- Tests: JSON schema (passed/failed/skipped/faulted, assertions, line numbers, exit codes); list mode without g++;
  internal read/write in a TEST; the same access still refused in a normal source; a library FB's internal member
  still refused from a test; no change to `compile()` output or the full suite.
- Gates: `npm run lint`, `typecheck`, `build`, `test:coverage` (the two known environment failures excepted).

## R19 — fork work

**None.** R19 is a toolkit feature: it reads TwinCAT XML with the toolkit's own model and runs `git show`; the
compiler is not involved. No fork commit is expected. If a future on-PLC test runner is added (R18.2), it is a
separate fork item.

## Sequencing

1. R18.1 `--test --json` + `--list-tests --json` (independent; needed by the toolkit).
2. R18.2 test-mode parity (independent; can land in the same PR or right after).
3. The toolkit R18 side then builds against the vendored compiler; R19 proceeds in parallel with no dependency.

Acceptance: the toolkit can run and list tests with the new compiler, and a test that reads/writes a same-project
FB internal variable compiles and runs while production and library access stay refused.
