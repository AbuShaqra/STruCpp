# C++ Runtime Library

The STruC++ runtime is a header-only library in `src/runtime/include/`. The headers stay C++14-clean; generated
code is built as C++17 and every compiled ST program includes these headers. The runtime provides IEC 61131-3
type wrappers, a force table for variable forcing, run-time fault checks, and standard function implementations.

## Type Definitions (`iec_types.hpp`)

All types live in the `strucpp` namespace:

```cpp
// Bit strings
using BOOL_t  = bool;
using BYTE_t  = uint8_t;
using WORD_t  = uint16_t;
using DWORD_t = uint32_t;
using LWORD_t = uint64_t;

// Signed integers
using SINT_t = int8_t;
using INT_t  = int16_t;
using DINT_t = int32_t;
using LINT_t = int64_t;

// Unsigned integers
using USINT_t = uint8_t;
using UINT_t  = uint16_t;
using UDINT_t = uint32_t;
using ULINT_t = uint64_t;

// Floating point
using REAL_t  = float;
using LREAL_t = double;

// Time/date: 32-bit unsigned, one distinct type each, wrapping modulo 2^32
using TIME_t  = IecTemporal32<IEC_KIND_TIME>;  // ms
using DATE_t  = IecTemporal32<IEC_KIND_DATE>;  // s since 1970, whole days
using TOD_t   = IecTemporal32<IEC_KIND_TOD>;   // TIME_OF_DAY, ms since midnight
using DT_t    = IecTemporal32<IEC_KIND_DT>;    // DATE_AND_TIME, s since 1970
using LTIME_t = int64_t;  // 64-bit time (nanosecond precision)
using LDATE_t = int64_t;
using LTOD_t  = int64_t;
using LDT_t   = int64_t;
```

## IECVar Wrapper (`iec_var.hpp`)

`IECVar<T>` wraps every program variable:

```cpp
template<typename T>
class STRUCPP_MAY_ALIAS IECVar {
    T value_;                    // the only member

public:
    operator T() const;          // read
    IECVar& operator=(T v);      // write

    // Raw pointer for I/O memory binding
    T* raw_ptr();

    // Cross-type converting constructor (enables implicit widening)
    template<typename U> IECVar(const IECVar<U>& other);
};
```

The implicit `operator T()` and `operator=(T)` make IECVar transparent in expressions -- ST code like `counter := counter + 1` generates natural C++.

Forcing is not part of the variable: it lives in the force table (below). Every
elementary leaf -- a struct field, an array element, a function-block member --
can be forced on its own, by address.

### Memory layout

A variable is laid out as on a PLC: `IECVar<T>`, `IEC_ENUM_Var<E>` and the
other elementary wrappers are exactly their value -- the size and alignment of
`T`, standard layout, trivially copyable (`static_assert`ed in `iec_var.hpp`).
So `ARRAY[0..3] OF BYTE` is 4 bytes, a `STRUCT` packs its fields with natural
alignment (`STRUCT a : BYTE; b : WORD; c : BOOL; END_STRUCT` is 6 bytes; on AVR
everything is 1-byte aligned), an enumeration without a declared base is an
`INT`, and `SIZEOF` returns those sizes. A `POINTER TO` of another shape reads
and writes the target's real bytes: a `DWORD` as `ARRAY[0..3] OF BYTE`, a
`REAL` as a `DWORD`, a `STRUCT` as bytes. A STRING is its characters and a NUL
(see String Types).

### Pointer punning and strict aliasing

Reading an object through a pointer of another type is undefined in C++, and
GCC and Clang's type-based alias analysis can reorder such accesses at `-O2`.
Two layers keep the IEC semantics:

- `STRUCPP_MAY_ALIAS` (`iec_types.hpp`) marks `IECVar`, `IEC_ENUM_Var` and every
  generated STRUCT, and a `POINTER TO` a scalar dereferences through an
  aliasing type. This travels with the headers, so it holds whatever flags a
  host build uses. It expands to `__attribute__((__may_alias__))` on GCC and
  Clang; it is empty elsewhere (MSVC does no type-based alias analysis).
- The builds this repo drives (`strucpp --build`, the CLI test runner) also
  pass `-fno-strict-aliasing`. Host builds are
  recommended to do the same; a compiler other than GCC, Clang or MSVC must.

### Located Variables

Located variables (`AT %IX0.0`) use `raw_ptr()` to bind to an I/O image table at runtime. The code generator produces a descriptor array (`__located_vars_[]`) with metadata for each located variable (area, size, byte/bit indices) and accessor methods (`getLocatedVars()`, `getLocatedVarCount()`).

## Force Table (`iec_force.hpp`)

