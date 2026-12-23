// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * Keyword token table: ordered keyword tokens and their name/feature metadata.
 * `src/frontend/lexer.ts` builds tokens from this table; the parser reads the
 * contextual flags rather than maintaining its own token lists.
 */

import type { FeatureId } from "./features.js";

export interface KeywordSpec {
  /** Token name, also the exported token constant in the lexer. */
  readonly name: string;
  /** Chevrotain lexer pattern. */
  readonly pattern: RegExp;
  /** Feature that enables the syntax this keyword introduces, when specific. */
  readonly feature?: FeatureId;
  /** Feature needed to use this keyword as an ordinary name, when specific. */
  readonly nameFeature?: FeatureId;
  /** Accepted as a name by the parser's `identifierOrKeyword` rule. */
  readonly contextual?: boolean;
  /** A name where no declaration can start (`keyword-names.ts`), not a parser choice. */
  readonly nameByPosition?: boolean;
  /** Acts as an Identifier through Chevrotain CATEGORIES. */
  readonly identifierCategory?: boolean;
  /** Operator keyword that cannot stand as a CASE label operand. */
  readonly operator?: boolean;
}

/** Keywords in lexer priority order (before Identifier). */
export const KEYWORD_SPECS: readonly KeywordSpec[] = [
  { name: "END_PROGRAM", pattern: /END_PROGRAM/i },
  { name: "END_FUNCTION_BLOCK", pattern: /END_FUNCTION_BLOCK/i },
  { name: "END_FUNCTION", pattern: /END_FUNCTION/i },
  { name: "END_CONFIGURATION", pattern: /END_CONFIGURATION/i },
  { name: "END_RESOURCE", pattern: /END_RESOURCE/i },
  { name: "END_STRUCT", pattern: /END_STRUCT/i },
  { name: "END_TYPE", pattern: /END_TYPE/i },
  { name: "END_VAR", pattern: /END_VAR/i },
  { name: "END_IF", pattern: /END_IF/i },
  { name: "END_CASE", pattern: /END_CASE/i },
  { name: "END_FOR", pattern: /END_FOR/i },
  { name: "END_WHILE", pattern: /END_WHILE/i },
  { name: "END_REPEAT", pattern: /END_REPEAT/i },
  { name: "FUNCTION_BLOCK", pattern: /FUNCTION_BLOCK/i },
  { name: "FUNCTION", pattern: /FUNCTION/i },
  {
    name: "PROGRAM",
    pattern: /PROGRAM/i,
    nameByPosition: true,
    nameFeature: "contextual_keyword_names",
  },
  {
    name: "CONFIGURATION",
    pattern: /CONFIGURATION/i,
    nameByPosition: true,
    nameFeature: "contextual_keyword_names",
  },
  {
    name: "RESOURCE",
    pattern: /RESOURCE/i,
    nameByPosition: true,
    nameFeature: "contextual_keyword_names",
  },
  { name: "VAR_INPUT", pattern: /VAR_INPUT/i },
  { name: "VAR_OUTPUT", pattern: /VAR_OUTPUT/i },
  { name: "VAR_IN_OUT", pattern: /VAR_IN_OUT/i },
  { name: "VAR_EXTERNAL", pattern: /VAR_EXTERNAL/i },
  { name: "VAR_GLOBAL", pattern: /VAR_GLOBAL/i },
  { name: "VAR_TEMP", pattern: /VAR_TEMP/i },
  { name: "VAR_INST", pattern: /VAR_INST/i, feature: "var_inst" },
  { name: "VAR_STAT", pattern: /VAR_STAT/i, feature: "var_stat" },
  { name: "VAR", pattern: /VAR/i },
  { name: "CONSTANT", pattern: /CONSTANT/i },
  { name: "RETAIN", pattern: /RETAIN/i },
  {
    name: "NON_RETAIN",
    pattern: /NON_RETAIN/i,
    nameByPosition: true,
    nameFeature: "contextual_keyword_names",
  },
  { name: "PERSISTENT", pattern: /PERSISTENT/i },
  {
    name: "TYPE",
    pattern: /TYPE/i,
    nameByPosition: true,
    nameFeature: "contextual_keyword_names",
  },
  { name: "STRUCT", pattern: /STRUCT/i },
  { name: "ARRAY", pattern: /ARRAY/i },
  { name: "OF", pattern: /OF/i },
  { name: "AT", pattern: /AT/i },
  {
    name: "TASK",
    pattern: /TASK/i,
    contextual: true,
    identifierCategory: true,
    nameFeature: "contextual_keyword_names",
  },
  {
    name: "WITH",
    pattern: /WITH/i,
    contextual: true,
    nameFeature: "contextual_keyword_names",
  },
  {
    name: "ON",
    pattern: /ON/i,
    contextual: true,
    nameFeature: "contextual_keyword_names",
  },
  { name: "IF", pattern: /IF/i },
  { name: "THEN", pattern: /THEN/i },
  { name: "ELSIF", pattern: /ELSIF/i },
  { name: "ELSE", pattern: /ELSE/i },
  { name: "CASE", pattern: /CASE/i },
  { name: "FOR", pattern: /FOR/i },
  { name: "TO", pattern: /TO/i },
  { name: "BY", pattern: /BY/i },
  { name: "DO", pattern: /DO/i },
  { name: "WHILE", pattern: /WHILE/i },
  { name: "REPEAT", pattern: /REPEAT/i },
  { name: "UNTIL", pattern: /UNTIL/i },
  { name: "EXIT", pattern: /EXIT/i },
  {
    name: "CONTINUE",
    pattern: /CONTINUE/i,
    contextual: true,
    nameFeature: "contextual_keyword_names",
  },
  { name: "RETURN", pattern: /RETURN/i },
  { name: "TRUE", pattern: /TRUE/i },
  { name: "FALSE", pattern: /FALSE/i },
  {
    name: "AND_THEN",
    pattern: /AND_THEN/i,
    feature: "short_circuit_boolean_ops",
    contextual: true,
    identifierCategory: true,
    nameFeature: "contextual_keyword_names",
    operator: true,
  },
  {
    name: "OR_ELSE",
    pattern: /OR_ELSE/i,
    feature: "short_circuit_boolean_ops",
    contextual: true,
    identifierCategory: true,
    nameFeature: "contextual_keyword_names",
    operator: true,
  },
  {
    name: "AND",
    pattern: /AND/i,
    contextual: true,
    nameFeature: "contextual_keyword_names",
    operator: true,
  },
  {
    name: "OR",
    pattern: /OR/i,
    contextual: true,
    nameFeature: "contextual_keyword_names",
    operator: true,
  },
  {
    name: "XOR",
    pattern: /XOR/i,
    contextual: true,
    nameFeature: "contextual_keyword_names",
    operator: true,
  },
  {
    name: "NOT",
    pattern: /NOT/i,
    contextual: true,
    nameFeature: "contextual_keyword_names",
    operator: true,
  },
  {
    name: "MOD",
    pattern: /MOD/i,
    contextual: true,
    nameFeature: "contextual_keyword_names",
    operator: true,
  },
  {
    name: "REFERENCE_TO",
    pattern: /REFERENCE(?:_|\s+)TO/i,
    feature: "reference_to",
  },
  { name: "REF_TO", pattern: /REF_TO/i },
  { name: "POINTER", pattern: /POINTER/i, feature: "pointer_to" },
  { name: "DREF", pattern: /DREF/i },
  {
    name: "REF",
    pattern: /REF/i,
    contextual: true,
    identifierCategory: true,
    nameFeature: "contextual_keyword_names",
  },
  {
    name: "NULL",
    pattern: /NULL/i,
    nameByPosition: true,
    nameFeature: "contextual_keyword_names",
  },
  { name: "__NEW", pattern: /__NEW/i, feature: "dynamic_memory" },
  { name: "__DELETE", pattern: /__DELETE/i, feature: "dynamic_memory" },
  { name: "END_METHOD", pattern: /END_METHOD/i },
  {
    name: "ACTION",
    pattern: /ACTION/i,
    feature: "st_actions",
    contextual: true,
    nameFeature: "contextual_keyword_names",
  },
  { name: "END_ACTION", pattern: /END_ACTION/i, feature: "st_actions" },
  { name: "END_INTERFACE", pattern: /END_INTERFACE/i },
  { name: "END_PROPERTY", pattern: /END_PROPERTY/i },
  { name: "END_GET", pattern: /END_GET/i },
  { name: "END_SET", pattern: /END_SET/i },
  {
    name: "METHOD",
    pattern: /METHOD/i,
    nameByPosition: true,
    nameFeature: "contextual_keyword_names",
  },
  {
    name: "INTERFACE",
    pattern: /INTERFACE/i,
    nameByPosition: true,
    nameFeature: "contextual_keyword_names",
  },
  { name: "EXTENDS", pattern: /EXTENDS/i },
  { name: "IMPLEMENTS", pattern: /IMPLEMENTS/i },
  { name: "THIS", pattern: /THIS/i },
  { name: "SUPER", pattern: /SUPER/i },
  {
    name: "PROPERTY",
    pattern: /PROPERTY/i,
    nameByPosition: true,
    nameFeature: "contextual_keyword_names",
  },
  {
    name: "ABSTRACT",
    pattern: /ABSTRACT/i,
    contextual: true,
    nameFeature: "contextual_keyword_names",
  },
  {
    name: "FINAL",
    pattern: /FINAL/i,
    contextual: true,
    nameFeature: "contextual_keyword_names",
  },
  {
    name: "OVERRIDE",
    pattern: /OVERRIDE/i,
    contextual: true,
    identifierCategory: true,
    nameFeature: "contextual_keyword_names",
  },
  { name: "PUBLIC", pattern: /PUBLIC/i },
  { name: "PRIVATE", pattern: /PRIVATE/i },
  { name: "PROTECTED", pattern: /PROTECTED/i },
];

/** Keywords declaring a feature's syntax, for registry-driven lookups. */
export function keywordSpecsForFeature(
  feature: FeatureId,
): readonly KeywordSpec[] {
  return KEYWORD_SPECS.filter((spec) => spec.feature === feature);
}
