# Hunt 03: object orientation

Area: EXTENDS, INTERFACE, ABSTRACT, FINAL, OVERRIDE, access specifiers, PROPERTY, THIS and SUPER, METHOD results
and in/outs, FB_init, polymorphic references. Base: `fix/findings-open-leftovers` at `2dd0d1a`. Nothing was fixed.

510 programs, each compiled in two or three of the sets default, TwinCAT (`dialects/twincat3.json`) and iec-3, built
with g++ -O0 and run; 8 more as `--test` files. 42 findings, and 5 questions that need the standard or a TwinCAT probe.

- "Actual" is the measured output, written by the script that ran the programs. Library cases use `compileStlib`.
- "Expected" follows IEC 61131-3 Ed. 3 as I know it: no copy of the text was at hand, and no TwinCAT. Where the rule
  itself is uncertain, the case is under "Open questions" or says so.
- Causes were read in the source at the lines named; no fix was tried.
- In the TwinCAT set an error in a block that no PROGRAM uses is a warning (documented), so those runs are not findings.

Most worth fixing first: 1 (endless loop), 2 and 3 (memory errors), 8 and 9 (everyday mistakes that end in g++).

## Class 1: wrong value, crash or endless loop

### 1. FOR over a PROPERTY never ends: the store goes to a temporary

```iecst
FUNCTION_BLOCK FA
VAR v : INT; END_VAR
PROPERTY X : INT
GET
X := v;
END_GET
SET
v := X;
END_SET
END_PROPERTY
METHOD PUBLIC T : INT
FOR X := 1 TO 3 DO T := T + 1; END_FOR
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main
VAR a : FA; r1 : INT; END_VAR
r1 := a.T();
END_PROGRAM
```

- **Expected:** refused (or 3 through SET and GET). A property without SET must be refused.
- **Actual:** default, TwinCAT: runs for ever (killed after 3 s)
- **Cause:** `generateForStatement` (`src/backend/codegen.ts:14598`) builds the control variable with `generateVariableExpression`, which gives the getter call: `for (this->get_X() = 1; this->get_X() <= 3; this->get_X()++)`. The increment acts on the returned copy. The FOR check (`src/semantic/type-checker.ts:23395`) looks at the type only.
- **Proposed fix:** Refuse a PROPERTY as FOR control variable in the FOR check: it is no variable.
- **Same fault in:**
  - `for_prop_getonly`: default, TwinCAT: runs for ever (killed after 3 s)

### 2. `ref REF= inst.Prop` binds to a value that is gone

```iecst
FUNCTION_BLOCK FA
VAR v : INT := 5; END_VAR
PROPERTY X : INT
GET
X := v;
END_GET
SET
v := X;
END_SET
END_PROPERTY
METHOD PUBLIC G : INT
G := v;
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main
VAR a : FA; r1, r2, r3 : INT; q : REFERENCE TO INT; END_VAR
q REF= a.X; r1 := q; q := 7; r2 := a.X; r3 := a.G() + 100;
END_PROGRAM
```

- **Expected:** refused, as `REF= F()` is ("REF= takes a variable or a call giving a REFERENCE TO") and as a REFERENCE TO input is. The reference points at a temporary: AddressSanitizer reports stack-use-after-scope at the first read, and `q := 7` writes there.
- **Actual:** default, TwinCAT: accepted, runs: r1=5 r2=5 r3=105
- **Cause:** Emitted as `Q.bind(A.get_X())`. The refusal at `src/semantic/type-checker.ts:27351` is for calls only; a PROPERTY that returns a value is not looked for.
- **Proposed fix:** Give the REF= source the check a REFERENCE TO input has ("needs a variable to refer to, not the value a PROPERTY gives").
- **Same fault in:**
  - `refassign_this`: default, TwinCAT: accepted, runs: r1=5

### 3. An interface bound to a local instance outlives it and crashes

```iecst
INTERFACE I
METHOD G : INT
END_METHOD
END_INTERFACE
FUNCTION_BLOCK FX IMPLEMENTS I
VAR n : INT := 5; END_VAR
METHOD PUBLIC G : INT
G := n;
END_METHOD
END_FUNCTION_BLOCK
FUNCTION F : I
VAR x : FX; END_VAR
F := x;
END_FUNCTION
PROGRAM Main
VAR r1 : INT; q : I; END_VAR
q := F(); r1 := q.G();
END_PROGRAM
```

- **Expected:** an error, or at least a warning, where an interface that outlives the call (the result, a member, a global, an output) is given a local or by-value input instance. `REFERENCE TO` results bound to a local (`ref_ret_local`) are silent too.
- **Actual:** default, iec-3: crash: SIGSEGV
- **Cause:** At -O2 `itf_from_input` printed a random number instead of crashing. The assignment check of an interface (`src/semantic/type-checker.ts:26329`) tests only that the block implements it, not where the instance lives.
- **Proposed fix:** Warn or refuse when the source is a VAR, VAR_TEMP or VAR_INPUT instance of a FUNCTION or METHOD and the target lives longer. What TwinCAT says here was not measured.
- **Same fault in:**
  - `itf_from_input`: default, iec-3: crash: SIGABRT pure virtual method called terminate called without an active exception
  - `itf_from_method_local`: default, iec-3: crash: SIGABRT pure virtual method called terminate called without an active exception
  - `ref_ret_local`: default: accepted, runs: r1=0

### 4. A base's call of its own PRIVATE METHOD or PROPERTY runs the derived block's

```iecst
FUNCTION_BLOCK A
METHOD PRIVATE M : INT
M := 1;
END_METHOD
METHOD PUBLIC Call : INT
Call := M();
END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK B EXTENDS A
METHOD PRIVATE M : INT
M := 2;
END_METHOD
METHOD PUBLIC Call2 : INT
Call2 := M();
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main
VAR x : A; y : B; a, b, c : INT; END_VAR
a := y.Call(); b := y.Call2(); c := x.Call();
END_PROGRAM
```

