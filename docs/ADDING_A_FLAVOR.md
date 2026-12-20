# Adding a Flavour (Coding Agent Guide)

This guide is for coding agents adding a vendor dialect, a feature, or a
keyword. The target architecture is described in
[FEATURE_REGISTRY_PLAN.md](FEATURE_REGISTRY_PLAN.md). Until that refactor lands,
use the "Current mapping" section at the bottom to find the equivalent places.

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
   Compare the vendor language reference with the current registry. Identify
   which behaviours are syntax gates, which are semantic rules and which are
   runtime/ABI choices. Do not reuse an existing id for a different meaning.

2. **Add missing feature ids to the registry.**
   Add one entry per feature in `src/dialect/features.ts` (or the current
   locations during transition):

   ```ts
   vendor_foo: {
     summary: "VENDOR_FOO statement/type",
     constructs: ["VENDOR_FOO"],
   },
   ```

   `FeatureDef` currently accepts `summary` (user-facing) and `constructs`
   (spelling(s) used in gate messages). Planned registry additions:
   - phase 3: token/keyword metadata, including whether the word may be used
     as a contextual identifier;
   - phase 4–5: required/conflicting features and typed semantic keys when the
     feature changes behaviour rather than syntax.

   Do not add those fields until `FeatureDef` defines them; the registry
   rejects excess properties.

3. **Register keyword/token metadata.**
   Add the token definition/pattern and order to the keyword table (currently
   `src/frontend/lexer.ts`). If the keyword is also a legal identifier, mark it
   contextual and update the parser's contextual-name sets (currently
   `NAME_TOKENS`, `CONTEXTUAL_KEYWORDS`, `identifierOrKeyword`, and
   `isIdentifierToken` in `src/frontend/parser.ts`).

4. **Implement the parser shape and semantic gate.**
   - Parse the syntax as a superset where possible.
   - Gate acceptance with the feature id in `src/semantic/analyzer.ts` (or
     type checker for type-level rules).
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
   TwinCAT, CODESYS and future Siemens SCL profiles stay external add-ons. New
   vendor-only syntax must not silently enter `iec-3`.

6. **Update documentation.**
   - Regenerate/check the feature table in `docs/DIALECTS.md`.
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
- add/extend the dummy-feature extensibility test so a contributor can see the
  contract in action.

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

## Current mapping (before the registry refactor)

Until [FEATURE_REGISTRY_PLAN.md](FEATURE_REGISTRY_PLAN.md) is implemented:

| Concern                                        | Current file(s)                                                                       |
| ---------------------------------------------- | ------------------------------------------------------------------------------------- |
| Feature ids, descriptors, defaults, validation | `src/dialect/*.ts` (re-exported by `src/dialect.ts`)                                  |
| External profile loading                       | `src/node/dialect-io.ts`                                                              |
| Tokens/keywords                                | `src/frontend/lexer.ts`                                                               |
| Contextual identifier lists/lookahead          | `src/frontend/parser.ts`                                                              |
| AST shapes and builder                         | `src/frontend/ast.ts`, `src/frontend/ast-builder.ts`                                  |
| Feature gates                                  | `src/semantic/analyzer.ts`, `src/semantic/type-checker.ts`, other `src/semantic/*.ts` |
| Codegen                                        | `src/backend/codegen.ts`, `src/backend/type-codegen.ts`                               |
| Runtime support                                | `src/runtime/include/`                                                                |
| Docs                                           | `docs/DIALECTS.md`, `docs/IEC_COMPLIANCE.md`                                          |

References for flavour work include `docs/DIALECTS.md`, the Siemens SCL
reference PDFs under `~/lemvane-inbox/siemens/` (local only), and the
multi-vendor architecture specification in the local inbox.
