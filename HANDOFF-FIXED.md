H:24 | FIXED | - | Repeated named arguments (and the other TwinCAT forms) were not covered in --test files. | TEST calling FB inst with a := 1, a := 2 | [PASS], last value used
H:33 | FIXED | - | A variable named like an enumeration type hid the type. | eb : EB; z := EB.B8 | = 1
H:35 | FIXED | - | ADR() of a constant ARRAY of a global list was refused. | VAR_GLOBAL CONSTANT ca : ARRAY OF BYTE; p := ADR(ca) | = 5
H:92 | FIXED | - | A REFERENCE TO property in an instance initial value was refused. | f : FB := (Q := v) with GET and SET | = 5
H:298 | FIXED | - | Element of an ARRAY OF ARRAY constant was refused in a STRUCT default. | d : INT := KAA[1][0] | = 3
H:299 | FIXED | - | A library STRUCT constant's member left at its default was refused in a STRUCT default. | d : INT := LKS.m | = 4
H:366 | FIXED | - | f.s.w.3 S= x and := x on a property ran GET twice. | counter in GET | counter 1 after S=, 2 after := (once each)
H:393 | FIXED | - | A bare value shared by an inline and a declared enumeration took the inline one in a test assignment (F182). | d := Aa; ASSERT_EQ(TO_INT(d), 1) | [PASS]
H:394 | FIXED | - | No warning for a repeated CASE label in a test file (F183). | CASE e OF E.Aa: ; E.Aa: | warning now printed (the g++ duplicate case is H:33)
H:396 | FIXED | - | A mocked result outside the subrange was not refused (F186). | MOCK_FUNCTION F RETURNS 99, F : INT(0..10) | test fails "Value 99 outside 0..10 stored in F"
H:409 | FIXED | - | LB.X refused when the sources declare a global X. | VAR_GLOBAL X; y : LK.X | = 5
H:411 | FIXED | - | A library member named like the library's renamed type was refused. | VAR_OUTPUT T / STRUCT field T beside TYPE T in library and program | = 2
H:415 | FIXED | - | A PROPERTY given to a REFERENCE TO input of two FB_inits ran GET twice (F194). | b1 : B(a := s.P); b2 : .. | now refused: "REFERENCE TO input 'a' needs a variable to refer to"
H:583 | FIXED | - | A VAR_STAT instance with FB_init was not supported. | VAR_STAT b : B(a := 6) | = 6
H:604 | FIXED | - | SET accessor of a REFERENCE TO STRUCT property reading P.v failed g++. | f.P REF= s; SET n := P.v | = 4
H:675 | FIXED | - | A write through a property returning a user FUNCTION's pointer is no longer refused. | `h.PT^.v := 5` with `PT := Gp()` | prints 5
H:768 | FIXED | - | Unknown named argument on a library member-chain call is reported. | `a[0].Take(zz := 1)` | "Method 'Take' of 'B' has no parameter named 'ZZ'"
H:828 | FIXED | - | `SUPER^.BM().M();` parses and runs. | statement in derived METHOD | prints 1
H:845 | FIXED | - | A PROPERTY passed by VAR_IN_OUT is refused instead of failing g++ (message speaks of "a member of the value"). | `Inc(P)` | "Cannot store into a member of the value of PROPERTY 'P': its getter returns a copy"
H:858 | FIXED | - | A program-typed FB member, the only way to reach the `THIS^.pr(...)` failure, is now refused. | `VAR pr : Q; END_VAR ... THIS^.pr(a := 2)` | "PROGRAM Q has one instance ... PR cannot declare another"
H:867 | FIXED | - | A standard function name as a bare value is refused. | `k := ABS;` | "'ABS' names a function; call it with 'ABS(...)'"
H:904 | FIXED | - | Assigning an FB to an interface alias variable works. | `ia := f;` with `TYPE IA : I` | prints 7
H:964 | FIXED | - | Method calls with named plus positional arguments bind correctly. | `f.M(q := TRUE, 10)` | prints 10
H:1026 | FIXED | - | `rr^.x` after a nested reference is refused with a hint; `rr^^.x` runs. | `REF_TO REF_TO S` | "'rr^' is a REF_TO; its target is reached with '^': 'rr^^.x'"; `rr^^.x` prints 3
H:1043 | FIXED | - | Duplicate EN is diagnosed like any duplicate named input (TwinCAT: warning; iec-3: error). | `f(EN := TRUE, EN := FALSE, a := 1)` | "Parameter 'EN' of 'F' is given more than once..."
H:1061 | FIXED | - | ADD with scalar, element and dereferenced alias-INT operands works (the pattern is not spelled out in the note; these forms tried). | `ADD(m, 1)`, `ADD(a[0], m)`, `ADD(pm^, 1)` | 3 5 5
H:1088 | FIXED | - | Output into an indexed REFERENCE TO element inside an IF condition builds and stores. | `IF OutD(o => lr.arr[Tick()]) = 7 THEN` | prints 5
H:1170 | FIXED | - | Library array of another library array type keeps defaults. | `x : A2 := [[4]]` | 4 7 7; uninitialised 7 7
H:1198 | FIXED | - | An enum value computed past 2^53 builds with the right value. | `(A := 9007199254740991 + 2, B) LINT` | A, B correct (offsets 3, 4)
H:1303 | FIXED | - | Enum value stored in a base integer (cast through the enum class) gives the right value. | `u := a[0]; u := e` | 1 1
H:1482 | FIXED | - | `ADR(x) + n` beside a pointer in SEL is accepted and builds. | `SEL(g, ADR(x) + n, p)` | runs
H:1494 | FIXED | - | A REF_TO inline ARRAY parses and its selection works. | `SEL(g, ra, ADR(ai))^[1]` | prints 5 (warns "mixes ... through ADR")
H:1551 | FIXED | - | SEL of ADRs of other types into REF_TO is refused in both orders (only this form run; matrix test not in the frozen build). | `rd := SEL(g, ADR(i), ADR(x))` and reversed | "Cannot assign REF_TO INT to REF_TO DINT..."
H:1565 | FIXED | - | `FPD(MAX(ADR, ADR))`, `FRD(ADR(px^))`, `rd := ADR(px^)` build. | as noted | 4 4 4
H:1569 | FIXED | - | An enum initial value on a shared declaration line reads correctly. | `e1 : TE := E2; x : INT; e3, e4 : TE := E3;` | 1 2 2
H:1625 | FIXED | - | `REF(THIS^)` and `ADR(THIS^)` into a REF_TO output work. | `o := ADR(THIS^)` | prints 3
H:1637 | FIXED | - | A POINTER TO alias output into DINT gets the 64-bit address error. | `F(o => d)` | "The output 'o' gives a 64-bit address, which DINT cannot hold..."
H:1663 | FIXED | - | `rb = SEL(c, ADR(d), ADR(d))` builds. | as noted | prints 1
H:1712 | FIXED | - | `rf = ADR(itf)` builds (FALSE: address of the interface variable). | as noted | prints 0
H:1730 | FIXED | - | `^^` and whole `pa^` are typed. | `a[0]^^ := 5` (STRING), `rr^^ := 'abc'`, `x := pa^` | each refused with a type error
H:1765 | FIXED | - | ANY on FB/METHOD inputs and ENUM/STRUCT/ARRAY/test-file arguments was done by items 95/131; `a = b` of two descriptors now builds. | `f(v := s)`, `f.M(a)`, `f.M(e)`; `F := a = b` | diSize 2, 6, >0; `a = b` runs
H:1818 | FIXED | - | `f.Self().M(i)` passes an ANY argument. | as noted | prints 2
H:1822 | FIXED | - | Messages spell a library input as declared. | `LFun(x)`, `d.Show(x)` with REAL | "Argument 'Val' of 'LFun' expects ANY_INT, got REAL"
H:1837 | FIXED | - | Uses only inside an ACTION or property getter VAR block still pull library chunks (behaviour checked; getChildren itself not inspected). | library action calling a library FUNCTION; getter VAR of library STRUCT / FUNCTION init | 6, 4, 5
H:1849 | FIXED | - | A recorded base library that is not loaded is an error, not a shadowed fallback. | lib_n3 built on lib_n1, loaded with lib_n2 only | "Library 'lib_n3'... needs 'FB_K' of library 'lib_n1', which is not loaded"
H:1863 | FIXED | - | Library alias defaults reading a constant array element, a global FB member or another library's constant are kept. | `TI : INT := K[1]` / `lfb.c` / `LM4a.K4` | 4, 7, 9
H:1884 | FIXED | - | Item 106 silent zeros and g++ failures: partial list in STRUCT initializer, field with a partial array-type default, `v : T1 := [6]`, test variable, global array default, mixed literal kinds, TIME/LTIME rows, 4D (test-file calls are item 111; rank-4 padding and library initializers remain, H:1170). | one program per form; `--test` for the test variable | 4 7, 2 7, 6 7, 4, correct values, 2; test PASS
H:1904 | FIXED | - | ARRAY[0..N - M] with constants past 2^53 computed in doubles. | N=9007199254740995, M=...993 | UPPER_BOUND = 2
H:1905 | FIXED | - | STRING(EB) of an enumeration member or undeclared name failed g++. | s : STRING(EB) / STRING(NOPE) | refused with a clear length error
H:1907 | FIXED | - | POINTER TO ARRAY OF NS.T kept only NS. | TYPE PA : POINTER TO ARRAY[0..1] OF NSL.T; read p^[1].a | 4
H:1908 | FIXED | - | localInteger took exponential time on long constant chains. | 24-constant chain c_k = c+c-c | about 0.17 s
H:1909 | FIXED | - | Enumeration value naming a valueless library constant said only "is not a constant". | archive with the value removed | "'LC' is a library constant, which carries no value here"
H:1925 | FIXED | - | Same rank check for local inline fields. | local STRUCT, s.a[1] | refused "'S' has 2 dimensions"
H:1926 | FIXED | - | Library ARRAY OF REF_TO global read as REF_TO, refusing a legal store. | glrx[0] := REF(i) | 5
H:1927 | FIXED | - | REF(SUPER.x) was a parser gap. | p := REF(SUPER^.x) | 3
H:1928 | FIXED | - | REF of a selection operand was not examined. | p := REF(SEL(c,a,b)) | refused "REF() expects a variable..."
H:1951 | FIXED | - | STRUCT field default reading a global instance member or non-constant library global was accepted (item 121). | a : INT := lh.q / := lg | refused "must be a constant expression"
H:1995 | FIXED | - | VAR_EXTERNAL of a library global was refused outright. | lib lg:=6; VAR_EXTERNAL lg : INT | 6
H:1996 | FIXED | - | METHOD could not declare VAR_EXTERNAL (METHOD run; PROPERTY/ACTION not run). | METHOD M VAR_EXTERNAL g | 3
H:1997 | FIXED | - | kp^ := 1 through a VAR CONSTANT pointer was refused. | kp := ADR(g); kp^ := 5 | g = 5
H:1998 | FIXED | - | A --test file's own VAR CONSTANT was a plain variable. | CLI --test, k := 2 | "Cannot assign to CONSTANT variable 'k'"
H:1999 | FIXED | - | METHOD: a PROPERTY named like a global constant was taken for the constant. | METHOD M P := P + 1 beside GVL CONSTANT P | 6
H:2000 | FIXED | - | A library FB's VAR CONSTANT was no constant in a derived FB. | derived method kc := 9 | refused
H:2001 | FIXED | - | A PROPERTY returning a pointer was not followed (THIS^.PG^.kf := 3). | same | refused "Cannot assign to CONSTANT variable"
H:2002 | FIXED | - | itf.kf was not checked. | itf.kf := 3 | "Interface 'I' has no member 'kf'"
H:2003 | FIXED | - | ks.rc.i := 5 on a constant's REFERENCE TO member stayed refused. | VAR CONSTANT ks : K; ks.rc.i := 5 | accepted (faults at run only because a constant's reference cannot be bound)
H:2004 | FIXED | - | g++ failed on THIS^.c(i := 2) and cs[0](...) in a METHOD. | same | 23 / 2
H:2005 | FIXED | - | A test file's call into an FB's internal FB failed. | CLI --test o.c(); assert o.c.y | PASS
H:2007 | FIXED | - | kh.rk REF= y on a constant's VAR_INPUT CONSTANT reference was accepted. | same | "REF= cannot rebind 'kh.rk'"
H:2008 | FIXED | - | r REF= kh.rc was refused on the source side. | same | accepted, runs
H:2017 | FIXED | - | ar[i]^ := 5 on REF_TO STRING passed analysis and failed g++. | same | "Cannot assign INT to STRING"
H:2018 | FIXED | - | ARRAY OF ARRAY was a parse error. | a[1][1] := 4 | 4
H:2027 | FIXED | - | i := MOVE(a) of an ARRAY failed g++. | same | "Cannot assign an array to a single value"
H:2037 | FIXED | - | 10 - mx through an alias of __XWORD kept no ULINT typing. | i := 10 - mx | 7, warns ULINT to INT
H:2076 | FIXED | - | xw := THIS / lw := THIS emitted (*this). | same | builds, equal
H:2077 | FIXED | - | Under iec-3, instance comparisons failed g++. | o = o2 and THIS = THIS under iec-3 | refused at analysis with a message
H:2082 | FIXED | - | SEL(c,ADR(x),ADR(x)) = ADR(x) and MAX(ADR(x),xw) = ADR(x) failed g++. | same | 1
H:2083 | FIXED | - | F(x := o) of an instance into an LWORD input was not refused. | same | refused, hints ADR(o)
H:2150 | FIXED | - | Declarations with their own cppName, or beside a standard function, were refused. | two libs' FUNCTION_BLOCK delete; two libs' ABS | 21 / 21
H:2161 | FIXED | - | A user declaration named like X__NS was not checked. | user FUNCTION_BLOCK/FUNCTION FQ__C2 | refused "the sources declares the name it would take"
H:2163 | FIXED | - | Lowering refusal named NS.X upper-cased. | C2.Fq() | "'C2.Fq'"
H:2196 | FIXED | - | Unqualified library enumeration value declared twice was not seen. | TO_INT(GREEN), two libs | "Ambiguous enum member 'GREEN'"
H:2199 | FIXED | - | Bare G_S beside EXTENDS LD.FB_Q with input G_S was refused. | same | builds, 3, ambiguity warning
H:2236 | FIXED | - | e1 : E := SEL(b,A,B) with b : BOOL was refused. | b FALSE and TRUE | 0 / 1, with clash warnings
H:2254 | FIXED | - | CASE label naming a non-constant variable failed g++. | CASE i OF k: | "CASE label is not a constant expression"
H:2266 | FIXED | - | STRUCT into an elementary FUNCTION input reached g++. | Fl(x := s) | "Cannot assign S to parameter 'x'"
H:2291 | FIXED | - | STRING length not a number at check time left SEL unjudged. | STRING(SIZEOF(INT)) / STRING(GM) elements | refused as mixed arrays
H:2361 | FIXED | - | ADR(gs.r), ADR(gs.ri.r2) gave the wrapper's address. | p := ADR(gs.r); p^ := 9 | g = 9
H:2364 | FIXED | - | holdsLockedReference hoisted calls for structs never bound to a shared global. | gs.arr[F()] with F holding such a struct | F() no longer hoisted (generated code)
H:2437 | FIXED | - | REFERENCE TO VAR_IN_OUT given a reference failed g++. | Fn(v := gr), o(io := lr) | 4 / 4
H:2445 | FIXED | - | Shared STRUCT global into an FB's REFERENCE TO input failed g++. | o(r := gs), plain and threaded | 1
H:2499 | FIXED | - | Alias of non-subrange and library subrange without subrangeLow were refused for REFERENCE TO. | x REF= a | 3 / 3
H:2518 | FIXED | - | CHAR, WCHAR, STRUCT aliases refused "not supported yet". | REFERENCE TO / REF_TO of each | 1 / 1 / 4
H:2581 | FIXED | - | FB_init order: reads through called code were not followed. | global := Get() / o.M() reading h | refused "reads 'H' before its FB_init runs"
H:2595 | FIXED | - | Variable names upper-cased in FB_init messages. | global reading MyInst.v | "'MyInst'"
H:2599 | FIXED | - | Library global whose block type is declared later was emitted before its class. | lg1 : FB_Late | 3
H:2600 | FIXED | - | Program global initialised from a library global: "'LG1' was not declared". | pg : INT := lg1 | 6
H:2639 | FIXED | - | METHOD's ARRAY[0..N] took the FB's N. | FB N=5, METHOD N=2 | 2
H:2641 | FIXED | - | A constant's initializer was read in the flat POU+METHOD scope. | FB K:=M, METHOD declares M | 5
H:2642 | FIXED | - | Library base FB's VAR CONSTANT not in a derived FB's scope. | with and without a same-named global | 4 / 4
H:2643 | FIXED | - | VAR_EXTERNAL ARRAY[0..N] took a shadowing local N silently. | same | refused "Type mismatch for VAR_EXTERNAL"
H:2645 | FIXED | - | INTERFACE/METHOD parameter shape differing by a local N was accepted. | same | refused "does not match interface"
H:2646 | FIXED | - | VAR_EXTERNAL outer bounds were never compared. | [0..3] vs [0..1], plain and array of arrays | refused
H:2647 | FIXED | - | ARRAY OF POINTER TO INT global accepted against external ARRAY OF INT. | same | refused
H:2650 | FIXED | - | Library ARRAY TYPE unknown to the analyzer: y := gl[0], gl := b reached g++. | same | both refused
H:2653 | FIXED | - | REF(ss) of an ARRAY of ARRAY TYPE into REF_TO INT reached g++. | same | refused
H:2655 | FIXED | - | REF_TO ARRAY[..] was a parse error. | p := REF(a); p^[1] | 4
H:2676 | FIXED | - | VAR_INST member of a subrange TYPE started at 0. | INT(5..10) | 5
H:2678 | FIXED | - | INT64 minimum literal as a bound failed g++. | TYPE and inline LINT(-9223372036854775808..0) | builds, value negative
H:2773 | FIXED | - | PRIVATE method call in an FB-call argument, a PROPERTY setter, or on a library block in an array reached g++. | three programs | refused "Cannot call PRIVATE method"
H:2779 | FIXED | - | Valueless library METHOD through array element or pointer used as a value failed g++. | x := a[0].Vd(k:=1), p^.Vd | "returns no value"
H:2837 | FIXED | - | Alias-vs-alias of one C++ target was refused. | REF_TO A2 := REF(a : A1) | 3
H:2841 | FIXED | - | G9: typed-p^ re-check cost on deeply nested softened conditions. | 3000 statements under 30 / 60 IF plt^ | 0.43 s / 0.36 s (was 2.0 / 2.3 s)
H:2843 | FIXED | - | Address operands of MAX/MIN/LIMIT/SEL had only existing store checks. | i : INT := MAX/LIMIT/SEL/MIN of ADR(x) | all refused "ADR gives a 64-bit address"
