# HANDOFF — where the fork's work stands

Read this before starting work on this fork; keep it current as you work. It holds the *present* state (what is
merged, what is open, what was decided), not a changelog: replace stale entries, delete finished ones. If it
disagrees with the repository, the repository wins and this file is what needs fixing. Keep it short.

The full lists — every open item with its probe, every decision with its date — live in the TC Toolkit repository,
which consumes this compiler: [docs/fork-followups.md](https://github.com/AbuShaqra/TC_PLC_Toolkit/blob/dev/docs/fork-followups.md)
(section "S18" and earlier) and its [ROADMAP.md](https://github.com/AbuShaqra/TC_PLC_Toolkit/blob/dev/ROADMAP.md).
This file is the summary; that file is the detail.

## State (2026-12-03)

- **`development`:** last code change `0ca7eec` (S18 batch B, #242), which the TC Toolkit 0.12.0 release bundles;
  documentation-only merges since (#243–#246).
- **Current work: S18 — paused by the user after batch B (2026-12-02).** Do not resume until asked.
  - Merged: **A** silent wrong values (#241), **B** forms that passed the check and failed g++ (#242).
  - Left, in this order:
    - **C** — 7 false refusals and missing or wrong diagnostics (`GT(x, 5)` with a subrange `x`; a METHOD result
      into a VAR_INPUT ARRAY[*]; a never-bound `f.r.v` initial value faulting at start-up; message wording).
    - **D** — a METHOD with an inline ARRAY result does not parse (the FUNCTION form does).
    - **E–G** — S18's own follow-ups (about 15 listed): E silent wrong values, F passes the check and fails g++, G checks,
      messages and limits.
    - **H** — derived types and interface queries (below).
  - Re-probe E–G on the `development` head before starting them; some may close as C and D land.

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
- **Probes kept only in a session scratchpad are lost.** The S17 triage table and the S18 probe runner lived in the
  session scratchpad and were gone after a container restart, so every item had to be probed again before work could
  resume. Put each item's minimal repro in its record (toolkit `docs/fork-followups.md`), and a lasting one in `tests/`.
- **A merge without a review gets blocked.** Merging #239 straight after opening it was refused by the session's
  safety check; the review then found two blockers. Open the PR, review it (dev-vs-head g++ matrix), fix, recheck,
  then merge.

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

## How work is done here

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
