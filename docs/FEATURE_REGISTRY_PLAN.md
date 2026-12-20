# Feature Registry and Flavour Plan

Status: phase 1 implemented on branch `fix/feature-registry-phase-1` (2026-12-20), review/commit
pending. Vendor flavours (TwinCAT, CODESYS, future Siemens SCL) are add-ons, not built-in profiles
(user, 2026-12-20).

## Goal

Make language features and vendor flavours declarative. Adding a feature or a
new flavour should not require finding and editing separate lists in
`src/dialect.ts`, `src/frontend/lexer.ts`, `src/frontend/parser.ts`,
`src/semantic/analyzer.ts`, `src/semantic/type-checker.ts` and
`docs/DIALECTS.md`.

The single source of truth should be a typed feature registry. Profiles select
feature ids; syntax, documentation, diagnosis and profile validation are derived
from the same data.

## Today

- `src/dialect/features.ts` is the registry (`FEATURES`, with `KNOWN_FEATURES`
  derived); `src/dialect/profiles.ts` holds the built-in `IEC_PROFILE` and
  `DEFAULT_PROFILE` (`DEFAULT_FEATURES` derived); `src/dialect/resolve.ts`
  validates and resolves profiles; `src/dialect.ts` re-exports them. External
  JSON profiles are loaded by `src/node/dialect-io.ts`.
- `src/frontend/lexer.ts` defines all keyword tokens and ordering by hand.
- `src/frontend/parser.ts` maintains contextual-name lists and lookahead gates.
- `src/semantic/analyzer.ts` / `type-checker.ts` gate behaviour through
  `requireFeature("...")` and `features.has("...")`.
- `docs/DIALECTS.md` documents the feature table by hand; its ids, order and
  default-set markers are checked against the registry by
  `tests/semantic/feature-registry.test.ts`.
- TwinCAT/CODESYS-style features (`REFERENCE TO`, `REF=`, many S21 features) are
  enabled by `DEFAULT_FEATURES`; `--dialect iec-3` starts from an empty feature
  set.

## Target modules

```
src/dialect/
  features.ts     # feature descriptors (the registry)
  profiles.ts     # built-in profiles: iec-3 and default only
  resolve.ts      # profile validation and resolution (src/dialect.ts re-exports)
  gates.ts        # typed requireFeature helpers and message construction
  types.ts        # FeatureId, FeatureSet, DialectProfile, semantics shape
```

### 1. Feature descriptor

Each feature is one entry in `src/dialect/features.ts`:

```ts
export const FEATURES = {
  reference_to: {
    summary: "REFERENCE TO",
    constructs: ["REFERENCE TO"],
  },
  ref_assign: {
    summary: "the reference assignment REF=",
    constructs: ["REF="],
  },
  // ...
} as const satisfies Record<string, FeatureSpec>;

export type FeatureId = keyof typeof FEATURES;
```

The descriptor carries the metadata currently spread across files:

- `summary` for `docs/DIALECTS.md` and CLI help (implemented);
- `constructs` for `"<construct> needs the feature <id>"` messages (implemented);
- token/keyword metadata (token name, pattern/order, whether the name may be
  used as a contextual identifier) (phase 3);
- optional `requires` / `conflicts` / `profile` notes (plan);
- optional semantic keys when a flavour changes semantics rather than only
  enabling syntax (phase 5).

Derived values replace hand-maintained lists:

- `KNOWN_FEATURES` from `Object.keys(FEATURES)`;
- `DEFAULT_FEATURES` from the `default` profile;
- docs feature table generated or validated against the registry;
- profile validation from the same table.

### 2. Profiles: built-ins and add-ons

`src/dialect/profiles.ts` defines only the built-in profiles as data:

```ts
export const IEC_PROFILE: DialectProfile = {
  id: "iec-3",
  name: "IEC 61131-3 Ed. 3 (2013)",
  features: [],
  semantics: {},
};

export const DEFAULT_PROFILE: DialectProfile = {
  id: "default",
  name: "Default",
  features: [
    "pointer_to",
    "reference_to",
    "ref_assign",
    "fb_property",
    "st_actions",
    "bare_self_caret",
    "enum_dot_qualify",
    "struct_compare",
    "dynamic_memory",
    "var_inst",
  ],
  semantics: {},
};

export const DEFAULT_FEATURES = new Set<FeatureId>(DEFAULT_PROFILE.features);
```