`strucpp::force` keeps forced values in a fixed table beside the variables
instead of inside them. A forced value is written into its variable when the
force is set, and again at both cycle boundaries by a `force::Scope` held
around a program's cycle (also on an early `RETURN` or a fault). Between the two
boundaries a program that writes a forced variable sees its own write, as with
typical PLC forcing. What changes for a user, compared with forcing inside the
variable:

- A program that writes a forced variable reads its own write until the cycle
  ends; at the end, and at the start of the next cycle, the forced value is back.
- A forced function-block input that the call passes (`fb(i := x)`) takes the
  call's value inside the cycle; the forced value is restored at cycle end.
- Every external reader (the debugger's `handle_read` / `handle_ptr`, OPC-UA,
  retain save) sees the forced value throughout, and a soft write
  (`handle_write`, a REPL `set`) to a forced variable is dropped.
- At most `STRUCPP_FORCE_SLOTS` scalars and `STRUCPP_FORCE_STRING_SLOTS` strings
  can be forced at once; a force past the bound is refused
  (`STATUS_FORCE_TABLE_FULL`, 0x88, on the debugger protocol).

| Call | Purpose |
|------|---------|
| `set(ptr, bytes, size, flags, apply, lock)` | Force a variable; writes it now. `lock` (optional, used under `STRUCPP_THREADED`) is the `std::recursive_mutex` of the shared global the variable lives in. Returns `Ok`, `Full`, `TooLarge` or `BadArgument` |
| `set_bit(ptr, bit, value, flags, lock)` | Force bit `bit` (0..7, 0 the least significant) of the byte at `ptr`, a BIT member: only that bit is written, now and at every apply. The forced bits of one byte share one slot (`bytes[0]` values, `bytes[1]` mask) |
| `clear_bit(ptr, bit)`, `read_bit(ptr, bit, &value)` | Stop forcing one bit (the slot is freed with its last bit); query a forced bit |
| `clear(ptr)` / `clear_all()` | Stop forcing; the variable keeps its current value |
| `is_forced(ptr)`, `read(ptr, dest, cap)`, `value_ptr(ptr, &size)` | Query a force |
| `apply_all()`, `apply_owned(base, len)` | Write forced values in |
| `Scope(self, len)` | Applies on construction and destruction |

The table holds `STRUCPP_FORCE_SLOTS` scalar slots of 8 bytes (64; 16 on AVR)
and `STRUCPP_FORCE_STRING_SLOTS` slots of `STRUCPP_FORCE_STRING_BYTES` bytes for
larger values (8 of 256; 1 of 127 on AVR). All three are overridable with `-D`.
Under `STRUCPP_THREADED` a mutex guards the table, and a `Scope` applies only
the forces inside its own program instance plus those marked `FLAG_GLOBAL`.

Generated code opens every PROGRAM's `run()` with
`force::Scope __force_scope(this, sizeof(*this));`. The debug dispatch
(`handle_set`, `handle_read`, `handle_write`, `handle_ptr`) and the REPL force
through the table; `handle_set` marks a force on a configuration global
`FLAG_GLOBAL` from the generated `debug_array_kind[]` (`DEBUG_ARRAY_GLOBAL` /
`DEBUG_ARRAY_PROGRAM` per array). The pointer `handle_ptr` returns for a forced
leaf is its slot, valid until the force changes.

Under `STRUCPP_THREADED` a configuration global is also written under its own
lock (the `GlobalVar` mutex the program's accesses take): the generated table
provides `debug_leaf_lock(arr, elem)` for every leaf of a `DEBUG_ARRAY_GLOBAL`
array, `handle_set` hands it to the force slot, and `handle_read` /
`handle_write` hold it around the access. The force table writes such a slot
with both locks held, the global's taken first (a global's lock may be held
while the table lock is taken; the other way round it is only tried, by
`strucpp_force_capture`), and only while the slot
still holds that variable and lock, so a write never uses a value a slot that
was cleared, re-forced or reused no longer has. Only CONFIGURATION globals
have such a lock: a file-level (GVL) global and a program instance's variable
have none (`debug_leaf_lock` gives `nullptr`), so a debugger read, write or
force of one is not serialized with the tasks that use it. Without `STRUCPP_THREADED`
none of this is compiled. A hand-written debug table (as in the runtime's own
tests) must define `void* debug_leaf_lock(uint8_t arr, uint16_t elem) noexcept`
in `strucpp::debug` in a threaded build; returning `nullptr` is valid when no
leaf is a global.

The dispatch's `TypeOps::force` op takes a fourth argument in every build, the
leaf's lock (`void*`, null when there is none); `force_impl`, `force_string`
and `force_wstring` default it to null.

### BIT leaves (feature bit_type)

A BIT member of a STRUCT has no address of its own, so its debug-table entry
addresses the byte that holds it:

