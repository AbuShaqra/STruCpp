# Jobs for parallel workers

Your job is named in your prompt: a FIX job (packages), a HUNT job or a REVIEW job. Each has its own rules below.

# FIX jobs

You fix ONE package of the list below, named in your prompt, in the STruC++ compiler (TypeScript, IEC 61131-3 ST to C++17).

## Set up
1. `git fetch -q origin <base> && git checkout -q -B <your branch> origin/<base>` (both names are in your prompt), then `npm ci && npm run build`. Push your branch once right after creating it, so that it is visible that you work.
2. Do not read HANDOFF.md whole (it is very large): use `grep -n` in it for the names you work on. CLAUDE.md's "Autonomy development rules" about Jira, MisterFlow and asking before a commit do not apply here; its code rules do.

## For every item
1. Write the smallest program that shows it and run it: `node dist/node/cli.js file.st -o out.cpp` (see `--help`; `--dialect` selects a profile, `dialects/twincat3.json` is the TwinCAT add-on; `tests/integration/*-e2e.test.ts` show how a test compiles with g++ and runs). If it already works, say so and go on.
2. Find the root cause and fix it there: no special case for the example. Look for the same fault in sibling forms: FUNCTION, FUNCTION_BLOCK, METHOD, PROGRAM, PROPERTY, ACTION; global, member, element, alias type; source, library and namespace; test files.
3. Correct IEC code must work, wrong code must be refused by the compiler with a clear message and never reach g++. Do not turn working code into an error.
4. Never add a dialect feature or change `src/dialect/` or `dialects/`. If a fix seems to need a new switch, or depends on what TwinCAT does and the item does not say it, leave the item and report it.
5. Add tests that fail before the fix and pass after it (positive and refusal, run the binary where a value matters). New test file per package, named by subject.

## Rules
- No `any`. Comments: technical, short, at most 256 characters, no history, no names of people or companies.
- Work only on your branch. Commit each fixed item on its own and push after every commit (`git push -u origin <your branch>`). No force push, no pull request, no merge, no other branch, no GitHub Actions.
- Do not edit HANDOFF.md, docs/ or package files. Do not commit `src/version-build.ts` or `libs/` build output.
- Before the last push: `npm run typecheck && npm run lint && npm run check:purity && npx prettier --check src tests`, and the test files related to your change (`npx vitest run <names>`). The full suite is run elsewhere. Report failures as they are.
- Never end your turn while a test run is still going in the background: wait for it in the foreground (a loop with a timeout, repeated), then write and push the report.
- If an item would take a redesign, stop at a clear diagnosis (file:line, cause, what a fix needs) and go to the next.

## Final answer
A table with every item number: fixed / already works / left, with cause (file:line), the commit, and the test; then any new findings with a minimal program; then the exact results of the checks.
Put the same text into the message of a last, empty commit on your branch (`git commit --allow-empty --no-verify`) and push it: it is read from there.


## Packages made of item numbers

- 3A size limits of the compiler: 82, 88, 138, 137
- 3B arrays and pointers refused: 83, 84, 85, 93, 94, 100, 102, 104
- 3C names in libraries: 90, 98, 99, 103, 105, 106
- 3D other refusals: 86, 91, 95, 89
- 4A enumerations, subranges and labels: 115, 116, 117, 118, 120, 125, 126 (what TwinCAT refuses is an error in the TwinCAT set and a warning in the default; no new switch)
- 4B addresses and FOR: 108, 109, 110, 111, 112, 124, 128
- 4C pragmas and dialect checks: 113, 114, 119, 121, 122
- 5A messages, names and lines: 131, 132, 133, 140, 141, 142, 143, 144, 145, 146, 149, 150, 151, 152
- 5B checks at run time and warnings: 129, 130, 135, 139, 147, 148, 153

## Packages made of hunt findings

Base branch for these: fix/cloud-packages. The findings are in files on the branch cloud-work (`git show origin/cloud-work:FINDINGS-OOP.md` and so
on); numbers below are the numbers there. Rulings from the text of Ed. 3 and the owner's rules are given where the finding asks; they win.

- 6A object orientation, wrong values: FINDINGS-OOP.md 2, 3, 4, 5, 6, 7 (7: a warning is enough)
- 6B object orientation, reaches g++: FINDINGS-OOP.md 8, 9, 10, 11, 12, 13, 14, 15, 16
- 6C object orientation, reaches g++: FINDINGS-OOP.md 17, 18, 19, 20, 21, 22, 23, 24, 25, 26
- 6D object orientation, refused, accepted and wording: FINDINGS-OOP.md 28 (`SUPER()` is the standard's call of the base's body, body only, once, no
  loop; `THIS()` is not in it: leave it), 29, 30 to 42, and under iec-3 only: a METHOD that replaces an inherited one without OVERRIDE is an error;
  OVERRIDE needs the base's access specifier and the same parameter names (a warning outside iec-3); a METHOD without a specifier is PROTECTED
  (handled as the VAR section without one is; the other sets keep PUBLIC)
- 6E the assignment attempt `?=`: FINDINGS-OOP.md 27. It is in Ed. 3 (6.6.6.7, Table 52), so it needs no feature: interface from interface, REF_TO of a
  block from an interface, REF_TO of a derived block from a REF_TO of its base; the result is NULL when the instance does not fit. IL has `ST?`.
  Source and library blocks, members, elements, parameters; other operand types are an error. Update docs/IEC_COMPLIANCE.md for it (allowed here).
- 7A configurations, wrong values and races: FINDINGS-CONFIG.md 1, 2, 3, 4, 6, 7, 8, 9, 25 and FINDINGS-OOP.md 1 (both FOR findings are one place).
  For 5: a warning where tasks share such storage in a threaded build, if it can be told without false alarms
- 7B configurations, reaches g++: FINDINGS-CONFIG.md 10 to 19
- 7C configurations, refused, accepted and wording: FINDINGS-CONFIG.md 22 (directly represented variables are allowed in bodies, though deprecated: accept
  them, with a warning under iec-3), 23 (a clear "not supported" message and a row in docs/IEC_COMPLIANCE.md is enough), 26 to 32, 34 to 37. 33: a
  program without a task has the lowest priority in Ed. 3: say so in the warning. 24 stays as it is
- 8A enumerations, values and pointers: FINDINGS-ENUMS.md 1, 2, 3, 10, 11, 13, 14
- 8B enumerations, declarations: FINDINGS-ENUMS.md 4, 5, 6, 7, 8 (without the names of `to_string`), 9 (EQ and NE of one enumeration are in Table 38: accept),
  12 (also FINDINGS-CONFIG.md 20 and 35), 15 (also FINDINGS-CONFIG.md 21), 16, 17
- 9A strings, wrong values: FINDINGS-STRINGS.md 1, 3, 4, 5, 6, 7, 15
- 9B strings, reaches g++, refused, accepted: FINDINGS-STRINGS.md 2, 8, 9, 10, 11, 12, 13, 14, 16, 17, 18, 19, 20 (8, 9 and 10 are FINDINGS-STDLIB.md F13 and F14 too)
- 10A arrays and STRUCTs, wrong values: FINDINGS-ARRAYS.md F1, F2 (merge: an element the initializer leaves out keeps the value of the type's own declaration), F3 (a
  warning is enough), F4, F12, F13
- 10B arrays and STRUCTs, reaches g++: FINDINGS-ARRAYS.md F5, F6, F7, F14, F15, F16, F17, F18, F19
- 10C arrays and STRUCTs, refused, accepted, wording: FINDINGS-ARRAYS.md F8, F9, F10, F11, F20, F21, F22, F23, F24
- 11A standard functions, values and durations: FINDINGS-STDLIB.md F1, F2, F3, F4, F5, F6, F7, F10, F11, F12
- 11B standard functions, checks: FINDINGS-STDLIB.md F8, F9, F15, F16, F17 (Ed. 3 has the chain, evaluated from the left), F18 (Ed. 3 has `NOT` before an output's
  name in a call: implement it), F19, F20, F21, F22, F23, F24, F25. Q1 to Q3 stay as they are
- 12A pointers, memory safety and values: FINDINGS-POINTERS.md 1, 2, 3, 4, 5, 11, 12, 14 (a warning in every set; no false alarm for a reference to an in-out,
  a global or an instance variable)
- 12B pointers, reaches g++ and refused: FINDINGS-POINTERS.md 6, 7, 8, 9, 10, 13, 15, 16 (Ed. 3's grammar has `REF(...)` and NULL as the initial value of a REF_TO
  declaration: accept both in a POU), and from 17 the message about a local named as its FUNCTION
