# Dialect Capability Plan

Status: **plan only** (2026-12-20). Not implemented. The implemented feature
registry is documented in [DIALECTS.md](DIALECTS.md) and
[DIALECT_FEATURES.md](DIALECT_FEATURES.md); see
[ADDING_A_FLAVOR.md](ADDING_A_FLAVOR.md) for the contributor guide.

## Goal

Let an external dialect profile do more than select a fixed list of
compiler-internal feature ids. A profile should be able to:

- declare new feature ids with their own metadata;
- enable/disable declared and built-in features through inheritance;
- select typed semantic options;
- bind those features to **registered compiler capability handlers**; and
- still be rejected clearly when it asks for a capability the compiler does
  not implement.

The profile format is data only. It must never silently enable behaviour the
compiler cannot execute, and it must not run arbitrary code from a profile
file.

## Current limitation

Today `dialects/*.json` selects from the static `FEATURES` registry in
`src/dialect/features.ts`:

- `features` is an array of ids; an id outside `KNOWN_FEATURES` is an error;
- `semantics` is reserved and must be empty;
- keyword tokens and lexer/parser instances are built from static metadata at
  module load;
- feature gates and codegen branches are code paths written in the compiler;
- a new feature therefore still needs compiler code (and a gate/handler) before
  a profile can select it.

This is intentional for the current built-in-only registry: a typo or
unimplemented feature must not be accepted silently. The limitation is that
future vendor features cannot be expressed in the profile itself even when the
compiler already has a reusable mechanism for their shape.

## Proposed profile model

Keep built-in profiles and existing string-id profiles working, and allow a
profile to declare features as objects (exact spelling/keys to be finalized):

```json
{
  "id": "vendor-x",
  "name": "Vendor X",
  "extends": "iec-3",
  "features": {
    "vendor_foo": {
      "summary": "the VENDOR_FOO operator",
      "constructs": ["VENDOR_FOO"],
      "keywords": [
        { "name": "VENDOR_FOO", "word": "VENDOR_FOO", "contextual": true }
      ],
      "handlers": [
        {
          "handler": "binary-operator",
          "token": "VENDOR_FOO",
          "precedence": "and",
          "associativity": "left",
          "cpp": "&&"
        }
      ]
    }
  },
  "semantics": {
    "stringDefaultLength": 80,
    "enumConversion": "vendor-relaxed"
  }
}
```

Rules:

- A string in `features` remains a reference to a built-in or inherited
  feature id.
- An object entry declares a new feature id in this profile (or extends the
  metadata of an inherited one; final rule to be decided).
- `handlers` reference only handler names the compiler registers. Unknown
  handler names are a profile-load error.
- `semantics` accepts only typed keys declared in
  `src/dialect/types.ts`; unknown keys and wrong value types are errors.
- Feature ids are unique across the resolved profile graph (including built-in
  ids); redefining a built-in id is refused unless an explicit extension rule
  is defined.
- `extends` still inherits features, declared handler features and semantics
  along the profile chain.

## Runtime pieces required

### 1. Resolved dialect registry

`FEATURES` stays the frozen built-in registry used by compiler code and static
docs. Profile loading builds a resolved view:

- `definitions: Map<FeatureId, FeatureDef>`: built-ins plus profile-declared
  descriptors;
- `features: Set<FeatureId>`: effective selected ids;
- `semantics`: typed effective semantic options;
- `loaded`: source profile graph.

Update:

- `src/dialect/types.ts` — declared feature/handler/semantics types;
- `src/dialect/features.ts` — built-in descriptors and descriptor validation;
- `src/dialect/profiles.ts` — built-in profiles unchanged;
- `src/dialect/resolve.ts` — merge, validate, inherit, detect duplicate ids,
  cycles and missing handlers;
- `src/dialect/gates.ts` — typed gate helpers accepting a resolved descriptor
  or resolved dialect lookup in addition to the built-in descriptor helpers.

Error messages should distinguish:

- `unknown feature '<id>'` (no such built-in or declared feature);
- `unknown handler '<name>' in feature '<id>'` (declared feature, missing
  compiler capability);
- `unknown semantics key '<key>'` / invalid typed value;
- duplicate/conflicting declared ids.

### 2. Handler registry

Capabilities are registered in one or more compiler-side tables keyed by a
handler name, for example:

- lexical: keyword/token pattern, contextual name, identifier category;
- parser: generic binary/unary/prefix/postfix operator, keyword gate, simple
  statement/declaration shape;
- semantic: AST-node gate, declaration gate, policy handler (with typed
  parameters);
- codegen/runtime: operator emission, ABI/semantic option.

A handler entry describes its parameter schema so profile loading can validate
declarations before compilation. New code is still required once for a genuinely
new **kind** of handler; after that, any profile can use it without editing
lexer/parser/analyzer/codegen consumer lists.

The generic pass must iterate handlers by feature id; do not add
profile-specific switches in importers. Keep the existing plan rule: a new
simple feature adds one descriptor and one handler entry, not edits to central
lists.

### 3. Per-dialect lexer and parser