- `Entry.tag` is `TAG_BIT` (21) and `Entry.ptr` points at the byte;
- the bit number, 0 the least significant bit of that byte, is in the three high
  bits of `Entry.flags` (`leaf_bit(flags)`, `flags >> LEAF_BIT_SHIFT` with
  `LEAF_BIT_SHIFT` 5); the low bits keep their meaning (`LEAF_FLAG_READONLY`,
  `LEAF_FLAG_RETAIN`);
- on the wire the value is one byte, 0 or 1, as for BOOL (`handle_read` writes
  one byte; `handle_write` and `handle_set` take one byte, non-zero for TRUE).

`handle_read` reads the bit, or its forced value while it is forced;
`handle_write` sets or clears only that bit and is ignored while it is forced;
`handle_set` forces or unforces only that bit through `force::set_bit` /
`force::clear_bit`, so the other bits of the byte keep the program's values.
`handle_ptr` returns `nullptr` with length 0 for a BIT leaf. For a configuration
global the same `debug_leaf_lock` is held as for its other leaves. In the debug
map (`debugMap.leaves`) such a leaf has `"type": "BIT"`, `"size": 1` and
`"bit": n`, and `typeTags` lists `"BIT": 21`, only in a map that has a BIT leaf.
A host that does not know the tag treats the leaf as of an unknown type.

### STRING(n) and WSTRING(n) leaves

A STRING or WSTRING variable of another length than 254 (`STRING(10)`, an alias
of one, an element of an `ARRAY OF STRING(n)`, a list or CONFIGURATION global)
is a leaf like any other string: `Entry.tag` is `TAG_STRING` or `TAG_WSTRING`
and `Entry.ptr` addresses its characters, which sit at the variable's address
whatever its length is. Such an entry also carries `LEAF_FLAG_SIZED_STRING`
(bit 2 of `Entry.flags`), and the generated `debug_string_capacity(arr, elem)`
gives its length n. The wire format is the same as for 254: `handle_read` reads
up to the NUL; `handle_write` and `handle_set` store at most n characters (code
units for WSTRING), NUL-terminated and zeroed past the NUL, so a longer payload
is cut instead of writing past the variable. In the debug map the leaf carries
`"maxLength": n`. A length the table cannot resolve (an unknown constant) is
left out with a warning.

For a source-level debugger that has stopped the program, the header exports
`strucpp_force_capture(void* ptr, unsigned size)`
-- force the variable to the bytes it holds now -- and `strucpp_unforce(void*
ptr)`. They return 0 on success and never wait for a lock: 5 says that the table
lock is held or, for `strucpp_force_capture`, the lock of the global `ptr` lies
in.

A new force goes by what `ptr` points to:

- Under `STRUCPP_THREADED`, a CONFIGURATION global, or a member, an element or a
  STRING of one: the force is marked `FLAG_GLOBAL` and takes the global's mutex,
  now and at every apply. A `GlobalVar` enters its bytes and its lock in a list
  of the force table for this.
- Anything else: the address does not tell what holds the variable, so the force
  is marked `FLAG_OWNER_UNKNOWN` and has no lock. Every program instance applies
  it until the one that holds the variable takes it over; a file-level global or
  a VAR_STAT stays with all of them.

A variable that is forced already keeps the flags of its force, and its lock where it has one.

## Retain Image (`iec_retain.hpp`)

`strucpp::retain::pack` writes the values of all retained variables into one
byte array and `unpack` restores them; where the bytes are kept is the host's
business. `blob_size(size_of)` is the size of the image, 0 when nothing is
retained. The format is 3. All numbers are little-endian:

| Offset | Size | Field |
|--------|------|-------|
| 0 | 2 | Magic, 0x4F52 |
| 2 | 1 | Format, 3 |
| 3 | 1 | Flags, 0 (reserved) |
| 4 | 4 | Layout hash, `retain_layout_hash` of the program |
| 8 | 4 | Payload length in bytes |
| 12 | 4 | CRC-32 (IEEE 802.3) over bytes 0 to 11 and the payload |
| 16 | | Payload |

The payload holds the values in the order of the generated `retain_vars[]`,
without padding, names or type tags:

- a scalar has the bytes it has on the debug protocol: TIME, DATE, TOD and DT 4,
  their long forms 8, BOOL 1;
- a `STRING(n)` takes n bytes, a `WSTRING(n)` 2n (its code units), whatever the
  value's length is, zero past the value. The full length counts (254 without
  one), not the 126 characters the debug protocol carries;
- a forced variable is stored with its forced value; that it is forced is not
  stored.

`unpack` checks the image before it writes a variable. Any result but `Ok`
discards the stored values, and every variable keeps its initial value:

| Result | When |
|--------|------|
| `Empty` | No image |
| `Truncated` | Shorter than its header or its payload length says, or a payload of another size than the program needs |
| `BadMagic` | Not a retain image |
| `BadFormat` | Written in another format. Format 1 had 8-byte TIME, DATE, TOD and DT; format 2 had a 16-bit payload length, strings cut to 126 characters and a layout hash without the details below |
| `BadCrc` | A torn or damaged write |
| `StaleLayout` | The retained variables of the program are not those of the image |

