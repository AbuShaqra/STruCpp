# Feature Registry and Flavour Plan

Status: phase 1 merged in PR #539 (`60dc2a6e`); phases 2–6 merged in PR #540 (2026-12-20). Future profile-declared capabilities are planned separately in [DIALECT_CAPABILITY_PLAN.md](DIALECT_CAPABILITY_PLAN.md). Vendor flavours (TwinCAT, CODESYS, future Siemens SCL) are add-ons, not built-in profiles
(user, 2026-12-20).

## Goal

Make language features and vendor flavours declarative. Adding a feature or a
new flavour should not require finding and editing separate lists in
`src/dialect.ts`, `src/frontend/lexer.ts`, `src/frontend/parser.ts`,
`src/semantic/analyzer.ts`, `src/semantic/type-checker.ts` and
`docs/DIALECTS.md` and `docs/DIALECT_FEATURES.md` (the complete switchable feature registry for new dialect authors).

The single source of truth should be a typed feature registry. Profiles select
feature ids; syntax, documentation, diagnosis and profile validation are derived
from the same data.

## Today

- `src/dialect/features.ts` is the registry (`FEATURES`, with `KNOWN_FEATURES`
  derived; each entry has `summary`, optional markdown `docs`, and `constructs`);
  `src/dialect/profiles.ts` holds the built-in `IEC_PROFILE` and `DEFAULT_PROFILE`
  (`DEFAULT_FEATURES` derived); `src/dialect/resolve.ts` validates and resolves
  profiles (`default` and `iec` ids are reserved); `src/dialect/keywords.ts` holds
  `KEYWORD_SPECS`; `src/dialect/gates.ts` exports `hasFeature` and
  `featureRefusalMessage`; `src/dialect.ts` re-exports them. External JSON
  profiles are loaded by `src/node/dialect-io.ts`.
- `src/frontend/lexer.ts` builds keyword tokens, ordering and derived sets from
  `KEYWORD_SPECS`; `src/frontend/parser.ts` derives contextual-name/operator
  sets and `identifierOrKeyword` from the same metadata.
- `src/semantic/analyzer.ts` / `type-checker.ts` gate behaviour through typed
  `FEATURES.<id>` descriptors and `hasFeature`/`featureRefusalMessage`; simple
  node gates live in `SYNTAX_FEATURE_CHECKS` (`src/semantic/syntax-feature-checks.ts`).
- `docs/DIALECTS.md`'s feature table and `docs/DIALECT_FEATURES.md` are
  generated from the registry by `scripts/generate-dialect-docs.mjs`
  (`npm run docs:dialect` / `docs:dialect:check`);
  `tests/semantic/feature-registry.test.ts` checks ids, order, descriptions,
  constructs and default-set markers.
- TwinCAT/CODESYS-style features (`REFERENCE TO`, `REF=`, the S21 syntax ids)
  are enabled by `DEFAULT_FEATURES`; `--dialect iec-3` starts from an empty
  feature set. Vendor profiles remain external add-ons.

## Target modules

