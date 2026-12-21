# HPR Venice FKT Sensordeckel — Toolkit Error Fix Plan

Status: **in progress** — multi-library compilation (all six phases) is complete on `development`.
Phase B1 (contextual keyword method names) is merged; Phase B2 (global type/value namespace
separation) is merged; the rest of the plan is pending.

## Source material and reproduction

- Project: `hpr-venice_fkt_sensordeckel.zip` (`HPR_Venice_FKT_PLC`, 155 ST/TwinCAT objects).
- The project builds cleanly in TwinCAT XAE Shell with warnings, but reports errors when checked
  through TC Toolkit's project conversion plus `strucpp --check --json` with the current
  `tc-toolkit-stubs` packs.
- The check used the Toolkit check-unit conversion, `--dialect-file dialects/twincat3.json` and
  the `0.7.0` library stubs. Results below are grouped by root cause, with pane component line
  numbers rather than XML line numbers.

## Result totals

- **74 errors total**
- **22 excluded as missing libraries**
- **52 remaining**:
  - **37 STruC++ compiler errors**
  - **14 library-stub data errors**
  - **1 project-source duplicate argument**

## Excluded: missing libraries

| Missing library / symbol           | Errors | Locations                                                                                                                     |
| ---------------------------------- | -----: | ----------------------------------------------------------------------------------------------------------------------------- |
| `System_Visu*` / `VisuElems`       |     21 | `FB_ErrorHandler`, `FB_HMI`, `P_Mode` (`Undeclared variable 'VisuElems'`); `CloseVisuDialog` (`Undefined type 'VisuElems.*'`) |
| `Tc2_XmlDataSrv` / `FB_XmlSrvRead` |      1 | `P_XML.TcPOU` root decl:22                                                                                                    |

These require stub packs or must stay filtered. Providing real packs for these libraries is a
prerequisite for a zero-diagnostic Toolkit check; it is not part of the compiler fixes below.

## Remaining errors

### A. STruC++ compiler gaps — 37 errors

| Group                                                         | Count | Locations                                                                                                                                                                                           | Error / root cause                                                                                                                                                                                                                                       |
| ------------------------------------------------------------- | ----: | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `METHOD On` uses keyword `ON` as method name                  |     8 | `FB_DutPowerRelay.TcPOU` method_On decl:1 (6 parse errors); cascades at `FB_ErrorHandler` impl:37 and `FB_Contacting` impl:21 (`has no method 'ON'`)                                                | Parser rejects contextual keyword `ON` in `METHOD On : BOOL`; XAE accepts it. Needs `contextual_keyword_names` parsing.                                                                                                                                  |
| Global variable name equals type name                         |     3 | `GVL_Mode.TcGVL` root decl:25 (`e_step_init : E_step_init`); `GVL_System.TcGVL` root decl:41 (`fb_hmi : FB_HMI`), decl:138 (`fb_logToFile : FB_LogToFile`)                                          | Global symbol table reports `Symbol '...' already defined in scope 'global'`. XAE allows an instance/variable to share its case-insensitive name with a type. Needs type/value namespace separation in global scope and matching C++ naming.             |
| Global `FB_init` argument reads an earlier global FB instance |     8 | `GVL_System.TcGVL` root decl:39, 41, 108, 113, 117, 121, 125, 128                                                                                                                                   | Refuses initializers such as `fbDUT(... ipEthercatSlaveControl := fbCanSlaveController)` and module constructors wiring earlier device/axis globals. All referenced instances are declared earlier; needs declaration-order-aware global initialization. |
| External access to FB `VAR` members                           |    10 | `FB_Loading.TcPOU` method_Cyclic impl:9, 10 (`refAxisX/Y.fCurrentPosition`); method_LogAxisError impl:6 (x2), 8, 10, 15 (x2), 17, 19 (`refAxisX/Y.stStatus...`)                                     | Compiler treats `VAR` as internal/protected; XAE permits external access by default. Needs TwinCAT compatibility policy or project change.                                                                                                               |
| PROGRAM `VAR_IN_OUT` named arguments                          |     2 | `MAIN.TcPOU` root impl:4 (`P_XML(..., stTestParameters := ...)`); `FB_Automatic.TcPOU` root impl:75 (`P_Automatic(..., b_safety_Abort := ...)`)                                                     | Call binder reports `PROGRAM ... has no VAR_INPUT ...`; it does not consider `VAR_IN_OUT` program arguments. Needs call binding, type-checking and by-reference passing.                                                                                 |
| `FOR` compatibility gaps                                      |     3 | `FB_HMI_X_Achse` root impl:117 and `FB_HMI_Y_Achse` root impl:11 (`WORD` control variable); `P_Automatic` method_M_Steps_Initialization impl:54 (`TO E_step_automatic.DUMMY_FOR_HMI_MAX_LIST_SIZE`) | Compiler requires only `ANY_INT` and refuses enum end bounds; XAE accepts `WORD` counters and enum integer-like bounds under TwinCAT/CODESYS enum semantics. Keep `iec-3`/`--strict` refusals.                                                           |
| `REFERENCE TO` input bound to literal `0`                     |     2 | `FB_MES_API` method_SendInterlocking impl:43; method_SendTestUnit impl:63                                                                                                                           | `fbHTTPsRequest.SendJsonDomRequest(..., fbJson := fbJsonPars, 0)` binds optional `fbHeader : REFERENCE TO ...` to `0`. Compiler rejects the expression; XAE accepts a null/unbound reference for this optional input.                                    |
| `ADR()` of `VAR CONSTANT` in read-only `MEMCMP`               |     1 | `FB_Indradrive` method_TaskManagerIndradrive impl:1:42 (`ADR(stTaskBusyIndradriveZero)` inside `MEMCMP`)                                                                                            | Compiler refuses `ADR()` of any constant because a write could mutate it; here the address is only read by `MEMCMP`. Needs read-only address-use allowance or compatibility rule.                                                                        |

