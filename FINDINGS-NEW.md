# Findings reported while fixing the packages

Base branch: fix/cloud-packages. Check first whether an item still shows.

1. `THIS.g2.a` where g2 is a VAR_EXTERNAL of the block: g++ fails. The configurations' fixes (packages 5B, 7A) may have it already: check first.
2. A METHOD's local variable that hides a VAR_EXTERNAL of its block: g++ fails.
3. A VAR_EXTERNAL inherited from the base block: g++ fails.
4. A library block's VAR NON_RETAIN is kept as retained.
5. An INTERFACE input keeps the instance a FUNCTION returned by value: the program crashes. Refuse it or keep the instance alive.
6. A PRIVATE PROPERTY is taken as implementing an INTERFACE's PROPERTY; it is an error, as for a METHOD.
7. METHOD ABSTRACT PRIVATE reaches g++; the combination is an error.
8. `c := t` with `TYPE TX : FX; END_TYPE` (FX a FUNCTION_BLOCK) is refused although both are FX.
9. `p := THIS` and `p := ADR(fb)` into a POINTER TO an unrelated block give no warning.
10. A located CONSTANT (`VAR CONSTANT c AT %MW2 : INT := 3; END_VAR`) reaches g++.
11. `q := ADR(a)` with `TYPE AI : INT; END_TYPE`, `a : AI`, `q : REF_TO AI`: g++ fails (a raw pointer without iec_var_at); REF(a) works.
12. `p : ARRAY[0..1] OF POINTER TO TV` with `TYPE TV : ARRAY[*] OF INT; END_TYPE`, `r := p[0]^[1]`: g++ fails.
13. A global named like its library block (library FB1, `VAR_GLOBAL fb1 : FB1; END_VAR`): `Undefined type 'FB1' in VAR_GLOBAL`; with FB1 in the sources it works.
14. `VAR_GLOBAL b : B; p : REF_TO INT := REF(b.nope); END_VAR`: the missing member is not reported, g++ fails.
15. A METHOD with `VAR_OUTPUT a` for an INTERFACE's `VAR_IN_OUT a` is accepted without a word.
16. A variable of `TYPE MB : BOOL; END_TYPE` is a raw C++ bool: `MEMSET(ADR(b), 254, 1); r := BOOL_TO_INT(b);` gives 0 at -O2, 1 is expected. type-codegen.ts generateTypeAlias emits `using MB = BOOL_t`. Old archives must still load.
17. `r := a^.zz` with `a : POINTER TO INT`: passes the check, g++ fails.
18. A TYPE that holds a PROGRAM (`p : PB` in a STRUCT, `TYPE A : PB`) passes the check and fails in g++. tests/semantic/twincat-program-inout-args.test.ts and twincat-default-var-external-access.test.ts expect it accepted: see what they need.
19. A list stored through a REF_TO an ARRAY (`p^ := [1, 2]`) is refused with a wrong message; POINTER TO works.
20. `F[1] := 'x'` into the STRING result of FUNCTION F: g++ fails (default and iec-3 sets).
21. `b := ADR(i) < ADR(a)` of two types: g++ fails; `=` works.
22. `b : ARRAY[0..1,0..1,0..1,0..1] OF T := [[1,2],[3,4], ...]` (T an ARRAY, elements written flat) is refused.
23. FOR over an enumeration variable gives two messages for one fault.
24. An FB_init that reads a later instance's own member reads its value from before that instance's FB_init, without a warning.
25. IL: `CAL b(5)`: the positional argument is dropped without a word (il-parser.ts, about line 302).
26. IL: a function used as an instruction loses its operand: `LD 5`, `MAX 3`, `ST r` is refused; `LD T#5s`, `SUB_TIME T#2s` too. The accumulator is the first input.
27. `LEN(SEL(b, 'abc', 'de'))`: g++ fails, SEL of two literals is a const char*.
28. Runtime helpers a program can call are unchecked (RUNTIME_CALLABLE_NAMES in src/semantic/runtime-functions.ts): `r := ADD_DT(t, DT#2020-01-01-00:00:00)` with `t : TIME` fails in g++; `GT_TIME(IN2 := t, IN1 := T#5s)` ignores the names.
29. `r := ud + d` of a UDINT 3 and a DINT -7 into a LINT is 4294967292, `ud * -1` is 4294967293, `d * ud` is -21: the order decides. Report what the operand types give and make `*` the same in both orders; do not change what TwinCAT mode was measured to do (see the measured values above).
30. `b > i` and `ADD(b, i)` of a BOOL and an INT are taken without a word under iec-3, where `GT(b, i)` is an error. Give the operators the rule of the functions.
31. `TO_WSTRING(e)` of an enumeration value: check that it works as TO_STRING(e) does.
32. MAX and MIN with three operands of one enumeration are ambiguous in g++ 13 (iec_enum.hpp against iec_std_lib.hpp); tests/integration/s16-types-libraries-e2e.test.ts shows it. Skip it if it passes.
33. A CASE range `INT#40..INT#300` on a SINT selector wraps; it is out of the selector's range: an error or a warning as for a single label.
34. `gp REF= gx` with a global `gp : REF_TO INT` fails in g++; the statement is for a REFERENCE TO, so refuse it.
35. An ARRAY[*] OF an INTERFACE fails in g++.
36. A constant argument outside an input's subrange (`FI(9)` for `S : INT(1..5)`) is only a run-time fault; an assignment of the same constant is an error. Make it an error too.

# Found by packages 6B, 9B, 12B, 13B, 14B and 16B (2026-12-24)

Reproduce each on your base first: a package merged meanwhile may have fixed it.

37. IL drops a FUNCTION call whose result is not used, with its side effects (il-to-st.ts): `LD 7 / F / LD g / ST r` with F writing the global g := 7 gives r = 0, not 7.
38. `FOR u := 0 TO 18446744073709551615 DO` with u : ULINT runs 0 times, also for an end of 9223372036854775808 and for an LWORD (codegen.ts mixedSignBound). Test it with EXIT in the body.
39. A comparison as the end of a FOR is emitted without parentheses (`I <= N == 0`): `FOR i := 0 TO n = 0 DO`. Package 14B makes a BOOL bound an error in the standard sets and a warning otherwise; where it is only a warning the value must be right.
40. EXPT of two integers is typed INT but gives an LREAL: `r := i MOD EXPT(2, 3)` and `r := w OR EXPT(2, 3)` pass the check and fail in g++; `r : UDINT := EXPT(2, 3)` is refused as INT.
41. `r : LINT; x : DINT := 1; r := MAX(x, 100000 * 100000)` gives 1410065408 without a message, and so do `[MUL(100000, 100000)]` in an ARRAY[..] OF LINT and the same STRUCT default.
42. `F(-LTIME#-5s)` fails in g++ (`lvalue required as decrement operand`); check every unary minus before a negative literal.
43. A STRING variable bound to a VAR_IN_OUT of a STRUCT type passes the check and fails in g++; check the other elementary types and ARRAYs too.
44. INT_TO_STRING(e), INT_TO_WSTRING(e) and TO_WSTRING(e) of an enumeration variable e fail in g++.
45. A STRUCT or block instance as an operand of + - * / passes the check and fails in g++ (`r := r + s`).
46. `y.M;` (a METHOD named as a statement, no parentheses) gives a parser error and a second message; one is enough.
47. `SUPER^();` in a PROGRAM says "Undeclared function 'SUPER'"; every other form says "SUPER exists only in a FUNCTION_BLOCK, which has instances".
48. Wording: `w = p` of an LWORD and a POINTER TO INT warns "mixes unsigned LWORD and signed INT", the pointer's target type.
49. Wording: `q := SEL(g, NULL, NULL)` into a REF_TO says "Cannot assign a value to REF_TO INT".
50. `p := ADR(rr)` with `rr : REFERENCE TO INT` that is not bound stops the program ("Unbound REFERENCE TO rr"). TwinCAT 4026.22 gives 0 (measured in its machine code: the stored address is copied). Give NULL without a fault, for a variable, a member and an element; reading or writing `rr` itself keeps its fault.

# Found by packages 14A, 15B and 17C (2026-12-24)

51. Crash: `FUNCTION Same : I1 VAR_INPUT it : I1; END_VAR Same := it; END_FUNCTION`, then `q := Same(FF()); r := q.R();` with FF returning a block by value: SIGSEGV without a message. Refuse it as package 17C (claude/fix-17c-smaller-points, 0c6655d) refuses an input that keeps a returned instance.
52. A TIME into an alias of LTIME (`TYPE ALT : LTIME; END_TYPE`, `c : ALT := T#5ms;`, `c := t;`) fails in g++; plain LTIME works. Package 13A (its item 9) may have fixed it.
53. A library constant used only as a bit number fails in g++ ('LK' was not declared): library `VAR_GLOBAL CONSTANT LK : INT := 2;`, program `r.LK := TRUE;`.
54. Lost RETAIN: a library block Outer holding Inner, Inner with VAR RETAIN r; `f : Outer` without RETAIN. From source P1.F.I.R is retained, from the library nothing is, without a warning (debug-table-gen.ts walks only the locals that are RETAIN themselves).
55. `s1 = s2` of two different STRUCT types with the same member names compiles and compares member by member. `=` of two variables of ONE STRUCT type stays accepted (decided by the maintainer); of two types it is an error.
56. A call of an undeclared FUNCTION named F passes the check and fails in g++: src/semantic/runtime-functions.ts lists "F" (a template parameter name of the headers). Check every name of one or two letters in that list.
57. A FUNCTION call by place in a TEST body and the other checks of 17C do not reach TEST bodies, which are not type-checked in full. List which checks are missing there; fix those that reach g++.

Measured in TwinCAT 4026.22 for package 13A's area (2026-12-24, for a later change, needs its own switch): `l := u - u3` (UINT, LINT l) and `l := ud - ud3` (UDINT) are computed in 32 bits unsigned and zero-extended (1 - 2 gives 4294967295); `(u - u3) < 0` is an unsigned comparison and never true; `i := us - us3` (USINT into INT) keeps the low 16 bits (1 - 2 gives -1).

# Package 20A: FB_exit on __DELETE, __NEW of an array of blocks (measured in TwinCAT 4026.22, 2026-12-24)

58. A METHOD FB_exit of a FUNCTION_BLOCK never runs. New feature `fb_exit`, on in dialects/twincat3.json only, off in the default set and iec-3 (Ed. 3 has no such method). With it `__DELETE(p)` does what TwinCAT's machine code does:
    - `p` not NULL and the declared type of `p^` has an FB_exit (its own, inherited, or through an instance it holds): a VIRTUAL call of FB_exit with bInCopyCode = FALSE, so a derived block behind a POINTER TO its base runs its own; then the memory is freed and `p` is NULL. No FB_exit in the declared type: no call, only the free.
    - Order for one instance: the body of its FB_exit, then the FB_exit of each instance it holds itself (declaration order, elements of an ARRAY, fields of a STRUCT), then the same of its base block. The base runs without SUPER^.FB_exit being written.
    - Nothing else tears an instance down: end of a FUNCTION or METHOD, end of the program and VAR_TEMP do not call it.
    Suggested: a generated virtual member function (`__fb_exit_all`) in the classes that need it, called by iec_delete through overload dispatch when the type has it (runtime headers stay C++14: no `if constexpr`). Blocks of a compiled library: the archive records it as it does fbInit/fbInitMembers; an older archive gives a warning, no wrong call. Both pointer kinds (IEC_Ptr, raw), REF_TO, a pointer global under its lock.
    FB_exit takes one VAR_INPUT BOOL bInCopyCode or none and returns BOOL or nothing; anything else is an error with the feature on, as FB_init's rules (src/semantic/fb-init.ts) are. The present warning "FB_exit of 'X' is never called: an instance is not torn down" (analyzer.ts) stays with the feature off; with it on it says that it runs at __DELETE only.
    An explicit call `inst.FB_exit(FALSE)` stays an ordinary METHOD call: its body only.
59. `__NEW(FB, 3)` and `__NEW(ST, 3)`: TwinCAT refuses an array of a user-defined type (C0249 "Creating an array with __NEW is not allowed on user defined types"); elementary types are allowed. Measured for a FUNCTION_BLOCK; the message speaks of user-defined types in general. Refuse it in the TwinCAT set behind a feature of its own that adds the refusal (like dynamic_creation_attribute, no_negated_outputs); the default set keeps it.
For both: registry entry, profile, docs with `npm run docs:dialect`, tests on, off and under iec-3, tests with g++ that record the order of the calls.