This is the largest change. Today `src/frontend/lexer.ts` constructs
`allTokens`, token sets and `STLexer` at module load, while
`src/frontend/parser.ts` creates singleton parsers referencing static token
constants.

Required:

- Build token/keyword vocabulary from the resolved profile's merged token
  metadata (built-ins plus profile declarations).
- Construct lexer and parser instances lazily per token signature, with a
  cache; keep the existing static fast path for the built-in vocabulary.
- Derive contextual-name/operator/lookahead sets from token metadata as today,
  including profile-declared tokens.
- Support generic grammar pieces driven by metadata: identifier/keyword names,
  Pratt-style operators with precedence/associativity, and registered simple
  statement/declaration shapes.
- For a genuinely new grammar production, either register a grammar handler in
  compiler code or (later, optional) support a bounded grammar descriptor. Do
  not pretend arbitrary JSON can express an arbitrary grammar.

Callers to adapt: main compile parse pipeline in `src/index.ts`, `--test`
parsing in `src/testing/test-parser.ts`, library compilation, and any parser
helpers that build their own parser instance.

### 4. Typed semantics

Extend `DialectSemantics` from the current empty record to an explicit,
validated schema for behaviour that is a policy rather than syntax, for
example:

- default string length;
- enum conversion strictness;
- default access visibility;
- diagnostic severity per feature (`off` / warning / error);
- pointer/reference ABI choices;
- runtime/endianness/time-base options where implemented.

Compiler code reads resolved semantic values instead of branching on profile id
or adding more ad-hoc booleans. A profile cannot add an undocumented semantics
key.

### 5. CLI, docs and API

- `--print-dialect` (and `--check --json`) should report effective features and
  can include declared metadata/semantics as the format evolves.
- `--help` lists built-in feature ids; external profile declarations are shown
  by `--print-dialect` or a dedicated capability listing.
- `docs/DIALECTS.md`'s table and `docs/DIALECT_FEATURES.md` stay generated from the built-in
  registry. Profile-declared features are documented from their profile metadata.
- Public API: `FEATURES`/`KNOWN_FEATURES` remain built-in exports; resolved
  profile metadata is available on the dialect result passed through compile
  options or a helper.

## What stays compiler code

Profiles can declare and combine **implemented capability kinds**, but they
cannot add:

- arbitrary grammar productions not covered by a registered grammar handler;
- new type-system rules or inference algorithms;
- new codegen strategies;
- new runtime/ABI implementations or headers;
- arbitrary executable logic.

For truly arbitrary extensions, a separate Node-only plugin API would be
needed (JS module loading, trust/sandboxing, browser-compatibility and purity
trade-offs). Keep that out of ordinary dialect JSON unless explicitly decided.

## Universality

- **High:** feature metadata, profile inheritance, feature gates, contextual
  keywords, simple operators, diagnostics/severity, typed semantic options,
  docs/validation.
- **Medium:** complex declaration/OOP shapes, library/project model rules,
  type conversions; each needs a reusable implementation once, then any profile
  can enable/combine it.
- **Low:** genuinely new syntax grammars and runtime/ABI backends; require new
  compiler capability code (or grammar DSL/plugin work).

The plan is therefore a reusable capability framework for the ST language
family, not a universal compiler for arbitrary future languages.

## Phases

1. **Dynamic declarations:** allow profile-declared feature objects, merge into
   resolved registry, validate ids/handlers/semantics, preserve string-id
   compatibility.
2. **Typed semantics:** define and validate the semantics schema; migrate
   suitable existing vendor toggles/ABI options where useful.
3. **Per-dialect lexer/parser:** metadata-driven token vocabulary, parser cache,
   profile-declared contextual keywords and generic operator shapes.
4. **Handler registry:** move simple gates/codegen switches into named handlers;
   profile loading rejects unknown handlers.
5. **Extensibility tests/docs/CLI:** fixture profile declaring a test feature
   using existing handlers proves parse, gate, profile selection, docs output and
   validation without editing consumer lists; add CLI/JSON reporting.

## Acceptance criteria

- Existing built-in profiles and string-id profiles behave unchanged.
- An external profile can declare a new feature id using registered handlers
  and `extends: "iec-3"`; it enables only the declared behaviour and is
  reported by profile listing/validation.
- Enabling an undeclared/unknown feature or unknown handler fails before
  compilation with a precise error, never silently.
- No profile JSON executes code; browser purity remains intact.
- Adding a simple profile feature requires no edits to lexer/parser consumer
  lists, analyzer switch tables or CLI feature lists.
- Unsupported/deferred features can be represented separately (e.g. registry
  status `unsupported`) without pretending they are implemented.

## Open questions

- Whether `features` should become an object map only or accept both the
  existing string array and declaration objects long-term.
- Exact handler parameter schemas and versioning.
- Whether a bounded grammar DSL is worth adding or grammar handlers in code are
  sufficient.
- How much profile metadata `--print-dialect`/`--check --json` should emit.
- Whether any Node-only plugin mechanism is ever needed beyond built-in
  handlers.