### B. Library-stub data errors — 14 errors

These libraries exist in the stub pack; the generated stub data is wrong or incomplete.

| Group                                                    | Count | Locations                                                                                                                                                                              | Cause                                                                                                                                                                                                                                             |
| -------------------------------------------------------- | ----: | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `FB_JsonSaxWriter` method parameter order                |     9 | `FB_MES_API` SendInterlocking impl:21 (`AddKeyNumber`), impl:34 (`CopyDocument` x2); SendTestUnit impl:28 (`AddKeyNumber`), impl:31–33 (`AddKeyLREAL` x3), impl:50 (`CopyDocument` x2) | Stub source places `VAR_INPUT` before `VAR_IN_OUT`/`VAR_OUTPUT`, reordering positional parameters. TwinCAT/TMC order has `key`/`pDoc` first. Causes `Cannot assign STRING to DINT/LREAL/UDINT` and positional arguments landing on `hrErrorCode`. |
| `ETcIotHttpRequestError` not visible under `Tc3_IotBase` |     4 | `FB_MES_API` root decl:18; method_getHTTPsResponse decl:3, impl:31, impl:37                                                                                                            | Stub resolves the enum through the `Tc2_System` dependency, not under the `Tc3_IotBase` namespace used by the project. Align stub namespace/export with TwinCAT.                                                                                  |
| `AXIS_REF.ReadStatus` action omitted                     |     1 | `FB_Axis` method_Cyclic impl:10 (`fbAxisRef.ReadStatus()`)                                                                                                                             | `AXIS_REF` has an `ACTION ReadStatus` in the project `.tmc`, but the `Tc2_MC2` stub omits actions and exposes no method. Generate actions as callable entries.                                                                                    |

### C. Project-source issue — 1 error

| Location                   | Error                                                          | Note                                                                                                                                                                           |
| -------------------------- | -------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `P_XML.TcPOU` root impl:17 | `Parameter 'bBusy' of 'FB_XMLSRVREAD' is given more than once` | The call binds `bBusy => bBusy` twice (lines 14 and 17). Remove the duplicate line; alternatively decide whether warning-level duplicate named arguments should be downgraded. |

## Fix plan

### Prerequisite sequencing

- **Do not start these fixes until the six-phase multi-library compilation work is complete and
  merged into `development`.**
- Implementation follows the same workflow: one fresh implementer agent per task, independent
  review, clean task gate, then PR and merge into `development`.

### Workstream A — Library stub generation and packs (outside STruC++)

Owner: `tc-toolkit-stubs` / Toolkit stub generator.

1. Preserve original TwinCAT/TMC method parameter order across `VAR_INPUT`, `VAR_OUTPUT` and
   `VAR_IN_OUT`; do not regroup sections when generating stub ST.
   - Regression cases: `FB_JsonSaxWriter.AddKeyNumber`, `AddKeyLREAL`, `CopyDocument`,
     and `FB_IotHttpRequest.SendJsonDomRequest`.
2. Export `ETcIotHttpRequestError` under the `Tc3_IotBase` namespace as TwinCAT exposes it.
3. Generate library FB `ACTION` entries such as `AXIS_REF.ReadStatus` as callable entries in the
   stub source and manifest.
4. Preserve optional/nullable input metadata for reference inputs where applicable.
5. Rebuild and publish the affected packs (`Tc3_JsonXml`, `Tc3_IotBase`, `Tc2_MC2`); rerun the
   project check. Expected removal: 14 errors.
6. Treat missing Visu/Tc2_XmlDataSrv packs separately: add packs or keep those diagnostics filtered.

### Workstream B — STruC++ compiler fixes

#### Phase B1: Contextual keyword method names (removes 8 errors)

- Fix method-name parsing for contextual keywords such as `ON` in `METHOD On : BOOL`, respecting
  the `contextual_keyword_names` feature and existing reserved-keyword behaviour.
