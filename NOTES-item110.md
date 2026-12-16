# Item 110 recon (2026-12-15)

Three defects:
1. Mixed named+positional: checker binds positional by argument index, codegen by
   declaration-order free slots. Repro `fa(c := TRUE, i, t)` message names BOOL, codegen binds INT.
2. Library FUNCTION with VAR_OUTPUT before an ANY input: positional call refused
   "lands on its VAR_OUTPUT"; source FUNCTION of same shape builds.
3. Positional calls of library FUNCTIONs with ANY input refused "Cannot assign __SYSTEM_ANYTYPE to parameter";
   `LH(1, x)` -> C++ IEC_ANY() fails g++.

Codegen truth: `bindArgumentsByName` (src/backend/codegen.ts:17297+) — named args claim slots by
name over `params` = VAR_INPUT/VAR_OUTPUT/VAR_IN_OUT in varBlocks declaration order; positional args
fill the remaining slots in that order. `reorderNamedArguments` uses it.

Checker sites that bind positionally today (all disagree unless every positional comes first):
- boundInput (type-checker.ts:565) + callers 8917 (wrapAnyArguments), 9191 (settleBareValue), 27848
  (checkStrictArguments) — uses `position` among all params but with the *argument index*.
- refuseIntegerPointerArguments 22731 and refuseInstanceArguments 22873 — `inputs[i]`.
- thisAsAddressArguments 11710, refuseValueViewArguments 11733, refuseNarrowAddressArguments 15035 —
  `inputs[positional++]` over input-only lists (skip outputs).
- bindOutputs 20575 and refusePositionalOutputValues 15085 build claimed/free lists correctly
  (match codegen) — reference implementation to copy.
- Method check 10538 uses positional[params.length] for arity only.

Library input list: `libraryShapedFunctionInputs` (type-checker.ts:24337) drops outputs entirely and sets no
`position`; libraryFunctionDeclaration (src/library/library-methods.ts:233) builds varBlocks in manifest
order, so an output listed before an input shifts every positional argument by one. Need a full parameter
list (all directions) for library FUNCTIONs too.

Plan sketch: add full CallParameter list (name, direction, position) per call site, one
`bindCallArguments(params, args)` matching codegen, and use it everywhere above. Probe each defect
with a real build after the item-115 gate finishes.