- **Expected:** 1: a PRIVATE member is not visible in the derived block, so a member of that name there is another one. (With another result type the TwinCAT set does give the base's: `priv_hidden_sig`; the default set refuses that program.)
- **Actual:** default, TwinCAT: accepted, runs: a=2 b=2 c=1
- **Cause:** `generateMethodDeclarations` (`src/backend/codegen.ts:6505`) emits PRIVATE methods as `virtual` like all others, and the property accessors are virtual too (`codegen.ts:6662`), so C++ overrides them.
- **Proposed fix:** Emit PRIVATE members non-virtual, or call them qualified from the declaring block; leave them out of `checkRedeclaredResults` (`src/semantic/analyzer.ts:6402`). Check first what TwinCAT dispatches.
- **Same fault in:**
  - `prop_ovr_priv`: default, TwinCAT: accepted, runs: r1=2 r2=2
  - `lib_priv_hidden`: default, TwinCAT, iec-3: accepted, runs: r1=12 r2=2

### 5. A base's `VAR PRIVATE` is read and written by a derived block where a global has its name

```iecst
VAR_GLOBAL v : INT := 4; END_VAR
FUNCTION_BLOCK FA
VAR PRIVATE v : INT := 9; END_VAR
END_FUNCTION_BLOCK
FUNCTION_BLOCK FB EXTENDS FA
METHOD PUBLIC G : INT
G := v;
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main
VAR y : FB; r1 : INT; END_VAR
r1 := y.G();
END_PROGRAM
```

- **Expected:** 4 (the global), or the error given without the global: "'v' is a PRIVATE variable of FUNCTION_BLOCK 'FA'; only 'FA' itself can access it".
- **Actual:** default, TwinCAT: accepted, runs: r1=9
- **Cause:** `checkNameDeclared` (`src/semantic/analyzer.ts:12195`) returns as soon as the scope chain, which ends in the global scope, has the name; `refuseInheritedPrivate` comes after it (`:12209`). In C++ the plain name then finds the base's member.
- **Proposed fix:** Run the PRIVATE check before the global lookup. PRIVATE methods and properties are already refused in the same situation (`priv_prop_glob`, `priv_meth_func`).
- **Same fault in:**
  - `priv_var_glob_write`: default, TwinCAT: accepted, runs: r1=4
  - `l_priv_glob`: default: accepted, runs: r1=9

### 6. A value stored through a PROPERTY of a subrange type is not range-checked

```iecst
TYPE SR : INT(0..5); END_TYPE
FUNCTION_BLOCK FA
VAR v : INT; END_VAR
PROPERTY X : SR
GET
X := 1;
END_GET
SET
v := X;
END_SET
END_PROPERTY
METHOD PUBLIC G : INT
G := v;
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main
VAR a : FA; r1 : INT := 9; END_VAR
a.X := r1; r1 := a.G();
END_PROGRAM
```

- **Expected:** a range fault, as for a METHOD input of the type (`itf_subrange`), a METHOD result and a GET (`subr_mres`, `subr_get`); the literal 9 should be a compile error.
- **Actual:** default, TwinCAT: accepted, runs: r1=9
- **Cause:** The setter call is emitted as `set_X(value)` (`src/backend/codegen.ts:24671`) and the setter body (`codegen.ts:6828`) has no `iec_subrange_store_each` on entry, which methods have (`codegen.ts:10410`).
- **Proposed fix:** Check the setter's parameter on entry as a METHOD's VAR_INPUT, and the literal in the type checker.
- **Same fault in:**
  - `subr_set_lit`: default, TwinCAT: accepted, runs: (ends)
  - `subr_set_this`: default, TwinCAT: accepted, runs: r1=9
  - `subr_set_itf`: TwinCAT: accepted, runs: r1=9

### 7. A derived instance given to a VAR_INPUT of its base type is cut to the base without a word

```iecst
INTERFACE I
METHOD G : INT
END_METHOD
END_INTERFACE
FUNCTION_BLOCK FX IMPLEMENTS I
METHOD PUBLIC G : INT
G := 5;
END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK FY EXTENDS FX
METHOD PUBLIC OVERRIDE G : INT
G := 6;
END_METHOD
END_FUNCTION_BLOCK
FUNCTION F : INT 
VAR_INPUT x : FX; END_VAR
F := x.G();
END_FUNCTION
PROGRAM Main
VAR y : FY; r1 : INT; END_VAR
r1 := F(y);
END_PROGRAM
```

- **Expected:** 6, or a diagnostic. `y := z` of the same two types is refused ("Cannot assign FB to FA"), and a VAR_IN_OUT gives 6. HANDOFF.md records that the call "stays accepted", not that the override is lost.
- **Actual:** default, iec-3: accepted, runs: r1=5
- **Cause:** The input is a by-value C++ parameter, so the object is sliced.
- **Proposed fix:** At least a warning that the input is a copy of the base part, naming VAR_IN_OUT and REFERENCE TO.

## Class 2: passes the check, fails in g++

### 8. A METHOD call with too many positional arguments

```iecst
FUNCTION_BLOCK FB
METHOD PUBLIC G : INT
G := 1;
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main
VAR z : FB; r1 : INT; END_VAR
r1 := z.G(1);
END_PROGRAM
```

- **Expected:** "Method 'G' of 'FB' takes 0 arguments, got 1", which a member chain, an array element and `p^` do give. docs/IEC_COMPLIANCE.md says too many arguments is an error.
- **Actual:** default, iec-3: passes the check, g++: m.cpp:46:13: error: no matching function for call to ‘strucpp::FB::G(int)’
- **Cause:** The count is tested only in `checkChainMethodArguments` (`src/semantic/type-checker.ts:15763`), which runs for `a.b.M()`, `a[i].M()` and `p^.M()`. The plain forms `inst.M()`, `itf.M()`, `THIS.M()`, `SUPER.M()`, a bare `M()`, a REFERENCE TO and a PROGRAM's METHOD do not pass through it; test files neither.
- **Proposed fix:** Use the same count check for every METHOD call.
- **Same fault in:**
  - `meth_toomany`: default, TwinCAT, iec-3: passes the check, g++: m.cpp:46:13: error: no matching function for call to ‘strucpp::FB::G(int, int)’
  - `many_this`: default, iec-3: passes the check, g++: m.cpp:72:23: error: no matching function for call to ‘strucpp::FB::G(int, int)’
  - `many_bare`: default, iec-3: passes the check, g++: m.cpp:72:17: error: no matching function for call to ‘strucpp::FB::G(int, int)’
  - `many_super`: default, iec-3: passes the check, g++: m.cpp:87:21: error: no matching function for call to ‘strucpp::FB::G(int, int)’
  - `many_itf`: default, iec-3: passes the check, g++: m.cpp:47:22: error: no matching function for call to ‘strucpp::I::G(int, int)’
  - `many_stmt`: default, iec-3: passes the check, g++: m.cpp:46:8: error: no matching function for call to ‘strucpp::FB::G(int, int)’
  - `many_ref`: default: passes the check, g++: m.cpp:47:66: error: no matching function for call to ‘strucpp::FB::G(int, int)’
  - `many_expr`: default, iec-3: passes the check, g++: m.cpp:46:12: error: no matching function for call to ‘strucpp::FB::G(int, int)’
  - `many_lib`: default, iec-3: passes the check, g++: m.cpp:61:13: error: no matching function for call to ‘strucpp::FB::G(int, int)’
  - `prgmeth_many`: TwinCAT: passes the check, g++: m.cpp:46:11: error: no matching function for call to ‘strucpp::Program_MAIN::G(int, int)’

### 9. A METHOD named without parentheses, as a value or as a target

```iecst
FUNCTION_BLOCK FA
METHOD PUBLIC M : INT
M := 3;
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main
VAR y : FA; r1 : INT; END_VAR
r1 := y.M;
END_PROGRAM
```

- **Expected:** an error such as "'M' is a METHOD: call it with ()". HANDOFF.md:857 notes that this "is silent as before"; it is not in the open points and always ends in g++.
- **Actual:** default, TwinCAT, iec-3: passes the check, g++: m.cpp:46:12: error: ‘class strucpp::FA’ has no member named ‘M_’; did you mean ‘M’?
- **Cause:** `reportUnknownMember` takes a METHOD's name as a known member and says nothing: for a block through `isClosedFunctionBlock` (`src/semantic/type-checker.ts:5540`), for an interface where `lookupChainMethod` finds it (`:3671`).
- **Proposed fix:** Report a member step that names a METHOD and is no call.
- **Same fault in:**
  - `meth_as_target`: default, TwinCAT, iec-3: passes the check, g++: m.cpp:46:7: error: ‘class strucpp::FA’ has no member named ‘M_’; did you mean ‘M’?
  - `meth_as_value_this`: default, iec-3: passes the check, g++: m.cpp:72:22: error: ‘class strucpp::FA’ has no member named ‘M_’; did you mean ‘M’?
  - `super_value`: default, iec-3: passes the check, g++: m.cpp:87:20: error: ‘M_’ is not a member of ‘strucpp::FA’
  - `itf_meth_value`: default, iec-3: passes the check, g++: m.cpp:46:12: error: ‘class strucpp::IEC_ITF<strucpp::I>’ has no member named ‘M’
  - `itf_meth_cap`: default, iec-3: passes the check, g++: m.cpp:47:7: error: ‘class strucpp::IEC_ITF<strucpp::I>’ has no member named ‘M’
  - `meth_adr_novcall`: default, TwinCAT: passes the check, g++: m.cpp:45:14: error: ‘class strucpp::FA’ has no member named ‘F_’; did you mean ‘F’?
  - `l_method_value`: default, iec-3: passes the check, g++: m.cpp:61:12: error: invalid use of non-static member function ‘virtual strucpp::IEC_INT strucpp::FA::M()’

### 10. A VAR_IN_OUT of a block type takes an instance of an unrelated, sibling or base block

```iecst
FUNCTION_BLOCK FA
END_FUNCTION_BLOCK
FUNCTION_BLOCK FB
END_FUNCTION_BLOCK
FUNCTION F : INT
VAR_IN_OUT p : FB; END_VAR
F := 1;
END_FUNCTION
PROGRAM Main
VAR y : FA; r1 : INT; END_VAR
r1 := F(y);
END_PROGRAM
```

- **Expected:** "VAR_IN_OUT 'p' of type FB is bound to a variable of type FA". A VAR_INPUT and a REFERENCE TO input are checked (`in_down`, `ref_down_arg`).
- **Actual:** default, iec-3: passes the check, g++: m.cpp:46:12: error: invalid initialization of reference of type ‘strucpp::FB&’ from expression of type ‘strucpp::FA’
- **Cause:** `inOutTypeMismatch` (`src/semantic/type-checker.ts:28942`) returns no mismatch for blocks: "Arrays, STRUCTs, FBs, interfaces ... are left alone".
- **Proposed fix:** Use `fbUnrelated` (`type-checker.ts:41264`) there, plus the direction (a base is no derived block). Test files fail the same way.
- **Same fault in:**
  - `io_sibling`: default, iec-3: passes the check, g++: m.cpp:46:12: error: invalid initialization of reference of type ‘strucpp::FB&’ from expression of type ‘strucpp::FD’
  - `down_inout`: default, TwinCAT, iec-3: passes the check, g++: m.cpp:46:12: error: invalid initialization of reference of type ‘strucpp::FB&’ from expression of type ‘strucpp::FA’
  - `io_down_method`: default, iec-3: passes the check, g++: m.cpp:46:14: error: cannot convert ‘strucpp::FA’ to ‘strucpp::FB&’
  - `io_down_fb`: default, iec-3: passes the check, g++: m.cpp:46:14: error: cannot convert ‘strucpp::FA’ to ‘strucpp::FB&’
  - `l_io_unrel`: default, iec-3: passes the check, g++: m.cpp:61:12: error: invalid initialization of reference of type ‘strucpp::FA&’ from expression of type ‘strucpp::FB’

### 11. SUPER in a block without a base

```iecst
FUNCTION_BLOCK FA
VAR v : INT := 9; END_VAR
METHOD PUBLIC G : INT
G := SUPER.G();
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main
VAR x : FA; r1 : INT; END_VAR
r1 := x.G();
END_PROGRAM
```

- **Expected:** "SUPER: FUNCTION_BLOCK 'FA' extends nothing". A library with it is even built and exported (`l_super_nobase`).
- **Actual:** default, TwinCAT, iec-3: passes the check, g++: m.cpp:68:16: error: ‘SUPER’ was not declared in this scope
- **Cause:** No check in the analyzer; the code generator emits the literal text `SUPER` when `currentFBExtends` is undefined (`src/backend/codegen.ts:16411`).
- **Proposed fix:** One check on every THIS/SUPER root: SUPER needs an EXTENDS.
- **Same fault in:**
  - `super_body_nobase`: default, TwinCAT, iec-3: passes the check, g++: m.cpp:65:5: error: ‘SUPER’ was not declared in this scope
  - `super_val_nobase`: default, iec-3: passes the check, g++: m.cpp:66:16: error: ‘SUPER’ was not declared in this scope
  - `super_asg_nobase`: default, iec-3: passes the check, g++: m.cpp:65:5: error: ‘SUPER’ was not declared in this scope
  - `l_super_nobase`: default, iec-3: passes the check, g++: m.cpp:20:16: error: ‘SUPER’ was not declared in this scope

### 12. Two METHODs or two PROPERTYs of one name in a block or an interface

```iecst
FUNCTION_BLOCK FA
METHOD PUBLIC P : INT
P := 1;
END_METHOD
METHOD PUBLIC P : INT
P := 2;
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main
VAR y : FA; END_VAR
END_PROGRAM
```

- **Expected:** a duplicate-name error, as two ACTIONs or an ACTION and a METHOD get.
- **Actual:** default, TwinCAT, iec-3: passes the check, g++: generated.hpp:72:21: error: ‘virtual strucpp::IEC_INT strucpp::FA::P()’ cannot be overloaded with ‘virtual strucpp::IEC_INT strucpp::FA::P()’ || m.cpp:68:9: error: redefinition of ‘strucpp::IEC_INT strucpp::FA::P()’
- **Cause:** No duplicate check for methods and properties of a block in `src/semantic/analyzer.ts`; only `lower-actions.ts:161` compares, for ACTIONs.
- **Proposed fix:** Check the METHOD, PROPERTY and ACTION names of a block (and of an interface) for duplicates; see also finding "One name for a METHOD and a PROPERTY".
- **Same fault in:**
  - `dupprop`: default, TwinCAT: passes the check, g++: generated.hpp:73:21: error: ‘virtual strucpp::IEC_INT strucpp::FA::get_P() const’ cannot be overloaded with ‘virtual strucpp::IEC_INT strucpp::FA::get_P() const’ || m.cpp:68:9: error: redefinition of ‘strucpp::IEC_INT strucpp::FA::get_P() const’
  - `itfdupmethod`: default, TwinCAT, iec-3: passes the check, g++: generated.hpp:65:21: error: ‘virtual strucpp::IEC_INT strucpp::I::M()’ cannot be overloaded with ‘virtual strucpp::IEC_INT strucpp::I::M()’
  - `lib_dupm`: default, iec-3: passes the check, g++: generated.hpp:70:21: error: ‘virtual strucpp::IEC_INT strucpp::FA::N()’ cannot be overloaded with ‘virtual strucpp::IEC_INT strucpp::FA::N()’ || m.cpp:24:9: error: redefinition of ‘strucpp::IEC_INT strucpp::FA::N()’
  - `l_itf_dup`: default, iec-3: passes the check, g++: generated.hpp:61:21: error: ‘virtual strucpp::IEC_INT strucpp::I::M()’ cannot be overloaded with ‘virtual strucpp::IEC_INT strucpp::I::M()’

### 13. OVERRIDE is compared by its inputs only

```iecst
FUNCTION_BLOCK FA
METHOD PUBLIC M
VAR_OUTPUT o : INT; END_VAR
o := 1;
END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK FB EXTENDS FA
METHOD PUBLIC OVERRIDE M
VAR_OUTPUT o : DINT; END_VAR
o := 2;
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main
VAR a : FB; r1 : INT; q : DINT; END_VAR
a.M(o => q);
END_PROGRAM
```

- **Expected:** "has different signature than parent method". With VAR_OUTPUT against VAR_IN_OUT of one type it even builds and runs (`ovr_out_vs_io_effect`).
- **Actual:** default, iec-3: passes the check, g++: generated.hpp:87:10: error: ‘void strucpp::FB::M(strucpp::IEC_DINT&)’ marked ‘override’, but does not override
- **Cause:** `extractMethodParams` (`src/semantic/analyzer.ts:6779`) collects VAR_INPUT only, for `validateOverrideSignature` (`analyzer.ts:6724`).
- **Proposed fix:** Compare inputs, outputs and in/outs with their kind and order, as the interface check does (`validateInterfaceMethodSignatures`, `analyzer.ts:6564`).
- **Same fault in:**
  - `ovr_io_type_kw`: default, iec-3: passes the check, g++: generated.hpp:87:10: error: ‘void strucpp::FB::M(strucpp::IEC_DINT&)’ marked ‘override’, but does not override
  - `ovr_out_extra_kw`: default, iec-3: passes the check, g++: generated.hpp:87:10: error: ‘void strucpp::FB::M(strucpp::IEC_INT&, strucpp::IEC_INT&)’ marked ‘override’, but does not override
  - `ovr_order_blocks`: default, iec-3: passes the check, g++: generated.hpp:87:13: error: ‘strucpp::IEC_INT strucpp::FB::M(strucpp::IEC_INT&, strucpp::IEC_INT)’ marked ‘override’, but does not override
  - `ovr_out_vs_io_effect`: default: accepted, runs: r1=42 r2=42
  - `l_ovr_out_type`: default, iec-3: passes the check, g++: generated.hpp:88:10: error: ‘void strucpp::FB::M(strucpp::IEC_DINT&)’ marked ‘override’, but does not override

### 14. An ABSTRACT block leaves an interface METHOD open and nothing asks the derived block for it

```iecst
INTERFACE I
METHOD M : INT
END_METHOD
END_INTERFACE
FUNCTION_BLOCK ABSTRACT FA IMPLEMENTS I
METHOD PUBLIC T : INT
T := 1;
END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK FB EXTENDS FA
END_FUNCTION_BLOCK
PROGRAM Main
VAR y : FB; r1 : INT; END_VAR
r1 := y.T();
END_PROGRAM
```

- **Expected:** "FUNCTION_BLOCK 'FB' implements 'I' but does not provide method 'M'".
- **Actual:** default, TwinCAT, iec-3: passes the check, g++: generated.hpp:101:8: error: cannot declare field ‘strucpp::Program_MAIN::Y’ to be of abstract type ‘strucpp::FB’
- **Cause:** The contract is checked only where the block itself has IMPLEMENTS and is not ABSTRACT (`src/semantic/analyzer.ts:6079`); the interfaces of its bases are not collected, and `checkAbstractMembersProvided` (`analyzer.ts:6208`) sees only declared ABSTRACT members.
- **Proposed fix:** For a non-ABSTRACT block, check the interfaces of its ABSTRACT bases too.
- **Same fault in:**
  - `l_abstract_itf_defer`: default, iec-3: passes the check, g++: generated.hpp:102:8: error: cannot declare field ‘strucpp::Program_MAIN::A’ to be of abstract type ‘strucpp::FB’

### 15. EXTENDS and IMPLEMENTS take any type name

```iecst
INTERFACE I
METHOD M : INT
END_METHOD
END_INTERFACE
FUNCTION_BLOCK FA EXTENDS I
END_FUNCTION_BLOCK
PROGRAM Main
VAR y : FA; END_VAR
END_PROGRAM
```

- **Expected:** "cannot extend 'I', an INTERFACE: the base must be a FUNCTION_BLOCK", as a STRUCT's EXTENDS says. A STRUCT as base of a block or interface, and a block or STRUCT after IMPLEMENTS, are accepted without a word.
- **Actual:** default, TwinCAT, iec-3: passes the check, g++: generated.hpp:82:8: error: cannot declare field ‘strucpp::Program_MAIN::Y’ to be of abstract type ‘strucpp::FA’
- **Cause:** The three clauses only ask `isKnownType` (`src/semantic/analyzer.ts:9276`, `:9289`, `:9335`).
- **Proposed fix:** Test the kind of the named declaration in each clause.
- **Same fault in:**
  - `ext_prog`: default, iec-3: passes the check, g++: generated.hpp:74:21: error: expected class-name before ‘{’ token
  - `ext_elem`: default, iec-3: passes the check, g++: generated.hpp:59:23: error: expected class-name before ‘{’ token
  - `itf_ext_fb`: default, iec-3: passes the check, g++: generated.hpp:61:18: error: invalid use of incomplete type ‘class strucpp::FA’
  - `ext_struct`: default, iec-3: accepted, runs: (ends)
  - `itf_ext_struct`: default, iec-3: accepted, runs: (ends)
  - `impl_type`: default, iec-3: accepted, runs: (ends)
  - `implfb`: default, TwinCAT, iec-3: accepted, runs: (ends)
  - `l_ext_itf`: default, iec-3: passes the check, g++: generated.hpp:84:8: error: cannot declare field ‘strucpp::Program_MAIN::A’ to be of abstract type ‘strucpp::FA’

### 16. An alias of a block or interface in EXTENDS or IMPLEMENTS is accepted and then not followed

```iecst
INTERFACE I
METHOD V : INT
END_METHOD
END_INTERFACE
TYPE TI : I; END_TYPE
FUNCTION_BLOCK FA IMPLEMENTS TI
END_FUNCTION_BLOCK
PROGRAM Main
VAR a : FA; r1 : INT; END_VAR
r1 := 1;
END_PROGRAM
```

- **Expected:** either the alias is followed everywhere or it is refused in the clause. Today the simple program runs (`ext_alias`), while abstract, FINAL and PRIVATE rules are skipped, and right code is refused (`alias_base_ovr`: "Undeclared variable 'n'").
- **Actual:** default, iec-3: passes the check, g++: generated.hpp:91:8: error: cannot declare field ‘strucpp::Program_MAIN::A’ to be of abstract type ‘strucpp::FA’
- **Cause:** The checks look the base up by its written name in `fbMap` / `ifaceMap` (`src/semantic/analyzer.ts:5984`, `:6096`), where an alias is not a key.
- **Proposed fix:** Resolve the alias once, before the analysis, or refuse it.
- **Same fault in:**
  - `alias_base_abstract`: default, iec-3: passes the check, g++: generated.hpp:99:8: error: cannot declare field ‘strucpp::Program_MAIN::A’ to be of abstract type ‘strucpp::FB’
  - `alias_base_final`: default, iec-3: passes the check, g++: generated.hpp:80:7: error: cannot derive from ‘final’ base ‘strucpp::FA’ in derived type ‘strucpp::FB’
  - `alias_base_priv`: default, iec-3: passes the check, g++: m.cpp:87:16: error: ‘virtual strucpp::IEC_INT strucpp::FA::M()’ is private within this context || m.cpp:87:17: error: ‘virtual strucpp::IEC_INT strucpp::FA::M()’ is private within this context
  - `alias_base_finalm`: default, iec-3: accepted, runs: r1=3
  - `alias_base_ovr`: default, iec-3: refused: 10: Undeclared variable 'n' || 9: Method 'M' in 'FB' is marked OVERRIDE but no method 'M' exists in parent 'TA'.
  - `itf_alias_impl`: default, iec-3: refused: 13: Cannot assign FA to I: FA does not implement I
  - `alias_base_cycle`: default, iec-3: passes the check, g++: generated.hpp:65:19: error: invalid use of incomplete type ‘using strucpp::TA = class strucpp::FA’ {aka ‘class strucpp::FA’}

### 17. ADR or REF of a PROPERTY of a block

```iecst
FUNCTION_BLOCK FA
VAR v : INT := 7; END_VAR
PROPERTY PUBLIC P : INT
GET
P := v;
END_GET
END_PROPERTY
END_FUNCTION_BLOCK
PROGRAM Main
VAR y : FA; r1 : POINTER TO INT; END_VAR
r1 := ADR(y.P);
END_PROGRAM
```

- **Expected:** refused: a getter's value has no address. Open point 73 names only the property of an interface.
- **Actual:** default, TwinCAT: passes the check, g++: m.cpp:45:19: error: taking address of rvalue [-fpermissive]
- **Cause:** "ADR() requires a variable reference" (`src/semantic/analyzer.ts:9123`) is given for calls; a PROPERTY is a VariableExpression and passes.
- **Proposed fix:** Refuse a path whose last by-value step is a PROPERTY without REFERENCE TO.
- **Same fault in:**
  - `prop_ref_op`: default, TwinCAT: passes the check, g++: m.cpp:46:21: error: no matching function for call to ‘REF(strucpp::IEC_INT)’ || m.cpp:46:29: error: cannot bind non-const lvalue reference of type ‘strucpp::IECVar<short int>&’ to an rvalue of type ‘strucpp::IEC_INT’ {aka ‘strucpp::IECVar<short int>’}
  - `prop_adr_struct_member`: default, TwinCAT: passes the check, g++: m.cpp:45:22: error: taking address of rvalue [-fpermissive]
  - `prop_adr_this`: TwinCAT: passes the check, g++: m.cpp:66:29: error: taking address of rvalue [-fpermissive]
  - `prop_adr_bare`: default: refused: 17: A dereference of a call result needs the feature call_result_access; assign the result to a variable first; TwinCAT: passes the check, g++: m.cpp:66:29: error: taking address of rvalue [-fpermissive]

### 18. Operators on interface variables

```iecst
INTERFACE I
METHOD M : INT
END_METHOD
END_INTERFACE
PROGRAM Main
VAR q : I; r1 : INT; b : BOOL; END_VAR
b := q > q;
END_PROGRAM
```

- **Expected:** "Operator '>' does not apply to I". `IF itf` and `GT(itf, itf)` are refused.
- **Actual:** default, iec-3: passes the check, g++: m.cpp:46:11: error: no match for ‘operator>’ (operand types are ‘strucpp::IEC_ITF<strucpp::I>’ and ‘strucpp::IEC_ITF<strucpp::I>’) || /home/user/STruCpp/src/runtime/include/iec_wstring.hpp:731:7: error: no type named ‘type’ in ‘struct std::enable_if<false, bool>’
- **Cause:** The binary and unary operator checks of `src/semantic/type-checker.ts` (messages near `:10395`) have no case for an INTERFACE operand; only = and <> are defined by `IEC_ITF`.
- **Proposed fix:** Refuse every operator but = and <> on an interface operand.
- **Same fault in:**
  - `itf_plus2`: default, iec-3: passes the check, g++: m.cpp:46:13: error: no match for ‘operator&’ (operand types are ‘strucpp::IEC_ITF<strucpp::I>’ and ‘strucpp::IEC_ITF<strucpp::I>’) || m.cpp:47:9: error: no match for ‘operator!’ (operand type is ‘strucpp::IEC_ITF<strucpp::I>’)
  - `itf_plus3`: default, iec-3: passes the check, g++: m.cpp:46:12: error: no match for ‘operator+’ (operand types are ‘strucpp::IEC_ITF<strucpp::I>’ and ‘int’)

### 19. A block that holds an instance of itself

```iecst
FUNCTION_BLOCK FA
VAR x : FA; END_VAR
END_FUNCTION_BLOCK
PROGRAM Main
VAR a : FA; r1 : INT; END_VAR
r1 := 1;
END_PROGRAM
```

- **Expected:** an error as for a STRUCT: "TYPE 'S' holds itself (S.F -> S)".
- **Actual:** default, iec-3: passes the check, g++: generated.hpp:62:8: error: field ‘X’ has incomplete type ‘strucpp::FA’
- **Cause:** `validateTypeContainmentCycles` (`src/semantic/analyzer.ts:10248`) walks `ast.types` only.
- **Proposed fix:** Add the FUNCTION_BLOCKs, with their base and their VAR, VAR_INPUT and VAR_OUTPUT members, to the graph.
- **Same fault in:**
  - `fb_contains_derived`: default, iec-3: passes the check, g++: generated.hpp:64:8: error: field ‘X’ has incomplete type ‘strucpp::FB’
  - `fb_mutual_contains`: default, iec-3: passes the check, g++: generated.hpp:64:8: error: field ‘X’ has incomplete type ‘strucpp::FB’
  - `contains_self_arr`: default, iec-3: passes the check, g++: /usr/include/c++/13/array:109:55: error: ‘std::array<_Tp, _Nm>::_M_elems’ has incomplete type
  - `contains_self_struct`: default, iec-3: passes the check, g++: generated.hpp:64:7: error: field ‘X’ has incomplete type ‘strucpp::S’

### 20. A METHOD call on the own result of a FUNCTION or METHOD

```iecst
FUNCTION_BLOCK FA
VAR_OUTPUT n : INT := 3; END_VAR
METHOD PUBLIC G : FA
G.S(7);
END_METHOD
METHOD PUBLIC S 
VAR_INPUT v : INT; END_VAR
n := v;
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main
VAR a, b : FA; r1 : INT; END_VAR
b := a.G(); r1 := b.n;
END_PROGRAM
```

- **Expected:** 7: the result variable is an ordinary instance (or interface) inside the body. In a PROPERTY's GET it works (`prop_result_call`).
- **Actual:** default, iec-3: passes the check, g++: m.cpp:69:5: error: invalid use of member function ‘virtual strucpp::FA strucpp::FA::G()’ (did you forget the ‘()’ ?)
- **Cause:** The receiver is emitted as the C++ function's name (`G.S(7)`), not as `G_result`; only plain reads and stores are renamed (`src/backend/codegen.ts:16476`).
- **Proposed fix:** Rename the receiver of a method call too.
- **Same fault in:**
  - `func_result_call`: default, iec-3: passes the check, g++: m.cpp:79:7: error: request for member ‘S’ in ‘strucpp::F’, which is of non-class type ‘strucpp::FX()’
  - `result_member_call_itf`: default, iec-3: passes the check, g++: m.cpp:88:9: error: invalid use of member function ‘virtual strucpp::IEC_ITF<strucpp::I> strucpp::FA::G()’ (did you forget the ‘()’ ?)

### 21. A PRIVATE or PROTECTED FB_init

```iecst
FUNCTION_BLOCK FA
VAR v : INT; END_VAR
METHOD PRIVATE FB_init : BOOL
VAR_INPUT bInitRetains : BOOL; bInCopyCode : BOOL; END_VAR
v := v + 1;
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main
VAR x1 : FA; r1 : INT; END_VAR
r1 := x1.v;
END_PROGRAM
```

- **Expected:** it runs at start-up (1), or a clear refusal of the specifier.
- **Actual:** TwinCAT: passes the check, g++: m.cpp:42:19: error: ‘virtual strucpp::IEC_BOOL strucpp::FA::FB_INIT(strucpp::IEC_BOOL, strucpp::IEC_BOOL)’ is private within this context
- **Cause:** `fbInitCallLines` (`src/backend/codegen.ts:8626`) calls it from outside the class, which keeps the ST access; `src/semantic/fb-init.ts:789` checks result and variables, not the specifier.
- **Proposed fix:** Emit FB_INIT public (as `calledOnAnother` does, `codegen.ts:6519`).
- **Same fault in:**
  - `init_protected_derived`: TwinCAT: passes the check, g++: m.cpp:42:19: error: ‘virtual strucpp::IEC_BOOL strucpp::FA::FB_INIT(strucpp::IEC_BOOL, strucpp::IEC_BOOL)’ is protected within this context || m.cpp:43:19: error: ‘virtual strucpp::IEC_BOOL strucpp::FB::FB_INIT(strucpp::IEC_BOOL, strucpp::IEC_BOOL)’ is protected within this context
  - `init_private_member`: TwinCAT: passes the check, g++: m.cpp:93:19: error: ‘virtual strucpp::IEC_BOOL strucpp::FA::FB_INIT(strucpp::IEC_BOOL, strucpp::IEC_BOOL, strucpp::IEC_INT)’ is private within this context
  - `l_initpriv`: TwinCAT: passes the check, g++: m.cpp:57:18: error: ‘virtual strucpp::IEC_BOOL strucpp::FA::FB_INIT(strucpp::IEC_BOOL, strucpp::IEC_BOOL)’ is protected within this context

### 22. `FB_X(own := THIS)`: THIS as an init argument for a POINTER TO

```iecst
FUNCTION_BLOCK FIn
VAR o : POINTER TO FOut; END_VAR
METHOD PUBLIC FB_init : BOOL 
VAR_INPUT bInitRetains : BOOL; bInCopyCode : BOOL; own : POINTER TO FOut; END_VAR
o := own;
END_METHOD
METHOD PUBLIC R : INT
R := o^.v;
END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK FOut
VAR v : INT := 9; inn : FIn(own := THIS); END_VAR
METHOD PUBLIC R : INT
R := inn.R();
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main
VAR x : FOut; r1 : INT; END_VAR
r1 := x.R();
END_PROGRAM
```

- **Expected:** 9. `p := THIS`, `F(THIS)`, `b.G(p := THIS)` and `p : POINTER TO FA := THIS` all work in the TwinCAT set.
- **Actual:** TwinCAT: passes the check, g++: m.cpp:101:37: error: cannot convert ‘strucpp::FOUT’ to ‘strucpp::IEC_Ptr<strucpp::FOUT>’
- **Cause:** The init argument path (`fbInitCallLines`, `src/backend/codegen.ts:8626`) emits THIS as the object, without the pointer conversion of the other paths.
- **Proposed fix:** Use the conversion of an ordinary input argument.

### 23. An ABSTRACT FB_init

```iecst
FUNCTION_BLOCK ABSTRACT FA
VAR v : INT; END_VAR
METHOD PUBLIC ABSTRACT FB_init : BOOL
VAR_INPUT bInitRetains : BOOL; bInCopyCode : BOOL; END_VAR
END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK FB EXTENDS FA
METHOD PUBLIC FB_init : BOOL 
VAR_INPUT bInitRetains : BOOL; bInCopyCode : BOOL; END_VAR
v := v + 1;
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main
VAR x1 : FB; r1 : INT; END_VAR
r1 := x1.v;
END_PROGRAM
```

- **Expected:** refused, or skipped at the ABSTRACT level.
- **Actual:** TwinCAT: passes the check, g++: m.cpp:(.text+0xac): undefined reference to 'strucpp::FA::FB_INIT(strucpp::IECVar<bool>, strucpp::IECVar<bool>)' || collect2: error: ld returned 1 exit status
- **Cause:** Every FB_init of the chain is called qualified (`src/backend/codegen.ts:8720`), the pure virtual one as well; the linker then misses it.
- **Proposed fix:** Refuse ABSTRACT on FB_init in `src/semantic/fb-init.ts`, or skip it.

### 24. An interface redeclares a METHOD of its base with another type

```iecst
INTERFACE B
METHOD M : INT
END_METHOD
END_INTERFACE
INTERFACE I EXTENDS B
METHOD M : DINT
END_METHOD
END_INTERFACE
PROGRAM Main
VAR q : I; r1 : INT; END_VAR
r1 := 1;
END_PROGRAM
```

- **Expected:** refused at the interface; nothing checks an interface against its own bases.
- **Actual:** default, iec-3: passes the check, g++: generated.hpp:70:22: error: invalid covariant return type for ‘virtual strucpp::IEC_DINT strucpp::I::M()’
- **Cause:** `src/semantic/analyzer.ts` compares signatures only where a block implements (`:6564`).
- **Proposed fix:** Compare each interface METHOD with the one of that name in its bases.

### 25. An inherited PRIVATE METHOD counts as the interface's

```iecst
INTERFACE I
METHOD M : INT
END_METHOD
END_INTERFACE
FUNCTION_BLOCK FA
METHOD PRIVATE M : INT
M := 5;
END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK FB EXTENDS FA IMPLEMENTS I
END_FUNCTION_BLOCK
PROGRAM Main
VAR y : FB; a : I; r1 : INT; END_VAR
a := y; r1 := a.M();
END_PROGRAM
```

- **Expected:** "does not provide method 'M'".
- **Actual:** default, TwinCAT, iec-3: passes the check, g++: generated.hpp:98:40: error: ‘virtual strucpp::IEC_INT strucpp::FA::M()’ is private within this context
- **Cause:** The names are collected without their access (`src/semantic/analyzer.ts:6085-6094`).
- **Proposed fix:** Take PUBLIC methods only; see the next class 4 finding for an own one.

### 26. An interface variable given an instance returned by value

```iecst
INTERFACE I
METHOD G : INT
END_METHOD
END_INTERFACE
FUNCTION_BLOCK FX IMPLEMENTS I
VAR n : INT := 5; END_VAR
METHOD PUBLIC G : INT
G := n;
END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK FA
VAR x1 : FX; END_VAR
METHOD PUBLIC X : FX
X := x1;
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main
VAR a : FA; r1 : INT; q : I; END_VAR
q := a.X(); r1 := q.G();
END_PROGRAM
```

- **Expected:** refused: "the instance is a copy that ends with the statement".
- **Actual:** default, iec-3: passes the check, g++: m.cpp:46:13: error: no match for ‘operator=’ (operand types are ‘strucpp::IEC_ITF<strucpp::I>’ and ‘strucpp::FX’) || m.cpp:46:12: error: cannot bind non-const lvalue reference of type ‘strucpp::FX&’ to an rvalue of type ‘strucpp::FX’
- **Cause:** The interface assignment check (`src/semantic/type-checker.ts:26329`) accepts any value whose type implements the interface.
- **Proposed fix:** Require a variable, or a REFERENCE TO result.
- **Same fault in:**
  - `itf_from_prop_val`: default, TwinCAT: passes the check, g++: m.cpp:46:17: error: no match for ‘operator=’ (operand types are ‘strucpp::IEC_ITF<strucpp::I>’ and ‘strucpp::FX’) || m.cpp:46:16: error: cannot bind non-const lvalue reference of type ‘strucpp::FX&’ to an rvalue of type ‘strucpp::FX’
  - `itf_from_func_val`: default, iec-3: passes the check, g++: m.cpp:46:11: error: no match for ‘operator=’ (operand types are ‘strucpp::IEC_ITF<strucpp::I>’ and ‘strucpp::FX’) || m.cpp:46:10: error: cannot bind non-const lvalue reference of type ‘strucpp::FX&’ to an rvalue of type ‘strucpp::FX’

## Class 3: correct code refused

### 27. The assignment attempt `?=` does not exist

```iecst
FUNCTION_BLOCK A
END_FUNCTION_BLOCK
FUNCTION_BLOCK B EXTENDS A
END_FUNCTION_BLOCK
PROGRAM Main
VAR x : A; y : B; ra : REF_TO A; rb : REF_TO B; b1, b2 : BOOL; END_VAR
ra := REF(x); rb ?= ra; b1 := rb = NULL;
ra := REF(y); rb ?= ra; b2 := rb <> NULL;
END_PROGRAM
```

- **Expected:** Ed. 3 has `?=` for references and interfaces (6.6.6.7, the clause number from memory): the target is NULL when the instance does not fit. Neither docs/IEC_COMPLIANCE.md nor HANDOFF.md names it as a gap.
- **Actual:** default, TwinCAT, iec-3: refused: 7: unexpected character: ->?<- at offset: 183, skipped 1 characters. || 8: unexpected character: ->?<- at offset: 224, skipped 1 characters. || 7: Unexpected identifier 'rb' after ';' while parsing a statement. || 7: Expected 'END_PROGRAM', found identifier 'rb'.
- **Cause:** The lexer has no `?=` token (`src/frontend/lexer.ts`).
- **Proposed fix:** Add it for iec-3 and the default set, or at least list it as a gap and give it a message of its own.
- **Same fault in:**
  - `itfcast`: default, TwinCAT, iec-3: refused: 21: unexpected character: ->?<- at offset: 346, skipped 1 characters. || 21: Unexpected identifier 'j1' after ';' while parsing a statement. || 21: Expected 'END_PROGRAM', found identifier 'j1'.
  - `itfnull`: default, TwinCAT, iec-3: refused: 15: unexpected character: ->?<- at offset: 261, skipped 1 characters. || 15: Unexpected identifier 'r' after ';' while parsing a statement. || 15: Expected 'END_PROGRAM', found identifier 'r'.

### 28. `THIS()` and `THIS^()`: calling the own body

```iecst
FUNCTION_BLOCK FA
VAR_OUTPUT o : INT; END_VAR
METHOD PUBLIC G : INT
THIS(); G := o;
END_METHOD
o := o + 5;
END_FUNCTION_BLOCK
PROGRAM Main
VAR x : FA; r1 : INT; END_VAR
r1 := x.G();
END_PROGRAM
```

- **Expected:** 5. The Invocation production of Ed. 3 has 'THIS' as a callee (from memory; no copy at hand). `SUPER()` works.
- **Actual:** iec-3: refused: 4: Unexpected 'THIS' after identifier 'INT' while parsing a statement. || 4: Expected 'END_METHOD', found 'THIS'. || 4: Unexpected 'THIS' after identifier 'INT' while parsing a statement. || 4: Expected 'END_FUNCTION_BLOCK', found 'THIS'.
- **Cause:** The THIS statement rule takes `.member` and `^.member` only (`src/frontend/parser.ts:1651`).
- **Proposed fix:** Accept an argument list after THIS; `THIS^()` belongs to `bare_self_caret` if TwinCAT takes it, which was not measured.
- **Same fault in:**
  - `this_body_call`: default, TwinCAT: refused: 4: Unexpected 'THIS' after identifier 'INT' while parsing a statement. || 4: Expected 'END_METHOD', found 'THIS'. || 4: Unexpected 'THIS' after identifier 'INT' while parsing a statement. || 4: Expected 'END_FUNCTION_BLOCK', found 'THIS'.

### 29. A structure initializer as FB_init argument

```iecst
TYPE ST : STRUCT a : INT; b : INT; END_STRUCT END_TYPE
FUNCTION_BLOCK FA
VAR n : STRING; s : ST; END_VAR
METHOD PUBLIC FB_init : BOOL 
VAR_INPUT bInitRetains : BOOL; bInCopyCode : BOOL; nm : STRING; t : ST; END_VAR
n := nm; s := t;
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main
VAR x1 : FA(nm := 'abc', t := (a := 3, b := 4)); r1 : STRING; r2 : INT; END_VAR
r1 := x1.n; r2 := x1.s.a + x1.s.b;
END_PROGRAM
```

- **Expected:** r1=abc r2=7, or a refusal that fits: the message says "not inside a statement", but this is a declaration. The same value as an IEC initial value is accepted.
- **Actual:** TwinCAT: refused: 10: A structure initializer '(NAME := value, ...)' is only valid as a variable's initial value in a declaration, not inside a statement. Assign the elements individually instead.
- **Cause:** `validateStructInitializerPlacement` (`src/semantic/analyzer.ts:4717`) allows a structure initializer only as the initial value of a declaration; an init argument is not in its set.
- **Proposed fix:** Check them like the elements of an instance initializer. What TwinCAT takes was not measured.

## Class 4: wrong code accepted without a word

### 30. A PRIVATE or PROTECTED METHOD implements an interface METHOD

```iecst
INTERFACE I
METHOD M : INT
END_METHOD
END_INTERFACE
FUNCTION_BLOCK FA IMPLEMENTS I
METHOD PROTECTED M : INT
M := 1;
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main
VAR y : FA; q : I; r1 : INT; END_VAR
q := y; r1 := q.M();
END_PROGRAM
```

- **Expected:** refused: interface methods are PUBLIC. The call `q.M()` even runs the PROTECTED method from outside.
- **Actual:** default, TwinCAT, iec-3: accepted, runs: r1=1
- **Cause:** The contract check compares names and types, not `visibility` (`src/semantic/analyzer.ts:6085`).
- **Proposed fix:** Refuse a non-PUBLIC METHOD for an interface; the same for a PROPERTY.
- **Same fault in:**
  - `itfpriv`: default, TwinCAT, iec-3: accepted, runs: (ends)
  - `lib_itf_priv`: default, iec-3: accepted, runs: (ends)
  - `lib_priv_satisfies`: default, iec-3, TwinCAT: accepted, runs: (ends)

### 31. One name for a METHOD and a PROPERTY of a block or its base

```iecst
FUNCTION_BLOCK FA
PROPERTY X : INT
GET
X := 2;
END_GET
END_PROPERTY
METHOD PUBLIC X : INT
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main
VAR y : FA; r1 : INT; END_VAR
r1 := y.X;
END_PROGRAM
```

- **Expected:** a duplicate-name error, as for an ACTION and a METHOD.
- **Actual:** default, TwinCAT: accepted, runs: r1=2
- **Cause:** No such check in `src/semantic/analyzer.ts`.
- **Proposed fix:** Part of the duplicate check above.
- **Same fault in:**
  - `meth_over_prop2`: default, TwinCAT: accepted, runs: (ends)
  - `prop_over_meth`: default, TwinCAT: accepted, runs: r1=2

### 32. A PROPERTY hides a base block's variable without the warning a variable gets

```iecst
FUNCTION_BLOCK FA
VAR X : INT := 1; END_VAR
METHOD PUBLIC T : INT
T := X;
END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK FB EXTENDS FA
PROPERTY X : INT
GET
X := 2;
END_GET
END_PROPERTY
METHOD PUBLIC U : INT
U := X;
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main
VAR y : FB; r1, r2, r3 : INT; END_VAR
r1 := y.X; r2 := y.T(); r3 := y.U();
END_PROGRAM
```

- **Expected:** the message a redeclared variable has ("redeclares the variable 'x' it inherits from 'FA', which it hides"). The program reads 2 from the property and 1 from the base's method.
- **Actual:** default, TwinCAT: accepted, runs: r1=2 r2=1 r3=2
- **Cause:** The hiding check walks the block's variables only (`src/semantic/analyzer.ts:1191`, message `:1202`).
- **Proposed fix:** Include PROPERTY and METHOD names.

### 33. A block call with too many positional arguments

```iecst
FUNCTION_BLOCK FB
VAR_INPUT a : INT; END_VAR
END_FUNCTION_BLOCK
PROGRAM Main
VAR z : FB; r1 : INT; END_VAR
z(1, 2);
END_PROGRAM
```

- **Expected:** "takes 1 argument, got 2", as a PROGRAM call and a FUNCTION call have.
- **Actual:** default, iec-3: accepted, runs: (ends)
- **Cause:** `fbPositionalParameters` binds what fits (`src/semantic/type-checker.ts:35991`) and nothing counts the rest; a PROGRAM's arity check is at `:35613`. In `fbpos_iec_many` the values 2, 3 and 4 are dropped.
- **Proposed fix:** Use the PROGRAM's arity check for blocks.
- **Same fault in:**
  - `fbpos_iec_many`: default, TwinCAT, iec-3: accepted, runs: r1=1

### 34. An ABSTRACT METHOD with a body, or a PRIVATE one

```iecst
FUNCTION_BLOCK ABSTRACT FA
METHOD PUBLIC ABSTRACT M : INT
M := 3;
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main
VAR r1 : INT; END_VAR
END_PROGRAM
```

- **Expected:** refused: the statements are dropped, and a PRIVATE ABSTRACT method can never be provided.
- **Actual:** default, iec-3: accepted, runs: (ends)
- **Cause:** Only ABSTRACT with FINAL and ABSTRACT in a non-ABSTRACT block are tested (`src/semantic/analyzer.ts:5994-6015`).
- **Proposed fix:** Add both tests beside them.
- **Same fault in:**
  - `abstractprivate`: default, iec-3: accepted, runs: (ends)

### 35. A METHOD prototype of an interface with VAR

```iecst
INTERFACE I
METHOD M : INT
VAR a : INT; END_VAR
END_METHOD
END_INTERFACE
PROGRAM Main
VAR q : I; r1 : INT; END_VAR
r1 := 1;
END_PROGRAM
```

- **Expected:** refused: a prototype has parameters only.
- **Actual:** default, iec-3: accepted, runs: (ends)
- **Cause:** `interfaceMethodDeclaration` (`src/frontend/parser.ts:341`) takes any `varBlock`.
- **Proposed fix:** Accept VAR_INPUT, VAR_OUTPUT and VAR_IN_OUT only.

### 36. A PROPERTY of a block with neither GET nor SET

```iecst
FUNCTION_BLOCK FA
PROPERTY X : INT
END_PROPERTY
END_FUNCTION_BLOCK
PROGRAM Main
VAR y : FA; r1 : INT; END_VAR
r1 := 1;
END_PROGRAM
```

- **Expected:** the error an interface's property has: "declares no accessor: declare GET and/or SET".
- **Actual:** default, TwinCAT: accepted, runs: (ends)
- **Cause:** The test exists for interfaces only (`src/semantic/analyzer.ts:2250`).
- **Proposed fix:** Apply it to blocks.

### 37. The same interface twice in IMPLEMENTS

```iecst
INTERFACE I
METHOD M : INT
END_METHOD
END_INTERFACE
FUNCTION_BLOCK FA IMPLEMENTS I, I
METHOD PUBLIC M : INT
M := 1;
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main
VAR y : FA; q : I; r1 : INT; END_VAR
q := y; r1 := q.M();
END_PROGRAM
```

- **Expected:** at least a warning (low priority; the program runs right).
- **Actual:** default, TwinCAT, iec-3: accepted, runs: (ends)
- **Cause:** No duplicate test on `fb.implements`.
- **Proposed fix:** Warn at the second name.

### 38. A redeclared METHOD that takes VAR_IN_OUT where the base takes VAR_INPUT has no warning

```iecst
FUNCTION_BLOCK FA
METHOD PUBLIC M
VAR_INPUT o : INT; END_VAR
END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK FB EXTENDS FA
METHOD PUBLIC M
VAR_IN_OUT o : INT; END_VAR
o := 2;
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main
VAR a : FB; r1 : INT; END_VAR
a.M(o := r1);
END_PROGRAM
```

- **Expected:** the warning other differing parameters get ("has other parameters than the one it redeclares: a call through the base block runs the base's").
- **Actual:** default, iec-3: accepted, runs: (ends)
- **Cause:** `checkRedeclaredResults` (`src/semantic/analyzer.ts:6402`, message `:6452`) does not compare the kind of the parameter.
- **Proposed fix:** Compare the kind as well.

## Class 5: wording

### 39. `Property 'X' of 'FB' is read-only` for the result of a METHOD

```iecst
FUNCTION_BLOCK FA
PROPERTY X : INT
GET
X := 2;
END_GET
END_PROPERTY
END_FUNCTION_BLOCK
FUNCTION_BLOCK FB EXTENDS FA
METHOD PUBLIC X : INT
X := 3;
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main
VAR y : FB; r1 : INT; END_VAR
r1 := y.X();
END_PROGRAM
```

- **Expected:** the duplicate name should be named; the line is the store into the METHOD's own result.
- **Actual:** default, TwinCAT: refused: 10: Property 'X' of 'FB' is read-only (no SET accessor).
- **Cause:** The body's result name is taken for the (inherited) PROPERTY.
- **Proposed fix:** Falls away with the duplicate check.
- **Same fault in:**
  - `prop_and_method_same`: default, TwinCAT: refused: 9: Property 'P' of 'FA' is read-only (no SET accessor).

### 40. `Cannot store into a member of the value of PROPERTY 'P'` for an in/out argument

```iecst
FUNCTION_BLOCK FA
VAR v : INT := 7; END_VAR
PROPERTY PUBLIC P : INT
GET
P := v;
END_GET
SET
v := P;
END_SET
END_PROPERTY
END_FUNCTION_BLOCK
FUNCTION F : INT
VAR_IN_OUT i : INT; END_VAR
i := i + 1;
END_FUNCTION
PROGRAM Main
VAR y : FA; r1 : INT; END_VAR
r1 := F(y.P);
END_PROGRAM
```

- **Expected:** "VAR_IN_OUT 'i' needs a variable, not the value a PROPERTY gives": no member is involved.
- **Actual:** default, TwinCAT: refused: 18: Cannot store into a member of the value of PROPERTY 'P': its getter returns a copy; assign the whole property instead
- **Cause:** The refusal of a store into a returned STRUCT (`src/semantic/type-checker.ts:17236`) is reused for a VAR_IN_OUT argument.
- **Proposed fix:** Give the argument its own wording, as a REFERENCE TO input has.

### 41. The signature in an OVERRIDE error leaves out outputs and in/outs

```iecst
FUNCTION_BLOCK FA
METHOD PUBLIC M
VAR_INPUT o : INT; END_VAR
END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK FB EXTENDS FA
METHOD PUBLIC OVERRIDE M
VAR_IN_OUT o : INT; END_VAR
o := 2;
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main
VAR a : FB; r1 : INT; END_VAR
a.M(o := r1);
END_PROGRAM
```

- **Expected:** "got: (VAR_IN_OUT INT) : void". Shown is `(void) : void` for a METHOD with one in/out.
- **Actual:** default, iec-3: refused: 7: Method 'M' in 'FB' has different signature than parent method in 'FA'. Expected: (INT) : void, got: (void) : void.
- **Cause:** `extractMethodParams` (`src/semantic/analyzer.ts:6779`) collects VAR_INPUT only.
- **Proposed fix:** Fixed with the comparison in class 2.

### 42. `SUPER^.M` in the message for `SUPER.M()`

```iecst
FUNCTION_BLOCK ABSTRACT FA
METHOD PUBLIC ABSTRACT M : INT
END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK FB EXTENDS FA
METHOD PUBLIC OVERRIDE M : INT
M := SUPER.M();
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main
VAR y : FB; END_VAR
END_PROGRAM
```

- **Expected:** the form the program has: under iec-3 the caret form is not allowed.
- **Actual:** default, TwinCAT, iec-3: refused: 7: SUPER^.M has nothing to run: 'M' is ABSTRACT in 'FA'
- **Cause:** Fixed text in `src/semantic/analyzer.ts:6341`.
- **Proposed fix:** Print the written form.

## Open questions: need the standard's text or a TwinCAT probe

Reproduced as described, but whether they are faults depends on a rule I could not look up here.

### OVERRIDE left out

```iecst
FUNCTION_BLOCK A
METHOD PUBLIC M : INT
M := 1;
END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK B EXTENDS A
METHOD PUBLIC M : INT
M := 2;
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main
VAR y : B; END_VAR
END_PROGRAM
```

- **Today:** iec-3: accepted, runs: (ends)
- As I remember Ed. 3, a METHOD that replaces an inherited one shall carry OVERRIDE. Under `--dialect iec-3` it is accepted without a word.

### A METHOD without an access specifier

```iecst
FUNCTION_BLOCK A
METHOD M : INT
M := 1;
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main
VAR y : A; i : INT; END_VAR
i := y.M();
END_PROGRAM
```

- **Today:** iec-3: accepted, runs: (ends)
- `docs/DIALECTS.md` takes a VAR section without a specifier as PROTECTED in iec-3; a METHOD without one is PUBLIC in every dialect (`src/frontend/ast-builder.ts:890`). If the standard's default holds for methods too, iec-3 must refuse the call.

### OVERRIDE with another access specifier

```iecst
FUNCTION_BLOCK A
METHOD PUBLIC M : INT
M := 1;
END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK B EXTENDS A
METHOD PRIVATE OVERRIDE M : INT
M := 2;
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main
VAR y : B; END_VAR
END_PROGRAM
```

- **Today:** default, TwinCAT, iec-3: accepted, runs: (ends)
- PUBLIC replaced by PRIVATE is accepted in all three sets, from a library base too (`lib_ovr_access`), and a call through the base still reaches it.

### OVERRIDE with other parameter names

```iecst
FUNCTION_BLOCK A
METHOD PUBLIC M : INT
VAR_INPUT a : INT; END_VAR
M := 1;
END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK B EXTENDS A
METHOD PUBLIC OVERRIDE M : INT
VAR_INPUT bb : INT; END_VAR
M := 2;
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main
VAR y : B; END_VAR
END_PROGRAM
```

- **Today:** iec-3: accepted, runs: (ends)
- For an interface this is a warning; for a base block there is none, so a named call means another thing through the base.

### Calling the body of a derived block through its base

```iecst
FUNCTION_BLOCK FA
VAR_OUTPUT n : INT; END_VAR
n := 1;
END_FUNCTION_BLOCK
FUNCTION_BLOCK FB EXTENDS FA
n := 12;
END_FUNCTION_BLOCK
FUNCTION F : INT
VAR_IN_OUT p : FA; END_VAR
p(); F := p.n;
END_FUNCTION
PROGRAM Main
VAR y : FB; r1 : INT; END_VAR
r1 := F(y);
END_PROGRAM
```

- **Today:** iec-3: accepted, runs: r1=1
- `operator()()` is not virtual (`src/backend/codegen.ts:5386`), so the base's body runs, while METHODs dispatch to the derived block. The same for `p^()` and a REFERENCE TO (`ptr_body2`, `io_fb_body`). I expect TwinCAT to run the derived body: measure it.

## Programs of the variants

The programs named under "Same fault in".

<details><summary><code>for_prop_getonly</code></summary>

```iecst
FUNCTION_BLOCK FA
VAR v : INT; END_VAR
PROPERTY X : INT
GET
X := v;
END_GET
END_PROPERTY
METHOD PUBLIC T : INT
FOR X := 1 TO 3 DO T := T + 1; END_FOR
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main
VAR a : FA; r1 : INT; END_VAR
r1 := a.T();
END_PROGRAM
```

</details>

<details><summary><code>refassign_this</code></summary>

```iecst
FUNCTION_BLOCK FA
VAR v : INT := 5; q : REFERENCE TO INT; END_VAR
PROPERTY X : INT
GET
X := v;
END_GET
SET
v := X;
END_SET
END_PROPERTY
METHOD PUBLIC G : INT
q REF= X; G := q;
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main
VAR a : FA; r1 : INT; END_VAR
r1 := a.G();
END_PROGRAM
```

</details>

<details><summary><code>itf_from_input</code></summary>

```iecst
INTERFACE I
METHOD G : INT
END_METHOD
END_INTERFACE
FUNCTION_BLOCK FX IMPLEMENTS I
VAR n : INT := 5; END_VAR
METHOD PUBLIC G : INT
G := n;
END_METHOD
END_FUNCTION_BLOCK
FUNCTION F : I 
VAR_INPUT x : FX; END_VAR
F := x;
END_FUNCTION
PROGRAM Main
VAR x1 : FX; r1 : INT; q : I; END_VAR
q := F(x1); r1 := q.G();
END_PROGRAM
```

</details>

<details><summary><code>itf_from_method_local</code></summary>

```iecst
INTERFACE I
METHOD G : INT
END_METHOD
END_INTERFACE
FUNCTION_BLOCK FX IMPLEMENTS I
VAR n : INT := 5; END_VAR
METHOD PUBLIC G : INT
G := n;
END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK FA
VAR q : I; END_VAR
METHOD PUBLIC S
VAR x : FX; END_VAR
q := x;
END_METHOD
METHOD PUBLIC U : INT
U := q.G();
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main
VAR a : FA; r1 : INT; END_VAR
a.S(); r1 := a.U();
END_PROGRAM
```

</details>

<details><summary><code>ref_ret_local</code></summary>

```iecst
FUNCTION G : REFERENCE TO INT
VAR x : INT := 5; END_VAR
G REF= x;
END_FUNCTION
PROGRAM Main
VAR r1 : INT; END_VAR
r1 := G();
END_PROGRAM
```

</details>

<details><summary><code>prop_ovr_priv</code></summary>

```iecst
FUNCTION_BLOCK FA
PROPERTY PRIVATE X : INT
GET
X := 1;
END_GET
END_PROPERTY
METHOD PUBLIC G1 : INT
G1 := X;
END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK FB EXTENDS FA
PROPERTY PRIVATE X : INT
GET
X := 2;
END_GET
END_PROPERTY
METHOD PUBLIC G2 : INT
G2 := X;
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main
VAR y : FB; r1, r2 : INT; END_VAR
r1 := y.G1(); r2 := y.G2();
END_PROGRAM
```

</details>

<details><summary><code>lib_priv_hidden</code></summary>

```iecst
(* library *)
FUNCTION_BLOCK FA
METHOD PUBLIC M : INT
M := N() + 10;
END_METHOD
METHOD PRIVATE N : INT
N := 1;
END_METHOD
END_FUNCTION_BLOCK
(* program *)
FUNCTION_BLOCK FB EXTENDS FA
METHOD PUBLIC N : INT
N := 2;
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main
VAR y : FB; r1, r2 : INT; END_VAR
r1 := y.M(); r2 := y.N();
END_PROGRAM
```

</details>

<details><summary><code>priv_var_glob_write</code></summary>

```iecst
VAR_GLOBAL v : INT := 4; END_VAR
FUNCTION_BLOCK FA
VAR PRIVATE v : INT := 9; END_VAR
METHOD PUBLIC R : INT
R := v;
END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK FB EXTENDS FA
METHOD PUBLIC W
v := 5;
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main
VAR y : FB; r1 : INT; END_VAR
y.W(); r1 := v;
END_PROGRAM
```

</details>

<details><summary><code>l_priv_glob</code></summary>

```iecst
(* library *)
FUNCTION_BLOCK FA
VAR PRIVATE v : INT := 9; END_VAR
END_FUNCTION_BLOCK
(* program *)
VAR_GLOBAL v : INT := 4; END_VAR
FUNCTION_BLOCK FB EXTENDS FA
METHOD PUBLIC G : INT
G := v;
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main
VAR a : FB; r1 : INT; END_VAR
r1 := a.G();
END_PROGRAM
```

</details>

<details><summary><code>subr_set_lit</code></summary>

```iecst
TYPE SR : INT(0..5); END_TYPE
FUNCTION_BLOCK FA
VAR v : INT; END_VAR
PROPERTY X : SR
GET
X := 1;
END_GET
SET
v := X;
END_SET
END_PROPERTY
END_FUNCTION_BLOCK
PROGRAM Main
VAR a : FA; r1 : INT := 9; END_VAR
a.X := 9;
END_PROGRAM
```

</details>

<details><summary><code>subr_set_this</code></summary>

```iecst
TYPE SR : INT(0..5); END_TYPE
FUNCTION_BLOCK FA
VAR v : INT; END_VAR
PROPERTY X : SR
GET
X := 1;
END_GET
SET
v := X;
END_SET
END_PROPERTY
METHOD PUBLIC G 
VAR_INPUT q : INT; END_VAR
X := q;
END_METHOD
METHOD PUBLIC H : INT
H := v;
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main
VAR a : FA; r1 : INT; END_VAR
a.G(9); r1 := a.H();
END_PROGRAM
```

</details>

<details><summary><code>subr_set_itf</code></summary>

```iecst
TYPE SR : INT(0..5); END_TYPE
INTERFACE I
PROPERTY X : SR
GET
END_GET
SET
END_SET
END_PROPERTY
END_INTERFACE
FUNCTION_BLOCK FA IMPLEMENTS I
VAR v : INT; END_VAR
PROPERTY X : SR
GET
X := 1;
END_GET
SET
v := X;
END_SET
END_PROPERTY
METHOD PUBLIC H : INT
H := v;
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main
VAR a : FA; p : I; r1 : INT := 9; END_VAR
p := a; p.X := r1; r1 := a.H();
END_PROGRAM
```

</details>

<details><summary><code>meth_toomany</code></summary>

```iecst
FUNCTION_BLOCK FB
METHOD PUBLIC G : INT 
VAR_INPUT a : INT; END_VAR
;
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main
VAR y : FB; r1 : INT; END_VAR
r1 := y.G(1, 2);
END_PROGRAM
```

</details>

<details><summary><code>many_this</code></summary>

```iecst
FUNCTION_BLOCK FB
METHOD PUBLIC G : INT 
VAR_INPUT a : INT; END_VAR
G := a;
END_METHOD
METHOD PUBLIC T : INT
T := THIS.G(1, 2);
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main
VAR y : FB; r1 : INT; END_VAR
r1 := y.T();
END_PROGRAM
```

</details>

<details><summary><code>many_bare</code></summary>

```iecst
FUNCTION_BLOCK FB
METHOD PUBLIC G : INT 
VAR_INPUT a : INT; END_VAR
G := a;
END_METHOD
METHOD PUBLIC T : INT
T := G(1, 2);
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main
VAR y : FB; r1 : INT; END_VAR
r1 := y.T();
END_PROGRAM
```

</details>

<details><summary><code>many_super</code></summary>

```iecst
FUNCTION_BLOCK FA
METHOD PUBLIC G : INT 
VAR_INPUT a : INT; END_VAR
G := a;
END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK FB EXTENDS FA
METHOD PUBLIC T : INT
T := SUPER.G(1, 2);
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main
VAR y : FB; r1 : INT; END_VAR
r1 := y.T();
END_PROGRAM
```

</details>

<details><summary><code>many_itf</code></summary>

```iecst
INTERFACE I
METHOD G : INT 
VAR_INPUT a : INT; END_VAR
END_METHOD
END_INTERFACE
FUNCTION_BLOCK FB IMPLEMENTS I
METHOD PUBLIC G : INT 
VAR_INPUT a : INT; END_VAR
G := a;
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main
VAR y : FB; q : I; r1 : INT; END_VAR
q := y; r1 := q.G(1, 2);
END_PROGRAM
```

</details>

<details><summary><code>many_stmt</code></summary>

```iecst
FUNCTION_BLOCK FB
METHOD PUBLIC G : INT 
VAR_INPUT a : INT; END_VAR
G := a;
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main
VAR y : FB; r1 : INT; END_VAR
y.G(1, 2);
END_PROGRAM
```

</details>

<details><summary><code>many_ref</code></summary>

```iecst
FUNCTION_BLOCK FB
METHOD PUBLIC G : INT 
VAR_INPUT a : INT; END_VAR
G := a;
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main
VAR z : FB; p : REFERENCE TO FB; r1 : INT; END_VAR
p REF= z; r1 := p.G(1, 2);
END_PROGRAM
```

</details>

<details><summary><code>many_expr</code></summary>

```iecst
FUNCTION_BLOCK FB
METHOD PUBLIC G : INT 
VAR_INPUT a : INT; END_VAR
G := a;
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main
VAR z : FB; r1 : INT; END_VAR
IF z.G(1, 2) > 0 THEN r1 := 1; END_IF
END_PROGRAM
```

</details>

<details><summary><code>many_lib</code></summary>

```iecst
(* library *)
FUNCTION_BLOCK FB
METHOD PUBLIC G : INT 
VAR_INPUT a : INT; END_VAR
G := a;
END_METHOD
END_FUNCTION_BLOCK
(* program *)
PROGRAM Main
VAR z : FB; r1 : INT; END_VAR
r1 := z.G(1, 2);
END_PROGRAM
```

</details>

<details><summary><code>prgmeth_many</code></summary>

```iecst
PROGRAM Main
VAR r1 : INT; n : INT := 3; END_VAR
METHOD PUBLIC G : INT 
VAR_INPUT a : INT; END_VAR
G := n + a;
END_METHOD
r1 := G(1, 2);
END_PROGRAM
```

</details>

<details><summary><code>meth_as_target</code></summary>

```iecst
FUNCTION_BLOCK FA
METHOD PUBLIC M : INT
M := 3;
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main
VAR y : FA; r1 : INT; END_VAR
y.M := 3;
END_PROGRAM
```

</details>

<details><summary><code>meth_as_value_this</code></summary>

```iecst
FUNCTION_BLOCK FA
METHOD PUBLIC M : INT
M := 3;
END_METHOD
METHOD PUBLIC N : INT
N := THIS.M;
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main
VAR y : FA; r1 : INT; END_VAR
r1 := y.N();
END_PROGRAM
```

</details>

<details><summary><code>super_value</code></summary>

```iecst
FUNCTION_BLOCK FA
METHOD PUBLIC M : INT
M := 3;
END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK FB EXTENDS FA
METHOD PUBLIC N : INT
N := SUPER.M;
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main
VAR y : FB; r1 : INT; END_VAR
r1 := y.N();
END_PROGRAM
```

</details>

<details><summary><code>itf_meth_value</code></summary>

```iecst
INTERFACE I
METHOD M : INT
END_METHOD
END_INTERFACE
PROGRAM Main
VAR q : I; r1 : INT; END_VAR
r1 := q.M;
END_PROGRAM
```

</details>

<details><summary><code>itf_meth_cap</code></summary>

```iecst
INTERFACE I
METHOD M : INT
END_METHOD
END_INTERFACE
FUNCTION_BLOCK FC
VAR_OUTPUT o : INT; END_VAR
END_FUNCTION_BLOCK
PROGRAM Main
VAR q : I; c : FC; END_VAR
c(o => q.M);
END_PROGRAM
```

</details>

<details><summary><code>meth_adr_novcall</code></summary>

```iecst
FUNCTION_BLOCK FA
METHOD PUBLIC F : INT
F := 1;
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main
VAR a : FA; r1 : POINTER TO INT; END_VAR
r1 := ADR(a.F);
END_PROGRAM
```

</details>

<details><summary><code>l_method_value</code></summary>

```iecst
(* library *)
FUNCTION_BLOCK FA
METHOD PUBLIC M : INT
M := 1;
END_METHOD
END_FUNCTION_BLOCK
(* program *)
PROGRAM Main
VAR a : FA; r1 : INT; END_VAR
r1 := a.M;
END_PROGRAM
```

</details>

<details><summary><code>io_sibling</code></summary>

```iecst
FUNCTION_BLOCK FA
END_FUNCTION_BLOCK
FUNCTION_BLOCK FB EXTENDS FA
END_FUNCTION_BLOCK
FUNCTION_BLOCK FD EXTENDS FA
END_FUNCTION_BLOCK
FUNCTION F : INT
VAR_IN_OUT p : FB; END_VAR
F := 1;
END_FUNCTION
PROGRAM Main
VAR y : FD; r1 : INT; END_VAR
r1 := F(y);
END_PROGRAM
```

</details>

<details><summary><code>down_inout</code></summary>

```iecst
FUNCTION_BLOCK FA
END_FUNCTION_BLOCK
FUNCTION_BLOCK FB EXTENDS FA
END_FUNCTION_BLOCK
FUNCTION F : INT
VAR_IN_OUT p : FB; END_VAR
F := 1;
END_FUNCTION
PROGRAM Main
VAR y : FA; r1 : INT; END_VAR
r1 := F(y);
END_PROGRAM
```

</details>

<details><summary><code>io_down_method</code></summary>

```iecst
FUNCTION_BLOCK FA
END_FUNCTION_BLOCK
FUNCTION_BLOCK FB EXTENDS FA
END_FUNCTION_BLOCK
FUNCTION_BLOCK FC
METHOD PUBLIC M : INT
VAR_IN_OUT p : FB; END_VAR
M := 1;
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main
VAR y : FA; c : FC; r1 : INT; END_VAR
r1 := c.M(y);
END_PROGRAM
```

</details>

<details><summary><code>io_down_fb</code></summary>

```iecst
FUNCTION_BLOCK FA
END_FUNCTION_BLOCK
FUNCTION_BLOCK FB EXTENDS FA
END_FUNCTION_BLOCK
FUNCTION_BLOCK FC
VAR_IN_OUT p : FB; END_VAR
END_FUNCTION_BLOCK
PROGRAM Main
VAR y : FA; c : FC; r1 : INT; END_VAR
c(p := y);
END_PROGRAM
```

</details>

<details><summary><code>l_io_unrel</code></summary>

```iecst
(* library *)
FUNCTION_BLOCK FA
END_FUNCTION_BLOCK
FUNCTION F : INT
VAR_IN_OUT p : FA; END_VAR
F := 1;
END_FUNCTION
(* program *)
FUNCTION_BLOCK FB
END_FUNCTION_BLOCK
PROGRAM Main
VAR a : FB; r1 : INT; END_VAR
r1 := F(a);
END_PROGRAM
```

</details>

<details><summary><code>super_body_nobase</code></summary>

```iecst
FUNCTION_BLOCK FA
VAR v : INT := 9; END_VAR
SUPER();
END_FUNCTION_BLOCK
PROGRAM Main
VAR x : FA; r1 : INT; END_VAR
x();
END_PROGRAM
```

</details>

<details><summary><code>super_val_nobase</code></summary>

```iecst
FUNCTION_BLOCK FA
VAR v : INT; END_VAR
METHOD PUBLIC M : INT
M := SUPER.v;
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main
VAR y : FA; r1 : INT; END_VAR
r1 := y.M();
END_PROGRAM
```

</details>

<details><summary><code>super_asg_nobase</code></summary>

```iecst
FUNCTION_BLOCK FA
VAR v : INT; END_VAR
METHOD PUBLIC M
SUPER.v := 1;
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main
VAR y : FA; r1 : INT; END_VAR
y.M();
END_PROGRAM
```

</details>

<details><summary><code>l_super_nobase</code></summary>

```iecst
(* library *)
FUNCTION_BLOCK FA
METHOD PUBLIC M : INT
M := SUPER.M();
END_METHOD
END_FUNCTION_BLOCK
(* program *)
PROGRAM Main
VAR a : FA; r1 : INT; END_VAR
r1 := a.M();
END_PROGRAM
```

</details>

<details><summary><code>dupprop</code></summary>

```iecst
FUNCTION_BLOCK FA
PROPERTY PUBLIC P : INT
GET
P := 1;
END_GET
END_PROPERTY
PROPERTY PUBLIC P : INT
GET
P := 1;
END_GET
END_PROPERTY
END_FUNCTION_BLOCK
PROGRAM Main
VAR y : FA; END_VAR
END_PROGRAM
```

</details>

<details><summary><code>itfdupmethod</code></summary>

```iecst
INTERFACE I
METHOD M : INT
END_METHOD
METHOD M : INT
END_METHOD
END_INTERFACE
FUNCTION_BLOCK FA IMPLEMENTS I
METHOD PUBLIC M : INT
M := 1;
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main
VAR y : FA; q : I; r1 : INT; END_VAR
q := y; r1 := q.M();
END_PROGRAM
```

</details>

<details><summary><code>lib_dupm</code></summary>

```iecst
(* library *)
FUNCTION_BLOCK FA
METHOD PUBLIC N : INT
N := 1;
END_METHOD
METHOD PUBLIC N : INT
N := 1;
END_METHOD
END_FUNCTION_BLOCK
(* program *)
PROGRAM Main
VAR y : FA; r1 : INT; END_VAR
r1 := y.N();
END_PROGRAM
```

</details>

<details><summary><code>l_itf_dup</code></summary>

```iecst
(* library *)
INTERFACE I
METHOD M : INT
END_METHOD
METHOD M : INT
END_METHOD
END_INTERFACE
(* program *)
PROGRAM Main
VAR a : I; r1 : INT; END_VAR
r1 := 1;
END_PROGRAM
```

</details>

<details><summary><code>ovr_io_type_kw</code></summary>

```iecst
FUNCTION_BLOCK FA
METHOD PUBLIC M
VAR_IN_OUT o : INT; END_VAR
o := 1;
END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK FB EXTENDS FA
METHOD PUBLIC OVERRIDE M
VAR_IN_OUT o : DINT; END_VAR
o := 2;
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main
VAR a : FB; r1 : INT; q : DINT; END_VAR
a.M(o := q);
END_PROGRAM
```

</details>

<details><summary><code>ovr_out_extra_kw</code></summary>

```iecst
FUNCTION_BLOCK FA
METHOD PUBLIC M
VAR_OUTPUT o : INT; END_VAR
o := 1;
END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK FB EXTENDS FA
METHOD PUBLIC OVERRIDE M
VAR_OUTPUT o : INT; p : INT; END_VAR
o := 2;
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main
VAR a : FB; r1 : INT; q : DINT; END_VAR
a.M(o => r1);
END_PROGRAM
```

</details>

<details><summary><code>ovr_order_blocks</code></summary>

```iecst
FUNCTION_BLOCK FA
METHOD PUBLIC M : INT
VAR_INPUT a : INT; END_VAR
VAR_IN_OUT b : INT; END_VAR
M := a;
END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK FB EXTENDS FA
METHOD PUBLIC OVERRIDE M : INT
VAR_IN_OUT b : INT; END_VAR
VAR_INPUT a : INT; END_VAR
M := a + 1;
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main
VAR a : FB; r1, q : INT; p : REF_TO FA; END_VAR
p := REF(a); r1 := p^.M(a := 1, b := q);
END_PROGRAM
```

</details>

<details><summary><code>ovr_out_vs_io_effect</code></summary>

```iecst
FUNCTION_BLOCK FA
METHOD PUBLIC M
VAR_OUTPUT o : INT; END_VAR
o := 1;
END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK FB EXTENDS FA
METHOD PUBLIC OVERRIDE M
VAR_IN_OUT o : INT; END_VAR
o := o + 2;
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main
VAR a : FB; r1 : INT := 40; r2 : INT := 40; p : POINTER TO FA; END_VAR
p := ADR(a); p^.M(o => r1); a.M(o := r2);
END_PROGRAM
```

</details>

<details><summary><code>l_ovr_out_type</code></summary>

```iecst
(* library *)
FUNCTION_BLOCK FA
METHOD PUBLIC M
VAR_OUTPUT o : INT; END_VAR
o := 1;
END_METHOD
END_FUNCTION_BLOCK
(* program *)
FUNCTION_BLOCK FB EXTENDS FA
METHOD PUBLIC OVERRIDE M
VAR_OUTPUT o : DINT; END_VAR
o := 2;
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main
VAR a : FB; q : DINT; r1 : INT; END_VAR
a.M(o => q);
END_PROGRAM
```

</details>

<details><summary><code>l_abstract_itf_defer</code></summary>

```iecst
(* library *)
INTERFACE I
METHOD M : INT
END_METHOD
END_INTERFACE
FUNCTION_BLOCK ABSTRACT FA IMPLEMENTS I
END_FUNCTION_BLOCK
(* program *)
FUNCTION_BLOCK FB EXTENDS FA
END_FUNCTION_BLOCK
PROGRAM Main
VAR a : FB; r1 : INT; END_VAR
r1 := 1;
END_PROGRAM
```

</details>

<details><summary><code>ext_prog</code></summary>

```iecst
PROGRAM I
END_PROGRAM
FUNCTION_BLOCK FA EXTENDS I
END_FUNCTION_BLOCK
PROGRAM Main
VAR y : FA; r1 : INT; END_VAR
r1 := 1;
END_PROGRAM
```

</details>

<details><summary><code>ext_elem</code></summary>

```iecst
FUNCTION_BLOCK FA EXTENDS INT
END_FUNCTION_BLOCK
PROGRAM Main
VAR y : FA; r1 : INT; END_VAR
r1 := 1;
END_PROGRAM
```

</details>

<details><summary><code>itf_ext_fb</code></summary>

```iecst
FUNCTION_BLOCK FA
METHOD PUBLIC M : INT
M := 3;
END_METHOD
END_FUNCTION_BLOCK
INTERFACE I EXTENDS FA
END_INTERFACE
PROGRAM Main
VAR q : I; r1 : INT; END_VAR
r1 := 1;
END_PROGRAM
```

</details>

<details><summary><code>ext_struct</code></summary>

```iecst
TYPE I : STRUCT a : INT; END_STRUCT END_TYPE
FUNCTION_BLOCK FA EXTENDS I
END_FUNCTION_BLOCK
PROGRAM Main
VAR y : FA; r1 : INT; END_VAR
r1 := 1;
END_PROGRAM
```

</details>

<details><summary><code>itf_ext_struct</code></summary>

```iecst
TYPE S : STRUCT a : INT; END_STRUCT END_TYPE
INTERFACE I EXTENDS S
END_INTERFACE
FUNCTION_BLOCK FA IMPLEMENTS I
END_FUNCTION_BLOCK
PROGRAM Main
VAR q : FA; r1 : INT; END_VAR
r1 := 1;
END_PROGRAM
```

</details>

<details><summary><code>impl_type</code></summary>

```iecst
TYPE I : STRUCT a : INT; END_STRUCT END_TYPE
FUNCTION_BLOCK FA IMPLEMENTS I
END_FUNCTION_BLOCK
PROGRAM Main
VAR y : FA; r1 : INT; END_VAR
r1 := 1;
END_PROGRAM
```

</details>

<details><summary><code>implfb</code></summary>

```iecst
FUNCTION_BLOCK I
METHOD PUBLIC M : INT
M := 1;
END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK FA IMPLEMENTS I
END_FUNCTION_BLOCK
PROGRAM Main
VAR y : FA; END_VAR
END_PROGRAM
```

</details>

<details><summary><code>l_ext_itf</code></summary>

```iecst
(* library *)
INTERFACE I
METHOD M : INT
END_METHOD
END_INTERFACE
(* program *)
FUNCTION_BLOCK FA EXTENDS I
END_FUNCTION_BLOCK
PROGRAM Main
VAR a : FA; r1 : INT; END_VAR
r1 := 1;
END_PROGRAM
```

</details>

<details><summary><code>alias_base_abstract</code></summary>

```iecst
FUNCTION_BLOCK ABSTRACT FA
METHOD PUBLIC ABSTRACT M : INT
END_METHOD
END_FUNCTION_BLOCK
TYPE TA : FA; END_TYPE
FUNCTION_BLOCK FB EXTENDS TA
END_FUNCTION_BLOCK
PROGRAM Main
VAR a : FB; r1 : INT; END_VAR
r1 := 1;
END_PROGRAM
```

</details>

<details><summary><code>alias_base_final</code></summary>

```iecst
FUNCTION_BLOCK FINAL FA
END_FUNCTION_BLOCK
TYPE TA : FA; END_TYPE
FUNCTION_BLOCK FB EXTENDS TA
END_FUNCTION_BLOCK
PROGRAM Main
VAR a : FB; r1 : INT; END_VAR
r1 := 1;
END_PROGRAM
```

</details>

<details><summary><code>alias_base_priv</code></summary>

```iecst
FUNCTION_BLOCK FA
METHOD PRIVATE M : INT
M := 2;
END_METHOD
VAR PRIVATE n : INT; END_VAR
END_FUNCTION_BLOCK
TYPE TA : FA; END_TYPE
FUNCTION_BLOCK FB EXTENDS TA
METHOD PUBLIC Z : INT
Z := M();
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main
VAR a : FB; r1 : INT; END_VAR
r1 := a.Z();
END_PROGRAM
```

</details>

<details><summary><code>alias_base_finalm</code></summary>

```iecst
FUNCTION_BLOCK FA
METHOD PUBLIC FINAL M : INT
M := 2;
END_METHOD
END_FUNCTION_BLOCK
TYPE TA : FA; END_TYPE
FUNCTION_BLOCK FB EXTENDS TA
METHOD PUBLIC M : INT
M := 3;
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main
VAR a : FB; r1 : INT; END_VAR
r1 := a.M();
END_PROGRAM
```

</details>

<details><summary><code>alias_base_ovr</code></summary>

```iecst
FUNCTION_BLOCK FA
VAR_OUTPUT n : INT := 2; END_VAR
METHOD PUBLIC M : INT
M := 2;
END_METHOD
END_FUNCTION_BLOCK
TYPE TA : FA; END_TYPE
FUNCTION_BLOCK FB EXTENDS TA
METHOD PUBLIC OVERRIDE M : INT
M := SUPER.M() + n;
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main
VAR a : FB; r1 : INT; END_VAR
r1 := a.M();
END_PROGRAM
```

</details>

<details><summary><code>itf_alias_impl</code></summary>

```iecst
INTERFACE I
METHOD V : INT
END_METHOD
END_INTERFACE
TYPE TI : I; END_TYPE
FUNCTION_BLOCK FA IMPLEMENTS TI
METHOD PUBLIC V : INT
V := 2;
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main
VAR a : FA; p : I; r1 : INT; END_VAR
p := a; r1 := p.V();
END_PROGRAM
```

</details>

<details><summary><code>alias_base_cycle</code></summary>

```iecst
TYPE TA : FA; END_TYPE
FUNCTION_BLOCK FA EXTENDS TA
END_FUNCTION_BLOCK
PROGRAM Main
VAR a : FA; r1 : INT; END_VAR
r1 := 1;
END_PROGRAM
```

</details>

<details><summary><code>prop_ref_op</code></summary>

```iecst
FUNCTION_BLOCK FA
VAR v : INT; END_VAR
PROPERTY X : INT
GET
X := v;
END_GET
SET
v := X;
END_SET
END_PROPERTY
END_FUNCTION_BLOCK
PROGRAM Main
VAR a : FA; r1 : INT; q : REF_TO INT; END_VAR
q := REF(a.X);
END_PROGRAM
```

</details>

<details><summary><code>prop_adr_struct_member</code></summary>

```iecst
TYPE ST : STRUCT a : INT; END_STRUCT END_TYPE
FUNCTION_BLOCK FA
VAR v : ST; END_VAR
PROPERTY X : ST
GET
X := v;
END_GET
SET
v := X;
END_SET
END_PROPERTY
END_FUNCTION_BLOCK
PROGRAM Main
VAR a : FA; r1 : POINTER TO INT; END_VAR
r1 := ADR(a.X.a);
END_PROGRAM
```

</details>

<details><summary><code>prop_adr_this</code></summary>

```iecst
FUNCTION_BLOCK FA
VAR v : INT; END_VAR
PROPERTY X : INT
GET
X := v;
END_GET
SET
v := X;
END_SET
END_PROPERTY
METHOD PUBLIC G : POINTER TO INT
G := ADR(THIS^.X);
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main
VAR a : FA; r1 : INT; END_VAR
r1 := a.G()^;
END_PROGRAM
```

</details>

<details><summary><code>prop_adr_bare</code></summary>

```iecst
FUNCTION_BLOCK FA
VAR v : INT; END_VAR
PROPERTY X : INT
GET
X := v;
END_GET
SET
v := X;
END_SET
END_PROPERTY
METHOD PUBLIC G : POINTER TO INT
G := ADR(X);
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main
VAR a : FA; r1 : INT; END_VAR
r1 := a.G()^;
END_PROGRAM
```

</details>

<details><summary><code>itf_plus2</code></summary>

```iecst
INTERFACE I
END_INTERFACE
PROGRAM Main
VAR y, z : I; r1 : INT; b : BOOL; END_VAR
b := y AND z; b := NOT y;
END_PROGRAM
```

</details>

<details><summary><code>itf_plus3</code></summary>

```iecst
INTERFACE I
END_INTERFACE
PROGRAM Main
VAR y, z : I; r1 : INT; b : BOOL; END_VAR
r1 := y + 1;
END_PROGRAM
```

</details>

<details><summary><code>fb_contains_derived</code></summary>

```iecst
FUNCTION_BLOCK FA
VAR x : FB; END_VAR
END_FUNCTION_BLOCK
FUNCTION_BLOCK FB EXTENDS FA
END_FUNCTION_BLOCK
PROGRAM Main
VAR a : FA; r1 : INT; END_VAR
r1 := 1;
END_PROGRAM
```

</details>

<details><summary><code>fb_mutual_contains</code></summary>

```iecst
FUNCTION_BLOCK FA
VAR x : FB; END_VAR
END_FUNCTION_BLOCK
FUNCTION_BLOCK FB
VAR y : FA; END_VAR
END_FUNCTION_BLOCK
PROGRAM Main
VAR a : FA; r1 : INT; END_VAR
r1 := 1;
END_PROGRAM
```

</details>

<details><summary><code>contains_self_arr</code></summary>

```iecst
FUNCTION_BLOCK FA
VAR x : ARRAY[0..1] OF FA; END_VAR
END_FUNCTION_BLOCK
PROGRAM Main
VAR a : FA; r1 : INT; END_VAR
r1 := 1;
END_PROGRAM
```

</details>

<details><summary><code>contains_self_struct</code></summary>

```iecst
TYPE S : STRUCT f : FA; END_STRUCT END_TYPE
FUNCTION_BLOCK FA
VAR x : S; END_VAR
END_FUNCTION_BLOCK
PROGRAM Main
VAR a : FA; r1 : INT; END_VAR
r1 := 1;
END_PROGRAM
```

</details>

<details><summary><code>func_result_call</code></summary>

```iecst
FUNCTION_BLOCK FX
VAR_OUTPUT o : INT; END_VAR
METHOD PUBLIC S 
VAR_INPUT v : INT; END_VAR
o := v;
END_METHOD
END_FUNCTION_BLOCK
FUNCTION F : FX
F.S(7);
END_FUNCTION
PROGRAM Main
VAR b : FX; r1 : INT; END_VAR
b := F(); r1 := b.o;
END_PROGRAM
```

</details>

<details><summary><code>result_member_call_itf</code></summary>

```iecst
INTERFACE I
METHOD V : INT
END_METHOD
END_INTERFACE
FUNCTION_BLOCK FX IMPLEMENTS I
METHOD PUBLIC V : INT
V := 6;
END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK FA
VAR x : FX; r : INT; END_VAR
METHOD PUBLIC G : I
G := x; r := G.V() + 1;
END_METHOD
METHOD PUBLIC R1 : INT
G(); R1 := r;
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main
VAR a : FA; r1 : INT; END_VAR
r1 := a.R1();
END_PROGRAM
```

</details>

<details><summary><code>init_protected_derived</code></summary>

```iecst
FUNCTION_BLOCK FA
VAR v : INT; END_VAR
METHOD PROTECTED FB_init : BOOL
VAR_INPUT bInitRetains : BOOL; bInCopyCode : BOOL; END_VAR
v := v + 1;
END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK FB EXTENDS FA
METHOD PROTECTED FB_init : BOOL
VAR_INPUT bInitRetains : BOOL; bInCopyCode : BOOL; END_VAR
v := v + 2;
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main
VAR x1 : FB; r1 : INT; END_VAR
r1 := x1.v;
END_PROGRAM
```

</details>

<details><summary><code>init_private_member</code></summary>

```iecst
FUNCTION_BLOCK FA
VAR v : INT; END_VAR
METHOD PRIVATE FB_init : BOOL
VAR_INPUT bInitRetains : BOOL; bInCopyCode : BOOL; n : INT; END_VAR
v := v + n;
END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK FH
VAR m1 : FA(n := 2); END_VAR
METHOD PUBLIC R : INT
R := m1.v;
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main
VAR x1 : FH; r1 : INT; END_VAR
r1 := x1.R();
END_PROGRAM
```

</details>

<details><summary><code>l_initpriv</code></summary>

```iecst
(* library *)
FUNCTION_BLOCK FA
VAR_OUTPUT v : INT; END_VAR
METHOD PROTECTED FB_init : BOOL
VAR_INPUT bInitRetains : BOOL; bInCopyCode : BOOL; END_VAR
v := 2;
END_METHOD
END_FUNCTION_BLOCK
(* program *)
PROGRAM Main
VAR a : FA; r1 : INT; END_VAR
r1 := a.v;
END_PROGRAM
```

</details>

<details><summary><code>itf_from_prop_val</code></summary>

```iecst
INTERFACE I
METHOD G : INT
END_METHOD
END_INTERFACE
FUNCTION_BLOCK FX IMPLEMENTS I
VAR n : INT := 5; END_VAR
METHOD PUBLIC G : INT
G := n;
END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK FA
VAR x1 : FX; END_VAR
PROPERTY X : FX
GET
X := x1;
END_GET
END_PROPERTY
END_FUNCTION_BLOCK
PROGRAM Main
VAR a : FA; r1 : INT; q : I; END_VAR
q := a.X; r1 := q.G();
END_PROGRAM
```

</details>

<details><summary><code>itf_from_func_val</code></summary>

```iecst
INTERFACE I
METHOD G : INT
END_METHOD
END_INTERFACE
FUNCTION_BLOCK FX IMPLEMENTS I
VAR n : INT := 5; END_VAR
METHOD PUBLIC G : INT
G := n;
END_METHOD
END_FUNCTION_BLOCK
FUNCTION F : FX
;
END_FUNCTION
PROGRAM Main
VAR r1 : INT; q : I; END_VAR
q := F(); r1 := q.G();
END_PROGRAM
```

</details>

<details><summary><code>itfcast</code></summary>

```iecst
INTERFACE I
METHOD M : INT
END_METHOD
END_INTERFACE
INTERFACE J EXTENDS I
METHOD K : INT
END_METHOD
END_INTERFACE
FUNCTION_BLOCK A IMPLEMENTS J
METHOD PUBLIC M : INT
M := 1;
END_METHOD
METHOD PUBLIC K : INT
K := 4;
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main
VAR x : A; i1 : I; j1 : J; b1, b2 : BOOL; r : INT; END_VAR
i1 := x;
b1 := j1 = NULL;
j1 ?= i1;
b2 := j1 <> NULL;
r := j1.K();
END_PROGRAM
```

</details>

<details><summary><code>itfnull</code></summary>

```iecst
INTERFACE I
METHOD M : INT
END_METHOD
END_INTERFACE
FUNCTION_BLOCK A IMPLEMENTS I
METHOD PUBLIC M : INT
M := 1;
END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK Z
END_FUNCTION_BLOCK
PROGRAM Main
VAR x : A; i1 : I; r : REF_TO Z; b1 : BOOL; q : A; END_VAR
i1 := x;
r ?= i1;
b1 := r = NULL;
END_PROGRAM
```

</details>

<details><summary><code>this_body_call</code></summary>

```iecst
FUNCTION_BLOCK FA
VAR_OUTPUT o : INT; END_VAR
METHOD PUBLIC G : INT
THIS^(); G := o;
END_METHOD
o := o + 5;
END_FUNCTION_BLOCK
PROGRAM Main
VAR x : FA; r1 : INT; END_VAR
r1 := x.G();
END_PROGRAM
```

</details>

<details><summary><code>itfpriv</code></summary>

```iecst
INTERFACE I
METHOD M : INT
END_METHOD
END_INTERFACE
FUNCTION_BLOCK FA IMPLEMENTS I
METHOD PRIVATE M : INT
M := 1;
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main
VAR y : FA; END_VAR
END_PROGRAM
```

</details>

<details><summary><code>lib_itf_priv</code></summary>

```iecst
(* library *)
INTERFACE I
METHOD M : INT
END_METHOD
END_INTERFACE
(* program *)
FUNCTION_BLOCK FB IMPLEMENTS I
METHOD PRIVATE M : INT
M := 1;
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main
VAR y : FB; r1 : INT; END_VAR
r1 := 1;
END_PROGRAM
```

</details>

<details><summary><code>lib_priv_satisfies</code></summary>

```iecst
INTERFACE I
METHOD M : INT
END_METHOD
END_INTERFACE
FUNCTION_BLOCK ABSTRACT FA
METHOD PUBLIC ABSTRACT M : INT
END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK FB EXTENDS FA IMPLEMENTS I
METHOD PRIVATE OVERRIDE M : INT
M := 4;
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main
VAR y : FB; q : FB; r1 : INT; END_VAR
r1 := 1;
END_PROGRAM
```

</details>

<details><summary><code>meth_over_prop2</code></summary>

```iecst
FUNCTION_BLOCK FA
PROPERTY X : INT
GET
X := 2;
END_GET
END_PROPERTY
END_FUNCTION_BLOCK
FUNCTION_BLOCK FB EXTENDS FA
METHOD PUBLIC X
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main
VAR y : FB; r1 : INT; END_VAR
y.X();
END_PROGRAM
```

</details>

<details><summary><code>prop_over_meth</code></summary>

```iecst
FUNCTION_BLOCK FA
METHOD PUBLIC X : INT
X := 3;
END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK FB EXTENDS FA
PROPERTY X : INT
GET
X := 2;
END_GET
END_PROPERTY
END_FUNCTION_BLOCK
PROGRAM Main
VAR y : FB; r1 : INT; END_VAR
r1 := y.X;
END_PROGRAM
```

</details>

<details><summary><code>fbpos_iec_many</code></summary>

```iecst
FUNCTION_BLOCK FB
VAR_INPUT a : INT; END_VAR
VAR_OUTPUT o : INT; END_VAR
o := a;
END_FUNCTION_BLOCK
PROGRAM Main
VAR z : FB; r1 : INT; END_VAR
z(1, 2, 3, 4); r1 := z.o;
END_PROGRAM
```

</details>

<details><summary><code>abstractprivate</code></summary>

```iecst
FUNCTION_BLOCK ABSTRACT FA
METHOD PRIVATE ABSTRACT M : INT
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main
VAR r1 : INT; END_VAR
END_PROGRAM
```

</details>

<details><summary><code>prop_and_method_same</code></summary>

```iecst
FUNCTION_BLOCK FA
VAR v : INT := 7; END_VAR
PROPERTY PUBLIC P : INT
GET
P := v;
END_GET
END_PROPERTY
METHOD PUBLIC P : INT
P := 1;
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main
VAR y : FA; END_VAR
END_PROGRAM
```

</details>

## `--test` files

Tried on one source file. These pass the test file's check and fail in g++, like their POU forms: too many arguments of
a METHOD (8), a METHOD without parentheses (9), an unrelated block for a VAR_IN_OUT (10), ADR of a PROPERTY (17), `>` on
interfaces (18). Right as tested: interface and base-pointer dispatch, a PROPERTY store, a NULL pointer fault.

## Covered without a finding

- Dispatch to the override through THIS, a base METHOD, ACTION, interface, REF_TO, POINTER TO, REFERENCE TO, VAR_IN_OUT,
  arrays of them, library bases; SUPER over one, two and 30 levels, skipped levels, SUPER() from body and METHOD.
- ABSTRACT: instance as variable, input, STRUCT field, result, `__NEW`; missing members; a METHOD made ABSTRACT again.
  FINAL block, METHOD and PROPERTY, also of a library. Circular EXTENDS of blocks and interfaces.
- PRIVATE and PROTECTED calls from outside, from a derived block, on another instance of the same block or its base.
- Interfaces: diamond, two with the same METHOD, NULL and calls through NULL, comparison, SEL, MUX, MOVE, STRUCT fields,
  arrays, in/out, outputs, results, chained calls, `__QUERYINTERFACE`, default values, ANY, ARRAY[*], REFERENCE TO, EN.
- PROPERTY: partial overrides, GET or SET only, STRUCT, ARRAY, STRING, enumeration, pointer, reference and interface
  types, single evaluation of an index, S=, output capture, CASE, WHILE, FOR limits, conversions, RETURN in GET.
- METHOD: recursion, results read back, locals and VAR_TEMP fresh per call, VAR_INST, VAR_STAT, VAR_EXTERNAL, nested calls,
  evaluation order, aliased in/outs, names that are C++ keywords, runtime names, standard functions, `get_X` beside a PROPERTY.
- FB_init: chains with arguments, arrays, locals of a FUNCTION, `__NEW`, positional arguments, interface, reference and
  pointer arguments, registration of THIS^, PROPERTY and virtual calls in it, an ABSTRACT base.
- Copies of an instance with a REFERENCE TO or POINTER TO its own member; blocks extending TON and CTU.

Not covered: threaded builds, CONFIGURATION tasks, the debug table, ST namespaces.