- Likely areas: `src/frontend/parser.ts`, keyword metadata, parser/semantic/integration tests.

#### Phase B2: Global type/value namespace separation (removes 3 errors) — merged

- Allow a global variable/instance to share its upper-cased name with a type, while preserving
  correct lookup priority for type references and value expressions.
- Audit generated C++ names for collisions and library manifest output.
- Implemented (2026-12-21): global scope keeps a value and a TYPE/FB of one name in separate
  namespaces (`Scope` alternate: `lookup` returns the value, `lookupTypeLike` the type, parent
  scopes included); analyzer type positions use typed lookups; colliding globals get a
  trailing-underscore `cppName` (recorded in library manifests), including runtime collisions;
  library chunks/manifests allow a library's own global beside its TYPE/FB, consumer chunk
  reachability walks every chunk sharing a name, `LibraryChunkDep` records an optional target
  `kind` for ambiguous same-name type/FB + global deps (codegen orders/classifies by kind, with a
  conservative fallback for older archives), and read/order tracers skip typed literals,
  type-qualified enum members and `SIZEOF(type)`. Native blocks plus ST globals remain refused.
- Tests: `tests/semantic/hpr-b2-global-type-names.test.ts` 5,
  `tests/backend/hpr-b2-global-cpp-names.test.ts` 2,
  `tests/library/hpr-b2-library-global-type-name.test.ts` 6,
  `tests/integration/hpr-b2-global-type-names-e2e.test.ts` 6,
  `tests/semantic/symbol-table.test.ts` 17; stale duplicate-expectation cases updated in
  `tests/library/library-name-shadowing.test.ts` (two globals) and
  `tests/library/native-blocks.test.ts` (native FB + global still refused).

#### Phase B3: Declaration-order global `FB_init` initialization (removes 8 errors)

- Extend global FB-init analysis/planning to allow a later global initializer to reference earlier
  global FB instances, emitting startup initialization in dependency/declaration order.
- Keep refusing forward references, cycles or uninitialized state whose FB_init has not run where
  ordering cannot guarantee safety.
- Add semantic tests and a g++ end-to-end test verifying references bind and initialization runs in
  the right order.
- Likely areas: `src/semantic/fb-init.ts`, related ordering/type-checker logic, `src/backend/codegen.ts`.

#### Phase B4: TwinCAT compatibility semantics (removes 8 errors)

Implement as small, separately reviewable changes with profile/refusal coverage:

- PROGRAM `VAR_IN_OUT` named arguments in calls (2 errors): fix call binding, type-check, and
  by-reference generated code.
- `FOR` compatibility (3 errors): allow bit-string (`WORD`) control variables and enum-valued
  bounds under TwinCAT compatibility; keep `iec-3`/`--strict` refusals.
- Null `REFERENCE TO` input binding (2 errors): allow literal `0`/`NULL` for nullable reference
  inputs after confirming the XAE minimal case; keep arbitrary expressions refused.
- Read-only `ADR()` of constants (1 error): allow address taking when the pointer is only read,
  such as the source operand of `MEMCMP`, without weakening write safety.
- If gated by dialect features, update `src/dialect/features.ts`, `src/dialect/profiles.ts`,
  `dialects/twincat3.json`, generated dialect docs and profile-matrix tests.

#### Phase B5: FB member visibility compatibility (removes 10 errors)

Decision required before implementation:

- **Recommended for XAE compatibility:** add a TwinCAT/default-profile feature allowing external
  access to default `VAR` FB members, keeping `iec-3`/`--strict` refusal and existing strict tests.
- Alternative: change the project to expose `FB_Axis.fCurrentPosition` and `FB_Axis.stStatus`
  through properties or `VAR PUBLIC`.

If compiler-side, update the feature registry/profile/docs and add positive, `--dialect iec-3`
refusal and profile-matrix tests.

### Workstream C — Project source cleanup (removes 1 error)

- Remove the duplicate `bBusy => bBusy` line in `P_XML.TcPOU` root impl:17, or explicitly decide to
  downgrade duplicate named arguments to a warning in the TwinCAT compatibility profile.

### Verification

- Add compact ST regression tests for every compiler fix; do not commit the full XAE project.
- Run the Toolkit check over the extracted project with patched/new stub packs and verify only
  missing-library diagnostics remain (or zero once those packs exist).
- Run `npm run lint`, `npm run format:check`, `npm run typecheck`, `npm run check:purity`,
  targeted tests, `npm run docs:dialect:check` when dialect features change, and the full
  `npm run test:coverage` gate.
- Update `HANDOFF.md` as each phase merges.

## Open decisions

1. Whether to fix FB `VAR` external visibility in the compiler compatibility profile or change the
   project to use properties/`VAR PUBLIC`.
2. Whether duplicate named arguments remain errors (project cleanup) or become warnings under the
   TwinCAT profile.
3. Whether missing Visu and `Tc2_XmlDataSrv` stubs are supplied or remain excluded/filtered.