- 13A numbers, wrong values: FINDINGS-NUMBERS.md 1 to 11. 2, 3, 9, 12, 14 and 18 have one root (an initial value inside an ARRAY, STRUCT, FB or TYPE is not
  typed as a plain variable's is): fix that root here, with 12, 14 and 18, and check what package 11A already changed in it. 11: a warning is enough
- 13B numbers, reaches g++, refused, accepted: FINDINGS-NUMBERS.md 13, 15, 16, 17, 19, 20, 21, and Q2 as a warning if package 4A did not add it already
- 14A statements and calls, values and g++: FINDINGS-STATEMENTS.md 1 to 9
- 14B statements and calls, refused, accepted, wording: FINDINGS-STATEMENTS.md 10, 11 (skip it if fix/cloud-packages has `NOT o => b` already), 12 to 19. Where Ed. 3
  settles nothing and only TwinCAT could tell, make it a warning
- 15A test framework, values and g++: FINDINGS-TESTS.md 1 to 15, and its first question: mocks of shared instances are taken back at the start of each test (document it)
- 15B test framework, refused, accepted, wording: FINDINGS-TESTS.md 16 to 27 (18 before the others)
- 16A dialects, values and g++: FINDINGS-DIALECTS.md 1 to 9. The owner decided that `=` of two STRUCTs of one type stays accepted, so 26 has to compile
- 16B dialects, refused, accepted, wording: FINDINGS-DIALECTS.md 10 to 18 and 20 to 25
- 16C dialects, switches for vendor forms: FINDINGS-DIALECTS.md 19. None of these forms is in Ed. 3, so the owner's rule gives each kind a feature switch of its own: on in
  the default set and in dialects/twincat3.json, off under iec-3, where it is refused with a message that names the feature. Kinds: chained assignment; PERSISTENT;
  MEMCPY joins `memory_builtins`; REF_LINK and `__XWORD` (with `platform_types` if that fits); TwinCAT's names of standard parameters; `;` after a POU header;
  arithmetic on an enumeration in a constant joins `enum_integer_ops`. Registry, docs, tests with the feature on, off and under iec-3. The bundled
  libraries must still build and load under iec-3

### Measured in TwinCAT 4026.22 for the hunt packages (2026-12-24)

What TwinCAT refuses is an error in every set where Ed. 3 has no other rule; what it takes stays accepted in the TwinCAT set.
- 6A: `rf REF= a.P` and `ADR(a.P)` of a PROPERTY are errors. `FOR a.P := 1 TO 3` compiles (through SET and GET).
- 6B: `a.M(1, 2)` with one input, `i := a.M` and `a.M := 3` without parentheses are errors. A VAR_IN_OUT of a block type takes a derived block and refuses a base or
  unrelated one. A METHOD named as a variable of its block is only ambiguous (warning). `EXTENDS` a STRUCT is an error. Of an overriding METHOD the inputs'
  names, the outputs, the in/outs and the result type must match, all errors. An ABSTRACT block that leaves an interface METHOD open is an error at that block.
- 6C: `x < y`, `x = t` (t an instance) and `x = y` of unlike interfaces are errors; `x = 0` is taken. A block holding itself and an open ABSTRACT METHOD are errors.
- 6D: `SUPER()` is refused (TwinCAT writes `SUPER^()`), so it belongs to every set but needs no switch, as Ed. 3 has it; `THIS^()` and `SUPER^()` in a body are taken.
  A structure initializer as an FB_init argument is an error (29: keep the refusal, only its message may improve). A PRIVATE METHOD for an interface is
  an error, so are an ABSTRACT METHOD with statements, positional arguments in a call of a block instance (TwinCAT set; Ed. 3 allows only as many as there are inputs),
  a PROPERTY named as a base's variable, and an override of a base's PRIVATE METHOD. `IMPLEMENTS I, I` and a PRIVATE override of a PUBLIC METHOD are taken.
  The body call through a base (an open question there) is being fixed elsewhere: leave it.
- 8A: 14 (`__NEW`) stays as it is: TwinCAT only allocates zeroed memory. `p + 2` of a POINTER TO an enumeration is taken. `sv : S1 := 9`, `:= 3 + 4` and `sv := 9`
  with S1 : INT(1..5) are errors. `e.k1` of a variable is the bit numbered by the constant k1 in TwinCAT: a clear refusal is enough here.
- 8B: errors: a base type BOOL or REAL, a value twice, values past the base type, 1.5, TRUE, T#5ms and 1/0 as a value, and `S1(2..9)` as the base of a subrange.
  `TO_STRING(e)` and `TO_TIME(e)` are taken (the number), `CASE e OF q1` of another enumeration warns, `FOR .. BY k1` is taken. `EQ(e, g)` is no TwinCAT function; Ed. 3 has it.
- 7C: `%QW2 := %IW6` in a body is taken.
- 9A: `LEN` gives a signed 16-bit INT, as in fix 1. `LEFT(s, -1)` compiles; its result was not measured: treat a negative number as 0.
- 9B: errors: `-s`, `NOT t` of a TIME, `CONCAT(s, ws)`, `LEN(ws)` of a WSTRING (TwinCAT has WLEN; keep our LEN of a WSTRING), `LEN(5)`, and the doubled quote of
  18 (Ed. 3 has no such form either: remove it in every set, with a message naming `
- 17A libraries, wrong values: FINDINGS-LIBRARIES.md 1, 2, 3, 4, 5, 6, 7, 17, 18 (17 and 18: the plain program form too)
- 17B libraries, reaches g++, refused, accepted: FINDINGS-LIBRARIES.md 8, 9, 10, 11, 12, 13 (register the library's own namespace, as in a group), 14, 15, 16, 19, 20
- 17C smaller points: FINDINGS-LIBRARIES.md 21 (without its CLASS and NAMESPACE row) and FINDINGS-NEW.md 1 to 10
- 18A found while fixing, checks: FINDINGS-NEW.md 11 to 24
- 18B found while fixing, functions and IL: FINDINGS-NEW.md 25 to 36
- 19A found by the packages, wrong values and g++ failures: FINDINGS-NEW.md 37 to 50
- 19B found by the packages, crash, RETAIN and g++ failures: FINDINGS-NEW.md 51 to 57
- 20A FB_exit on __DELETE, __NEW of an array of blocks: FINDINGS-NEW.md 58 and 59. This package may edit the docs that name features (docs/DIALECTS.md, docs/CLI.md, generated tables)
- 20B the IL conversion: FINDINGS-NEW.md 60 to 68
- 20C tasks, library lists, CLI and test runs: FINDINGS-NEW.md 69 to 77
- 20D found by packages 13A and 16A: FINDINGS-NEW.md 78 to 84
- 20E wrong values from code generation: FINDINGS-NEW.md 85 to 90
- 20F valid programs refused: FINDINGS-NEW.md 91 to 98
- 20G valid programs that fail in g++: FINDINGS-NEW.md 99 to 110
- 21A valid programs that fail in g++ or bind wrongly: FINDINGS-NEW.md 111 to 114, 116 and 118; base fix/cloud-packages
- 21B missing checks and slow chains: FINDINGS-NEW.md 115, 117, 119 to 124; base fix/cloud-packages. 115 is about speed: measure with chains of 500, 1000 and 2000 operators before and after
- 22A found by packages 19A to 20F: FINDINGS-NEW.md 125 to 135; base fix/cloud-packages
- 22B left in HANDOFF.md: FINDINGS-NEW.md 136 to 141; base fix/cloud-packages
- 23A front end, scanners and declarations: findings 1, 7, 8, 11, 12, 13, 14, 15, 16 of hunt 09 (see package 23 in FINDINGS-NEW.md); base fix/cloud-packages
- 23B IL: findings 2, 3, 4, 9, 10, 19 of hunt 09; base fix/cloud-packages, which has 20B now
- 23C speed and messages: findings 5, 6, 17, 18 of hunt 09, and FINDINGS-NEW.md 142 to 144; base fix/cloud-packages
Rules for 89 and 90 (measured in TwinCAT 4026.22): 89: a PROPERTY in the MIDDLE of a chained assignment (`x := f.P := 4`) is an error in TwinCAT (C0531 "Properties cannot be used in the middle of multiple assignments"): make it one in every set, chained assignment being no form of Ed. 3. As the first target (`f.P := x := 4`) it is taken: SET gets the value. 90: TwinCAT accepts such a default; its value was not measured. Ed. 3 wants constant expressions there, and a STRUCT's own fields are no constants: a name that is a global constant means that constant, although a field has its name; one that is only a field is an error in iec-3 and --strict, and in the other sets takes the value the named field gets (never an unset one).

# HUNT jobs

Find NEW bugs in one area of the compiler; fix nothing. Set up as in "FIX jobs" (base branch: fix/cloud-packages).
1. Write many small ST programs for the area, valid and invalid, combining features the tests do not combine; compile, build with g++ and run them; compare with the value or refusal IEC 61131-3 Edition 3 requires (or, for a TwinCAT form, what docs/DIALECTS.md says). Write a script that runs them in parallel. Vary: FUNCTION, FB, METHOD, PROPERTY, PROGRAM, ACTION; global, member, element, alias, in/out, reference, library; default set, `--dialect iec-3` and the TwinCAT set.
2. A finding is: a wrong value, a crash, a race, a program that passes the check and fails in g++, correct code refused, wrong code accepted without a word, or a misleading message. Reduce each to the smallest program and find the cause (file:line).
3. Skip what is listed in "Open points" below or described as a decision in docs/DIALECTS.md or in HANDOFF.md (grep there).
4. Put the result in `FINDINGS.md` on your branch and push it often: per finding the class (1 wrong value, crash or race; 2 fails in g++; 3 refused; 4 accepted; 5 wording), the program, expected, actual, the cause, and a proposed fix. Say what you covered without a finding. Only report what you reproduced. Aim for at least 150 programs. No pull request.

# MERGE jobs

The JOB line names a package whose branch is finished. Set up as for a FIX job, but check out the package's branch as it is on origin.
1. Read the package's report (`git log -1 --format=%B`) and the diff of its commits, then `git fetch origin && git merge origin/fix/cloud-packages`.
2. Resolve every conflict so that the behaviour of BOTH sides stays: read the commits behind each side before choosing. Where both rewrote one function, write
   the one that does what both reports say. Look also for conflicts git does not show: two checks that now report the same thing twice, a helper both added, a test
   that pins what the other side changed on purpose, a feature list in tests/cli/cli-dialect.test.ts, tests/semantic/dialect-profiles.test.ts,
   feature-registry.test.ts and twincat-backup-profile.test.ts. Generated docs tables: take one side and run `npm run docs:dialect`.
3. `npm run build`, typecheck, lint, check:purity, docs:dialect:check, prettier on the changed files. Then NOT the whole test suite: it is run elsewhere on the
   merged base. Run (a) every test file either side added or changed, (b) tests/semantic and tests/cli, (c) the tests/integration files whose names fit the areas of
   the package and of the conflicts, at most 60 files. Start the parts in the background with a log, in parts of at most 9 minutes. Everything that fails must also fail
   on origin/fix/cloud-packages, or be fixed.
4. Commit the merge and push to the package's branch (no force). If origin/fix/cloud-packages moved meanwhile, merge again ONCE and rerun only the tests of what conflicted; push the report even when it moves again.
5. Final answer and last empty commit as for a FIX job: what conflicted, how each was settled, tests run, what is left. Do not edit HANDOFF.md.

# REVIEW jobs

Review one branch, named in your prompt, against its base; do not change it. Set up as in "FIX jobs" on that branch, detached.
1. Read the whole diff. For each change ask: is the cause fixed or the example; which correct program could it now refuse or change; which sibling form was missed; is any text or type wrong.
2. Build the base in a second worktree (`git worktree add`) and compare both compilers on programs you write to break the change: at least 60, valid and invalid, in all three dialect sets.
3. Run the test files related to the change on the branch.
4. Push `REVIEW.md` on your own branch (named in your prompt): regressions first, then gaps, each with a minimal program, base result, branch result and cause; then what was checked and found right. Only report what you reproduced.

# DOC job: prune HANDOFF.md

Base branch: fix/twincat-number-rules. Change only HANDOFF.md. An audit ran each open point ("Left", "still", "not covered", "is refused") of
HANDOFF.md against the compiler; `HANDOFF-FIXED.md` on the branch cloud-work lists those that are FIXED. Its line numbers `H:n` refer to
`git show 96917ca:HANDOFF.md`.
1. For each: find the sentence there, then the same sentence in today's file. Run its program once more (g++ too where it names a value). Only when
   it really works, delete the sentence or clause that says it is left; keep the rest of the entry true and readable. When it does not work, keep it.
2. Delete an entry that then holds nothing a later reader needs to act on. Never delete a decision, a trap, a user's ruling, or an open point.
3. Keep the wrapping, the line endings and the style of the file; no Prettier on it. Commit and push every 20 points.
4. Final answer and commit text: how many points were removed, kept and why, and the size before and after.

# Open points

### 1A — Constant blocks and calls

1. A call through a VAR_IN_OUT member of a CONSTANT FB is no longer refused: it is accepted and crashes (the non-constant form is refused "bound in the call, not accessed through the instance").
   Program: VAR CONSTANT kb : K; kb.bio();
   Today: accepted, exit 3221226505 (access violation)
2. EN FALSE still runs the index of an FB VAR_IN_OUT binding (side effect happens).
   Program: `f(EN := FALSE, io := q[Cnt()]^)`
   Today: Cnt() ran: counter 1
3. Two in/outs on one variable, one by reference and one by copy, do not see each other's writes.
   Program: F(x := v, y := v), x : EA, y : EB; x := A1 then read y
   Today: y reads 0, TwinCAT aliasing would give 1; warning only says "passed by copy-in / copy-out"
4. Indices of an element of a shared CONFIGURATION global given to a VAR_IN_OUT run right to left (F139 exception).
   Program: F(v := g[Nx(k), Nx(k)])
   Today: writes g[2,1], not g[1,2] (-O0 and -O2)
5. Calling a program instance declared VAR CONSTANT is accepted and fails g++.
   Program: `VAR CONSTANT kq : Q; END_VAR kq(a := 1);`
   Today: g++ "no match for 'operator='" on const IEC_INT
6. REF_TO T into a POINTER TO T VAR_IN_OUT warns "copy-in/copy-out" then fails g++.
   Program: Fn(p := x : REF_TO INT)
   Today: g++ "no match for 'operator=' (IEC_Ptr<short int> and IEC_REF_TO<short int>)"
7. Same for a library FUNCTION's pointer VAR_IN_OUT given REF_TO (LWORD runs right).
   Program: lib Fn(p := x : REF_TO INT)
   Today: same g++ error
8. Library-declared pointee types of pointer VAR_IN_OUTs are not checked.
   Program: POINTER TO DINT into lib POINTER TO S
   Today: accepted, g++ "cannot bind non-const lvalue reference of type IEC_Ptr<strucpp::S>&"
9. (Found while checking) a STRING variable bound to a library VAR_IN_OUT INT passes with a copy warning, then g++ fails.
   Program: FUNCTION LFN VAR_INPUT myPar : INT; VAR_IN_OUT myIo : INT; x := LFN(1, y) with y:STRING
   Today: g++ "no match for 'operator=' (IEC_INT and IECStringVar<80>)"
10. A FUNCTION STRING(254) VAR_OUTPUT captured into a STRING(80) variable or element fails g++.
   Program: FUNCTION SO VAR_OUTPUT a : STRING(254); o2 := SO(a => s3) (s3 : STRING)
   Today: g++ "cannot bind non-const lvalue reference of type 'IECStringVar<254>&' to an rvalue" (STRING output works)
11. Library FUNCTION call whose second positional argument takes the output slot, ANY input left unbound, fails g++.
   Program: library LH(a; VAR_OUTPUT o; v : ANY_INT), call LH(1, x)
   Today: source builds (1); library: "'IEC_ANY_INT' was not declared in this scope"
12. VAR_TEMP REFERENCE TO initialised from p^ is also evaluated in the constructor, when p is still NULL: fault at start-up.
   Program: FB VAR_INPUT p:POINTER TO INT; VAR_TEMP s : REFERENCE TO INT REF= p^; called with o(p:=ADR(i))
   Today: g++ ok; "Null pointer dereference in F, line 1" from F::F()

### 1B — Locks of REFERENCE TO members (threaded)

13. an access through a REFERENCE TO member is lock-aware only if that POU itself does a REF=; when another PROGRAM binds it, the access takes no target lock and re-reads the binding (race).
   Program: Main: gs.arr[0].r2 := gs.arr[0].r2 + 1; Flip PROGRAM rebinds r2 to g/g2; two threads, 200000 runs
   Today: g+g2 = 222593, 258361, 216131 (with a dead REF= added to Main: exactly 200000)
14. With a call in the prefix index, each use of a member reference reads its binding on its own (race under rebinding).
   Program: gs.arr[F()].r2 := gs.arr[F()].r2 + 1, other task rebinding, threaded
   Today: g+g2 = 208364, 214569, 197752 for 200000 (literal index: exactly 200000)

### 1C — Initial values and defaults

15. A rank-4 array with a partial initializer is not padded with the element type default.
   Program: `ARRAY[0..1,0..1,0..1,0..1] OF D := [1]` (D = 7)
   Today: a[0,0,0,1] and a[1,1,1,1] read 0, not 7
16. Array-of-array-of-STRUCT partial row list in a test VAR block fails g++.
   Program: `a : ARRAY[0..1] OF ARRAY[0..1] OF S := [[(w := 1)]];` in TEST
   Today: g++ "class IEC_ARRAY_1D<S,...> has no member named 'W'"
17. A library STRUCT or FB initializer's partial array field is not padded with the type default.
   Program: `h : H := (f := [4])` (library H, D = 7)
   Today: h.f[1] reads 0, not 7 (STRUCT and FB)
18. A library alias default that is a function call is dropped (local TYPE works).
   Program: library TYPE TA : INT := KF() (KF returns 4); consumer x : TA
   Today: x = 0, no diagnostic
19. A repeat count written as a constant ([N(7)]) is taken as a call and fails g++ (recorded as refused).
   Program: CONSTANT N := 3; x : ARRAY[0..2] OF INT := [N(7)]
   Today: g++ "no match for call to '(const strucpp::IEC_INT ...) (int)'" (undeclared N: "Undeclared function 'N'")
20. Initial ADR of a reference member in a file-level VAR_GLOBAL aborts at construction (compiler warns that it will).
   Program: `VAR_GLOBAL s : S; p : POINTER TO INT := ADR(s.rr); END_VAR`
   Today: exit 3221226505
21. A struct initializer element (x := i) does not bind a REFERENCE TO member, unlike a declaration.
   Program: s : S := (x := i)
   Today: "use REF(x)" (that form gives 4)
22. STRUCT field defaults cannot bind a REFERENCE TO.
   Program: x : REFERENCE TO INT := REF(g)
   Today: "REFERENCE TO initializers are not supported in a STRUCT"
23. A STRUCT field of a global-reading alias TYPE is refused (program and library alike).
   Program: `TI : INT := lg.q; H : STRUCT f : TI; END_STRUCT`
   Today: "The default of STRUCT field 'H.f' must be a constant expression: 'lg.q' is a global variable, not a constant"

### 1D — Array bounds and constants

24. A literal ARRAY bound past 2^53 is rounded to a double: wrong size, valid index faults.
   Program: `ARRAY[9007199254740995..9007199254740997]`, `a[9007199254740997]`
   Today: runtime abort; `..993..995` reports UPPER-LOWER = 4, not 2
25. A CONFIGURATION constant in an ARRAY bound uses the rounded double.
   Program: `ARRAY[C - 9007199254740992..2]`, C := 9007199254740993
   Today: emits `Array1D<IEC_INT, 0, 2>` (should be 1..2)
26. compileStlib drops a constant past 2^53 from the manifest, so it cannot be used in a bound (reading its value works).
   Program: library `K53 : LINT := 9007199254740993`; `ARRAY[K53 - 9007199254740992..2]`
   Today: "'K53' is a library constant, which carries no value here"
27. A library base's VAR_INPUT CONSTANT is not a constant in a derived FB's array bound; a same-named global is used instead (warned).
   Program: lib B VAR_INPUT CONSTANT ic:=2; GVL CONSTANT ic:=9; D EXTENDS B, a : ARRAY[0..ic]
   Today: UPPER_BOUND = 9 (source base gives 2); without the global: "'ic' is not a constant"
28. Elements of a library's constant ARRAY or STRUCT cannot be used in a bound.
   Program: ARRAY[0..KA[1]], ARRAY[0..KS.m]
   Today: "'KA' is a library constant, which carries no value here"
29. STRING(K+1) and ARRAY[0..K] take the global constant although a local variable K hides it.
   Program: local K := 1, global K = 5
   Today: = 7 5, with a warning "the constant's value is used"
30. SEL chosen by a library BOOL constant is not folded in a bound (F190).
   Program: ARRAY[0..SEL(KB, 1, 2)]
   Today: "'SEL(...)' is not a constant"
31. A constant two libraries declare, used as STRING length or ARRAY bound, is refused instead of warning and taking the first.
   Program: STRING(CN); ARRAY[0..CN]
   Today: "'CN' is declared by more than one library, so it carries no value here"
32. ROL in an enum value is refused (SHL works).
   Program: TYPE E : (e0 := ROL(1,20)+0, e1)
   Today: "The value of 'e0' ... must be a constant expression: 'ROL' is not a C++ constant"
33. SIZEOF of a FUNCTION_BLOCK in a bound is refused.
   Program: ARRAY[1..SIZEOF(FB)]
   Today: "the size of SIZEOF(FB) is not known here"

### 1E — Names a variable, an enumeration value and a type share

34. The expected-type rule ignores library ARRAY/STRUCT types: a name that is both variable and enumerator takes the variable (warned), unlike the same types in source.
   Program: lib TA : ARRAY[0..1] OF TE; E2 : INT := 0; a : TA := [E2,E2]
   Today: 0 (source-declared ARRAY gives 1); STRUCT field same
35. A bare name that is both a library variable and its enumeration value silently reads the enumeration value.
   Program: LE (va, vb); VAR_GLOBAL vb : INT := 9; x := vb
   Today: = 1, no message
36. An inline enumeration initial value picks another enumeration's value, or the variable, when a same-named variable exists.
   Program: TYPE T : (A0, A1, Red); Red : INT := 5; e : (Red, Blue) := Red; TO_INT(e) (want 0)
   Today: 2 (casts T#Red; the warning says "means the variable"); without type T: 5 and no warning. Without the variable: 0
37. A library enumeration's value as initial value beside a same-named variable is refused (source enum works).
   Program: library E : (A, B); PROGRAM b : BOOL; e1 : E := B (also FB member, ARRAY, STRUCT inits)
   Today: "Cannot assign BOOL to E"
38. A PROPERTY named like an enumeration TYPE hides `E.Member` in codegen.
   Program: `PROPERTY E : E` and `M := E.m1`
   Today: g++ "IEC_ENUM_Var<E> has no member named 'M1'"
39. ADR/REF of a library global named like another library's enum member does not pull the global in.
   Program: `p := ADR(Foo)` (lib EA enum member Foo, lib EB global Foo)
   Today: g++ "'FOO' was not declared in this scope"
40. A CONFIGURATION VAR_GLOBAL named like a library TYPE breaks the C++ (qualified `ET.Foo` works).
   Program: `s : Foo;` plus `VAR_GLOBAL Foo : INT`
   Today: g++ "'FOO' does not name a type"
41. With a user enum member of the name, library load order decides whether the type resolves.
   Program: user `(Foo, Zed)`, libs [enum member Foo, type Foo] vs reversed
   Today: first order "Undefined type 'Foo'", second runs
42. SEL inputs that are both enum value and library global are not settled by the expected type.
   Program: b := SEL(TRUE,GS,GF) = GF
   Today: "'GS' is both a value of enumeration E and a library global; write E#GS"
43. EXTENDS a library STRUCT named ABS fails g++.
   Program: TYPE S EXTENDS ABS : STRUCT m : INT;
   Today: "cannot resolve overloaded function 'ABS'"
44. A qualified library call of a standard-named FUNCTION (recorded as "stays refused") is accepted in the TwinCAT set and silently runs the standard function.
   Program: library LADD with ADD returning 9, LIMIT returning 9; x := LADD.ADD(1,2); x := ladd.LIMIT(1,2,3)
   Today: 3 and 2 (LADD.Foo() reaches the library; default mode asks for library_namespaces)
45. OR(EA.A, EB.B) is refused where EA.A OR EB.B is taken.
   Program: r := OR(EA.A1, EB.B2)
   Today: "Operator 'OR' cannot be applied to the enumeration EA; convert it first"

### 1F — Test files

46. In a test, ASSERT_EQ(d, Aa) takes the inline enumeration's value (F235).
   Program: d := E.Aa; ASSERT_EQ(d, Aa)
   Today: "d expected 0, got 1"
47. Same for MOCK_FUNCTION F RETURNS Aa.
   Today: TO_INT(d) is 0, not 1 (conversion warning)
48. Same for SEL(FALSE, Aa, Cc) in a test.
   Program: d := SEL(..)
   Today: TO_INT(d) is 0, not 1, no warning
49. Same for a PROPERTY store in a test.
   Program: f.P := Aa
   Today: f.P is 0, not 1 (conversion warning)
50. Same where a library declares the enumeration.
   Program: d : LE; d := Aa
   Today: TO_INT(d) is 0, not 1 (conversion warning)
51. A test file cannot pass any value to a __SYSTEM.AnyType input (ANY inputs of FUNCTIONs and FBs, source or library, do work).
   Program: ASSERT_EQ(FS(x), 2) with a : __SYSTEM.AnyType
   Today: "Passing a value to the input 'a' of type __SYSTEM.AnyType is not supported in a test file yet"
52. A test file does not lower NS.X unless the sources write it.
   Program: ASSERT of LB.F_X() only in the test
   Today: "a test file can name it only where the program's sources write 'LB.F_X' too"
53. A test file alone cannot name a clash-renamed library declaration (now a clear message, not "undeclared").
   Program: sources silent; test `ASSERT_EQ(lb.Foo(), 2)`, two libs declaring Foo, TwinCAT profile
   Today: "'lb.Foo' names a declaration of library lb beside another 'Foo': a test file can name it only where the program's sources write 'lb.Foo' too"
54. ADVANCE_TIME(TRUE) in a test is accepted.
   Program: TEST ADVANCE_TIME(TRUE)
   Today: test passes, no diagnostic (ADVANCE_TIME of an enum is refused)

### 1G — FB_init and FB_exit

55. Library FB_init ordering does not follow reads made through code an initial value calls.
   Program: library FUNCTION Rd := lg.v (lg has FB_init v := 7); VAR_GLOBAL g : INT := Rd()
   Today: 0, no diagnostic (direct lg.v is refused)
56. With fb_init off no FB_init runs, library ones included, without a warning.
   Program: library Q with FB_init v := 7; feature -fb_init
   Today: q.v = 0, no warning
57. __DELETE does not run FB_exit (decided feature, not built); the compiler warns.
   Program: FB_exit adds 10 to a global; __NEW, __DELETE
   Today: counter stays 1; "FB_exit of 'L' is never called"
58. With fb_init off in the program, a library FB_init silently does not run.
   Program: lib built with fb_init, program without
   Today: 0 instead of 7, no warning
59. An FB instance held only in a FUNCTION local is not checked by the FB_init order check.
   Program: global g := Get(); Get's local a : W whose FB_init reads h (created later)
   Today: g = 0, no diagnostic (h.v becomes 7)
60. A CONFIGURATION global initial value reading what a PROGRAM member's FB_init stores through a variable index is silently stale.
   Program: k : INT := arr[1]; member FB_init arr[Ix()] := 7
   Today: k = 0, arr[1] = 7, no warning (literal index warns)

### 1H — TwinCAT number rules (measure with a TwinCAT probe first)

61. ABS of an unsigned difference gives its absolute value; TwinCAT gives -200.
   Program: UINT 100 - UINT 300 in ABS
   Today: = 200
62. CASE NOT e OF -8 of an enumeration matches; not in TwinCAT.
   Program: SINT enumeration, e := e7
   Today: = 1 (TwinCAT takes ELSE)
63. MAX/MIN of DINT and UDINT do not compare signed as TwinCAT does (now unsigned, with a warning; GT by value).
   Program: d := -1; ud := 1; MAX(d, ud)
   Today: MAX = 4294967295, MIN = 1; warning "MAX compares UDINT and DINT as unsigned"
64. CTU CV and PV are INT here, WORD in TwinCAT; a WORD preset above 32767 goes negative with no warning.
   Program: c(CU := TRUE, PV := w) with w : WORD := 40000; r := c.PV
   Today: -25536, no warning

### 1I — Counters with WORD values (TwinCAT)

This package may add ONE dialect feature: the exception to rule 4, and docs/ may be regenerated for it.

CTU, CTD and CTUD of the bundled library iec-standard-fb have `PV` and `CV` as INT (IEC 61131-3); TwinCAT declares both WORD, so a preset
above 32767 goes negative here without a warning. Wanted: a feature `word_counters`, on in dialects/twincat3.json, off in the default set and
under iec-3, that makes the bare names CTU, CTD, CTUD (and `iec_standard_fb.CTU`) mean blocks with WORD values.
- Proposed way: the library also declares CTU_WORD, CTD_WORD, CTUD_WORD (libs/sources/iec-standard-fb/counter.st and library.json; the .stlib is
  build output), and with the feature a name that resolves to the bundled CTU resolves to them. Both must exist side by side: a library compiled
  without the feature keeps its INT counters in a program compiled with it, and the reverse. Say so if another way is clearly better.
- A user's or another library's own CTU is never touched. Cover: declaration, EXTENDS, ARRAY OF, member, POINTER TO and REFERENCE TO, VAR_IN_OUT,
  initial values (`c : CTU := (PV := 40000)`), the input names of the feature that renames RESET and LOAD (src/semantic/standard-parameter-names.ts),
  `__SYSTEM`-free source, --test files, the debug table, and the name shown in messages (CTU, not CTU_WORD).
- CV stops at PV and at 0 as today; a CV of 65535 must not wrap.
- Follow docs/ADDING_A_FLAVOR.md: FeatureDef in src/dialect/features.ts, profile tests, a refusal or INT test under iec-3, an end-to-end test for
  both types, then `npm run docs:dialect && npm run docs:dialect:check`.

### 2A — Checks missing on references, pointers and library types

65. `REF()` assigned to a REFERENCE TO ARRAY target fails g++.
   Program: `rp : REFERENCE TO ARRAY[0..1] OF INT; rp := REF(a);`
   Today: g++ "no match for 'operator='"
66. A library subrange target is not judged against an unrelated type.
   Program: library `LR : INT(0..5)`; `REF_TO LR = REF_TO DINT`
   Today: g++ "no match for 'operator=='"
67. A library STRUCT/FB member declared as inline 2-D ARRAY gets no subscript-rank check.
   Program: lib S.a : ARRAY[0..1,0..1]; r := s.a[1]
   Today: g++ "no matching function ... IEC_ARRAY_2D" (iec_fault.hpp)
68. POINTER TO an ARRAY with a VLA element type is not refused.
   Program: p : POINTER TO ARRAY[0..1] OF TV; r := p^[0][0]
   Today: g++ "'class strucpp::IECVar<short int>' has no member named 'at'"
69. Plain aliases are non-exact: REF_TO DINT := REF(alias of INT) accepted.
   Program: p : REF_TO DINT; p := REF(a : AI)
   Today: g++ "no match for 'operator=' (IEC_REF_TO<int> and IEC_REF_TO<short int>)"
70. A global REF_TO initial value that is a FUNCTION call is not checked to return a reference.
   Program: p : REF_TO INT := Get() returning INT
   Today: g++ "conversion from IEC_INT to non-scalar type IEC_REF_TO<short int>"
71. A library STRUCT's ARRAY field indexed with too many indices is not checked (found while probing).
   Program: r[0] := s.MyField[0,1] with s of a library STRUCT
   Today: g++ error in iec_array.hpp
72. Comparing a REF_TO ARRAY OF INT with REF of an ARRAY of subrange elements fails g++.
   Program: pb = REF(a) with a : ARRAY[0..1] OF SRg, pb : REF_TO ARRAY[0..1] OF INT
   Today: "no match for 'operator=='"
73. ADR of an interface property is accepted and fails g++.
   Program: p := ADR(itf.kf)
   Today: "taking address of rvalue"
74. SEL, MUX and LIMIT of STRINGs into an LREAL pass the check.
   Program: x:LREAL; x := SEL(b,s,t) / MUX(0,s,t) / LIMIT(s,s,t)
   Today: g++ "no match for 'operator=' (IEC_LREAL and IECStringVar<80>)"
75. TYPE A : POINTER TO A gets no ST error.
   Program: x : A
   Today: "'A' was not declared in this scope"
76. A UNION with a POINTER TO itself fails g++.
   Program: TYPE U : UNION p : POINTER TO U; n : LWORD;
   Today: "'U' was not declared in this scope"
77. A named ARRAY[*] type as a VAR_IN_OUT fails g++, in source and from a library (inline ARRAY[*] works).
   Program: TYPE AS_ : ARRAY[*] OF INT; FUNCTION Sm VAR_IN_OUT a : AS_ := a[0]+a[1]
   Today: "'class strucpp::IECVar<short int>' has no member named 'at'"

### 2B — Library METHODs for an INTERFACE, and CASE labels

78. A library METHOD inherited for an INTERFACE is not compared: other parameter type, parameter count or result type passes, then g++ fails (F37).
   Program: D EXTENDS LBase IMPLEMENTS I
   Today: g++ "no matching function for call to ...IEC_INT(IECStringVar<80>&)" / "...D::M(IEC_DINT&, IEC_DINT&)" / "could not convert"
79. Same, with only the parameter name different: accepted silently.
   Program: interface input zz, library METHOD input a
   Today: = 1, no message
80. Two CASE labels with one enumeration value only warn, then g++ fails.
   Program: CASE i OF EC.c1: ..; EC.c1: ..
   Today: warning "CASE label C1 overlaps an earlier label", then g++ "error: duplicate case value" (same in a --test file)
81. Inherited METHOD with more parameters or outputs than the INTERFACE is refused; TwinCAT accepts it.
   Program: B.M(a, b := 1) / extra VAR_OUTPUT; D EXTENDS B IMPLEMENTS I
   Today: "does not match interface 'I': it has 2 parameter(s), the interface 1"

### 3 — Correct code that is refused

82. A very long expression overflows the compiler's stack.
   Program: y := k AND k AND ... (8000 terms)
   Today: 1500 and 4000 build quickly; 8000: "AST building failed: Maximum call stack size exceeded"
83. S17 D: an array literal into VAR_INPUT ARRAY[*] is refused.
   Program: Fx([7,8])
   Today: "it cannot take an array literal; store it in an array variable first"
84. VAR_IN_OUT REFERENCE TO ARRAY is refused, inline and through an alias.
   Program: VAR_IN_OUT a : RA (RA : REFERENCE TO ARRAY[0..1] OF INT)
   Today: "A VAR_IN_OUT cannot be a REFERENCE TO ARRAY ... declare it VAR_IN_OUT ARRAY[..] OF"
85. FOR over a POINTER TO alias is refused while the inline POINTER TO form runs.
   Program: TYPE PINT : POINTER TO INT; FOR q := ADR(a[0]) TO e (q,e : PINT)
   Today: "FOR control variable 'q' must be an integer type, got PINT"
86. A syntax error in a block no PROGRAM reaches stays an error (TwinCAT skips the block).
   Program: FUNCTION_BLOCK Unused .. x := ;
   Today: "Expected `Semicolon`, found `END_VAR`", "Unexpected `;` after `:=`"
87. A dot before a CONFIGURATION global is refused even with VAR_EXTERNAL (F16).
   Program: r := .g
   Today: "'.G' names nothing global: a leading dot takes a global variable, ..."
88. A chain of METHODs each calling the next crashes the compiler, already at 500.
   Program: 500/1000/3000 METHODs
   Today: "RangeError: Maximum call stack size exceeded" (CodeGenerator.bodyEffects)
89. A block reached by a METHOD result through a PROPERTY cannot be called (F128).
   Program: f.M().pc(x := 3)
   Today: "Function block 'Mid' has no method 'pc'"
90. A library INTERFACE cannot be qualified when the sources declare the same name.
   Program: INTERFACE IX in both; IMPLEMENTS LK.IX
   Today: "'LK.IX' names the 'IX' of library LK, which a declaration of the same name hides here"
91. POINTER and VAR_STAT are refused as variable names under iec-3.
   Program: POINTER : INT := 1
   Today: parse error "Expected `END_VAR`, found `POINTER`"
92. TRUNC(2.9999999999) and TO_INT(2.4999999999) are refused in a bound (F204).
   Today: "'TRUNC(...)' is not a constant" / "'2.4999999999' is not a constant"
93. f.GS()^.ps[1] through a returned pointer is refused.
   Program: GS(ADR(s))^.ps[1]
   Today: "Member access on a call result needs a STRUCT or FUNCTION_BLOCK, not a POINTER TO"
94. A character of a STRING behind a returned pointer is refused.
   Program: GS(ADR(s))^.txt[1]
   Today: "An array index on a call result needs an ARRAY, not STRING"
95. ACTION call arguments are refused through a member chain or array element receiver (recorded as scope of item 163).
   Program: `s.f.Act(x := 3)`; `a[0].Act(x := 3)`
   Today: "Method 'Act' of 'FB' has no parameter named 'x'"
96. Settled: THIS in a PROGRAM METHOD is refused, a PROGRAM has no instances (the owner). Leave it.
   Program: `PROGRAM Main METHOD M : INT M := THIS^.n;`
   Today: "Undeclared variable 'THIS'"
97. Bare THIS (TwinCAT: a pointer) cannot be passed to an ANY input.
   Program: `F(THIS)`
   Today: "Argument 'v' of 'F': the type of 'THIS' is not known here..."
98. Bare RESET in a block extending CTU is the enumeration value when any enumeration has RESET.
   Program: `TYPE M : (RESET, RUN); FUNCTION_BLOCK D EXTENDS CTU ... RESET := TRUE`
   Today: "'RESET' is an enumeration value and cannot be assigned"
99. `iec_standard_fb.CTU` resolves to another library's CTU, so RESET/CU/PV are refused despite the qualifier.
   Program: library CTL declares CTU; `c : iec_standard_fb.CTU`
   Today: "CTU has no input or output named RESET"
100. Whole-array read of a selected inline-ARRAY pointer is refused (a named ARRAY type works).
   Program: `arr := SEL(g, pai, ADR(ai))^`
   Today: "A dereference of a call result needs a POINTER TO or REF_TO a named type..."
101. A REF_TO derived STRUCT is "unrelated" to a REF_TO its base, for compare and store (vendor behaviour not verified).
   Program: `rb = rd`; `rb := REF(d)`
   Today: "Cannot compare REF_TO B with REF_TO D: the targets are unrelated types"
102. REF_TO of two ARRAY types with the same bounds and element cannot be assigned.
   Program: `rai := rb` (A1, A2 both ARRAY[0..1] OF INT)
   Today: "Cannot assign REF_TO A2 to REF_TO A1..."
103. Needing both libraries' G_S beside a library member G_S is refused.
   Program: `LQC.G_S() + LQD.G_S()` with LQD.FQ input G_S
   Today: "Library 'LQD' has a member named 'G_S', like the 'G_S' of library 'LQD' that is renamed beside another library's: not supported"
104. ADR(y) - xw + ADR(y) - ADR(y) stays refused.
   Program: xw := ADR(y) - xw + ADR(y) - ADR(y)
   Today: "An address can only be offset by + or - an integer"
105. A global or INTERFACE two libraries declare cannot be qualified.
   Program: LB.g + LA.g; VAR b : LB.I
   Today: "a name two libraries declare cannot be qualified"
106. A library being compiled cannot use a non-first library's declaration.
   Program: compileStlib of FUNCTION using C2.FQ beside C1
   Today: "a library being compiled can use only the first library's declaration"

### 4 — Wrong code that is accepted, or no warning

107. Writing an ANY input from outside is accepted (XAE refuses).
   Program: fv.v := i with v : ANY on an FB
   Today: builds and runs (1)
108. FOR with an LTIME end value is only a warning in default mode (refused under --strict/iec-3).
   Program: i:INT; e:LTIME:=LTIME#3ms; FOR i := 0 TO e
   Today: builds and runs; warning "FOR end value type LTIME is not compatible"
109. SEL/MUX of pointers plus 1 into an INT stores a truncated address with no diagnostic, also under --strict.
   Program: k:INT; k := SEL(TRUE,q,q)+1; k := MUX(0,q,q)+1
   Today: runs, k = -1607 / -711, no warning (without +1 it warns; plt+1 is refused)
110. ADR into a POINTER TO POINTER input only warns by default and segfaults.
   Program: F(ADR(a)), q : POINTER TO POINTER TO INT, F := q^^
   Today: warning, then access violation (--strict error)
111. p^ := 65 into a dereferenced CHAR is accepted by default while c := 65 is refused.
   Program: q^ := 65
   Today: warning "Cannot assign INT to CHAR" (--strict error)
112. iec-3 FOR-variable warning misses a write through a reference taken in another POU.
   Program: FOR gi ...; Fz does q := REF(gi); q^ := 0 (iec-3)
   Today: no warning; loop runs to its guard
113. linkalways is ignored, so errors in an unused linkalways block are only warnings (TwinCAT compiles it).
   Program: {attribute 'linkalways'} on unused FB with undeclared name
   Today: compiles, = 1; only warning is "Pragma ignored"
114. qualified_only marks only the next VAR_GLOBAL block, so a second block of the list stays bare-visible.
   Program: two blocks, bare b
   Today: accepted, = 2
115. e := DINT#5 into an enumeration is accepted; TwinCAT refuses.
   Today: accepted, = 1
116. e := ES#S1 (another enumeration) is accepted; TwinCAT refuses.
   Today: warning "Implicit conversion from one enumeration type (ES) to another (EN)", = 1
117. An INT enumeration stored in a BYTE is accepted; TwinCAT refuses.
   Program: bb := e
   Today: accepted, = 1
118. x := S1 + 1 of a strict enumeration is accepted; TwinCAT refuses.
   Program: {attribute 'strict'} ES
   Today: accepted, = 2
119. Settled: comparing two STRUCTs of one type stays accepted (the owner). Leave it.
   Program: IF a = b
   Today: accepted, = 1
120. INT(4..1) is accepted; TwinCAT refuses.
   Program: i : INT(4..1)
   Today: accepted, = 1
121. Done in fix/cloud-packages (feature dynamic_creation_attribute). In tests with the TwinCAT profile a block created by __NEW needs {attribute 'enable_dynamic_creation'}.
   Program: p := __NEW(INT)
   Today: accepted, = 1
122. STRING(K) with a constant is accepted under iec-3.
   Program: s : STRING(K)
   Today: accepted, SIZEOF = 6
123. A CASE label KA[2] outside the ARRAY, or dividing by a zero constant, compiles and faults at run time (F202).
   Program: CASE i OF KA[2]: / 1/Z:
   Today: exit 3221226505 at run time
124. A getter pointer to constant storage, copied to an ordinary pointer, writes the constant with no diagnostic.
   Program: `gp := kh.PT; gp^.v := 5` (PT = ADR(VAR CONSTANT kc))
   Today: accepted; constant reads 5
125. A positive typed CASE label outside the selector type is neither converted nor reported.
   Program: SINT 44, `CASE s OF INT#300:`
   Today: takes ELSE, no diagnostic
126. `SEL(g, ADR(x), n)` into a REF_TO is accepted silently while `rd := n` is an error.
   Program: `rd := SEL(g, ADR(x), n)`
   Today: no diagnostic; `rd := n`: "An integer is not a reference..."
127. ANY_BIT accepts BOOL and ANY_DATE accepts TIME, unlike Beckhoff's list (IEC Ed. 3 check needed before changing).
   Program: `F(boolVar)` into ANY_BIT; `F(timeVar)` into ANY_DATE
   Today: accepted, diSize 1 and 4
128. A -D constant STRING length is not compared with a VAR_EXTERNAL's literal length.
   Program: GVL s : STRING(LEN_D=20); external STRING(10); store 15 chars
   Today: accepted, warns "cut to 10", LEN = 15 (literal STRING(20) is refused)

### 5 — Wording, speed and housekeeping

129. ARRAY OF subrange input is range-checked on every call even for the same type.
   Program: Fz(x) with x of the parameter's type
   Today: C++ FZ calls iec_subrange_store_each on entry
130. A read-only recursive METHOD still forces argument snapshots.
   Program: G(gv, o.R(3))
   Today: C++ emits iec_snapshot(GV)
131. A METHOD hiding an inherited variable shows an internal '::' debug path.
   Program: FB B VAR A; FB C EXTENDS B METHOD A
   Today: debug leaf "I.O.B::A"
132. IL operator error is reported on another instruction's line.
   Program: IL: LD a / ADD 1 / ADD s / ST a
   Today: error for 'ADD s' (line 5) reported at line 6 'ST a'
133. A library FB's internal VARs are absent from the debug table without a warning (inherited inputs are present).
   Program: library BASE VAR hidden; D EXTENDS BASE; b : BASE
   Today: leaves I.D.INP I.D.OWN I.B.INP only
134. Plain STRING STRUCT member into STRING(254) in-out still warns and copies (default 254 mode).
   Program: F(h.s)
   Today: "bound to a variable of type STRING; passed by copy-in / copy-out"
135. FOR-variable warning ignores assignment order: warns although the reference points elsewhere during the loop.
   Program: q := REF(z); FOR i ... q^ := 0; q := REF(i)
   Today: false warning
136. pointer-byte-arithmetic-e2e needs -lasan, which this g++ lacks.
   Program: g++ -fsanitize=address
   Today: "ld.exe: cannot find -lasan"
137. Importing the compiler takes about 1 s.
   Program: node import of dist/index.js
   Today: 0.83 s
138. A huge CASE range is expanded element by element and crashes the compiler.
   Program: `CASE x OF 0..9007199254740991:` (LINT)
   Today: "Set maximum size exceeded" after 29 s; 0..200000 emits 4 MB of C++
139. The softened-condition re-check still copies checker state per statement; cost is negligible here.
   Program: 3000 statements under 60 `IF plt^`
   Today: 506 ms vs 491 ms at depth 1
140. `**` with BOOL and TIME keeps the operator text.
   Program: `t := b ** t`
   Today: "Operator '**' does not apply to TIME"
141. STRING into a pointer alias does not suggest ADR(...).
   Program: `p := s` (TYPE PS : POINTER TO STRING)
   Today: "Cannot assign STRING to PS"
142. Library STRUCT field and type names are stored upper-cased.
   Program: compileStlib of `STRUCT t : STRING(10)`
   Today: manifest field name "T"
143. POINTER TO ARRAY external mismatch message omits "POINTER TO".
   Program: global POINTER TO ARRAY[0..3], external [0..2]
   Today: "expected 'ARRAY[0..3] OF INT' but found 'ARRAY[0..2] OF INT'"
144. A --no-source library's names show upper-cased in messages.
   Program: two no-source libs declaring MyBlock
   Today: "'MYBLOCK' is ambiguous" (with sources: 'MyBlock')
145. --compile-lib does not add the bundled libs/.
   Program: CLI --compile-lib of an FB using TON
   Today: "Undefined type 'TON'"
146. The ambiguous-name warning for test files is CLI only.
   Program: API analyzeTestFile with two libs declaring F, test calls F()
   Today: no warning; CLI warns
147. Over-approximation hoists calls that take no other lock (whole block counted for one METHOD).
   Program: gs.arr[F()] where F calls o.Cheap, o.Other reads g2
   Today: F() hoisted to __gri_0
148. In-range literal store into an expression-bounded subrange is still a runtime check.
   Program: INT(1+1..2*5); x := 3
   Today: emits iec_subrange_store (literal bounds emit X = 3)
149. Array-of-arrays mismatch message can drop the outer bounds.
   Program: global [0..3] OF [0..1], external [0..1] OF [0..2]
   Today: "expected 'ARRAY OF ARRAY[0..1] OF INT'" (outer-only mismatch shows both bounds)
150. Messages spell an element's identifiers upper-cased.
   Program: a : ARRAY[0..1] OF ARRAY[0..Vx]; a := b
   Today: "ARRAY[0..1] OF ARRAY[0..WX] OF INT"
151. Unbound fault names a library global upper-cased.
   Program: lib myLibRef, read unbound
   Today: "Unbound REFERENCE TO MYLIBREF" (own global: myRef)
152. Same for a global read from a test file.
   Program: CLI --test x := myRef + 1
   Today: "Unbound REFERENCE TO MYREF in TEST"
153. Prior-store warning fires although the reader's own wildcard store overwrote the earlier one.
   Program: w : W; rd : Rd; Rd stores arr[Ix()] := 9 then reads arr[1]
   Today: "which the FB_init of 'W' before it may not store: the read may be stale"`). Taken: `INT_TO_WSTRING(i)`, `MAX(s, 'b')`, `STRING(0)` (refuse it all the
  same in the default and iec-3 sets; in the TwinCAT set only warn).
- 10A, 10B, 10C: errors: `p1 < p2` and `p1 = q1` of STRUCTs, `SEL` of two STRUCT types, `i[0]` of an INT, `x : INT := (a := 1)`, `x : INT := [4]`, `x : INT := 1.5`,
  `i := 2.5`, `[1, 2.5]` for an ARRAY OF INT, an ARRAY literal in a statement (keep ours), a bit named by a constant out of range, and a bit named by a variable or a REAL.
  A bit named by a constant in range (`w.k2`) and a bit of a subrange variable (`sr.1`) are taken. For a REAL literal stored in an INT: an error in the TwinCAT and iec-3
  sets, a warning in the default set. `p1 = p2` of one STRUCT type stays accepted (the owner decides that later).
- 11A: `d / ud`, `d MOD ud`, `i / ud` and `d / dw` divide as signed 32-bit, `l / ul` as signed 64-bit, so -7 / 3 is -2. For F4: 32-bit operands of mixed signs divide in
  64 bits by value, 64-bit ones as signed with the warning MAX gives. `MUX` takes a DINT selector whole; out of range gives the last input. This TwinCAT has no LTIME type.
- 11B: errors: BOOL or REAL as a shift count or MUX selector, `MAX(b, j)` of a BOOL and an INT, `NOT q => x` (Ed. 3 has it: a feature switch, on in the default and iec-3
  sets, off in the TwinCAT set). Taken: `SHL(w, -1)` (warn there; an error under iec-3), `ABS` of a BYTE (stays accepted in the TwinCAT set), `MAX` of TODs, `TIME_TO_DATE`,
  `DATE_TO_TOD` (for F25 only warn in the TwinCAT set). `GT(...)`, `NE(...)` and `AND(...)` as functions do not exist in TwinCAT: they stay accepted.


## Package 24A: numbers and constants found by review r1 (FINDINGS-NEW.md 145 to 151)

Base: fix/cloud-packages. Branch: claude/fix-24a-constants. Another change (UDINT with signed arithmetic, ULINT divided by a signed value) is being made on the base at the same time: leave checkMixedSignDivision, markNarrowUnsigned and iec_div alone.

## Package 24B: blocks, lists and tasks found by review r2 (FINDINGS-NEW.md 152 to 161)

Base: fix/cloud-packages. Branch: claude/fix-24b-blocks-and-lists.

## Package 25A: composites found by review r3 (FINDINGS-NEW.md 162 to 171)

Base: fix/cloud-packages. Branch: claude/fix-25a-composites.

## Package 25B: leftovers of the reports of 20D, 22A and 23B (FINDINGS-NEW.md 172 to 179)

Base: fix/cloud-packages. Branch: claude/fix-25b-leftovers.

## Package 26A: what TwinCAT takes and refuses, and open notes (FINDINGS-NEW.md 180 to 186)

Base: fix/cloud-packages. Branch: claude/fix-26a-twincat-forms. Each new switch: registry entry, dialects/twincat3.json, the tests that list all features, an on and an off test, a row in docs/DIALECTS.md, npm run docs:dialect.

## Package 27A: the REPL and --build (FINDINGS-NEW.md 187 to 195)

Base: fix/cloud-packages. Branch: claude/fix-27a-repl.

## Package 27B: RETAIN data and forcing (FINDINGS-NEW.md 196 to 202)

Base: fix/cloud-packages. Branch: claude/fix-27b-retain. The headers in src/runtime/include stay C++14.

## Package 27C: globals, tasks and calls from hunt 14 (FINDINGS-NEW.md 203 to 209)

Base: fix/cloud-packages. Branch: claude/fix-27c-globals-and-tasks.

## Package 28A: constants from outside and library types (FINDINGS-NEW.md 210 to 217)

Base: fix/cloud-packages (merge origin/wip/merge-clean first: it holds package 24A). Branch: claude/fix-28a-outside-constants.

## Package 28B: positions, line map and API (FINDINGS-NEW.md 218 to 223)

Base: fix/cloud-packages. Branch: claude/fix-28b-positions-and-api.

## Package 28C: the CODESYS import (FINDINGS-NEW.md 224 and 225)

Base: fix/cloud-packages. Branch: claude/fix-28c-codesys-import. Build test containers by script; no real CODESYS file besides the bundled ones may be added to the repository.

## Package 29A: strings and texts of dates (FINDINGS-NEW.md 226 to 231)

Base: wip/merge-clean. Branch: claude/fix-29a-strings. The headers in src/runtime/include stay C++14 (tests/integration/s20-cpp17-target-e2e.test.ts checks it).

## Package 29B: timers, IL and CONCAT_ functions (FINDINGS-NEW.md 232 to 237)

Base: wip/merge-clean. Branch: claude/fix-29b-timers-and-il.

## Package 29C: the missing standard functions (FINDINGS-NEW.md 238)

Base: wip/merge-clean. Branch: claude/fix-29c-bcd-and-endian. Document them in docs/IEC_COMPLIANCE.md. Headers stay C++14.

## Package 29D: IEC forms behind switches, and open notes (FINDINGS-NEW.md 239 to 245)

Base: wip/merge-clean. Branch: claude/fix-29d-iec-forms. Each new switch: registry entry, src/dialect/profiles.ts, dialects/twincat3.json, the tests that list all features, an on and an off test, a row in docs/DIALECTS.md, docs/CLI.md, npm run docs:dialect. Package 29B changes the parts of the CONCAT_ functions at the same time: keep 245 in a place of its own. Headers stay C++14.

## Package 30A: the command line (FINDINGS-NEW.md 246 to 255)

Base: wip/merge-clean. Branch: claude/fix-30a-command-line. Item 246 first: it destroys a user's file. Packages 25B, 27A, 28A and 28B change src/node/cli.ts at the same time: keep the changes small and look at those branches before touching the same function.

## Package 30B: test files (FINDINGS-NEW.md 256 to 263)

Base: wip/merge-clean. Branch: claude/fix-30b-test-files.

## Package 31A: numbers from hunt 15, values (FINDINGS-NEW.md 264 to 269)

Base: wip/merge-clean. Branch: claude/fix-31a-number-values. Item 264 first. The expected values follow docs/IEC_COMPLIANCE.md and docs/DIALECTS.md, for each set.

## Package 31B: numbers from hunt 15, functions and refusals (FINDINGS-NEW.md 270 to 275)

Base: wip/merge-clean. Branch: claude/fix-31b-function-operands. Package 31A changes the number rules at the same time: keep to your items. Headers stay C++14.

## Package 31C: subrange checks from hunt 19 (FINDINGS-NEW.md 276 to 278)

Base: wip/merge-clean. Branch: claude/fix-31c-subranges. Package 31D changes the other stores of hunt 19 at the same time.

## Package 31D: stores and defaults from hunt 19 (FINDINGS-NEW.md 279 to 283)

Base: wip/merge-clean. Branch: claude/fix-31d-stores-and-defaults. Package 31C changes the subrange checks at the same time.

## Package 31E: the REPL's leftovers and documentation (FINDINGS-NEW.md 284 to 286)

Base: wip/merge-clean. Branch: claude/fix-31e-repl-and-docs. Do not run Prettier on whole documentation files.

## Package 32A: review r4 (FINDINGS-NEW.md 287 to 293)

Base: wip/merge-clean. Branch: claude/fix-32a-review-r4. Package 31A changes the number rules at the same time: keep the changes of 288 and 289 small.

## Package 33A: open findings of 25B, 27B, 27C and 28A (FINDINGS-NEW.md 294 to 302)

Base: wip/merge-clean. Branch: claude/fix-33a-report-findings. Headers stay C++14. Do not run Prettier on whole documentation files.

## Package 34A: positions and wording left by 28B (FINDINGS-NEW.md 303 to 307)

Base: wip/merge-clean. Branch: claude/fix-34a-il-positions. The report of 28B is the last commit's message on claude/fix-28b-positions-and-api.

## Package 35A: open findings of 29B, 30A and 31E (FINDINGS-NEW.md 308 to 314)

Base: wip/merge-clean. Branch: claude/fix-35a-report-findings. Headers stay C++14.

## Package 36A: review r5 (FINDINGS-NEW.md 315 to 317)

Base: wip/merge-clean. Branch: claude/fix-36a-review-r5. The review is REVIEW.md on claude/review-r5-followups (R5.3 to R5.5, and any later than R5.7). R5.1, R5.2, R5.6 and R5.7 are done.

## Package 37A: wrong values through references from hunt 21 (FINDINGS-NEW.md 318 to 322)

Base: wip/merge-clean. Branch: claude/fix-37a-reference-values. Programs and causes: FINDINGS.md on claude/hunt-21-random-references. Item 320: in every feature set the in-out refers to the target, no copy. Package 37B takes the other items at the same time. Headers stay C++14.

## Package 37B: pointers and properties from hunt 21 (FINDINGS-NEW.md 323 to 331)

Base: wip/merge-clean. Branch: claude/fix-37b-pointers-and-properties. Programs and causes: FINDINGS.md on claude/hunt-21-random-references. Package 37A takes items 318 to 322 at the same time. Headers stay C++14.

## Package 38A: left by 25A, 31D and 32A (FINDINGS-NEW.md 332 to 343)

Base: wip/merge-clean; merge claude/fix-25a-composites, claude/fix-31d-stores-and-defaults and claude/fix-32a-review-r4 into your branch first where an item needs them. Branch: claude/fix-38a-report-findings. Headers stay C++14.

## Package 39A: names in archives from hunt 22 (FINDINGS-NEW.md 344, 345, 347, 348, 351, 357)

Base: wip/merge-clean. Branch: claude/fix-39a-archive-names. Programs and causes: FINDINGS.md on claude/hunt-22-library-groups. An archive of an older compiler must load as before. Package 39B takes the other items at the same time.

## Package 39B: changed and shared declarations from hunt 22 (FINDINGS-NEW.md 346, 349, 350, 352 to 356)

Base: wip/merge-clean. Branch: claude/fix-39b-archive-changes. Programs and causes: FINDINGS.md on claude/hunt-22-library-groups. Item 346: an error that names the library to recompile, by a digest of the declarations used; an archive without digests stays accepted. Package 39A takes the other items at the same time.

## Package 40A: shared names, CASE ranges and pointers (FINDINGS-NEW.md 358 to 360, 362 to 364)

Base: wip/merge-clean. Branch: claude/fix-40a-names-and-ranges. Package 40B takes the items on a FUNCTION's own result at the same time.

## Package 40B: a FUNCTION's own result, and start values of global blocks (FINDINGS-NEW.md 361, 365 to 367)

Base: wip/merge-clean. Branch: claude/fix-40b-own-results. Runtime headers stay C++14.

## Package 40C: left by 29D and 33A (FINDINGS-NEW.md 368 to 372)

Base: wip/merge-clean; merge claude/fix-29d-iec-forms into your branch first (33A is merged). Branch: claude/fix-40c-report-findings. Runtime headers stay C++14.

## Package 41A: grouping, order and edges from hunt 23 (FINDINGS-NEW.md 377 to 381, 395)

Base: wip/merge-clean; merge claude/fix-36a-review-r5 into your branch first (src/frontend/for-target.ts; its report says how to resolve src/ast-utils.ts). Branch: claude/fix-41a-built-trees. Look for siblings of 377 and 378: every place that puts a source expression under an operator without `groupedOperand`. Runtime headers stay C++14.

## Package 41B: Instruction List and untyped NOT from hunt 24 (FINDINGS-NEW.md 382 to 390)

Base: wip/merge-clean. Branch: claude/fix-41b-instruction-list. 382 first: it is a silent wrong value in ST too. Runtime headers stay C++14.

## Package 41C: calls, properties and subranges (FINDINGS-NEW.md 375, 376, 391 to 394, 396)

Base: wip/merge-clean; merge claude/fix-31a-number-values and claude/fix-31c-subranges into your branch first where an item needs them. Branch: claude/fix-41c-report-findings. Runtime headers stay C++14.

## Package 41D: test files and a FOR warning (FINDINGS-NEW.md 373, 374)

Base: wip/merge-clean. Branch: claude/fix-41d-mock-outputs. 374 is a new ability of test files only; no dialect switch.

## Package 42A: Instruction List, second half of hunt 24 (FINDINGS-NEW.md 397 to 405)

Base: wip/merge-clean; merge claude/fix-41b-instruction-list into your branch first, as far as it is, and again before your last commit. Branch: claude/fix-42a-instruction-list. Runtime headers stay C++14.

## Package 42B: order and count of evaluation, second half of hunt 23 (FINDINGS-NEW.md 406 to 414)

Base: wip/merge-clean; merge claude/fix-41a-built-trees into your branch first, as far as it is, and again before your last commit. Branch: claude/fix-42b-evaluation-order. Runtime headers stay C++14.

## Package 42C: two switches and small points (FINDINGS-NEW.md 415 to 423)

Base: wip/merge-clean. Branch: claude/fix-42c-switches-and-points. This package may add the two features named in 415 and 416 and change src/dialect/, dialects/ and docs/ for them. Do 415 first. 420 needs claude/fix-39b-archive-changes merged. Runtime headers stay C++14.

## Package 43A: calls on a block's own PROPERTY and result (FINDINGS-NEW.md 424 to 428)

Base: wip/merge-clean. Branch: claude/fix-43a-own-property-calls. Extend tests/integration/property-call-results-e2e.test.ts. Runtime headers stay C++14.

## Package 44A: start-up time (FINDINGS-NEW.md 429, 430)

Base: wip/merge-clean. Branch: claude/fix-44a-start-up-time. Read FINDINGS.md on claude/hunt-25-start-up-time first; the hunt may still add to it. Report times before and after, medians of 5.

## Package 44B: a PROGRAM's members in statements and tests (FINDINGS-NEW.md 431 to 433)

Base: wip/merge-clean. Branch: claude/fix-44b-program-members.

## Package 45A: review r6 and leftovers of 40B and 41D (FINDINGS-NEW.md 434 to 439)

Base: wip/merge-clean (40B and 41D are in it). Branch: claude/fix-45a-review-r6. Do 434 first, commit and push it alone. Runtime headers stay C++14.

## Package 46A: leftovers of 41A (FINDINGS-NEW.md 440 to 444)

Base: wip/merge-clean (41A is in it). Branch: claude/fix-46a-built-trees. Runtime headers stay C++14.

## Package 47A: call results used further, hunt 26 (FINDINGS-NEW.md 445 to 452)

Base: wip/merge-clean; merge claude/fix-43a-own-property-calls into your branch first, as far as it is, and again before your last commit. Branch: claude/fix-47a-call-results. Read FINDINGS.md on claude/hunt-26-call-results first. Do 445 first, then 446 with 447. Runtime headers stay C++14.

## Package 47B: leftovers of 39A, 39B, 41B and review r6 (FINDINGS-NEW.md 453 to 460)

Base: wip/merge-clean (39A, 39B and 41B are in it). Branch: claude/fix-47b-library-leftovers. 460 uses the features the TwinCAT set already has for unsigned arithmetic; add none. Runtime headers stay C++14.