```
src/dialect/
  features.ts     # feature descriptors (the registry, docs text, constructs)
  profiles.ts     # built-in profiles: iec-3 and default only
  keywords.ts     # KEYWORD_SPECS: token patterns/order, contextual and nameFeature metadata
  resolve.ts      # profile validation and resolution (src/dialect.ts re-exports)
  gates.ts        # hasFeature and featureRefusalMessage helpers
  types.ts        # FeatureDef, FeatureId, DialectProfile, ResolvedDialect, semantics shape
scripts/
  generate-dialect-docs.mjs  # generates/checks the docs feature table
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
- Phase 2 resolved: the `default` id is reserved (any profile using it is
  refused); `FEATURES`, `DEFAULT_PROFILE`, `FeatureDef` are exported from
  `src/index.ts` too. The built-in profiles stay only `iec-3` and the default
  feature set; vendor profiles remain external add-ons.

### 3. Typed gates and messages

Replace raw feature strings in semantic code with typed descriptors and the
shared gate helpers:

```ts
this.requireFeature(FEATURES.reference_to, "REFERENCE TO", span);
// reads: hasFeature(features, FEATURES.reference_to)
// formats: featureRefusalMessage(FEATURES.reference_to, construct, profiles)
```

The call site passes the actual construct spelling because gate messages are
dynamic (`THIS^` vs `SUPER^`, `ADR` vs `POINTER TO`, `METHOD INTERNAL` vs
`PROPERTY INTERNAL`); `FEATURES.<id>.constructs` is the canonical metadata list
checked with the registry and used for docs/validation. Where code branches on
a feature, use `hasFeature(features, FEATURES.<id>)`. Simple AST-node gates
register in `SYNTAX_FEATURE_CHECKS` (`src/semantic/syntax-feature-checks.ts`).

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
- **Semantic gates:** use `hasFeature(features, FEATURES.<id>)` and
  `featureRefusalMessage(FEATURES.<id>, construct, profiles)`; do not add
  feature-id literals to importers. The descriptor's `constructs` list is
  canonical metadata checked with the registry; gate call sites pass the
  actual construct spelling because many are dynamic (`THIS^` vs `SUPER^`,
  `ADR` vs `POINTER TO`, `PROPERTY INTERNAL` vs `METHOD INTERNAL`).
- **Feature-specific handlers:** where a feature needs real logic, register a
  handler/checker keyed by feature id in one feature table or module and let the
  generic pass iterate/drive it. Adding a new simple feature must not require
  editing central `switch` statements or exhaustive maps in lexer, parser,
  analyzer, codegen or CLI.
- **Codegen/CLI/docs:** consume descriptor metadata/options rather than a
  separate list. CLI help, JSON reports, validation and docs tables are built
  from the registry.
- **Extensibility checks:** runtime registration is intentionally not supported:
  `FEATURES` is frozen and lexer/parser token sets are built at module load.
  Instead, `tests/semantic/feature-profile-matrix.test.ts` verifies every
  registered feature selects in a profile and has a gate or keyword metadata
  entry, `tests/semantic/keyword-metadata.test.ts` verifies every contextual
  keyword parses as a name and every `nameFeature` gate follows from metadata,
  `tests/semantic/feature-gates.test.ts` guards raw feature-id literals, and
  `tests/semantic/feature-registry.test.ts` validates the generated docs table.
  A new keyword or simple feature therefore requires editing only the registry
  (plus its keyword entry and one gate handler), not a consumer list.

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
2. **Profiles and API follow-ups (implemented 2026-12-20):** kept built-ins
   limited to `iec-3` and the default feature set; reserved the `default` profile
   id; exported `FEATURES`, `DEFAULT_PROFILE` and `FeatureDef` from `src/index.ts`;
   kept external/add-on profile loading and validation unchanged. Vendor
   flavours stay add-ons.
3. **Keyword metadata (implemented 2026-12-20):** `src/dialect/keywords.ts`
   holds `KEYWORD_SPECS`; the lexer builds tokens and derived sets from it and
   the parser derives contextual-name/operator sets from the same metadata.
4. **Typed gates (implemented 2026-12-20):** `src/dialect/gates.ts` provides
   `hasFeature`/`featureRefusalMessage`; call sites use `FEATURES.<id>`;
   `tests/semantic/feature-gates.test.ts` guards raw feature-id literals.
   Simple syntax gates live in `SYNTAX_FEATURE_CHECKS`
   (`src/semantic/syntax-feature-checks.ts`).
5. **Flavour gating for recent S21 syntax (implemented 2026-12-20):** added
   explicit default-set feature ids `omitted_named_args`, `trailing_call_commas`,
   `empty_init_parens`, `empty_array_literals`, `short_circuit_boolean_ops`,
   `contextual_keyword_names`, `statement_labels`
   and `permissive_for`; `postfix_enum_base` remains an opt-in feature. Plain
   `iec-3` refuses all of them. The external TwinCAT/CODESYS add-on profiles
   extend `iec-3`, so they list the default-set ids their projects need.
6. **Generated tests/docs (implemented 2026-12-20):** feature/profile matrix
   test (`tests/semantic/feature-profile-matrix.test.ts`), generated and
   validated `docs/DIALECTS.md` feature table plus `docs/DIALECT_FEATURES.md`
   (`scripts/generate-dialect-docs.mjs`), and keyword-metadata gating tests.

## Local reference documents

These are local working references, not committed source material:

- `~/lemvane-inbox/siemens/SCL (S7-300, S7-400) - TIA Portal Information System.pdf`
- `~/lemvane-inbox/siemens/SCL (S7-1200, S7-1500) - TIA Portal Information System.pdf`
- `~/lemvane-inbox/siemens/SCL (S7-1200, S7-1500, S7-1200 G2) - TIA Portal Information System.pdf`
- `/root/lemvane-archive/backup-20261106-1340/siemens-dl/scl.txt`
- `/root/lemvane-archive/backup-20261106-1340/siemens-dl/iec.txt`
- `/root/lemvane-inbox/AI-Native Industrial Automation Architecture Specification.md`
- Existing repo docs: `docs/DIALECTS.md`, `docs/DIALECT_FEATURES.md`, `docs/IEC_COMPLIANCE.md`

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