The layout hash covers, for each retained variable in order, its path and its
type with the length of a string, the bounds of a subrange and the values of an
enumeration. Adding, removing, renaming, moving or retyping a retained variable,
or changing one of these details, discards the stored values; a change of a body,
an initial value or a variable that is not retained keeps them. A program that
retains nothing takes any image as `Ok` and reads none of it.

On an AVR `retain_vars[]` is in flash and is read with the `pgm_read_*` macros.

## Type Traits (`iec_traits.hpp`)

Template traits for compile-time type categorization:

```cpp
template<typename T> struct is_any_int;     // SINT, INT, DINT, LINT, USINT, ...
template<typename T> struct is_any_real;    // REAL, LREAL
template<typename T> struct is_any_num;     // is_any_int || is_any_real
template<typename T> struct is_any_bit;     // BOOL, BYTE, WORD, DWORD, LWORD
template<typename T> struct is_any_string;  // IECString, IECWString
```

Used by standard function templates for type-safe dispatch.

## TIME, DATE, TOD and DT

TIME, DATE, TOD and DT are 4 bytes, as on the PLC: `IecTemporal32<Kind>`, a
distinct value type per kind holding a `uint32_t` (TIME and TOD in ms, DATE and
DT in seconds since 1970-01-01, a DATE a whole number of days). Arithmetic
wraps modulo 2^32, a day before 1970 included (`DATE_OF_DAYS(-1)` is
2^32 - 86400 s on every route, and a DATE moves by whole days in its raw
seconds, `DATE_PLUS_DAYS`); a raw count converts in only explicitly (`TIME_t(1000u)`,
the form a `T#1s` literal takes). `iec_temporal_add` / `iec_temporal_sub` give
TOD, DT or DATE plus or minus a TIME and the TIME between two of them; the
`*_TO_*` helpers keep the vendor units (ms, s) for integers. For debugger hosts
a TIME, DATE, TOD or DT leaf is a `TAG_TIME`, `TAG_DATE`, `TAG_TOD` or `TAG_DT`
leaf (tags 22 to 25) of 4 bytes, and `libs/iec-types.json` lists them with the
`duration-ms-u32`, `date-s-u32`, `tod-ms-u32` and `datetime-s-u32` wire formats.
In the retain image they are 4 bytes too (see [Retain Image](#retain-image-iec_retainhpp)).

## LTIME, LDATE, LTOD and LDT

LTIME is signed 64-bit nanoseconds (`IEC_LTIME` is `IECVar<int64_t>`), a
`TAG_LTIME` leaf (tag 15) of 8 bytes with the `duration-ns-i64` wire format.
`LTIME()` is the scan clock as an LTIME. A TIME widens to an LTIME implicitly
(`IECVar<int64_t>` takes an `IecTemporal32` by its kind: TIME, TOD and DT as
ns, DATE as days).

LDATE (days since 1970-01-01), LTOD and LDT (nanoseconds) are `TAG_LDATE`,
`TAG_LTOD` and `TAG_LDT` leaves (tags 16 to 18) of 8 bytes. An LDATE leaf's
value on the debug wire is a day count since 1970-01-01, not the nanoseconds
IEC 61131-3 Ed. 3 (Table 10) specifies for LDATE. `TO_LDATE`, `TO_LTOD` and
`TO_LDT` are the casts; of a 32-bit value they widen it by its meaning.

## CHAR and WCHAR

`IEC_CHAR` and `IEC_WCHAR` are `IECVar<char>` and `IECVar<char16_t>`. A CHAR
holds a Windows-1252 byte, so code that orders or converts one to a number
goes through its unsigned code (generated code casts it to `uint8_t`). For
debugger hosts a CHAR leaf is a `TAG_BYTE` leaf of 1 byte and a WCHAR leaf a
`TAG_WORD` leaf of 2 bytes; `libs/iec-types.json` lists them with the `uint8`
and `uint16` wire formats. `IECStringVar::at(i)` and `IECWStringVar::at(i)`
give the i-th character, 1-based, and raise the out-of-bounds error
(`std::out_of_range`, or `iec_runtime_fault(IecFault::ArrayBounds)` without
exceptions) outside the current length. With the feature `string_byte_index`
generated code indexes `iec_string_units(s)` instead: an `IEC_BYTE&` or
`IEC_WORD&` of the text, from 0 to the declared length.

## String Types (`iec_string.hpp`, `iec_wstring.hpp`)

```cpp
template<size_t N = 254>
class IECString {
    char data_[N + 1];       // NUL-terminated; nothing else
    // ...
};

template<size_t N = 254>
class IECWString {
    char16_t data_[N + 1];   // NUL-terminated UTF-16 code units
    // ...
};
```

Fixed-capacity strings laid out as on a PLC: `STRING(N)` is `N + 1` bytes and
`WSTRING(N)` is `2 * (N + 1)`, so `SIZEOF(STRING(80))` is 81. There is no stored
length: the length is the position of the first NUL, at most `N` (`memchr` for
STRING). Characters and a 0 written through a `POINTER TO ARRAY OF BYTE` over a
string therefore change what `LEN` reports, and a string ends at an embedded
`$00`. A literal is the text before its `$00` everywhere (`'a' = 'a$00b'` is
TRUE, `LEN('a$00b')` is 1); the check warns when text follows it. A constructed string is zero past its terminator. Comparisons and
searches are bounded by the lengths, and every runtime operation that writes a
string re-terminates it. `N` defaults to 254 but can be parameterized via
`STRING(100)` declarations. String functions (LEFT, RIGHT, MID, CONCAT, FIND,
etc.) have explicit overloads for `IECString<N>` to work around C++ template
deduction limitations with implicit conversions.

`IECStringVar<N>` / `IECWStringVar<N>`, the type of a STRING / WSTRING variable,
hold exactly one `IECString<N>` / `IECWString<N>`.

A STRING holds Windows-1252 (CP1252) characters, one byte each, as common vendor
toolchains do: `STRING(N)` holds N characters, `LEN('ä')` is 1 and
`CODE('€', 1)` is 128. The compiler writes a STRING literal's characters as their
CP1252 bytes and refuses one CP1252 lacks. Bytes 0x80-0x9F are the CP1252
characters (0x80 is U+20AC); the five unassigned ones (0x81, 0x8D, 0x8F, 0x90,
0x9D) stand for the C1 control of that value. `iec_cp1252.hpp` holds the table:

- `STRING_TO_WSTRING` and `CHAR_TO_WCHAR` widen each byte to its CP1252 code
  point. `WSTRING_TO_STRING` and `WCHAR_TO_CHAR` write a character CP1252 lacks
  as `?` (a surrogate pair is one character), as Windows' `WideCharToMultiByte`
  does with its default character; IEC 61131-3 leaves the case open.
- The debug wire carries a STRING as UTF-8 (`len8-utf8`, unchanged): `handle_read`
  transcodes the stored bytes, the length byte counts UTF-8 bytes, and a value
  whose UTF-8 form passes the 126-byte window is cut before the first character
  that does not fit whole. `handle_write` and `handle_set` (force) decode a UTF-8
  payload to CP1252; a payload that is not UTF-8, holds a character CP1252
  lacks or holds a NUL (the STRING would end there), is refused with
  `STATUS_NOT_ENCODABLE` (0x89) and the leaf is left as
  it was.
- `handle_ptr` (the copy-free path OPC-UA uses) returns the stored CP1252 bytes
  and their count, not UTF-8: a host that needs Unicode transcodes them
  (`cp1252::to_utf8`).
- The 32-entry table for 0x80-0x9F is plain const data on every target: on AVR
  it costs 64 bytes of SRAM.
- The REPL shows a STRING as UTF-8 and decodes UTF-8 input; the test framework
  shows STRING values and assertion messages as UTF-8.

## Array Types (`iec_array.hpp`)

```cpp
template<typename T, int Lower, int Upper>
class Array1D;

template<typename T, int L1, int U1, int L2, int U2>
class Array2D;

template<typename T, int L1, int U1, int L2, int U2, int L3, int U3>
class Array3D;
```

IEC arrays use arbitrary-based indexing declared by the ST bounds (for example `ARRAY[1..10]`). The template
parameters encode bounds for compile-time size calculation. Generated code indexes through the checked helpers
(`iec_at`, which reports an `ArrayBounds` fault naming the site) rather than unchecked `operator[]`; defining
`STRUCPP_NO_BOUNDS_CHECK` removes those checks. Arrays of four or more dimensions lower to nested `IEC_ARRAY_1D`
levels, and arrays of arrays use the same element-type lowering.

## Run-time faults with a site

A fault the compiler can place names where it happened, in one format: `<what> in <POU>, line <n>, task <task>`,
for example `Division by zero in MAIN, line 12, task FAST`. Integer division by zero (`a / b` and `DIV(a, b)`
on every integer and bit string type, through `iec_div`) is such a fault, and so is a TIME, DATE, TOD or DT
divided by a number that is 0 (`t / n`, `DIV_TIME(t, n)`, through `iec_temporal_div`),
and `DIVTIME(a, b)` of two durations with b = 0 (through `iec_divtime`). `MOD` by zero is not: it gives 0
(Table 29, note e).

Every fault goes through `strucpp::iec_raise_fault`, which builds the message in a fixed buffer, with no
allocation. A message too long for it keeps the description and `line <n>` whole: it shortens the POU's name
first, then the task's, each marked with `…`, never inside a UTF-8 character. On a hosted target it throws `strucpp::IecSiteFault` (a `std::runtime_error`, whose `reason()`
is the `IecFault`); on a target without exceptions it calls `iec_runtime_fault(reason, message)` with the
same message. The POU and line come from the call site (`strucpp::iec_site{"MAIN", 12}`): the POU is the
PROGRAM, FUNCTION_BLOCK or FUNCTION, `FB.M` for a METHOD, PROPERTY or ACTION, and the POU whose variable
it is for an initial value (`VAR_GLOBAL`, or the CONFIGURATION's name, for a global). The task is the one the
runtime named on this thread with `strucpp_set_current_task(name)` before running it (thread-local under
`STRUCPP_THREADED`); it is left out when none is set.

An array access goes through `strucpp::iec_at(container, site, index...)`: an index outside the bounds is the
fault `Array index out of bounds: <indices> in <POU>, line <n>, task <task>`, each index as written (a ULINT
above 2^63 too, which no array has); a STRING index keeps its own text, `String index out of bounds`. A
dereference of a NULL POINTER TO or REF_TO (`p^`) goes through `strucpp::iec_deref(p, site)`: `Null pointer
dereference` or `Null reference dereference in <POU>, line <n>, task <task>`. A REFERENCE TO read, written or
reached through (a member or element of it reached through a variable, a global, another REFERENCE TO or a
pointer included) goes through `strucpp::iec_ref(r, name, site)`: `Unbound REFERENCE TO <name> in <POU>, line <n>,
task <task>`; binding another REFERENCE TO input to it passes the reference on, unchecked. On a target without
exceptions the same text reaches `iec_runtime_fault`; an index fault names the site there, not the index.
Defining `STRUCPP_NO_BOUNDS_CHECK` when building the C++ leaves all of these checks out (every array, ARRAY[*]
and UNION array member, every pointer and reference), for targets that cannot
afford them; an out-of-range index, a NULL dereference or an unbound reference is then undefined behaviour.
libstdc++ 15 also checks `std::array` indexes itself in builds without `-O`, and aborts; add
`-D_GLIBCXX_NO_ASSERTIONS` to leave that out too.

Where the fork dispatches the programs itself, it names the task:

- the REPL and the cyclic runner (`repl_run`, `cyclic_run`) set the task of each program before its
  cycle and clear it after; a program bound to a task in a CONFIGURATION carries that task's name, and a
  program run without a CONFIGURATION carries none;
- the `--test` runner names each test case as its task, as `TEST '<name>'`.

The REPL and the cyclic runner catch a fault: they print it (`Fault: Division by zero in FB, line 4, task SLOW`),
stop every program of the faulting task (`Stopped task SLOW`) and keep the other tasks running. The cyclic
runner ends when no task is left; both exit with status 1 after a fault. A fault in an initial value is
raised while the program object is constructed, before any runner starts: it is not caught there, and it ends
the process (`std::terminate` on a hosted target).

A runtime that runs the generated programs itself (an embedding scheduler, the threaded runtime of a host
such as OpenPLC) has no dispatcher in the fork. It must call `strucpp::strucpp_set_current_task(name)` on
the thread that runs a task, before that task's programs run in each cycle, and
`strucpp::strucpp_set_current_task(nullptr)` after them. The name is not copied: pass a string that
outlives the call, such as a literal.

A store into a subrange variable goes through `iec_subrange_store`, which raises the same fault
(`IecFault::Subrange`) with `Value <v> outside <lo>..<hi> stored in <variable>` when the value is outside the range,
each number as written (a ULINT above 2^63 too). Every store is checked: an assignment (to a local, a member, a
FUNCTION or METHOD result, a global, a CONFIGURATION global through VAR_EXTERNAL, an ARRAY element, a STRUCT
field), an output or in-out copied back (`f(o => x)`). An input of a FUNCTION_BLOCK, FUNCTION or METHOD is
checked on entry, so its fault names the callee and the line of its VAR_INPUT. An integer literal
inside the range is stored with no check. The check costs time: a tight loop of subrange stores ran about 2.4
times slower at -O2 than with no check. Defining `STRUCPP_NO_BOUNDS_CHECK` leaves the check out, as it does the
index check.

## Pointer and Reference Types

### POINTER TO (`iec_pointer.hpp`)

```cpp
template<typename T>
class IEC_Ptr {
    T* ptr_;
public:
    T& operator*();        // Dereference
    T* operator->();
    IEC_Ptr& operator=(T* p);
    explicit operator bool() const;  // Null check
};
```

Supports CODESYS-style `POINTER TO` declarations with dereference via `^` operator.

Pointer arithmetic counts bytes, as on a PLC: `p + n` and `p - n` move the address by `n` bytes
whatever the pointer's target type is (`p + 2` on a `POINTER TO INT` is the next INT, not the third).
So does every `+` / `-` of a chain that holds `ADR(x)`, parenthesised or not, stored into a POINTER TO,
an LWORD or any other target: it is computed on the address as an integer (`strucpp::iec_byte_addr`,
`strucpp::iec_byte_offset`) and converted back to the address's type, so `ADR(a) + 2 + 2` is 4 bytes
after `a`. `ADR(a) - ADR(b)` is the signed count of bytes between them.

A dereference needs the address aligned for its target type: the access through a pointer is a plain
C++ access, which is undefined behaviour when misaligned (x86 tolerates it; a strict-alignment target
faults). Storing an address moved by a constant into a POINTER TO a multi-byte elementary type is
therefore an error, on every store path (an assignment, also to a field, an FB member or an array
element, a FUNCTION or METHOD result, a PROPERTY, a FUNCTION, METHOD or FB argument, and a test file),
when the address it starts from is known to be aligned for that type (a POINTER TO,
or `ADR(x)` of, a type at least as wide) and the chain's net offset is not a multiple of its size
(`Moving a POINTER TO DINT by 1 byte(s) would make its dereference misaligned; move it by a multiple of
4 bytes`). The offset is the whole chain folded (literals of any base, constants, `+`, `-`, `*`,
parentheses), so `p + 1 + 3` is aligned. A byte address is never refused: `ADR(dw) + 1` into a POINTER
TO BYTE, or as a MEMCPY argument, reads the bytes of `dw`. An offset known only at run time is not
checked. An address is offset by `+` or `-` an integer, or subtracted from another address (ADR, or a
POINTER TO local, global or ARRAY OF POINTER TO element), which gives the signed count of bytes between
them; taking an address from a value
(`w - ADR(x)`) or adding two addresses is an error.

### REF_TO and REFERENCE TO (`iec_pointer.hpp`, `iec_ptr.hpp`)

```cpp
template<typename T> class IEC_REF_TO;        // Explicit dereference with ^
template<typename T> class IEC_REFERENCE_TO;  // Implicit dereference (CODESYS style)
```

`REF_TO` follows the IEC standard (requires explicit dereference). `REFERENCE TO` is the TwinCAT/CODESYS vendor
form (implicit dereference; the reference behaves like the referenced variable) and is controlled by the
`reference_to` feature. Binding a reference to a variable uses `REF=`, and an unbound `REFERENCE TO` read raises
the null-reference fault.

### ADR Function

`ADR(variable)` returns the memory address of a variable as a pointer-sized `__XWORD` value. The address operators
and their checked code generation live in `iec_pointer.hpp` and `iec_std_lib.hpp`.

## Memory Management (`iec_memory.hpp`)

Dynamic allocation for CODESYS compatibility:

```cpp
template<typename T> T* iec_new();                  // __NEW(Type)
template<typename T> T* iec_new_array(size_t n);    // __NEW(Type, size)
template<typename T> void iec_delete(T*& ptr);       // __DELETE(ptr)
template<typename T> void iec_delete_array(T*& ptr); // __DELETE(array_ptr)
```

Uses `malloc`/`free` with placement new. Sets pointer to `nullptr` after deletion.

## Composite Types

- **Structs** (`iec_struct.hpp`): Plain C++ structs with IECVar-wrapped fields. Each byte of BIT members
  (feature bit_type) is one member `bits_<n>_` of a struct `<STRUCT>_bits<n>` holding up to 8 `bool`
  bitfields, least significant bit first; its constructor zeroes the byte, so unused bits read 0. In a
  UNION's storage such a byte is reached through `union_bit<Bit, Loc>` proxies (`iec_union.hpp`) that
  write one bit only
- **Enums** (`iec_enum.hpp`): C++ `enum class` with configurable underlying type; without a declared base it is `INT_t` (`DINT_t` when a value is outside the INT range or not a foldable constant)
- **Subranges** (`iec_subrange.hpp`): Runtime range validation on assignment

## Time Types (`iec_time.hpp`, `iec_date.hpp`, `iec_dt.hpp`, `iec_tod.hpp`)

TIME, DATE, TOD and DT are 32-bit (see [TIME, DATE, TOD and DT](#time-date-tod-and-dt)); LTIME, LDATE, LTOD and LDT are 64-bit. Arithmetic operations (`+`, `-`, comparison) are defined. Time literal parsing handles the IEC format: `T#1h2m3s4ms` (LTIME also `us` and `ns`).

## Standard Functions (`iec_std_lib.hpp`)

Template implementations of all IEC 61131-3 standard functions:

| Category | Functions |
|----------|-----------|
| Numeric | ABS, SQRT, EXPT, LN, LOG, EXP |
| Trigonometric | SIN, COS, TAN, ASIN, ACOS, ATAN, ATAN2 |
| Selection | SEL, MIN, MAX, LIMIT, MUX |
| Comparison | GT, GE, EQ, LE, LT, NE |
| Bitwise | AND, OR, XOR, NOT, MOVE |
| Bit Shift | SHL, SHR, ROR, ROL |
| Conversion | *_TO_* functions (INT_TO_REAL, REAL_TO_INT, etc.) |
| String | LEN, LEFT, RIGHT, MID, CONCAT, FIND, REPLACE, INSERT, DELETE; TRIM (not of the standard) |
| System | ADR, SIZEOF |

Variadic functions (ADD, MUL, MIN, MAX) accept 2+ arguments via template parameter packs.

Integer `MOD` returns 0 for a divisor of 0 (Table 29, note e), and for a signed divisor of -1 without dividing (the minimum value MOD -1 would trap): the `MOD` function, the `%` operators of `IECVar` and subrange values, and `iec_mod(a, b)`, which the code generator emits for the `MOD` operator unless the divisor is a nonzero integer literal. `SHL` and `SHR` return 0 for a shift count at or above the bit width of IN (1 for BOOL; a count wider than `int` is not truncated), and a signed `SHR` returns the sign (0 or -1), so no shift reaches the undefined C++ case.

## REPL Runtime (`runtime/repl/`)

The interactive REPL binary uses [isocline](https://github.com/daanx/isocline) (MIT licensed) for line editing with syntax highlighting, tab completion, and command history. `iec_repl.hpp` provides the STruC++ REPL harness that wraps compiled programs with an interactive shell for variable inspection, function invocation, and time advancement for FB testing.

## Header Summary

| Header | Purpose |
|--------|---------|
| `iec_types.hpp` | Elementary type aliases (including LTIME/LDATE/LTOD/LDT) |
| `iec_var.hpp` | IECVar wrapper |
| `iec_force.hpp` | Force table: forced values held beside their variables, applied at cycle boundaries |
| `iec_traits.hpp` | Type category traits |
| `iec_string.hpp` | STRING type and functions |
| `iec_wstring.hpp` | WSTRING type and functions |
| `iec_char.hpp` | CHAR type |
| `iec_array.hpp` | Array templates (1D, 2D, 3D) |
| `iec_struct.hpp` | Struct support |
| `iec_enum.hpp` | Enum support |
| `iec_subrange.hpp` | Subrange type with validation |
| `iec_time.hpp` | TIME/LTIME types and arithmetic |
| `iec_date.hpp` | DATE/LDATE type |
| `iec_tod.hpp` | TIME_OF_DAY/LTOD type |
| `iec_dt.hpp` | DATE_AND_TIME/LDT type |
| `iec_located.hpp` | Located variable (AT %IX0.0) support |
| `iec_pointer.hpp` | POINTER TO type |
| `iec_ptr.hpp` | REF_TO, REFERENCE TO, and ADR support |
| `iec_retain.hpp` | Retain image: packs and restores the RETAIN variables |
| `iec_memory.hpp` | Dynamic allocation (__NEW/__DELETE) |
| `iec_std_lib.hpp` | Standard function implementations |
| `iec_test.hpp` | Test runtime for `--test` builds (assertion context, test runner, failure output); included only by the generated test main |

## Runtime Unit Tests (`runtime/tests/`)

The headers have their own GoogleTest suite, built by `src/runtime/CMakeLists.txt`
(`runtime_tests`, compiled with `-Wall -Wextra -Wpedantic -Werror`). Every
`tests/*.cpp` must be listed in `add_executable(runtime_tests ...)`;
`tests/integration/runtime-cpp-tests.test.ts` fails if one is not.

```bash
cmake -S src/runtime -B build/runtime && cmake --build build/runtime -j && ctest --test-dir build/runtime --output-on-failure
```

googletest is taken, in this order, from a local checkout passed as
`-DFETCHCONTENT_SOURCE_DIR_GOOGLETEST=<dir>` (works offline), from an installed
package when CMake finds one (any version, not necessarily v1.14.0), or fetched
from GitHub (v1.14.0).

`npm test` runs the same steps in a temporary build directory
(`tests/integration/runtime-cpp-tests.test.ts`). That runner, not CMake, reads
these environment variables:

| Variable | Effect |
|----------|--------|
| `STRUCPP_GTEST_SOURCE_DIR` | Forwarded as `-DFETCHCONTENT_SOURCE_DIR_GOOGLETEST` |
| `STRUCPP_REQUIRE_RUNTIME_TESTS=1` | A skip becomes a failure (set in CI) |
| `STRUCPP_RUNTIME_TEST_JOBS` | Build and ctest parallelism (default: half the cores, at most 4) |

Without `STRUCPP_REQUIRE_RUNTIME_TESTS=1` the test is skipped, with the reason
printed, when cmake or a C++ compiler is missing or the googletest clone fails
for a network reason. Any other configure, build or test failure fails.
