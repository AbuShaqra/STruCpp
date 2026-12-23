# Adding a Flavour (Coding Agent Guide)

This guide is for coding agents adding a vendor dialect, a feature, or a
keyword. The implemented registry and profile model are described in
[DIALECTS.md](DIALECTS.md), [DIALECT_FEATURES.md](DIALECT_FEATURES.md) and the
code under `src/dialect/`; future profile-declared capabilities are outlined in
[DIALECT_CAPABILITY_PLAN.md](DIALECT_CAPABILITY_PLAN.md). Use the "Mapping"
section at the bottom to find the relevant modules.

## Definition of a flavour

A flavour is a named profile selecting feature ids and, where needed, typed
semantic values. It is **not** a separate compiler or a fork of the parser.
Vendor differences must be either:

- an enable/disable feature gate (`features.ts`), or
- a declared semantic option (`semantics`), or
- an external add-on profile: JSON data loaded with `--dialect-file` /
  `--dialect-path` or the library API, never a built-in profile (`profiles.ts`
  holds only `iec-3` and the default feature set).

Do not add vendor-specific `if (profile === "...")` branches in parsing,
analysis or codegen.

## Adding a new flavour

1. **List the required features.**
   Compare the vendor language reference with the current registry in
   [DIALECT_FEATURES.md](DIALECT_FEATURES.md). Identify which behaviours are
   syntax gates, which are semantic rules and which are runtime/ABI choices.
   Do not reuse an existing id for a different meaning.

2. **Add missing feature ids to the registry.**
   Add one entry per feature in `src/dialect/features.ts` (or the current
   locations during transition):

   ```ts
   vendor_foo: {
     summary: "VENDOR_FOO statement/type",
     docs: "`VENDOR_FOO` statement/type (optional markdown for the docs table)",
     constructs: ["VENDOR_FOO"],
   },
   ```

   `FeatureDef` accepts `summary` (one-line user-facing summary), `docs`
   (optional markdown description for the generated docs table, defaults to
   `summary`) and `constructs` (canonical construct spelling metadata validated
   with the registry; gate call sites pass the actual construct spelling).

   Then decide whether the feature belongs to the default set: if TwinCAT/
   CODESYS projects need it with no dialect flag, add its id to
   `DEFAULT_PROFILE_FEATURE_IDS` in `src/dialect/profiles.ts` (and to the
   external TwinCAT/CODESYS add-on profiles that extend `iec-3`). Record the
   decision in `HANDOFF.md`.

3. **Register keyword/token metadata.**
   Add the token definition/pattern and order to `KEYWORD_SPECS` in
   `src/dialect/keywords.ts`. `src/frontend/lexer.ts` builds the tokens and
   derived sets from it, and `src/frontend/parser.ts` derives contextual names,
   `identifierOrKeyword` alternatives, operator sets and identifier categories
   from the same metadata. If the keyword is a legal identifier, mark it
   `contextual: true` and (when its CATEGORIES should include `Identifier`) set
   `identifierCategory: true`. To gate using it as an ordinary name, set
   `nameFeature` to the feature id; the analyzer derives the refused names from
   that metadata. Every keyword the parser takes as a name needs one:
   `tests/semantic/declaration-keyword-names.test.ts` goes through the whole
   table under `iec-3`. A word without an entry (`GET`, `INTERNAL`) is an
   Identifier the parser compares, and stays a name everywhere. Do not edit lexer/parser name lists by hand.

4. **Implement the parser shape and semantic gate.**
   - Parse the syntax as a superset where possible.
   - Gate acceptance with the feature descriptor (`FEATURES.<id>`): a simple
     syntax gate is one entry in `SYNTAX_FEATURE_CHECKS`
     (`src/semantic/syntax-feature-checks.ts`), or `requireFeature` in
     `src/semantic/analyzer.ts` for declaration-level rules; the type checker
     uses the same gate helper for type-level rules. Do not pass raw feature
     id strings at call sites.
   - Do not hard-code the feature in codegen; codegen receives AST that already
     passed the gate. If codegen must differ, add a typed semantic option.

5. **Add the profile.**
   Vendor flavours are add-ons, not built-in profiles (user, 2026-12-20):
   ship the profile as JSON data loaded with `--dialect-file` / `--dialect-path`
   or passed through the library API. Extend the closest base profile instead
   of copying:

   ```json
   {
     "id": "myvendor",
     "extends": "iec-3",
     "features": ["pointer_to", "reference_to", "ref_assign", "vendor_foo"]
   }
   ```

   Only `iec-3` and the default feature set are built into `src/dialect/profiles.ts`;
   TwinCAT, CODESYS and future Siemens SCL profiles stay external add-ons. A
   backup copy of the TwinCAT 3 profile lives in `dialects/twincat3.json` and is
   loaded with `--dialect-file` / `--dialect-path` (never built in). New
   vendor-only syntax must not silently enter `iec-3`. When a new S21/default
   syntax feature id is added, list it in the external TwinCAT/CODESYS profiles
   too (they extend `iec-3`, so the default set does not flow into them).

