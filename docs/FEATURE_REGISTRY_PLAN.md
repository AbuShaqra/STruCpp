# Feature Registry and Flavour Plan

Status: proposed (2026-12-19). Start after the remaining S21 roadmap items are merged.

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

- `src/dialect.ts` owns `KNOWN_FEATURES`, `DEFAULT_FEATURES` and `IEC_PROFILE`.
  External JSON profiles are loaded by `src/node/dialect-io.ts`.
- `src/frontend/lexer.ts` defines all keyword tokens and ordering by hand.
- `src/frontend/parser.ts` maintains contextual-name lists and lookahead gates.
- `src/semantic/analyzer.ts` / `type-checker.ts` gate behaviour through
  `requireFeature("...")` and `features.has("...")`.
- `docs/DIALECTS.md` documents the feature table by hand.
- TwinCAT/CODESYS-style features (`REFERENCE TO`, `REF=`, many S21 features) are
  enabled by `DEFAULT_FEATURES`; `--dialect iec-3` starts from an empty feature
  set.

## Target modules

```
src/dialect/
  features.ts     # feature descriptors (the registry)
  profiles.ts     # built-in flavours: iec-3, default, twincat, codesys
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
    tokens: ["REFERENCE_TO"],
  },
  ref_assign: {
    summary: "REF= reference assignment",
    constructs: ["REF="],
    tokens: ["RefAssign"],
  },
  // ...
} as const satisfies Record<string, FeatureDef>;

export type FeatureId = keyof typeof FEATURES;
```

The descriptor carries the metadata currently spread across files:

- `summary` for `docs/DIALECTS.md` and CLI help;
- `constructs` for `"<construct> needs the feature <id>"` messages;
- token/keyword metadata (token name, pattern/order, whether the name may be
  used as a contextual identifier);
- optional `requires` / `conflicts` / `profile` notes;
- optional semantic keys when a flavour changes semantics rather than only
  enabling syntax.

Derived values replace hand-maintained lists:

- `KNOWN_FEATURES` from `Object.keys(FEATURES)`;
- `DEFAULT_FEATURES` from the `default` profile;
- docs feature table generated or validated against the registry;
- profile validation from the same table.

### 2. Built-in profiles

`src/dialect/profiles.ts` defines named flavours as data:

```ts
export const BUILTIN_PROFILES = {
  "iec-3": { id: "iec-3", features: [] },
  default: {
    id: "default",
    featureIds: [
      "pointer_to", "reference_to", "ref_assign", "fb_property",
      "st_actions", "bare_self_caret", "enum_dot_qualify",
      "struct_compare", "dynamic_memory", "var_inst",
    ],
  },
  twincat: {
    id: "twincat",
    extends: "iec-3",
    featureIds: [
      "pointer_to", "reference_to", "ref_assign", "fb_property",
      "st_actions", "program_methods",
    ],
  },
  codesys: {
    id: "codesys",
    extends: "twincat",
    featureIds: [],
  },
};
```

- `--dialect twincat` works without an external JSON file.
- `--dialect-file` / `--dialect-path` can still add or override profiles.
- `DEFAULT_FEATURES` is derived from the `default` profile.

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

1. **Registry skeleton:** add `FEATURES` with all current feature ids; derive
   `KNOWN_FEATURES`, `DEFAULT_FEATURES`, validation and the docs table. No
   behaviour change.
2. **Built-in profiles:** move profile definitions into `profiles.ts`; allow
   built-in names in `--dialect`; keep external profile compatibility.
3. **Keyword metadata:** derive lexer tokens and parser contextual lists from
   the registry/keyword table; verify frontend and CLI dialect suites.
4. **Typed gates:** replace raw feature strings; add lint guard; keep error
   messages byte-compatible or update tests deliberately.
5. **Flavour gating for recent S21 syntax:** add explicit feature ids (for
   example `contextual_keyword_names`, `method_internal_visibility`,
   `omitted_named_args`, `trailing_call_commas`, `short_circuit_boolean_ops`,
   `statement_labels`, `permissive_for`, `postfix_enum_base`) and update
   profiles so TwinCAT/CODESYS projects enable them while plain `iec-3` does
   not.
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
- Adding a built-in flavour is one profile entry referencing existing feature
  ids.
- No feature-id string literals are required outside `src/dialect/`.
- Existing `--dialect iec-3`, default and external JSON profiles behave the
  same, with tests proving parity.