- Only `iec-3` is selectable by name; `default` is the feature set in effect
  when no dialect is selected (`DEFAULT_FEATURES` derives from it).
- Vendor flavours — TwinCAT, CODESYS, and a future Siemens SCL profile — are
  **add-ons**: profile data loaded through `--dialect-file`, `--dialect-path`
  or the library API, never compiled into the compiler (user, 2026-12-20).
- `--dialect-file` / `--dialect-path` / profile objects keep their current
  validation, inheritance and `--feature` override behaviour.
- Phase 2 open items: whether the `default` id is reserved (or `DEFAULT_PROFILE`
  stays data-only) and whether `FEATURES`, `DEFAULT_PROFILE` and `FeatureDef`
  are also exported from `src/index.ts`.

### 3. Typed gates and messages

Replace raw feature strings in semantic code with typed ids and one gate helper:

```ts
this.requireFeature("reference_to", span);
```

The construct name comes from `FEATURES.reference_to.constructs`, so the error
text stays consistent. Where code branches on a feature, use
`features.has(FEATURES.reference_to.id)` or a typed `FeatureSet` accessor.

Add a lint/test guard that rejects new raw feature-id string literals outside
the registry (tests and fixtures excluded).

### 4. Keywords and parser metadata

The feature registry (or a sibling keyword table keyed by feature id) describes
keyword tokens and ordering. `src/frontend/lexer.ts` builds tokens from that
table, preserving Chevrotain's longest-match ordering. The parser derives
contextual-name token sets from token metadata instead of maintaining
`NAME_TOKENS`, `CONTEXTUAL_KEYWORDS`, `identifierOrKeyword` alternatives and
lookahead helpers independently.

Grammar stays a superset where necessary; dialect checks remain semantic gates
unless a token itself cannot be produced.

### 4a. Importers must stay open to new entries

The registry only removes central lists if code importing it does not hard-code
the current feature/keyword set. Every consumer must be data-driven:

- **Parser/lexer:** consume token metadata from the registry. Do not require
  editing `NAME_TOKENS`, `CONTEXTUAL_KEYWORDS`, `identifierOrKeyword`,
  `isIdentifierToken`, or statement/expression lookahead lists whenever a new
  contextual keyword is added. Lookahead helpers must derive their token sets
  from token metadata (for example `token.canBeName`, `token.statementStarter`)
  and support arbitrary registered tokens.
- **Semantic gates:** query `features.has(FEATURES.<id>.id)` or the typed gate
  helper; do not add feature-id literals to importers. Gate messages use the
  descriptor's `constructs` text rather than per-feature message strings.
- **Feature-specific handlers:** where a feature needs real logic, register a
  handler/checker keyed by feature id in one feature table or module and let the
  generic pass iterate/drive it. Adding a new simple feature must not require
  editing central `switch` statements or exhaustive maps in lexer, parser,
  analyzer, codegen or CLI.
- **Codegen/CLI/docs:** consume descriptor metadata/options rather than a
  separate list. CLI help, JSON reports, validation and docs tables are built
  from the registry.
- **Extensibility test:** add a test that registers a dummy contextual keyword
  and feature at runtime (or in a test fixture profile) and proves parse,
  name resolution, gating, profile selection and docs/validation work without
  editing any consumer module.

A new keyword should require only its registry entry (and a grammar rule if it
introduces genuinely new syntax). A new feature that reuses an existing syntax
shape should require only a registry entry and its gate handler; changes to
unrelated importers are an architecture bug, not a feature step.

### 5. Flavour semantics

Syntactic features are booleans. Flavours that change behaviour should use
typed `semantics` keys declared in `types.ts`/`features.ts` rather than adding
more ad-hoc `features.has(...)` checks. Examples: default string length,
reference representation rules, strict conversion policy.

## Feature categories to cover

The registry should be able to express all of these without adding a new
ad-hoc mechanism:

1. **Lexical/syntax:** quoted or qualified identifiers, DB/namespace
   qualification, organization blocks (OB/FB/FC/DB), regions, vendor typed
   literals, absolute addresses, contextual keyword names.
2. **Declarations/types:** storage qualifiers (`VAR_STAT`, `VAR_INST`,
   `RETAIN`, `PERSISTENT`, access specifiers), vendor elementary/system types
   (`S5TIME`, `DT`, `HW_IO`, `VARIANT`, `ANY`), generic array/string shapes,
   enum base syntax, subranges and defaults.
