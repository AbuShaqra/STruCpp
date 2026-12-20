// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * Typed feature gates and refusal messages shared by every compiler phase.
 * Callers pass the registry descriptor (`FEATURES.<id>`) rather than a raw
 * feature id string, so registry renaming stays a compile error.
 */

import type { FeatureDef } from "./types.js";

/** True when `feature` is enabled in `features`; an absent set enables nothing. */
export function hasFeature(
  features: ReadonlySet<string> | undefined,
  feature: FeatureDef,
): boolean {
  return features?.has(feature.id) === true;
}

/** `<construct> needs the feature <id>`, plus the loaded profiles that have it. */
export function featureRefusalMessage(
  feature: FeatureDef,
  construct: string,
  profiles: readonly string[] = [],
): string {
  const message = `${construct} needs the feature ${feature.id}`;
  return profiles.length > 0
    ? `${message} (profiles: ${profiles.join(", ")})`
    : message;
}
