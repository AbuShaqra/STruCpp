// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2025 Autonomy®
/**
 * Dialect entry point: re-exports the feature registry, built-in profiles and
 * profile resolution. See docs/DIALECTS.md.
 */

export { FEATURES, KNOWN_FEATURES } from "./dialect/features.js";
export type { FeatureId } from "./dialect/features.js";
export {
  DEFAULT_FEATURES,
  DEFAULT_PROFILE,
  IEC_PROFILE,
} from "./dialect/profiles.js";
export {
  DialectError,
  profilesWithFeature,
  resolveDialect,
} from "./dialect/resolve.js";
export { featureRefusalMessage, hasFeature } from "./dialect/gates.js";
export type {
  DialectIO,
  DialectProfile,
  DialectRequest,
  FeatureDef,
  ResolvedDialect,
} from "./dialect/types.js";