6. **Update documentation.**
   - Regenerate/check the feature table in `docs/DIALECTS.md` and the feature
     registry in `docs/DIALECT_FEATURES.md`:
     `npm run build && npm run docs:dialect`, then `npm run docs:dialect:check`.
     Both come from `FEATURES` (`docs` or `summary`, `constructs`) and
     `DEFAULT_PROFILE`; add the refusal row to the Refusals table too.
   - Update `docs/IEC_COMPLIANCE.md` only for behaviour that is implemented.
   - Add any local vendor reference paths to the plan, not to committed source
     dumps. Do not commit proprietary vendor documents or project sources.

7. **Add tests.**
   At minimum:
   - a positive parse/compile test with the feature enabled;
   - a refusal test with the feature disabled (`--dialect iec-3` or an empty
     feature set) unless the feature is in the default set;
   - a semantic/type test for the new rule;
   - a g++ end-to-end test when the feature affects generated C++;
   - profile tests proving the new flavour selects the intended feature set and
     inherited profile features.
   - a feature matrix row if the registry has a generated matrix test.

8. **Run the checks.**
   ```bash
   npm run build
   npm run docs:dialect:check
   npm run lint
   npm run format:check
   npm run typecheck
   npm run check:purity
   npx vitest run <targeted-test-files>
   ```
   Update `HANDOFF.md` by hand (never run Prettier on it) with the feature id,
   profile name, tests and any remaining limitation.

## Adding a feature to an existing flavour

Use the same steps without step 5: add the registry entry, gate, docs and
tests, then include the feature id in the relevant profile(s) — the built-in
default feature set and/or the external TwinCAT/CODESYS add-on profiles. If it
belongs to "TwinCAT/CODESYS projects" by default, add it to the default
feature set as the existing S21 work does, and record the profile decision in
`HANDOFF.md`.

## Keeping importers open

The registry must not become a new central switchboard. When adding a keyword
or feature:

- do not add token names or keyword literals to parser lookahead/name lists by
  hand; extend the token metadata the parser already reads from the registry;
- do not add a feature-specific `case` to lexer/parser/analyzer/codegen import
  sites for a simple gate; use the generic gate helper or a handler registered
  by feature id;
- if a new keyword is contextual, it must automatically work as a variable,
  property, method, parameter, CASE label and named argument through the shared
  metadata path;
- keep CLI profiles, docs tables, validation and tests driven by the registry;
- keep the extensibility checks in `tests/semantic/feature-profile-matrix.test.ts`,
  `tests/semantic/keyword-metadata.test.ts`, `tests/semantic/feature-gates.test.ts`
  and `tests/semantic/feature-registry.test.ts` passing. Runtime registration is
  intentionally unsupported (`FEATURES` is frozen and tokens are built at module
  load), so these checks exercise the real metadata/gates instead.

If adding a new feature forces edits to unrelated consumer lists, stop and
move that knowledge into the descriptor or its registered handler instead.

## Compatibility checklist

- Feature off: syntax is refused with `"<construct> needs the feature <id>"`,
  never silently accepted.
- Feature on: same AST, type rules and C++ output as a normal compile.
- Contextual keyword: still usable as a variable/property/method name and in
  CASE labels, named arguments and qualified names. Test every place that
  checks an identifier token directly.
- Library archives: manifest parsing and consuming compilers agree on feature
  defaults; older archives remain readable.
- Test files (`--test`) use the same dialect resolution as source files.
- `--dialect iec-3` stays empty-feature unless a feature is in its declared
  profile.

## Mapping

See [DIALECT_CAPABILITY_PLAN.md](DIALECT_CAPABILITY_PLAN.md) for future profile-declared capabilities.

| Concern                                        | Current file(s)                                                                       |
| ---------------------------------------------- | ------------------------------------------------------------------------------------- |
| Feature ids, descriptors, docs, defaults       | `src/dialect/{features,profiles,types}.ts` (re-exported by `src/dialect.ts`)           |
| Validation and resolution                      | `src/dialect/resolve.ts`; generated docs table via `scripts/generate-dialect-docs.mjs` |
| Typed gates and refusal messages               | `src/dialect/gates.ts`, `src/semantic/syntax-feature-checks.ts`                       |
| Keyword metadata / token definitions            | `src/dialect/keywords.ts`, consumed by `src/frontend/lexer.ts`                        |
| Contextual identifier lists/lookahead          | derived in `src/frontend/parser.ts` from keyword metadata                             |
| External profile loading                       | `src/node/dialect-io.ts`                                                              |
| AST shapes and builder                         | `src/frontend/ast.ts`, `src/frontend/ast-builder.ts`                                  |
| Feature gates                                  | `src/semantic/analyzer.ts`, `src/semantic/type-checker.ts`, other `src/semantic/*.ts` |
| Codegen                                        | `src/backend/codegen.ts`, `src/backend/type-codegen.ts`                               |
| Runtime support                                | `src/runtime/include/`                                                                |
| Docs                                           | `docs/DIALECTS.md`, `docs/DIALECT_FEATURES.md`, `docs/IEC_COMPLIANCE.md`              |

References for flavour work include `docs/DIALECTS.md`, the Siemens SCL
reference PDFs under `~/lemvane-inbox/siemens/` (local only), and the
multi-vendor architecture specification in the local inbox.