# Package 20B: the IL conversion (found by a review of 692ee888; reproduced, 2026-12-24)

Sources: src/il/il-to-st.ts, il-parser.ts, il-detector.ts. Ed. 3 section 7.2 is the rule for all of them. Check first which of them package 18B (claude/fix-18b-functions-and-il) has fixed.

60. The accumulator is evaluated again at every use: `LD a / ADD b / ST a / ST c / ADD 1 / ST d` with a=1, b=2 gives c=5, d=6 instead of 3 and 4 (convertStraightLine and convertBlockInstructions put the expression text into each store). `LD l / ADD 1 / ST l / LT 5 / JMPC L` leaves the loop a round early; `LD x / STN x / ST y` gives y=FALSE for TRUE; `LD a / Inc / ST b / ST c` calls Inc twice. Write the accumulator to a temporary of its type before the first store with a later use.
61. A numeric accumulator is lost at a label or jump: `LD a / GT 3 / JMPCN L / LD a / ADD 1 / L: ST b`, a=5: 1 instead of 6. Blocks start from __IL_ACC_BOOL, a BOOL. Carry a typed accumulator, or refuse a block that uses a non-BOOL one of its predecessors.
62. Positional CAL arguments are dropped: `CAL f(3, TRUE)` calls f() (il-parser.ts:305 skips what is not `name := ` or `=>`). Keep them; anything unknown is an error.
63. The operand of a function instruction is dropped: `LD a / Fd 7` with Fd(a, b := 2) uses 2. Valid IL is refused for the same reason: `MAX 9`, `SHL 2`, `EXPT 3.0`, `SEL 10, 20`, `LIMIT 4, 10`.
64. An undefined label (`JMP Nowhere` ends the body), a label twice, `ST`, `ADD`, `JMP` without an operand and `ADD( 3` never closed are accepted. Errors at the IL line.
65. An ST body whose first line is a multi-line call of an instance named like an IL operator (`r(` newline `CLK := TRUE);`, `st(IN := TRUE,` newline ...) is read as IL. Read on to the matching `)`: a `;` after it means ST.
66. `AND(` with its operand on the next line, and `ADD ( 2` with a blank, are refused ("Unexpected closing parenthesis").
67. A CAL whose parameter list spans several lines is refused ("Invalid CAL syntax").
68. A `//` comment breaks the body: il-detector.ts strips it, il-parser.ts does not.

# Package 20C: tasks, library lists, CLI and test runs (the same review)

Check first what packages 5B, 7A, 15B, 17B and 19B have changed there.

69. TASK: SINGLE is ignored, and an INTERVAL or PRIORITY that is no plain literal becomes 0 without a message: `INTERVAL := iv` (a constant), `LT#10ms`, `T#5ms+T#5ms`, `PRIORITY := 1+1`, `-1`; `PRIORITY := 1.9` is 1; `INTERVAL := 100`, undeclared names and `FOO := 3` are accepted (project-model.ts processTask, extractTimeValue, extractIntValue). Fold constants; an error for what does not fold, for undeclared names and unknown properties; a warning that a SINGLE task is not started by its event, and it must not run in every cycle then.
70. (Package 17B, claude/fix-17b-library-checks, records and resolves lists: do only what it leaves.) A library's global list cannot be reached by its list name, a qualified_only one only under an internal name: `GVLQ.speed`, `QLib.GVLQ.speed` fail and `GVLQ__speed` is accepted (library-compiler.ts plainListVariableNames; the manifest records neither the list nor qualified_only). Record both per global and resolve `LIST.x` and `NS.LIST.x` as from sources; the internal name is no name.
71. --compile-libs refuses two libraries that each have a list file of one name (global-lists.ts prepareGlobalLists): key list names by library in a group.
72. Messages show an upper-cased member name for a library block although the archive holds the spelling (index.ts passes `spellings` only for archives without sources).
73. `-L nope --json --test t.st`: an uncaught LibraryManifestError and exit 1 instead of a JSON report and exit 2 (cli.ts prepareTestRun).
74. Two sources of one file name in different folders: a compile and --test name the wrong file and quote the wrong line (cli.ts keys sourcePaths by basename). --check is right.
75. `--bogus`, `--strcit`, `-L` without a value and `--test` without a file pass silently. Usage errors.
76. A test file without a TEST: text mode exits 0 without a word, --json says "the test runner produced no report" and exits 2. One message in both: no test cases found.
77. `ASSERT_EQ(b, FALSE)` of a BOOL says "expected FALSE, got 1"; `ASSERT_EQ(x*3.0, 0.3)` says "expected 0.3, got 0.3". TRUE and FALSE, and enough digits (iec_test.hpp).

# Package 20D: found by packages 13A and 16A