3. **Statements/control:** labels/GOTO or labels as markers, permissive `FOR`
   bounds, `CONTINUE`/`EXIT` placement, conditional return, `REGION`, vendor
   loop forms.
4. **Calls/arguments:** named args, omitted values, trailing commas, empty init
   parentheses, empty arrays, void calls in expressions, ACTION named args,
   call-result access, short-circuit operators.
5. **Expressions/coercions:** enum/integer mixing, CHAR/integer comparisons,
   pointer/reference arithmetic, implicit narrowing, string/char conversion
   rules, date/time arithmetic and overflow/rounding rules.
6. **OOP/library/project model:** methods/properties/interfaces, inheritance
   modifiers, overloads, `FB_init`/`FB_exit`, library namespaces, multi-file
   project units, task/resource configuration.
7. **Runtime/ABI semantics:** default STRING length, endianness, time base,
   retain/persistent layout, pointer/reference representation, fault behavior,
   runtime header selection.
8. **Diagnostics:** on/off/warning/error severity per feature and `--strict`
   overrides.

## Migration phases

1. **Registry skeleton (implemented 2026-12-20):** add `FEATURES` with all
   current feature ids and descriptors; derive `KNOWN_FEATURES`,
   `DEFAULT_FEATURES`, validation and the docs-table checks; move the existing
   resolver and built-in `iec-3`/default profile definitions into
   `src/dialect/{features,profiles,resolve,types}.ts` behind the
   `src/dialect.ts` re-export facade. No behaviour change apart from freezing
   `FEATURES`/`KNOWN_FEATURES`.
2. **Profiles and API follow-ups:** keep built-ins limited to `iec-3` and the
   default feature set; settle whether `default` is a reserved profile id or
   data-only; export `FEATURES`, `DEFAULT_PROFILE` and `FeatureDef` from
   `src/index.ts`; keep external/add-on profile loading and validation
   unchanged. Vendor flavours stay add-ons.
3. **Keyword metadata:** derive lexer tokens and parser contextual lists from
   the registry/keyword table; verify frontend and CLI dialect suites.
4. **Typed gates:** replace raw feature strings; add lint guard; keep error
   messages byte-compatible or update tests deliberately.
5. **Flavour gating for recent S21 syntax:** add explicit feature ids (for
   example `contextual_keyword_names`, `method_internal_visibility`,
   `omitted_named_args`, `trailing_call_commas`, `short_circuit_boolean_ops`,
   `statement_labels`, `permissive_for`, `postfix_enum_base`) and update the
   add-on vendor profiles (TwinCAT, CODESYS) so their projects enable them
   while plain `iec-3` does not.
6. **Generated tests/docs:** add a feature/profile matrix test and validate the
   docs table from the registry.

## Local reference documents

These are local working references, not committed source material:

- `~/lemvane-inbox/siemens/SCL (S7-300, S7-400) - TIA Portal Information System.pdf`
- `~/lemvane-inbox/siemens/SCL (S7-1200, S7-1500) - TIA Portal Information System.pdf`
- `~/lemvane-inbox/siemens/SCL (S7-1200, S7-1500, S7-1200 G2) - TIA Portal Information System.pdf`
- `/root/lemvane-archive/backup-20261106-1340/siemens-dl/scl.txt`
- `/root/lemvane-archive/backup-20261106-1340/siemens-dl/iec.txt`
- `/root/lemvane-inbox/AI-Native Industrial Automation Architecture Specification.md`
- Existing repo docs: `docs/DIALECTS.md`, `docs/IEC_COMPLIANCE.md`

## Acceptance criteria

- Adding a feature id appears in one registry entry (plus keyword entry if it
  introduces a token) and flows to validation, profile selection, CLI help,
  documentation and gate messages.
- Adding a vendor add-on flavour is one profile data entry referencing
  existing feature ids; no compiler build or built-in profile is needed.
- Built-in profiles stay limited to `iec-3` and the default feature set;
  TwinCAT, CODESYS and future Siemens profiles are add-ons.
- No feature-id string literals are required outside `src/dialect/`.
- Existing `--dialect iec-3`, default and external JSON profiles behave the
  same, with tests proving parity.
