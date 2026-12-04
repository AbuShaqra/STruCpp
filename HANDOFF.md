# HANDOFF — where the fork's work stands

Read this before starting work on this fork; keep it current as you work. It holds the *present* state (what is
merged, what is open, what was decided), not a changelog: replace stale entries, delete finished ones. If it
disagrees with the repository, the repository wins and this file is what needs fixing. Keep it short.

The full lists — every open item with its probe, every decision with its date — live in the TC Toolkit repository,
which consumes this compiler: [docs/fork-followups.md](https://github.com/AbuShaqra/TC_PLC_Toolkit/blob/dev/docs/fork-followups.md)
(section "S18" and earlier) and its [ROADMAP.md](https://github.com/AbuShaqra/TC_PLC_Toolkit/blob/dev/ROADMAP.md).
This file is the summary; that file is the detail.

## State (2026-12-04)

- **`development`:** last code change `87abb60d` (S18 batch G, #255); the TC Toolkit 0.12.0 release bundles batch
  B (`0ca7eec`). Documentation-only merges around it (#243–#248, #250, #252, #254).
- **Current work: S18, next item H; no branch is open (2026-12-04).** A (#241), B (#242), C (#247), D (#249),
  E (#251), F (#253) and G (#255) are merged. G widens compared untyped constants in the function forms (subranges
  and nested selections included), takes the referent for REF/ADR of a REFERENCE TO (TYPE aliases included), types
  REAL behind pointer dereferences through variables, members and alias pointees, gives FB_init pointer-reads their
  own wording, keeps declared spellings for library FUNCTION/FB/METHOD parameters, and supports STRUCT EXTENDS a
  library STRUCT with a C++-renamed field. Reviewer rounds are required for every task and for their follow-ups
  (see How work is done here). Suites: D 8927, E 8938, F 8973, G 8999 passed; only the box-only failures in Traps.
  - Left:
    - **H** — derived types and interface queries (below).
  - Known limits: an FB instance held only in a FUNCTION/METHOD local is not checked (call graph); alias-vs-alias
    of the same C++ target is refused; an exotic `THIS^.r` binding and a shared spelling map can misname a fault
    path; the CONFIGURATION global-initial-value branch of the FB_init order check still uses certain-only
    overlap; a prior-store warning can fire when the reader's own wildcard store overwrites the earlier store.
    From F, not yet covered: `ADR(...)`/address operands of ABS/MAX, SEL/MUX of pointer types whose C++ types
    agree but names differ beyond canonical aliases (DWORD/UDINT, pointer-to-array bounds, alias members), a CASE
    lowered to comparisons by a library-constant label, a POU-local constant in an inline enum, and pointer
    operands of shift/rotate/bitwise functions. From G: a library TYPE alias of REFERENCE TO records no reference
    level in its manifest, so `REF=` and REFERENCE TO arguments reject it; an alias of REF_TO as a store target is
    unchecked (`p : PR; p := 5`); plain aliases stay non-exact (`p : REF_TO DINT; p := REF(aliasOfInt)` accepted);
    G7's library-slot message spelling and G9's typed-`p^` cost are not changed.

## Batch H (user reports and XAE probes, 2026-12-02)

- **Derived FB instance for a `REFERENCE TO <base FB>`.** TwinCAT allows it, so support it in every form. Today an
  FB_init argument (`u : FB_User(m := motor)`, `FB_Motor EXTENDS FB_Base`) passes the check and fails g++
  (`cannot convert 'IEC_REFERENCE_TO<FB_MOTOR>' to 'IEC_REFERENCE_TO<FB_BASE>'`), and `rb REF= motor` and an
  ordinary input are refused ("REFERENCE TO FB_BASE cannot refer to a FB_MOTOR variable").
- **`__QUERYINTERFACE(itfSource, itfDest) : BOOL` and `__QUERYPOINTER(itfSource, pDest) : BOOL`,** behind a dialect
  feature that the toolkit's twincat3 profile turns on. Today `EXTENDS __SYSTEM.IQueryInterface` is already
  "Undefined type", so a project using the pattern cannot be checked at all.
  - Extending `__SYSTEM.IQueryInterface` is opt-in per interface; other interfaces are unaffected.
  - A source that does not extend it: an error in every mode (TwinCAT C0239).
  - `__QUERYINTERFACE` destination that does not extend it: a warning by default, an error under --strict (XAE
    builds it although Beckhoff's page forbids it).
  - `__QUERYPOINTER` destination: must be a typed pointer — `PVOID` or a non-pointer is an error (TwinCAT C0241).
    A pointee that is neither the instance's FB nor one of its bases: a warning by default, an error under --strict
    (XAE accepts it silently).
  - A failed call returns FALSE and sets the destination to 0, even when it held a valid value — for
    `__QUERYINTERFACE` from Beckhoff's own example (not seen on a runtime), for `__QUERYPOINTER` seen online with a
    null source. Success: `__QUERYPOINTER` gives `ADR(instance)`, also through a pointer to a base FB.
  - Derived → base interface assignment already works; base → derived is refused, as in TwinCAT.

## Traps

Things that cost real time or effort and could catch the next session. One entry each: what happened, what it cost,
what to do instead. Delete an entry once the trap itself is gone.

- **Two test runs in one worktree corrupt each other.** Vitest's globalSetup rewrites `dist/` non-atomically, so an
  overlapping second run reads a half-written build and fails at random (found in S16 batch D, #224). Run one suite
  at a time per worktree; use a second worktree for a parallel run.
- **A merge without a review gets blocked.** Merging #239 straight after opening it was refused by the session's
  safety check; the review then found two blockers. Open the PR, review it (dev-vs-head g++ matrix), fix, recheck,
  then merge.
- **Two g++ tests fail on this box on clean HEAD.** `tests/integration/runtime-signatures.test.ts` derives no
  signatures from g++ 15's candidate text, and the `STRUCPP_NO_BOUNDS_CHECK` case of `array-index-fault-e2e`
  aborts because this libstdc++ enforces `std::array` assertions (a trivial out-of-bounds program aborts too).
  Check them in a clean worktree before blaming a change; cap vitest at `--minWorkers=1 --maxWorkers=2` on this
  4-core box.

## Decisions in force (user)

- **Errors vs warnings:** an error in default mode only where the code is invalid **and** failed g++ or ran wrong on
  `development`. Otherwise a warning by default and an error under iec-3 / `--strict`. Also user rules: nothing that
  ran right changes value or becomes an error, and every diagnostic has distinct text.
- **S18 U1–U3 (2026-12-02):** a negative untyped ROL/ROR input rotates in the target's width, with a warning (an
  error under iec-3 / --strict); FB_init order is kept, with a warning (an error under --strict) when an FB_init reads a global a
  later instance's FB_init stores; SQRT etc. of an integer converts to LREAL (error under iec-3 / --strict).
- **Comparisons (2026-12-02):** an untyped constant ROL/ROR or shift in a comparison takes the other operand's width
  when it is wider than 16 bits.
- **Evaluation order (2026-12-01):** where `development`'s order was the C++ compiler's choice (`a[FH()] := FG()`,
  `a[g] := FG()`, `b[fb.k] := fb.M()`, `p(q => D[g])`), keep `development`'s value and make the order explicit.
- **Limits kept on purpose (2026-12-02):** a library interface reached twice (a diamond) stays refused; the inline
  ARRAY result warning is silenced by the `inline_array_result` feature.
- **Release note owed:** libraries built since #238/#240 carry `cppName`/`returnArray` manifest fields that older
  compilers ignore. Parked: a library METHOD slot mixing a renamed and an unrenamed name (no minimal repro).
- **Upstream sync (user, 2026-12-03): cherry-pick only, never a merge** from `Autonomy-Logic/STruCpp`
  `development` (`8221b679`; 62 commits past the divergence, 38 conflicts on a straight merge). Clean picks:
  `511727ca` (CI on development), `833d11c4` + `53df2b32` (SBOM dependency overrides; regenerate the lock),
  `34fc654f` (SBOM pipeline), `53bf7e33` (VSCE publish gate). Two conformance bugs were ported in C (#247), the
  commits conflicting: `LIMIT(MN, IN, MX)` with MN > MX returned MN (`3a2d38fd`, a runtime hunk); a STRING literal
  over 254 was cut in expressions (`LEN`, `CONCAT`, `LEFT` gave 254; `3e0743b3`'s wrapping).
  The rest of upstream 0.8.1's conformance suite passes on our head. Upstream allows reading an FB's internal VARs
  from outside; this fork refuses (feature difference, not a fix).

## How work is done here

- Every completed task gets an independent reviewer agent (fresh context, read-only brief) before it is called
  done, and any follow-up work caused by its findings gets its own reviewer as well (user, 2026-12-03). Record the
  result in the PR or the final report.
- One PR per batch, from a `fix/s<N>-<topic>` branch into `development`, squash-merged after a review and a recheck.
  This is how every PR since #223 was made. **Decided (user, 2026-12-03):** the "Autonomy development rules" in
  CLAUDE.md are the upstream author's process (Jira-keyed `feature/`/`bugfix/` branches, MisterFlow, a confirmation
  before each commit/push/PR/merge); they do not apply to work on this fork. CLAUDE.md stays unchanged, close to
  upstream; its build, architecture and code conventions still apply.
- `development` has no CI. Before opening a PR run `npm run lint`, `npm run format:check`, `npm run typecheck`,
  `npm run build` and `npm run test:coverage`, with g++ installed (a skipped g++ test is not a pass).
- Every behaviour change is checked as a matrix: the `development` head vs the PR head, in default, iec-3 and
  `--strict`, built with g++ and run where the check passes.
- Owed by the user: the manual test of the merged S13–S18 work (the toolkit's HANDOFF.md tracks which parts).