78. Pass the check and fail in g++: `r := AND(u = 1, TRUE)` (u INT); `d := MUL_TIME(TC, 2)`, `ADD_TIME(TC, TC)`, `CONCAT_DATE_TOD(DD, TT)`, `SEL(b, s, 'x')` into a DINT; `c := SEL(b, 1, 2)` into an enumeration, TIME, DATE, TOD or STRING, `LIMIT(1.5, 2.0, 3.0)` into them; `TYPE Q : LDT`, `a : Q := CONCAT_DATE_TOD(DD, TOD#10:00:00)`.
79. `S : STRUCT f : CO := (IC); END_STRUCT` with an enumeration CO and an INT constant IC in parentheses fails in g++; so does `f : TIME := (IC)`.
80. `MAX(l, 9223372036854775808)` with a LINT l wraps the constant without a word.
81. A missing input in an initial value (`x : INT := F1();`) is accepted and runs with 0; in a body it is an error. An error there too.
82. `a : ARRAY[0..1] OF INT := [f.o, 1]` with a DINT output f.o gives no narrowing warning; `x : INT := f.o` does.
83. `FR([ar1, ar2])` with `a : ARRAY[*] OF AR`, AR an ARRAY type, is refused with "Cannot assign AR to ARRAY".
84. LDATE_TO_LDT(LDATE#9999-12-31) wraps at run time without a word.

# Package 20E: wrong values from code generation (found by a review of 692ee888; reproduced, 2026-12-24)

85. An alias default that calls a FUNCTION runs twice, or runs although it is overridden: `TYPE AL : INT := NX(); END_TYPE`, `FUNCTION FA : INT VAR_INPUT x : AL := gr; END_VAR`, `FA()` calls NX; `S : STRUCT a : AL; END_STRUCT` calls it twice per instance (also a subrange type). Cause: hoistValue in src/semantic/lower-input-defaults.ts returns `decl.type`, whose result variable starts with the alias's default; lowerTypeDefault avoids it by withoutDefault. Check the twin further down.
86. A METHOD's VAR_EXTERNAL is ignored when its own block or PROGRAM has a variable of that name: `FUNCTION_BLOCK B VAR_INPUT g : INT := 50; END_VAR METHOD PUBLIC M : INT VAR_EXTERNAL g : INT; END_VAR g := g + 1; ...` writes the member. Also an ARRAY, a local's initial value, a PROGRAM's METHOD. Cause: collectFBExternals (codegen.ts) skips file-scope globals, resolveVariableBaseName then gives the bare name; isExternalHiddenByInheritedMember covers inherited members only.
87. A variable named like a STRUCT TYPE that is reached only through an ARRAY type's element fails in g++: `TYPE V : STRUCT x : INT; END_STRUCT; AV : ARRAY[1..2] OF V; END_TYPE`, `v : INT := 1; a : AV := [(x := 7), (x := 8)];`; also the TYPE's own default, a FUNCTION's output, a METHOD's parameter, a STRUCT field. Cause: struct-init-codegen.ts writes the element type's bare name; qualify it.
88. A bare THIS as a pointer argument of MEMCPY or MEMSET (`MEMCPY(o, THIS, SIZEOF(THIS^))`, TwinCAT set) fails in g++ (static_cast from const FB to uintptr_t). `p := THIS` works.
89. `x := f.P := 4` with a PROPERTY P gives x the value of P's GET, not 4 (ast-builder.ts reads each target back). See the measurement in WORK.md, if there is one; else every target gets the assigned value, as docs/DIALECTS.md says.
90. A STRUCT field's default that names a field declared later reads it before it is set (`STRUCT d : INT := K * 2; k : INT := 1; END_STRUCT` gives 0). See WORK.md for the rule.

# Package 20F: valid programs refused, and an own METHOD replaced by a PROGRAM (review of 692ee888, reproduced, 2026-12-24)

Sets: d = default, t = TwinCAT, s = iec-3. Load libs/iec-std-functions.stlib in the tests of 95, 96 and 106: without it they do not show.

91. WRONG CODE: `nm();` in a METHOD calls the PROGRAM Nm, not the block's own (or inherited) METHOD or ACTION nm (t); d and s refuse it with a program_methods message. Checker (analyzer.ts, programCallDeclaration in type-checker.ts) and codegen: own members first, as for a FUNCTION of that name.
92. MUL_TIME, DIV_TIME, MUL_LTIME, DIV_LTIME refuse a subrange factor (`TYPE SU : INT(-10..10)`): durationScalingCall, temporalArgumentName use aliasBase, which stops at a subrange. A regression.
93. The same gap: `MUL(t, s)`, `DIV(t, s)`, `s * T#1s` (durationByNumberCall, durationTimesNumber), and `t + s`, `MAX(t, s)`, `EQ(t, s)`, `d - s` with a date or time pass and fail in g++ where a plain INT is refused (operandElementaryName).
94. An overriding METHOD with another parameter name is an error in every set. Measured in TwinCAT (package 6B in WORK.md): the names must match. Leave it.
95. `SEL(b, x, y)`, `MUX(1, x, y)` of a STRUCT (or block) S and an alias of it: "Cannot assign ANY to S" (selectedInputsType compares names without the aliases). `SEL(b, s, s2)` of two STRUCTs reports twice.
96. A PROPERTY read on a call result (`b.Me().PS`) has no expression type: `MOVE(b.Me().PS)`, `SEL(q, b.Me().PS, y)`, `ADD(b.Me().PT, T#1s)` are refused; `ADD(b.Me().PD, 1, 2)`, `b.Me().PX + T#1s`, `b.Me()^.PD` fail in g++. Give it a resolvedType.
97. VAR_IN_OUT p : REFERENCE TO S refuses a variable of an alias of S (also of a block); the VAR_INPUT takes it. A derived STRUCT or block: as the VAR_INPUT does.
98. `rfb := SEL(b, FH(1).v, rfb)`, both FB1: "'SEL' mixes FB1" (a member of a call result, uncomparableOperand).

# Package 20G: valid programs that fail in g++ (the same review)

99. `r := i / a` with an alias or subrange beside a REAL (`TYPE AR : REAL`, `SR : INT(0..9)`): iec_div is emitted for a REAL operand (isIntegerExpression judges by one operand).
100. ADD, SUB, MUL, DIV, MOD, ATAN2 with a variable of an alias of an elementary type: no matching function (harmonizeStdFuncArgs casts subranges only).
101. An INTERFACE's METHOD with a parameter named as the TYPE of a later one (`a : INT; b : A;`): the interface's class gets no collision renaming (owner undefined).
102. A PROPERTY's GET with `Me := THIS;` (POINTER TO the block): the getter is const and (*this) is emitted.
103. A PROPERTY or an ARRAY member of a call result as the argument of a VAR_INPUT ARRAY[*]: bind it as a call result (viewedResult).
104. TO_TIME, TO_DATE, TO_LTIME, WSTRING_TO_TIME of a WSTRING: no overload in iec_std_lib.hpp.
105. ATAN2 of integers: the rule of SIN and ATAN for both arguments (LREAL in d and t, an error in s).
106. TIME beside LTIME through an alias or a selection: `EQ(a, l)` with `TYPE ATI : TIME`, `SEL(b, a, l) = a`, `MAX(l, a) > a`.
107. A POINTER TO a derived block as a VAR_IN_OUT of POINTER TO its base: refuse it with the message STRUCTs have.
108. `G(p := pi^)` with VAR_IN_OUT p : REFERENCE TO INT.
109. `SEL(b, e, d) = e` of an enumeration e and a DINT d (t; also MUX, LIMIT). `a = e` with a of an alias of REAL or TIME is accepted and fails: refuse it as for REAL.
110. Invalid, and only g++ says so: `SEL(b, it, jt)` of unrelated INTERFACEs; `i := FS().b` of an ARRAY member; `it := NULL + 1`; `LEN(e)` of an enumeration.

## Found by packages 17B, 18A, 18B and 19B (package 21)

111. (17B) An ARRAY OF an INTERFACE given to a single interface, and an ARRAY of a block given to an ARRAY OF an INTERFACE, pass the check and fail in g++.
112. (17B) `VAR_GLOBAL pg : INT := gb.M(); END_VAR` with a library's global block `gb`, also as a STRUCT default, fails in g++.
113. (17B) A call by position of a library block that declares VAR_IN_OUT before VAR_INPUT binds the arguments in the wrong order: the archive does not keep the order of the sections.
114. (17B) `TO_LWORD(THIS)` and `TO_LWORD(p + 8)` with a pointer.
115. (17B, 18B) Time grows with the square of the length for a long chain of operators (also the walk of `isPointerValued`).
116. (18A) A block called in a POU's own result fails in g++: TYPE S : STRUCT fb : FI; END_STRUCT; END_TYPE, FUNCTION F : S with `F.fb(a := 4);` (a METHOD too).
117. (18A) An index on a value that is no ARRAY passes the check, g++ fails: `i[1] := 3;` with `i : INT`.
118. (18A) `VAR_IN_OUT q : TV` with `TYPE TV : ARRAY[*] OF INT; END_TYPE` passes the check, g++ fails; `ARRAY[*] OF INT` written in place works.
119. (18A) `a := [1, 2, 3]` into `ARRAY[0..1] OF INT`: the third value is dropped without a word.
120. (18A) A METHOD with VAR_IN_OUT `a` for an INTERFACE's VAR_IN_OUT CONSTANT `a`, which may then write it, is accepted without a word.
121. (18A) An FB_init that reads an instance set up later through a METHOD of it (`w := gg.Get()`) gets no warning; a plain read does.
122. (18A) A PROGRAM inside a STRUCT is not in the debug table ("unresolved type name").
123. (19B) `n := DREF(1);` passes the check and fails in g++ (operator""deref).
124. (19B) A FUNCTION that returns its own local instance as an INTERFACE gets a warning only and the program crashes: FUNCTION L : I1 VAR f : FF1; END_VAR L := f; END_FUNCTION, `q := L(); r := q.R();`.

## Found by packages 19A, 20C, 20E and 20F (package 22)

125. (19A) `q := REF(rr)` with an unbound `rr : REFERENCE TO INT` faults; ADR(rr) gives NULL since 19A.
126. (19A) `x := MAX(x, 10000000000)` with `x : DINT` stores 1410065408 without a message; `x := 100000 * 100000` the same.
127. (19A) `a : ARRAY[0..2**2] OF INT` and `[0..EXPT(2, 2)]` are refused: "'**' is not a constant". Ed. 3 takes a constant expression as a bound.
128. (19A) `FOR u := 0 TO 9223372036854775807 + 1 DO` with `u : ULINT` runs right but warns "FOR end value type INT is not compatible with control variable type ULINT".
129. (19A) `THIS^();` in a PROGRAM gives two syntax errors, not "THIS exists only in a FUNCTION_BLOCK".
130. (19A) With `k : ARRAY[0..1] OF K` and `p := ADR(k[0])`, `p + SIZEOF(K)` is not ADR(k[1]) for a block K with one INT (SIZEOF 32): find out whether SIZEOF or the arithmetic is wrong; a refusal or a warning is enough when it cannot work.
131. (20C) --decompile-lib writes two sources of one base name to one file, so the first is lost.
132. (20E) A STRUCT initializer runs the defaults it overrides: `TYPE AL : INT := NX(); S : STRUCT a : AL; END_STRUCT; END_TYPE`, `VAR s : S := (a := 3); END_VAR` calls NX once; an instance `b : B := (k := 5)` too.
133. (20E) `x := THIS^.a := 4;` and `x := b.Me().P := 4;` are parse errors: the further targets of a chained assignment take a plain variable only.
134. (20F) A getter that returns THIS as a POINTER TO fails in g++ ("no match for operator="): FUNCTION_BLOCK B PROPERTY PUBLIC PP : POINTER TO B GET PP := THIS; END_GET END_PROPERTY END_FUNCTION_BLOCK, `p := b1.PP;`.
135. (20F) A VAR_OUTPUT into a PROPERTY of a call result fails in g++: `r := F(i := 1, o => b1.Me().PD);` with `Me : REFERENCE TO B`.

## Found by the pruning of HANDOFF.md (package 22B)

136. A library whose dependency is not loaded, when the sources declare the missing name: FUNCTION FK in L1, L3's FD := FK(), only L3 loaded, the sources declare FK := 9: FD() silently gives 9. With a base FUNCTION_BLOCK instead g++ fails ("invalid use of incomplete type").
137. `ra : REF_TO ARRAY[0..2] OF INT; ra := SEL(g, ra, REF(ai));` is refused: "'SEL' mixes REF_TO ARRAY[0..2] OF INT and REF_TO ARRAY OF INT".
138. A pointer a user FUNCTION returns, written through a PROPERTY of a constant instance, is refused: `VAR CONSTANT kh : H; kh.PF^.v := 5` with `PF := Gp()`; `PF := ADR(gs)` is accepted.
139. An enumeration value past 2^53 computed from a named constant fails in g++: K : LINT := 9007199254740991; TYPE E : (A := K + 2, B) LINT.
140. ADR of a REFERENCE TO member of a CONFIGURATION global gives the wrapper's address: `gs.r REF= g; p := ADR(gs.r); p^ := 9` leaves g unchanged, one run ended in SIGSEGV; the same for `gin.r2` and `gs.ri.r2`. It works for a top-level VAR_GLOBAL.
141. A PROPERTY accessor and an ACTION cannot declare VAR_EXTERNAL (a METHOD can): find out what Ed. 3 and the docs say of each before changing it.

## Hunt 09, the front end (package 23)

The findings 1 to 19 are in FINDINGS.md of the branch claude/hunt-09-front-end, with causes and proposed fixes: read them there (`git show origin/claude/hunt-09-front-end:FINDINGS.md`). Settled questions:
- 14 and 15 measured: TwinCAT 4026.22 accepts a string literal over a line end, a CASE without a label, a CASE with ELSE only and a STRUCT without a field. Ed. 3 asks for at least one CASE selection and one STRUCT field, and has no line end in a literal. So: accepted as today in the default and TwinCAT sets through one new feature switch each (`multiline_strings`; `empty_constructs` for CASE and STRUCT), refused under iec-3.
- 3: an unused operand is an error like any other (undeclared name, more than one operand).
- 12: keep the outer error an error. 13: a lexer error whose comment, quote or pragma is open stays an error.

## Found by package 20G (package 23C)

142. A METHOD named as a TYPE that its block or interface uses fails in g++ (all sets): TYPE A : INT; END_TYPE FUNCTION_BLOCK F METHOD PUBLIC A : INT VAR_INPUT q : A; END_VAR A := q; END_METHOD END_FUNCTION_BLOCK. The METHOD needs another C++ name, the same one through EXTENDS, IMPLEMENTS and libraries (renamedMethods in member-mangling.ts).
143. SEL(TRUE, FA(), 1) with FA returning an ARRAY fails in g++ (all sets): the "mixes an ARRAY with a value" check knows variables and literals only.
144. MAX(i, w) with i : INT := 1 and w : WORD := 40000 is 1 in the default set and under iec-3 (w is cast to INT), 40000 in the TwinCAT set. By value 40000 is right.

## Found by the reviews r1, r2 and the docs job (packages 24A and 24B)

145. (24A) A named constant is folded to the number written, not to its declared type: `W : INT := 16#FFFF` is -1, but `q2 := W` into `INT(-10..10)` is refused as 65535; the same for arguments, STRUCT members and ARRAY elements in initial values, `H + 1` with `H : UDINT := 4294967295` (0), and false warnings for `CASE i OF W:`, `FOR i := 0 TO W BY W`. Cause: foldIntegerConstant (subrange-values.ts). Wrap to the declared width and sign after folding a named constant; no value for a typed + - * that leaves its type. The full text is finding R4 in REVIEW.md on origin/claude/review-r1-values.
146. (24A) `r : LREAL := MUL(u, 0.5)`, `ADD(u * i, 0.5)` with u : UDINT pass the check and fail in g++ (no matching function MUL(IEC_UDINT&, double)); `u * 0.5` works.
147. (24A) iec-3: `r : STRING[N] := 'abc'` with N : INT := 3 gives, beside the right error, the false warning "longer than STRING(1)".
148. (24A) A FOR variable of a subrange is never checked: `TYPE S : INT(2..9)`, `FOR s1 := 0 TO 12` gives no message and no fault. Constant start or end outside the range: the message an assignment gives. Mind that a loop may step one past its end by design: only the start value and values the body sees count.
149. (24A) `TYPE T3 : ARRAY[0..1] OF INT := [1, 2, 3]; END_TYPE` is accepted without a word while no variable has the type; with one it is refused.
150. (24A) A typed conversion of a POINTER TO TIME or a date is refused by its pointee, one of a POINTER TO INT is taken: `q : POINTER TO TIME; u := LWORD_TO_ULINT(q);` says "expects LWORD, got TIME".
151. (24A) `ATAN2(a, b)` of two INT passes the check and fails in g++ with --no-default-libs.
152. (24B) A plain VAR_GLOBAL block after a `{attribute 'qualified_only'}` one in the same file cannot be reached in the default set and under --strict ("Undeclared variable 'b'"), and `GVL.b` needs named_global_lists. markQualifiedOnly (qualified-only.ts:193) spreads the attribute to every later block of the file: do that only where named_global_lists is on, and only in a file that holds nothing but global lists. Finding 1 of REVIEW.md on origin/claude/review-r2-oop-libraries, with the library case.
153. (24B) A block or METHOD that declares `EN : BOOL` without an initial value does not run when the call leaves EN out (default, iec-3, --strict): that is right (the declared default is FALSE; the standard's own declaration has TRUE), but silent. Warn at a call that omits such an EN: name the block and say to declare `EN : BOOL := TRUE` or pass it. No warning with plain_en_eno.
154. (24B) ADR of an indexed member behind a REFERENCE TO fails in g++ when the index calls a FUNCTION and the bundled archives are loaded (finding 3 of r2's REVIEW.md: iec_ref_lock's lambda returns a copy). Run the shared-element-locks test with the bundled archives too.
155. (24B) `TASK T1(INTERVAL := iv)` with a global variable: Ed. 3 allows a variable there. The message must say that it is not supported, not "must be a constant expression".
156. (24B) A base's PRIVATE variable hides a global of its name in the derived block: `x` in a METHOD of D EXTENDS B is refused though the global x is the only x D can see. Take the global.
157. (24B) `PROGRAM NON_RETAIN P2 WITH T1 : Main;` gives four syntax errors, `PROGRAM RETAIN P1` one clear message: the same message for both.
158. (24B) `f(3, o => z)` (positional and named arguments in one call) is refused by --strict: add it to the list in docs/CLI.md.
159. (24B) An FB_init that reads a member block of a later instance, where that member block's own FB_init sets the value, gets no warning (package 21B, new finding 1; its text is the last commit of origin/claude/fix-21b-checks-and-speed).
160. (24B) `r := 1 + F(EN := FALSE, a := 2)` is taken when F declares EN and refused when it does not: the same rule for both (refuse, unless plain_en_eno makes EN an ordinary input).
161. (24B) After a change of features.ts alone, `npm run docs:dialect` stops with "dist/dialect is stale" because it looks at dist/dialect/profiles.js: compare each source with its own output.

## Found by the review r3 and packages 20D, 21A, 22A, 23B (packages 25A and 25B)

162. (25A) Arithmetic on an enumeration field behind an alias of its STRUCT fails in g++ (default, TwinCAT): `TYPE E : (ea, eb, ec); S : STRUCT e : E := ec; END_STRUCT; TT : S; END_TYPE`, `v : TT; r1 := v.e * 7;`. G1 in REVIEW.md on origin/claude/review-r3-composites-calls, with the other forms.
163. (25A) An ARRAY of an alias given to a VAR_IN_OUT ARRAY[*] of its base type fails in g++, and the reverse (G2 there): the check the VAR_INPUT form has.
164. (25A) One value given to an ARRAY[*] parameter passes the check, g++ fails (G3 there: STRUCTs, subranges, references, pointers, blocks, interfaces, enumerations).
165. (25A) Type pairs that pass the check and fail in g++ (the table G4 there).
166. (25A) `REF=` on a REF_TO is refused for a global only (G5 there). Ed. 3 has no REF=; refuse it everywhere where a variable, member or element is a REF_TO, unless origin/fix/cloud-packages has a test that wants it taken: then take it for a global too.
167. (25A) A REF_TO field takes no `REF(...)` in a structure initializer (G6 there; valid in Ed. 3).
168. (25A) A PROGRAM that holds itself, or two that hold each other, fails in g++ (G7 there): the check blocks have.
169. (25A) A member of a pointer's elementary target passes the check (G8 there): read, store, argument, REF_TO too.
170. (25A) An ARRAY too large to link (G9 there): an error above 2 GB for one variable, with its size.
171. (25A) The two texts of G10 there.
172. (25B) A REAL output captured in an alias of an integer does not saturate (package 20D, new finding 1): `f(o => a)` with `TYPE AI : INT`, o a REAL of 40000.5 gives -25536.
173. (25B) A TYPE's own default is checked only where a variable uses the TYPE: `TYPE AL : INT := F1(); END_TYPE` with a missing input passes (with 149 of package 24A: see what that branch, claude/fix-24a-constants, does).
174. (25B) Conversions of constants wrap without a word: `DINT_TO_INT(DINT#70000)`, `LTIME_TO_TIME(LTIME#100d)`, `LDATE_TO_LINT(LDATE#9999-12-31)`: a warning, as `i := DINT#70000` gives.
175. (25B) `x := x + 10000000000;` with x : DINT, and `x := MAX(x, l);` with l : LINT, wrap without the narrowing warning `x := l` gives.
176. (25B) `--decompile-lib` joins the category and file name of an archive to the output folder unchecked: `..` in one writes outside it. Refuse an entry that leaves the folder, with a test.
177. (25B) `LD .k` / `ST n` as the first IL instruction in the TwinCAT set, and `LD [1,2]` / `ST v`, are read as ST (startsStatement in il-detector.ts).
178. (25B) ST with lone CR line ends only: a message names 'NOPE' for `nope` (SourceLines in declared-spellings.ts splits at LF only).
179. (25B) An initializer that names some members calls the FUNCTIONs of the other members' defaults twice (item 132 of package 22A; its diagnosis is in the last commit of origin/claude/fix-22a-leftovers). Fix it if it can be done without changing the C++ of initializers that call nothing.

## Measured in TwinCAT 4026.22 (Probe147), and open notes of 22B and 23C (package 26A)

180. (26A) TwinCAT takes any variable as the control variable of a FOR: a STRUCT member (`s1.a`), an ARRAY element (`ar[1]`), a dereferenced pointer (`p^`), a member of a block instance, and a PROPERTY with GET and SET (`x.Q1`). Ours refuses them all. Ed. 3 allows a plain name only, so this is a new feature switch, in dialects/twincat3.json only; the default and iec-3 keep the refusal. Index and pointer are evaluated as often as TwinCAT would for `target := target + step` written out; a PROPERTY calls its SET and GET. Exit value, BY, EXIT and CONTINUE as for a plain variable. A PROPERTY without SET stays an error.
181. (26A) TwinCAT takes a POINTER TO a derived block for a VAR_IN_OUT that is a POINTER TO its base. Ours refuses it. POINTER TO is no Ed. 3 type: a new feature switch, in dialects/twincat3.json only. The other direction (base for derived) and pointers to unrelated types stay errors. The callee's store must reach the caller's own pointer variable.
182. (26A) TwinCAT refuses positional arguments in a call of a block instance (`k(4)`, C0044); Ed. 3 allows them. A switch as `no_negated_outputs` is, in dialects/twincat3.json only: an error there that names the input to write. The default and iec-3 stay as they are. FUNCTIONs and METHODs are not concerned.
183. (26A) A library's enumeration with a value past 2^53 is recorded in the archive without its members, so a program using the library does not find them.
184. (26A) `a := SEL(TRUE, FA(), 'abc')` with a mismatched type gives two errors for one fault.
185. (26A) After a stray `%`, `?`, `||` or `$` a second error follows the first, for the same place.
186. (26A) docs/DIALECTS.md says nothing on the stand-in for a library that is not loaded (package 22B): one line on its warning and on what stays an error.

## Found by hunt 14, the run-time environment (packages 27A, 27B, 27C)

Programs, causes and fixes: FINDINGS.md on branch claude/hunt-14-run-time, by the number given as H14.n.

187. (27A) H14.1: REPL `set` of a POINTER TO or REFERENCE TO overwrites the address; the next cycle crashes; `vars` shows part of the address as a number.
188. (27A) H14.2: REPL `set` of a STRING(n) writes past the variable.
189. (27A) H14.3: REPL `set` and `force` cut or misread a number and answer OK (16#FF, 2#101, 70000 into an INT, 12abc).
190. (27A) H14.8: `--build` ignores the PRIORITY of tasks that are due together.
191. (27A) H14.9: `--build` of a PROGRAM with a VAR CONSTANT fails in g++.
192. (27A) H14.17: `--build` runs a TASK with INTERVAL T#0s every 20 ms.
193. (27A) H14.18: REPL `run 0`, `run -3`, `run abc` run one cycle.
194. (27A) H14.21: REPL: text in brackets inside a STRING is taken as colour markup.
195. (27A) H14.22: REPL `code` shows the C++ of the second source file beside lines of the first.
196. (27B) H14.4: RETAIN data above 65535 bytes is never restored. Take the 32-bit length in a new format version; a blob of the old version is still read, or refused with its own status.
197. (27B) H14.5: a retained STRING or WSTRING is cut to 126 characters.
198. (27B) H14.6: the VAR CONSTANT of a library block is retained, writable and forceable.
199. (27B) H14.7: threaded build: a forced VAR_STAT is not held.
200. (27B) H14.14: a retained value is restored into a changed subrange or enumeration: with 196, as one change of the format.
201. (27B) H14.16: RETAIN of a pointer, reference or interface is not kept, and no message says so.
202. (27B) H14.23: wording of `VAR NON_RETAIN PERSISTENT`.
203. (27C) H14.10: a CONFIGURATION global ARRAY given to a VAR_INPUT ARRAY[*] fails in g++.
204. (27C) H14.11: FB_init of an ARRAY TYPE of blocks beside a variable named like the block fails in g++.
205. (27C) H14.12: a block in an ARRAY element whose type is an alias of a STRUCT cannot be called.
206. (27C) H14.13: a CONFIGURATION global named like a TYPE is refused, a file-level one is accepted: rename it as the file-level one is.
207. (27C) H14.15: two tasks that run one block in an ARRAY or a STRUCT, or share a VAR_STAT: the warning a plain instance gets.
208. (27C) H14.19: a TASK without PRIORITY under iec-3: checked: the grammar of Ed. 3 makes SINGLE and INTERVAL optional and PRIORITY mandatory, in the order SINGLE, INTERVAL, PRIORITY. A feature switch for a TASK without PRIORITY, on in the default and TwinCAT sets, off under iec-3 (an error there that says to add it). Do not refuse another order of the three.
209. (27C) H14.20: an error in a TASK's property names no file and shows no line.

## Found by package 24A (package 28A)

210. (28A) An enumeration without a base counts as DINT when a value names a constant, even a small one: `VAR_GLOBAL CONSTANT W : INT := 5; END_VAR TYPE E : (A := W, B := 0); END_TYPE`, then `i := e1;` with i : INT is an error in the TwinCAT set. implicitEnumBaseName (type-utils.ts) folds literals only. It must take the constant's value; the storage type of an enumeration whose values are literals stays as it is.
211. (28A) `TIME_TO_LTIME(q)` with q : POINTER TO TIME is accepted and takes the address as a TIME; with a POINTER TO INT it is refused by the pointee.
212. (28A) `FOR s1 := a TO z` with s1 of a subrange TYPE of INT and a, z : INT warns that INT is not compatible with the control variable's type, though INT is its base type.

## Found by hunt 16, public interfaces (packages 28A, 28B, 28C)

Programs, causes and fixes: FINDINGS.md on branch claude/hunt-16-interfaces, by the number given as H16.n.

213. (28A) H16.1: a global named like a constant of the debug runtime is read and written at the wrong address, or fails in g++.
214. (28A) H16.2, H16.9, H16.10: a `-D` constant (globalConstants) and a library's constant: signed values, the type of an untyped literal of the value, a real declaration for the symbol (`-K` stops the analysis today), checked names and values, exact integers. One change.
215. (28A) H16.4: compile() writes into the caller's globalConstants.
216. (28A) H16.11: VAR_EXTERNAL of a library's global: a plain STRING under the TwinCAT set, an ARRAY of arrays.
217. (28A) H16.12: SEL of pointers with a library's alias.
218. (28B) H16.3: `#line` and the line map name the wrong file with several sources. Keep the shape of CompileResult.lineMap for one source.
219. (28B) H16.7, H16.15: collectReferences, findNodeAtPosition and findInnermostExpression leave out members, the FOR variable, bounds, EXTENDS and IMPLEMENTS, and everything in an ELSIF.
220. (28B) H16.8: FUNCTIONs and METHODs with a VAR_OUTPUT do not build at gnu++14.
221. (28B) H16.13: compile options without effect: honour lineMapping, say of the others that they are ignored.
222. (28B) H16.14: POU-relative positions: IL, comments before the first statement, METHODs, ACTIONs, one-line PROGRAMs.
223. (28B) H16.16: the smaller ones (positions of "not debuggable", names in the spelling of the source, localeCompare).
224. (28C) H16.5: the CODESYS import drops code without a warning.
225. (28C) H16.6: a damaged `.library` ends the process; ZIP entries with their sizes behind the data.

## From hunt 18, the standard blocks and functions (FINDINGS.md on branch claude/hunt-18-standard-blocks has programs, causes and fixes; H18.n is its number)

226. (29A) H18.1: REPLACE of a WSTRING by a longer text garbles the rest.
227. (29A) H18.3: INSERT and REPLACE at the longest length drop the new text, not the end.
228. (29A) H18.5: STRING_TO_DATE and STRING_TO_LDATE of a text without a number (0 like the others), and the overflow of a large year.
229. (29A) H18.6: the text of a negative LTOD and of an LDATE before the year 0: a sign in front, and the text reads back to the same value.
230. (29A) H18.7: STRING_TO_* of a literal's text: take a single `_` between digits and `2#`, `8#`, `16#` in the integer and bit conversions (Ed. 3: the text conforms to the literal). C's forms (`0x1p3`) are no literal: read only the part a literal has.
231. (29A) H18.8: LEN and FIND past 32767: saturate at 32767, and warn at the declaration of a longer STRING or WSTRING.
232. (29B) H18.2, H18.12: an LTIME preset of TON, TOF, TP (also an alias of one): a constant that does not fit TIME exactly is an error, a value not known to fit a warning that names LTON, LTOF, LTP; same for `t.PT := l`, initial values, IL and test files; correct docs/IEC_COMPLIANCE.md.
233. (29B) H18.4: a preset less than a cycle below the maximum of TIME never ends. Also the *_TIME blocks of the library.
234. (29B) H18.9: IL: `S c` and `R c` with a block instance that has an input S or R.
235. (29B) H18.10: IL: a FUNCTION call as the first instruction.
236. (29B) H18.11: Table 36 functions in a STRUCT field's default.
237. (29B) H18.14: the parts of the CONCAT_ functions are ANY_INT: a BOOL is refused, a REAL as in LEFT.
238. (29C) H18.13: the missing standard functions, checked in Ed. 3: `*_BCD_TO_**` and `**_TO_BCD_*` with * one of BYTE, WORD, DWORD, LWORD and ** one of USINT, UINT, UDINT, ULINT, the overloaded `BCD_TO_**`, `TO_BCD_*`, `*_BCD_TO`-forms of Table 22; TO_BIG_ENDIAN, TO_LITTLE_ENDIAN, FROM_BIG_ENDIAN, FROM_LITTLE_ENDIAN (Table 37: any integer, bit string, CHAR, WCHAR, date and time types, arrays and structures of them; input and output of one type); IS_VALID (REAL, LREAL: FALSE for NaN and infinity) and IS_VALID_BCD (BYTE, WORD, DWORD, LWORD) of Table 39. A user's FUNCTION of such a name wins, as for the other standard functions. An invalid BCD digit: choose, document, no undefined behaviour.

## Decided or left open after hunt 18 and package 24B (measured in TwinCAT 4026.22)

239. (29D) Ed. 3, Table 24 (2, 44 and the LREAL and LWORD pair, 1 and 43): REAL_TO_DWORD, DWORD_TO_REAL, LREAL_TO_LWORD, LWORD_TO_LREAL copy the bits (16#3F800000 is 1.0). Here they convert by value, as TwinCAT does. New switch, on in the default set and in dialects/twincat3.json, off under iec-3: by value with it, the bits without. The overloaded TO_ forms, constants in every place, IL and tests alike. Other pairs (REAL to WORD, LREAL to DWORD) are not in the table: leave them.
240. (29D) Ed. 3's F_TRIG has M starting at FALSE, so a first call with CLK FALSE gives Q TRUE. Here, and in TwinCAT, M starts at TRUE. New switch, on in the default set and in dialects/twincat3.json, off under iec-3. F_EDGE inputs go by the same rule: look the present code up first.
241. (29D) The warning for an omitted EN without an initial value (src/semantic/omitted-en.ts) does not come for a library block: the archive does not record whether an input has one. Record it; an old archive gives no warning.
242. (29D) A library's global whose name a base block's PRIVATE variable or PROPERTY has is refused in the derived block; one of the program is taken.
243. (29D) `TYPE T3 : ARRAY[0..1] OF INT := ['a', 2]; END_TYPE` is accepted when no variable has the type.
244. (29D) A constant position 0 in MID, DELETE and REPLACE gets no message, -1 warns: warn for 0 too.
245. (29D) A date that does not exist from constants, `CONCAT_DATE(2023, 2, 29)` or month 13, carries over without a word: warn (the value stays); the same for CONCAT_DT, CONCAT_LDATE, CONCAT_LDT and the parts of CONCAT_TOD and CONCAT_LTOD.

## From hunt 17, test files and the command line (FINDINGS.md on branch claude/hunt-17-tests-and-cli has commands, causes and fixes; H17.n is its number)

Left out, in work elsewhere: H17.7 (218, 28B), H17.8 to H17.11 (187 to 191 and 195, 27A), H17.12 and the sign in H17.3 (214, 28A).

246. (30A) H17.1: the output overwrites an input whose name does not end in .st or .il. No output, header, binary or REPL file may ever be one of the inputs: usage error, exit 2, nothing written.
247. (30A) H17.2: `-o` with another ending than .cpp: the header replaces the C++.
248. (30A) H17.3: the text of a `-D` value read whole as an ST integer literal; what is none stays a pragma define only; beyond LINT and ULINT a usage error.
249. (30A) H17.4: two `-D` values of one name in libraries and the program: a warning that names both.
250. (30A) H17.14: `--build` with an output named main.cpp.
251. (30A) H17.18: --source-comments has no effect; `-O` is not given to g++ under --build; -d and --no-line-mapping: say in the help and docs/CLI.md what they do. (28B says the same of the API's options, item 221: look at that branch first.)
252. (30A) H17.19: two modes in one command are a usage error, exit 2.
253. (30A) H17.20: a library name with a path separator or `..` is refused; write errors without a stack trace.
254. (30A) H17.21: a second library of one name that differs is dropped without a word: warn with both paths.
255. (30A) H17.25 to H17.28, H17.32, H17.33: paths and JSON of warnings under --test, the file of a TASK's error, errors without a place, the C++ compiler's name, `-L` of a file, the empty output folder.
256. (30B) H17.5: a large variable of a TEST or SETUP overflows the stack: keep it off the stack.
257. (30B) H17.6: MOCK through a pointer or reference to the base block, and MOCK_VERIFY_CALL_COUNT the other way round; also for library blocks and a base in a library without hooks.
258. (30B) H17.13: --test with an unused library block whose own library is not loaded.
259. (30B) H17.15: SETUP, TEARDOWN and TEST in any order; a second SETUP or TEARDOWN reported by name.
260. (30B) H17.16: `E.q2` in a TEST beside a variable `e : E`, as in a POU.
261. (30B) H17.17: a CONFIGURATION's constant as a bound or length in a TEST.
262. (30B) H17.22: reserved names under --strict in a test file.
263. (30B) H17.23, H17.24, H17.29 to H17.31: failure messages of PROGRAM members, the errors in one round, a METHOD without parentheses, MOCK_FUNCTION of a METHOD, the spelling of an enumeration's value.

H15.n and H19.n are finding n of FINDINGS.md on the branches claude/hunt-15-random and claude/hunt-19-start-values: programs, causes and suggested fixes are there.

264. (31A) H15.1: ADD, SUB, MUL, DIV built as an operator lose the parentheses of their arguments: `MUL(y, x + 1.0)`. The worst of the list: a wrong value without a message.
265. (31A) H15.2: an unsigned integer beside a negative REAL literal is divided and compared as LINT; `ud / -0.5` ends the process.
266. (31A) H15.3: a constant past DINT makes only its own operation a LINT: `5000000000 - d - d2`.
267. (31A) H15.4, H15.5: a negative USINT or UINT difference, and an untyped negative constant, beside a wider unsigned value.
268. (31A) H15.8: TwinCAT set: `us - s - us2` is unsigned again after the second operator.
269. (31A) H15.13: `MAX(l, l ** 2) MOD 7` fails in g++.
270. (31B) H15.6: a CASE label outside a computed selector's type matches after wrapping.
271. (31B) H15.7: REAL_TO_USINT of an integer wraps instead of saturating.
272. (31B) H15.9: ADD to NE with computed arguments beside a call result. Integers of ADD, SUB, MUL, MOD, AND, OR and XOR are done (`detail::common_integer_t` in iec_std_lib.hpp); what is left: REAL, DIV, the comparisons with 64-bit constants.
273. (31B) H15.10, H15.11: the same functions with a library's alias or subrange, and with a FUNCTION's own result as an operand.
274. (31B) H15.12: ROL and ROR of SEL or MUX with an untyped constant.
275. (31B) H15.14 to H15.16: an untyped constant beside an alias of an unsigned type, an alias of a short integer as a length, a flat list for each two-dimensional element: all valid and refused.
276. (31C) H19.1, H19.2: a subrange output captured into a variable checks the caller's old value; a subrange input or PROPERTY is cut to its base type before the check.
277. (31C) H19.6, H19.7, H19.17, H19.18: subrange checks that are missing: a STRUCT field's REAL default, VAR_IN_OUT CONSTANT, a CONFIGURATION global set to a named constant, the warnings.
278. (31C) H19.14: a TIME, date or STRING into an element, field or TYPE default of a subrange type fails in g++.
279. (31D) H19.3, H19.4, H19.5: a REAL stored through a library's alias of INT, through a POINTER TO an integer and as a global's start value wraps.
280. (31D) H19.10, H19.11, H19.13, H19.20: lists: into a FUNCTION's own result, into an ARRAY OF a library's alias of LTIME, as a STRUCT field's default.
281. (31D) H19.9, H19.12: a STRUCT field's default takes a STRING[3] constant uncut; one that names an LTIME constant written `T#5ms` fails in g++.
282. (31D) H19.8, H19.19: a library TYPE's default and the declared type of the constant it names, or a bit of it. Look at claude/fix-28a-outside-constants first: it may fix these.
283. (31D) H19.15, H19.16, H19.21: `F('x')` of a library FUNCTION with a CHAR input, `TYPE TE : DATE := 5`, a library FUNCTION's VAR_IN_OUT CONSTANT of an alias type.
284. (31E) From 27A: `force` of a STRING in the REPL always answers "Invalid value"; a variable of an alias or enumeration type is shown as `OTHER = <?>` and cannot be set (getTypeTag in repl-main-gen.ts reads the written name only).
285. (31E) From 27A and 29A: docs/REPL.md (order by PRIORITY, INTERVAL T#0s, number formats, a long STRING is cut, constants and pointers read-only, `code` shows the first source) and docs/IEC_COMPLIANCE.md (LEN and FIND stop at 32767, the forms STRING_TO_* reads).
286. (31E) From 28C: a V2.3 block named `Public` is refused in the CODESYS import.

R4.n is point n of REVIEW.md on the branch claude/review-r4-merged.

287. (32A) R4.4 (first, a regression): TwinCAT set: `o : INT := CP[1]; cp : INT;`, a STRUCT default that reads an element or member of a constant named like a field, passes the check and fails in g++: bring development's message back, and check the field's type.
288. (32A) R4.5: TwinCAT set: UINT_TO_STRING and UINT_TO_REAL of `u - v` keep bits a UINT does not have; UINT_TO_LINT cuts them.
289. (32A) R4.6: TwinCAT set: `c / KI` of a ULINT and a positive named constant is computed as LINT; `c / INT#10` is right: take the constant's value.
290. (32A) R4.7: `F : INT := REF(g)` as a STRUCT default passes the check and fails in g++, as `a : ULINT := ADR(g)` does.
291. (32A) R4.8: `--dialect iec-3 --feature +sibling_field_defaults` has no effect; the tests that build TwinCAT as iec-3 plus features do not test the real profile.
292. (32A) R4.9: an IL body in a METHOD gives a message about generated code: say that IL is not supported in a METHOD.
293. (32A) R4, table of intended changes: TwinCAT set: warn about `FOR k := 0 TO u - 1` with an unsigned u (never ends when u is 0) and about `p + (u - v)` of a pointer. A warning must not appear for a constant end value.

From the reports of 25B, 27B, 27C and 28A:

294. (33A) (27C) A literal or scalar expression given to an ARRAY[*] input of a FUNCTION or METHOD (`FV(5)`) passes the check and fails in g++; a scalar variable is refused.
295. (33A) (27C) Two tasks that run one instance of a library block (`t : TON` in a VAR_GLOBAL) get no warning in a threaded build: call-reads.ts knows no body of a library block. Take it as storing into itself.
296. (33A) (27B) The qualifiers of a file-level VAR_GLOBAL are not checked: `VAR_GLOBAL NON_RETAIN PERSISTENT` passes there and is an error in a CONFIGURATION.
297. (33A) (27B) strucpp_force_capture (iec_force.hpp) sets flags 0: in a threaded build a global or VAR_STAT forced from a source-level debugger is not held at the cycle boundaries. Read from the source: reproduce it first.
298. (33A) (27B) On an AVR retain_vars[] lies in flash (STRUCPP_DEBUG_FLASH) and iec_retain.hpp reads it as plain memory. Read from the source: test it with a stand-in for the flash access macros, as the debug table's tests do.
299. (33A) (28A) `TO_LTIME(q)` with q : POINTER TO TIME takes the address without a word; TIME_TO_LTIME(q) is refused. Integer targets of an address stay as they are.
300. (33A) (28A) `TYPE E : (A := W, B); END_TYPE` with W a constant of the CONFIGURATION: one clear message; the second one, about E's base type DINT, misleads.
301. (33A) (25B) `x := MAX(x, l)` (x DINT, l LINT) is a warning under --strict where `x := l` and `x := x + l` are errors.
302. (33A) (27B) docs/RUNTIME.md still says the retain image format is 2: it is 3 now; describe the header, the string sizes and when stored values are discarded.

From the report of 28B:

303. (34A) (28B) The AST of analyze() for an IL body holds the positions of the converted ST: moveToIlOperands (src/index.ts) moves diagnostics only. Move the expression spans too and widen each statement's span to its operands, so that the position search finds them.
304. (34A) (28B) An error in a {...} over several lines has an endColumn past its line and no endLine: toCompileErrors (src/frontend/parse-errors.ts) knows the length of a lexer error, not its text.
305. (34A) (28B) analyze() gives no "is not debuggable" warnings (the debug table is built by compile() only), and which of two clashing TYPEs a message names depends on the order of the files.
306. (34A) (28B) Names nothing declares are still upper case in "has no parameter named", "has no method", "no input or output named", "ACTION X.Y: X is not a PROGRAM" and the length of a STRING: give them as written and change the tests that pin them.
307. (34A) (28B) docs/CLI.md describes -O, --source-comments and --no-line-mapping as before and does not list memberName and memberKind of --check --json; docs for the API do not name lineMapsByFile. Do not run Prettier on the file.

From the reports of 29B, 30A and 31E:

308. (35A) (29B) In the TwinCAT set an LTIME preset of TON, TOF or TP (constant or variable, through a call, a member store, an initial value) is an error, as TwinCAT 4026 refuses it; the other sets stay as 29B made them (a constant that does not fit is an error, a value not known to fit a warning).
309. (35A) (29B) Fails in g++ ('class strucpp::RS' has no member named 'S_'): TYPE D : RS; S : STRUCT t : RS; END_STRUCT; END_TYPE PROGRAM Main VAR a : ARRAY[0..1] OF D; i : INT; s : S; sa : ARRAY[0..1] OF S; END_VAR a[i].S := TRUE; END_PROGRAM. It needs both s and sa; the name comes from needsFieldMangling in codegen.ts.
310. (35A) (29B) Fails in g++ (no operator+ for IEC_DATE and TIME_t) in the default and TwinCAT sets: TYPE S : STRUCT x : DATE := D#2024-01-01; y : DATE := x + T#1d; END_STRUCT; END_TYPE. Give the message `x + T#1d` of a DATE gets in a body.
311. (35A) (31E) STRING_TO_BOOL gives TRUE for any text that starts with T, t or 1 (iec_string.hpp:1386): 'Tomorrow', '10'. Find what Ed. 3 says in HANDOFF.md or docs/IEC_COMPLIANCE.md and what the docs say of TwinCAT; the whole text should count: TRUE and 1 are true. Change it in the runtime and the constant folding alike.
312. (35A) (31E) `TYPE Public : INT; END_TYPE` and `VAR Public : INT; END_VAR` do not say that the word is a keyword ("Expected `END_TYPE`, found `PUBLIC`"). Say it, as 31E did for the names of POUs.
313. (35A) (30A) docs/CLI.md: exit 2 for two modes and for an output that is an input, the names -o gives with and without --build, main_repl.cpp, warnings in the --test JSON, a -D name given twice in other case (the last counts). Do not run Prettier on the file.
314. (35A, from 26A) A false warning for two enumeration values that are equal as doubles: TYPE EB : LINT (A := 9007199254740992, B); END_TYPE and CASE e OF A: n := 1; B: n := 2; END_CASE gives "CASE label B overlaps an earlier label".

## Review r5 (REVIEW.md on claude/review-r5-followups); R5.1 and R5.2 are fixed on wip/merge-clean
315. (R5.3) A FOR written out (for_any_variable) gives collectReferences and findNodeAtPosition its copies and a made TRUE.
316. (R5.4) `FOR s.u := 3 TO 1 BY -1` with `u : USINT` gives a false narrowing warning; the plain FOR does not.
317. (R5.5) An enumeration value named like a supplied constant (`-D B=1`, or a constant of a library) passes the check and fails in g++.
(R5.6 and R5.7 are fixed on wip/merge-clean.)

## Hunt 21, random references (FINDINGS.md on claude/hunt-21-random-references holds the programs and causes)
318. (1) A CHAR reached by `p^` is compared as a signed byte. Class 1.
319. (2) `c := F(o => p^)` with p on c keeps the output, not the result. Class 1.
320. (3) A REFERENCE TO an elementary type given to a VAR_IN_OUT is copied; a kept REF points to a dead temporary. Class 1.
321. (4) `F(p := q^)`, q a REF_TO an alias, fails in g++.
322. (5) An output captured into `THIS.s.f` or `THIS.a[1]` of another type fails in g++.
323. (6) The SET of a PROPERTY behind a pointer member: `THIS.p^.P := v`, `SUPER^.p^.P := v`.
324. (7) `THIS.f.P = 'z'`, P a PROPERTY of REFERENCE TO CHAR or WCHAR.
325. (8) `P REF= s` in a GET, s of an alias type.
326. (9) A library block storing a TIME in a REFERENCE TO LTIME (dates alike).
327. (10) A pointer to a CHAR, WCHAR, date, time or STRING is typed as what it points to.
328. (11) REFERENCE TO POINTER TO T: ADR stores, `rp^(...)`, `REF= rp^`, `REF(rp^)`, `__ISVALIDREF(rp)`.
329. (12) `q^^ = q^^` of a STRUCT with a file-level q.
330. (13) MAX of two SELs of long date and time literals.
331. (14) `s.a := P.a` in a SET, P a STRUCT with a REF_TO field, is refused.

## Left by 25A, 31B, 31D and 32A (programs in the last commit's message of claude/fix-25a-composites, fix-31b-function-operands, fix-31d-stores-and-defaults, fix-32a-review-r4)
332. (25A 1) `p := p + SIZEOF(INT)` with p a VAR_EXTERNAL POINTER TO INT fails in g++ in the default set.
333. (25A 2) The default of an LTIME type in the rest of an ARRAY is a million times too large. Class 1.
334. (25A 3) A large ARRAY in a VAR_GLOBAL makes the compiler slow, then out of memory (debug-table-gen.ts lists every element).
335. (25A 4) Two variables of 1.5 GB in one PROGRAM pass the check and do not link.
336. (25A 5) An in/out INT takes a POINTER TO INT with a warning and cuts it to 16 bits: an error for any type narrower than the pointer.
337. (25A 6) The path of a cycle in "holds an instance of itself" is in capitals.
338. (31D 1) `ARRAY[0..1] OF INT := [2.7, 16#FFFF]` and `[i, 16#FFFF]` fail in g++.
339. (31D 2) A library TYPE's default naming an integer constant whose value is a REAL call rounds instead of truncating.
340. (32A 1) default and iec-3: `FOR k := 0 TO ud - 1` with ud = 0 never ends, without a warning.
341. (32A 2) `a : BOOL := n.KB` in a STRUCT with a global constant KB fails in g++.
342. (32A 3) TwinCAT set: `c / (KI * 2)` of a ULINT c and a named constant KI is divided as LINT.
343. (32A 4) `a : INT := n[7]` past the end of the field n in a STRUCT default compiles without a message.

## Hunt 22, library groups (programs and causes: FINDINGS.md on claude/hunt-22-library-groups; its numbers in brackets)
344. (1) A library's own FUNCTION is replaced by another library's of the same name when compiled alone beside a group archive. Class 1.
345. (2) A manifest names another library's TYPE like its own. Class 1.
346. (3) A dependency that changed since is not noticed. Class 1.
347. (4) The `__DEF_` function of an input's default has another name or owner in a group.
348. (5) An archive built against `X` does not find it when the group emits `X__LA`.
349. (6) "which declares it differently now" for a TYPE that did not change.
350. (7) Rebuilding the owner of a shared TYPE makes two libraries re-export it from each other.
351. (8) C++ names of members and METHODs depend on how the archive was built.
352. (9) A library of a cyclic group cannot be rebuilt alone.
353. (10) In a group `LA.g` is refused when both libraries declare a global g.
354. (11) An instance passed to another library's INTERFACE of the same name.
355. (12) An enumeration or ARRAY type named like another library's block or STRUCT.
356. (13) A library's TYPE named like a global of its dependency is refused with --compile-lib.
357. (14) `IEC_S__LA` missing after a rebuild of LA.

## Found on 2026-12-24 in the evening (358 to 372)

H20.n is finding n of FINDINGS.md on the branch claude/hunt-20-large-programs: program, expected value and cause are there.

358. A CASE range of a plain variable wraps: `CASE si OF 40..300:` of a SINT matches 40..44 instead of 40..127. A range goes by value, as one of a computed selector does (package 31B), in every set, with the warning kept.
359. TwinCAT set only: a bare value two inline enumerations of one POU share takes the number of the enumeration declared LAST, also for a variable of the first (TwinCAT 4026.29: e1 : (aa, w1, zz); e2 : (aa, m1, m2, m3, zz); e1 := zz stores 4, CASE e1 OF zz and e1 = zz compare with 4, i := zz gives 4). We store the number of the variable's own enumeration, which stays. Add a warning where the two numbers differ, saying that TwinCAT uses the other number. First check that i := zz gives the last one's number here too.
360. H20.1: `rr.p^`, a pointer member reached through a REFERENCE TO, fails in g++.
361. H20.2: a global block's FB_init and VAR_STAT.
362. H20.3: a block in an ARRAY, STRUCT or behind a pointer named like a string function.
363. H20.4: MOVE of a pointer into a variable of the same pointer type under another name.
364. H20.5: SEL and MUX with a FUNCTION's own result of a STRUCT type.
365. H20.6: a library POU's VAR_IN_OUT bound to a FUNCTION's own result loses what the callee writes.
366. H20.7: the own result of a FUNCTION or METHOD bound to a VAR_IN_OUT of another type fails in g++.
367. H20.8: an output captured into the own result of another type, also into `THIS^.member`, fails in g++. (H20.9, the condition of R=, is fixed on fix/reset-condition.)
368. A base's PRIVATE PROPERTY with the name of a TYPE or an enumeration value still hides it in a derived block ("Cannot access PRIVATE property"); own-property-names.ts. Base: claude/fix-29d-iec-forms, which fixed it for a global.
369. A library source without library_namespaces that writes its own namespace in a TYPE's default gets the refusal twice (report of 29D, finding 4).
370. A force taken with strucpp_force_capture on a CONFIGURATION global is written without the global's mutex in a threaded build (report of 33A, finding 2).
371. A METHOD of a library block called by two tasks, and an instance handed over as VAR_IN_OUT in one task and called in another, give no warning (report of 33A, finding 3).
372. TO_STRING(q), TO_WSTRING(q) and TO_BOOL(q) with q a POINTER TO TIME take the address without a word (report of 33A, finding 4).
373. The warning "The end value of the FOR loop is an unsigned difference" also comes for a loop inside a test of the count: `IF n > 0 THEN FOR i := 0 TO n - 1 DO`, `IF a <> b AND s.n > 0 THEN`, `IF (n > 0) AND (...) THEN`, also `n <> 0`, `n >= 1`, `0 < n`, a RETURN or EXIT under `IF n = 0` before it, and `p - 1` with p a SIZEOF quotient. No warning where an enclosing IF (or an ELSE of the contrary) proves the difference is not below 0 and nothing stores to n in between; it stays for the unguarded loop.
374. (user, 2026-12-24) Test files: after `MOCK x` a TEST or SETUP may write x's VAR_OUTPUTs with a plain assignment (`c.s.value := 80;`). Without a MOCK of that instance it stays the error, whose text then suggests `MOCK`. Internal VARs stay protected; program sources are unchanged. Outputs set this way on an instance that outlives the test get their former values back when the test ends. Tests of both cases, docs/TESTING.md, HANDOFF.md.
Item 179 is closed, no change (user, 2026-12-24: do as TwinCAT does). Probe155, 4026.29: TwinCAT runs the type's whole default initialisation first and stores the initializer's members afterwards. So `s : S := (k := 5)` with `d : INT := k * 2` keeps d from k's own default, and the default of a member the initializer names is still evaluated. Measured for a STRUCT and an ARRAY of STRUCT in VAR_TEMP; not read for a block instance.

From hunt 20 (programs and causes: FINDINGS.md on claude/hunt-20-large-programs; its finding 9 is fixed):
375. Hunt 20 finding 10: `THIS^.p^.Prop := x` fails in g++.
376. Hunt 20 finding 11: a REFERENCE TO a block inside an inherited STRUCT or ARRAY, or a FUNCTION's own result, cannot be called.

From hunt 23 (FINDINGS.md on claude/hunt-23-built-trees):
377. Finding 1: a FOR over a member, element or `p^` loses the grouping of its end and step.
378. Finding 2: a FOR over an enumeration loses the grouping of its step.
379. Finding 3: named arguments of a standard function run in the order of the parameters.
380. Finding 4: `a[b.P] S= c`, `R=` and `x := a[b.P] := v` run an index's GET twice.
381. Finding 5: a derived block without SUPER() never sees the edge of an inherited R_EDGE input.

From hunt 24 (FINDINGS.md on claude/hunt-24-instruction-list), one item each:
382. H24.1, NOT of an untyped constant beside a bit string inside another expression (ST too).
383. H24.2, `SUB INT#5-3` in IL.
384. H24.3, SUPER() in an IL body with a jump, label or RET.
385. H24.4, an ACTION before or after an IL body.
386. H24.5, the operators `&` and `&N`.
387. H24.6, parentheses in an IL body with a jump, label or RET.
388. H24.7, an instruction list as the value of a formal input.
389. H24.8, a comment over two lines between operator and operand.
390. H24.9, a number as a label.

Left by 31A, 31C and 36A (reports: last commits of claude/fix-31a-number-values, claude/fix-31c-subranges, claude/fix-36a-review-r5):
391. 31A finding 1: a CASE label above the type of a computed selector is dropped: `i : INT := 20000; CASE i * 2 OF 40000:` takes the ELSE. Measure nothing: in the TwinCAT set a label outside the selector's type is an error C0032 there (Probe153); the other sets take the label.
392. 31A finding 2: `l := -ud` of a UDINT 1 into a LINT is 4294967295 in the default set, `-1 * ud` is -1. Make both alike there; the TwinCAT set stays.
393. 31C finding 1: a REFERENCE TO output captured into a PROPERTY of a subrange type fails in g++.
394. 31C finding 2: `s := d` and `b1.P := d` with a subrange of INT give no narrowing warning.
395. 36A findings 1 and 2: start and end of a FOR written out for a member are graded unlike those of a plain FOR.
396. 36A finding 3: docs/CLI.md says -D emits `constexpr size_t`; it is int32_t or int64_t.

From hunt 24, second half (FINDINGS.md on claude/hunt-24-instruction-list), one item each:
397. H24.10, `ST t[i]` after a call that changes `i`.
398. H24.11, a value carried to a label is held in a subrange.
399. H24.12, a literal carried to a label takes the other value's type.
400. H24.13, an integer carried to a label beside a REAL loses digits.
401. H24.14, SINT and UDINT carried to a label.
402. H24.15, a loaded instance is copied where it is stored.
403. H24.16, a METHOD of an element or through a pointer, THIS^ or SUPER^ as an instruction.
404. H24.17, the formal call of a standard function named like an operator.
405. H24.18 and H24.19, CAL of a FUNCTION; `S` and `R` on an INT.

From hunt 23, second half (FINDINGS.md on claude/hunt-23-built-trees), one item each:
406. Finding 6, order of the arguments of the typed time functions.
407. Finding 7, a bit written through a PROPERTY.
408. Finding 8, two in/outs by copy sharing an element.
409. Finding 9, `z := f.MV(q => b[c.P])` of a METHOD without a result.
410. Finding 10, `a[c.M(), c.M()] := 1` runs the indices from right to left.
411. Finding 11, the getters of a library block have no order.
412. Finding 12, a VAR_INST whose initial value reads a member or PROPERTY of a global block.
413. Finding 13, a bit of an element of a CONFIGURATION global: the index runs twice.
414. Finding 14, a chained assignment in a TEST computes its index once per target.

New switches, for the TwinCAT set only (each: registry, dialects/twincat3.json, DIALECTS.md, CLI.md, a test with it on and one with iec-3 and the default set):
415. Enumeration values past the base type (feature `enum_bit_patterns`). TwinCAT 4026.29 accepts them and stores the low bits (measured): INT 16#FFFF and 65535 are -1, INT 16#8000 is -32768, SINT 16#FF is -1, DINT 16#FFFFFFFF is -1, without a message; UINT -1 is 65535 with a warning. A value that needs more bits than the type has (INT 16#10000) stays an error. Characters stay as they are. A list without a base type: 40000 is -25536 in TwinCAT, whose default base is INT; we take a DINT there: keep that and say so in the docs. Without the feature a value past the base type stays an error. `checkEnum` in src/semantic/array-bounds.ts; a following member without a value counts on from the stored value (not measured, say so).
416. 35A item 308: LTIME presets of TIME timers (feature `no_ltime_timer_presets`); what it needs is in the last commit message of claude/fix-35a-report-findings.

Left by 35A, 37A, 37B, 39B, 40A and 40C (reports: last commits of their branches):
417. 35A finding 1: messages for a variable or ACTION named Public.
418. 37A finding 1: a character literal for a CHAR input of a library FUNCTION fails in g++. Finding 2: `p^ < q^` of CHAR and WCHAR accepted.
419. 37B: a REFERENCE TO POINTER TO given to a VAR_IN_OUT POINTER TO is copied, so aliasing is lost.
420. 39B: `LA.g` in a POU of LB with a local g, default set with +library_namespaces, in a group.
421. 40C findings 2 and 3: a base's PRIVATE METHOD hides a FUNCTION; `e := Green` beside a base's PRIVATE PROPERTY Green.
422. 40A finding 2: `q := MOVE(0)` with q a POINTER TO.
423. docs: IEC_COMPLIANCE.md on STRING_TO_BOOL (35A, "To know"), RUNTIME.md on forces and locks (40C finding 1). This item allows changes in docs/.

Left by the review of fix/property-call-results (merged into wip/merge-clean as 89302f5c; `callHeadType` in src/semantic/type-checker.ts). All four are accepted, or wrongly refused, for a call on the block's own PROPERTY and fail in g++; with `_x : FB_X` in its place they work:
424. A PROPERTY named like a PROGRAM is taken as the PROGRAM: `PROPERTY Main : I_X`, `b := Main.Clear().Done;` in the block, beside `PROGRAM Main`. The callers test `sym?.kind === "program"` before they ask `callHeadType`. With METHODs of the same names in the PROGRAM the valid block is refused.
425. PRIVATE and PROTECTED are not checked on a bare PROPERTY head: `i := x.Priv();` with `PROPERTY x : REFERENCE TO FB_X`; `_n.Priv()` and `THIS^.x.Priv()` are refused. `checkDottedFunctionCallAccess` in src/semantic/analyzer.ts knows variables only. Library blocks too.
426. The result under its own name has no type for a chain: `METHOD Val : I_X Val := _x; b := Val.Clear().Done;`, also in a FUNCTION and with REFERENCE TO FB_X (`ownResultType`).
427. A bare call on a PROPERTY without a GET is not refused: `i := so.Num();`; from outside `h.so.Num()` gives "has no GET accessor".
428. `arr[1].Clear()` on a PROPERTY of type ARRAY OF an INTERFACE fails in g++ (iec_pointer.hpp).

Start-up time (FINDINGS.md on claude/hunt-25-start-up-time):
429. H25.1, build the parser's lookahead tables with a hash and on first use (a and b together): 1626 ms to 569 ms for a small program. Own code, no import from chevrotain's lib folder. A test compares the tables of every production with chevrotain's `getLookaheadPaths`, so that an update of chevrotain shows. Both parsers (sources and test files); must also run in the browser (npm run check:purity).
430. The other findings of hunt 25 as they appear there, where they keep the accepted language, the messages and the generated C++.

Left by 30B (report: last commit of claude/fix-30b-test-files):
431. Finding 1: a REF_TO member of a PROGRAM cannot be stored (`MAIN.r := REF(x)`), TwinCAT set.
432. Findings 2 and 3: in a test, `MAIN.k := 'a'` is accepted, and `m.nope()` with `m : MAIN` reaches g++.
433. Finding 4: "the enumeration 'e'" names the variable's spelling. And docs/TESTING.md: the blocks of a test file stand in any order; a CONFIGURATION's constant is a bound in a test (this item allows changes in docs/).

Review r6 (REVIEW.md on claude/review-r6-merged):
434. R6.1, a regression: `(us - ui) - (-ud)` and `(-us) - (-ud)` with USINT, UINT, UDINT give -4294967281 for 15 in the default set and iec-3 (`computedSignPair`, `signedNarrowType`). Compare every pair of narrow, 32 and 64 bit operands and both signs with the value by hand, in all three sets.
435. G1: a value computed below 0 or past the base passes the subrange check of an argument, `F(us - 254)` with `SU : USINT(1..5)` gives 5 (`cutIntoSubrange` in type-checker.ts and codegen.ts). R6.2 is NOT part of this: TwinCAT is measured first; leave its behaviour as it is.

Left by 40B (report: last commit of claude/fix-40b-own-results):
436. Finding 1: a library block whose VAR_STAT is a block that holds the first one fails in g++ ("incomplete type"), TwinCAT set.
437. Finding 2: a VAR_STAT holding the address of the library's own global instance is NULL in the FB_init of a program's global instance (`emitReadyStatics`).

Left by 41D (report: last commit of claude/fix-41d-mock-outputs):
438. Finding 1: a FOR over a member, element or `p^` never gets the endless-loop warning (`checkForTarget`).
439. Finding 3: "The offset of the address is an unsigned 32-bit difference" also comes inside `IF u >= v THEN q := p + (u - v);`: use the guards of src/semantic/for-count-guards.ts.

Left by 41A (report: last commit of claude/fix-41a-built-trees; finding numbers from there):
440. DONE by 46A, 47A or 47B (merged). 1: an address difference whose operands need an order runs its left operand twice (`generateBinaryNode`).
441. DONE by 46A, 47A or 47B (merged). 2: `FOR s.u := 1 TO 300` with u : USINT(0..10) is accepted and faults at run time; a plain variable is refused (`refuseLoopOutsideSubrange`).
442. DONE by 46A, 47A or 47B (merged). 3: "The FOR loop alters 'i', which its final value or increment reads" is missing for a FOR written out (`checkForAlterations`).
443. DONE by 46A, 47A or 47B (merged). 4: the start of a member FOR of type CHAR or LTIME is an error, for a plain variable a warning.
444. DONE by 46A, 47A or 47B (merged). Findings 10 to 13 of hunt 23 (FINDINGS.md on claude/hunt-23-built-trees), as far as they still show.

Found by hunt 26 (FINDINGS.md on claude/hunt-26-call-results has the programs, expected values and causes):
445. DONE by 46A, 47A or 47B (merged). H26.1: a derived block that uses a REFERENCE TO PROPERTY of an inherited member fails in g++ (`methodCallOwnerType`).
446. DONE by 46A, 47A or 47B (merged). H26.2: a REFERENCE TO PROPERTY of a call result is refused as VAR_IN_OUT, REFERENCE TO input, ADR and output target (`reachesResultTarget`).
447. DONE by 46A, 47A or 47B (merged). H26.3: a by-value PROPERTY of a call result is taken as a variable: REF= to a temporary, a lost store, g++ errors. Fix 446 and 447 with one walk over the steps.
448. DONE by 46A, 47A or 47B (merged). H26.4: a store through an INTERFACE or REFERENCE TO member of a STRUCT result is refused.
449. DONE by 46A, 47A or 47B (merged). H26.5: a store into a call result that is an INTERFACE does nothing, without a message.
450. DONE by 46A, 47A or 47B (merged). H26.6: `q REF= f.Vs().p^` passes the check and fails in g++.
451. DONE by 46A, 47A or 47B (merged). H26.7: `q REF= THIS^.M().PR` is a syntax error.
452. DONE by 46A, 47A or 47B (merged). H26.8: a METHOD's REFERENCE TO result as the target of an output is refused.

Left by 39A (report: last commit of claude/fix-39a-archive-names, "New findings"):
453. DONE by 46A, 47A or 47B (merged). 1: in a group a STRUCT field of LA's own type takes the default of LB's type of that name.
454. DONE by 46A, 47A or 47B (merged). 2: TwinCAT set, group: LB's `VAR_GLOBAL fb1 : FB1` with LA's block FB1 is "Undefined type 'FB1'".
455. DONE by 46A, 47A or 47B (merged). 3: an inherited `v_` and a member `v` of a type `V` are both `V_` in C++.
456. DONE by 46A, 47A or 47B (merged). 4: two archives built alone, both with VAR_GLOBAL Sqrt, cannot be used together.

Left by 39B (report: last commit of claude/fix-39b-archive-changes):
457. DONE by 46A, 47A or 47B (merged). `LA.g` in a POU of LB that has a local `g` is refused in a group (default set with library_namespaces).

Left by 41B (report: last commit of claude/fix-41b-instruction-list):
458. DONE by 46A, 47A or 47B (merged). The order in which ``CAL f(v := a, w := (`...`))`` evaluates its operands.
459. DONE by 46A, 47A or 47B (merged). `ABS(a AND 255)` with a subrange variable `a` is refused "got BOOL" (`ordinal` in `inferBinaryType` follows aliases, not subranges).

Decided after review r6:
460. DONE by 47B: R6.2, TwinCAT set only: with `u : UINT := 3` and `si : INT(-10..10)`, `si := u - 5` and a subrange input given `u - 5` must store -2, not fault. Measured in TwinCAT: the difference is cut to the 16 bits of the subrange's base type and then checked as an INT, so 3 - 5 is -2 and in range; a difference outside the range after that still faults. The same rule for USINT into SINT(..) and UDINT into DINT(..) subranges. `ud - 5` (UDINT) into an INT subrange is an error in TwinCAT: "Cannot convert type 'UDINT' to type 'INT (-10..10)'".

Left by 41C (report: last commit of claude/fix-41c-report-findings; not in a package yet):
461. LEFT, an inherited VAR_TEMP is a member of the derived block. New 1: a base's VAR_TEMP hides a global of its name in a derived block.
462. FIXED (merged, #647). New 2: `THIS^.rp^.PI := 4` with rp : REFERENCE TO an alias of POINTER TO a block is refused; `rp^.PI := 3` is accepted.
463. LEFT, a warning as for narrowing stores. Left 1, TwinCAT set: a CASE label outside the selector's type is an error in TwinCAT (C0032), a warning at most here; needs a switch of its own.
464. FIXED (merged, #647). Left 2: the text of the feature signed_negation says a 32-bit `-ud` stays unsigned without it; no longer true.
465. DONE, #644. Default and iec-3 set, since 41C: with a constant `U : UDINT := 5` a statement `b := -U` gives -5 (by value), but the value folded for an enumeration, a bound or an initial value is still 4294967291 (tests/integration/dialect-initial-values-e2e.test.ts, "folds as a statement computes"; tests/integration there pins both). Fold it by value too.

Left by 43A (report: last commit of claude/fix-43a-own-property-calls; not in a package yet):
466. LEFT: a clear error, very rare. New 1: a base's PRIVATE PROPERTY named as a PROGRAM fails in g++ in a derived block that means the PROGRAM (`ownPropertyValueType` and `resolvePropertyName` do not look at PRIVATE).
467. LEFT, both messages are right. New 2, wording: `so();` and `THIS^.so();` of a PROPERTY without a GET do not name the missing GET.

Left by 44B (report: last commit of claude/fix-44b-program-members; not in a package yet):
468. FIXED (merged, #647). New 1, TwinCAT set: `MAIN.f(v := 1)` of a block instance f of a PROGRAM is refused from another POU ("has no method or action 'f'"); a test can call it (`validateProgramAccess`).
469. DONE, #646. New 2: `s.al^();` with al of an alias of REF_TO INT compiles and does nothing; with arguments it fails in g++.
470. FIXED (merged, #647). New 3, default set: stores and comparisons of a whole ARRAY, reference or block (`a := 'a'`, `f := NULL`, `b := a = r`, `FOR k := a TO 3`) reach g++.
471. FIXED (merged, #647). New 4, TwinCAT set: `__DELETE(i.16)` reaches g++.

Hunt 27, deep inheritance (FINDINGS.md of claude/hunt-27-deep-inheritance; not in a package yet; class 1 first):
472. FIXED in wip/merge-clean. H27.1 (d, i, t) A member of an inherited variable named like an enumeration TYPE is read as the enumeration's value
473. FIXED in wip/merge-clean. H27.2 (d, t) A variable of a library block is taken for the PROPERTY of its base that it hides
474. FIXED in wip/merge-clean. H27.3 (d, t) `SUPER^()` in a METHOD never sets the base's VAR_TEMP back
475. FIXED in wip/merge-clean. H27.4 (d, t) A base's VAR_TEMP hidden by one of the derived block is never set back
476. DONE, #646. H27.5 (d, i, t) A derived block named like a variable it inherits
477. DONE, #646. H27.6 (d, t) A variable named like a base block, where a METHOD call names that block
478. DONE, #646. H27.7 (d, t) An inherited VAR_TEMP that C++ knows under another name
479. DONE, #646. H27.14 (d, i, t) An ABSTRACT block that implements an INTERFACE by an inherited METHOD
480. DONE, #646. H27.15 (d, i, t) An INTERFACE that joins two others with a METHOD of one name, implemented a level below them
481. DONE, #646. H27.16 (d, t) `SUPER^` with an index, a bit or `^` in a GET
482. DONE, #646. H27.8 (d, i, t) A METHOD named like a base's PRIVATE variable cannot be called by its bare name
483. FIXED (merged, #647). H27.9 (d, t) A PROPERTY named like a base's PRIVATE variable
484. DONE, #646. H27.10 (d, t) An ACTION named like a base's PRIVATE variable or METHOD
485. LEFT, a clear error; many lookups. H27.11 (d, t) A variable named like a base's PRIVATE PROPERTY
486. FIXED (merged, #648). XAE builds it: to fix. H27.12 (t) An INTERFACE's PROPERTY whose GET and SET come from two levels
487. LEFT, message corrected. H27.17 (d, t) A METHOD named like its block, which overrides one of a library
488. DONE, #646. H27.13 (d, t) A variable named like an inherited ACTION
489. LEFT: XAE says nothing either. H27.18 (d, t) An override with another default value of an input
490. FIXED (merged, #648). H27.19 (d, i, t) A METHOD that uses its block's VAR_TEMP

Left by 42C (report: last commit of claude/fix-42c-switches-and-points; not in a package yet):
491. FIXED (merged, #648). 1, TwinCAT set: in the body of a block derived from TON the bare `PT := l` of an LTIME has the general warning, not the error of `no_ltime_timer_presets`; `THIS^.PT := l` has the error.
492. FIXED (merged, #647). 2: `q := SEL(b, 0, 0)` with q a POINTER TO is refused in the default set and warned about in the TwinCAT set, though it can only give 0.
493. LEFT: XAE has no VAR_IN_OUT REFERENCE TO. 3: a VAR_IN_OUT REFERENCE TO POINTER TO INT given a POINTER TO REAL, or an LWORD, is copied with a warning; an in-out POINTER TO INT refuses it.

Left by 46A (report: last commit of claude/fix-46a-built-trees; not in a package yet; TwinCAT set):
494. DONE 2026-12-25: only the direction of a REAL step; wrap against saturation left, as Ed. 3 and TwinCAT refuse the step (Probe171).
495. LEFT on purpose: the SET itself stores 11 into the subrange. 2 (class 1): `FOR f.P := 1 TO 10` with a PROPERTY of USINT(0..10) whose SET stores into the subrange faults at the last step; a plain variable ends at 11.
496. FIXED (merged). 3 (class 5): the subrange message for `a[1]` or `p^` names only 'a' or 'P'.
497. LEFT: both messages are clear. 4 (class 5): BOOL and REAL bounds of a member FOR are worded otherwise than those of a plain one.

Review r7 so far (REVIEW.md of claude/review-r7-merged; the review still runs):
498. FIXED in wip/merge-clean. R7.1 (regression of 41B, all sets): an IL instruction after the end of a comment over two lines is refused (`*) ADD b`). Join only where an operator still needs its operand, or what follows begins with no operator.
499. DONE, #646. G2: the edge of an inherited input stays wrong where a METHOD calls the base's body; at least a warning is due.
500. LEFT on purpose 2026-12-25: a default respelled asks for a rebuild; comparing by value would refuse archives already built.
G1 of r7 is item 472, fixed.

Left by 47A (report: last commit of claude/fix-47a-call-results; TwinCAT set; not in a package yet):
501. FIXED in wip/merge-clean. 1: `q REF= k.PB.PR;` and `k.PB.PR := 3;` with PB a PROPERTY giving a block by value: q refers into a temporary, the store is lost (`copiedPropertyValue`).
502. DROPPED: TwinCAT refuses it too (Probe163). 2: `ADR(f.Ri())` of a METHOD giving a REFERENCE TO INT is refused, `FIO(f.Ri())` is taken.
503. FIXED in wip/merge-clean. 3: `q : REFERENCE TO INT REF= g.Rf().v;` in a declaration is refused, taken as a statement.
504. DROPPED: TwinCAT refuses it too (Probe163). 4: `OUTP(f.Rf().v);`, a positional output, is refused; `OUTP(o => f.Rf().v)` is taken.
505. FIXED before (tried 2026-12-25). 5: `OUTS(o => f.Rf().txt);` with strings of two lengths is refused; `OUTS(o => f.txt)` is copied.
506. DROPPED: TwinCAT refuses it too (Probe163). 6: `q REF= SEL(TRUE, ADR(x), ADR(y))^;` is refused with "not __XWORD".
507. DONE, #645. General, not of ENO: a BOOL into an integer or REAL (`i := b`, `f(q => i)`, `f(n := b)`, ENO => i) has no message in any set. Ed. 3 Figures 11/12: BOOL goes implicitly into BYTE, WORD, DWORD, LWORD only. TwinCAT (Probe170): C0032 for BOOL into BYTE, WORD, INT, UINT, LINT, REAL and for INT, BYTE into BOOL; `b := 1` and SEL(b, 0, 1) are taken; `i = b` C0066. Plan, as `i + b` today: error in iec-3, warning in the default set; TwinCAT set: error or warning to be weighed with 519 against the four projects.

Left by 45A (report: last commit of claude/fix-45a-review-r6; not in a package yet):
508. DONE, #644. (Both sets; MUX too; right for a DINT target, wrong for LINT and LREAL ones, so the check needs the target; checkMixedSignSelection serves MAX, MIN, LIMIT only.) `l := SEL(t, ud, s)` of a UDINT and a SINT into a LINT gives the signed one as a large number, without a warning.
New 1 (three failing tests of defaults-sizes-and-loops-e2e) is looked at with the merge.

Left by 47B (report: last commit of claude/fix-47b-library-leftovers; not in a package yet):
509. DONE 2026-12-25: New 1, TwinCAT set: `sr := SEL(TRUE, u, u - 5)` into INT(-10..10) still faults (4294967294); a plain `u - 5` is cut first.
510. FIXED (merged, #648). New 2: a library's FUNCTION read without parentheses (`A_F := LA.B_F;`) reaches g++ when the libraries are built alone.
511. LEFT, rare; the fix belongs in clash-renames.ts. CAUSE: the global SQRT gets the C++ name SQRT_, which is also defined as an ST name and hides the other library's FUNCTION SQRT_. New 3: LA with VAR_GLOBAL Sqrt and LB with FUNCTION Sqrt_ are refused for one C++ name; they should build.
512. LEFT: the own FUNCTION hides the library's block; `LE.FB1` works; TwinCAT not measured. New 4: `x : FB1` in a library with its own FUNCTION FB1 while another library has the block FB1: "Undefined type 'FB1'".
New 5 of 47B (stale "compiled with" reports) was the clash of 39A and 39B, fixed.

Review r7, the rest:
513. FIXED by 43A (tried 2026-12-25). G4, all sets: PRIVATE and PROTECTED are not checked for a METHOD of an inherited instance (`n.Pr()` in a derived block): fails in g++. Sibling of 425.

514. DONE 2026-12-25 (was planned by the (user, 2026-12-25), TwinCAT set: accept a hidden METHOD (one named like an inherited PROPERTY) that provides the METHOD of an implemented INTERFACE. Measured (Probe161): it builds, a call through the INTERFACE runs it, a call on the block stays refused, the name stays the PROPERTY.

Review r8:
515. LEFT on purpose, it warns. Default and iec-3 set: `(ul - 1) > (us - 1)` and MAX of them with ul from 2^63 on: computed as LINT, wrong, warned of. Needs a run-time comparison that knows whether the ULINT subtraction wrapped.
516. LEFT: needs a new manifest field. R8 G1, TwinCAT set: an INTERFACE added in a program's block to a library block with a hidden METHOD: "does not provide method 'V'" (the manifest leaves hidden METHODs out).
517. LEFT: the first message is right. Wording only (XAE cannot call it either). R8 G2, TwinCAT set: an ABSTRACT METHOD named like an inherited PROPERTY is refused with a misleading message for the derived block; not measured in TwinCAT.
518. FIXED before (tried 2026-12-25). R8 G3, all sets: an IL instruction after the end of a comment over lines that is a FUNCTION or a label is refused.
519. CLOSED: a decision of PR #591/#592 keeps a narrowing store a warning. TwinCAT set: `u := ud`, `u := ud - 5`, `ur := ud` (narrowing to fewer bits) are C0032 errors in TwinCAT (Probe167), warnings here. Check against older decisions first.

Review of the smaller PR (2026-12-25):
520. DONE, #646. Default and iec-3 set: `CASE SEL(t, ud, d) OF` with UDINT and DINT: "CASE selector must be an integer ..., got ANY".
521. FIXED (merged, #647). TwinCAT set: `SEL(FALSE, big, d)` with a large UDINT becomes negative without a warning, where MAX and MIN warn.
522. CLOSED: right as it is, TwinCAT takes `SEL(t, ud, -5)` as UDINT too (Probe171: C0195, C0196).
523. CLOSED: a warning names the difference. A bound `-(U * 1000000000) + 4294967295 + 720` does not wrap the product, the statement does.

524. FIXED (merged). New 25.12: `THIS^.u` in a METHOD of a block's VAR_TEMP u is not refused as the bare `u` is (490); not measured in TwinCAT.
