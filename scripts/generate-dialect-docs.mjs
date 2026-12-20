// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * Generate or check the Features table in docs/DIALECTS.md and the full
 * feature registry in docs/DIALECT_FEATURES.md from the built feature registry
 * (dist/dialect/features.js and profiles.js).
 * Run npm run build first. Pass --check to fail instead of writing.
 */
import { existsSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const featuresPath = join(root, "dist/dialect/features.js");
const profilesPath = join(root, "dist/dialect/profiles.js");
if (!existsSync(featuresPath) || !existsSync(profilesPath)) {
  console.error("dist/dialect is missing; run npm run build first");
  process.exit(1);
}
const distTime = Math.min(
  statSync(featuresPath).mtimeMs,
  statSync(profilesPath).mtimeMs,
);
for (const source of ["src/dialect/features.ts", "src/dialect/profiles.ts"]) {
  if (statSync(join(root, source)).mtimeMs > distTime) {
    console.error(
      `dist/dialect is stale (newer ${source}); run npm run build first`,
    );
    process.exit(1);
  }
}
const { FEATURES, KNOWN_FEATURES } = await import(
  pathToFileURL(featuresPath).href
);
const { DEFAULT_FEATURES } = await import(pathToFileURL(profilesPath).href);

const rows = KNOWN_FEATURES.map((id) => {
  const feature = FEATURES[id];
  const enables = `${feature.docs ?? feature.summary}${
    DEFAULT_FEATURES.has(id) ? " (default set)" : ""
  }`;
  return [`\`${id}\``, enables];
});
const widthA = Math.max("Feature".length, ...rows.map((r) => r[0].length));
const widthB = Math.max("Enables".length, ...rows.map((r) => r[1].length));
const line = (a, b) => `| ${a.padEnd(widthA)} | ${b.padEnd(widthB)} |`;
const table = [
  line("Feature", "Enables"),
  `| ${"-".repeat(widthA)} | ${"-".repeat(widthB)} |`,
  ...rows.map((r) => line(r[0], r[1])),
].join("\n");
const section = `## Features\n\nThe table is generated from \`FEATURES\` in \`src/dialect/features.ts\`; the \`(default set)\` marker comes from \`DEFAULT_PROFILE\` in \`src/dialect/profiles.ts\`. Run \`npm run docs:dialect\` after changing the registry.\n\n${table}\n\n`;

const docPath = join(root, "docs/DIALECTS.md");
const doc = readFileSync(docPath, "utf8");
const startMark = "## Features\n";
const start = doc.indexOf(startMark);
const end = doc.indexOf("\n### ", start);
if (start < 0 || end < 0) {
  console.error("docs/DIALECTS.md: Features section not found");
  process.exit(1);
}
const updated = doc.slice(0, start) + section + doc.slice(end + 1);

const registryRows = KNOWN_FEATURES.map((id) => {
  const feature = FEATURES[id];
  const enables = (feature.docs ?? feature.summary).replaceAll(
    "](#",
    "](DIALECTS.md#",
  );
  const constructs = feature.constructs.map((c) => `\`${c}\``).join(", ");
  return [`\`${id}\``, DEFAULT_FEATURES.has(id) ? "yes" : "no", enables, constructs];
});
const regWidths = [0, 1, 2, 3].map((col) =>
  Math.max(
    ["Feature", "Default set", "Enables", "Constructs"][col].length,
    ...registryRows.map((r) => r[col].length),
  ),
);
const regLine = (cells) =>
  `| ${cells.map((cell, i) => cell.padEnd(regWidths[i])).join(" | ")} |`;
const regTable = [
  regLine(["Feature", "Default set", "Enables", "Constructs"]),
  `| ${regWidths.map((w) => "-".repeat(w)).join(" | ")} |`,
  ...registryRows.map(regLine),
].join("\n");
const registrySection =
  `Generated from \`FEATURES\` in \`src/dialect/features.ts\` ` +
  `(${KNOWN_FEATURES.length} features; ${DEFAULT_FEATURES.size} in the default set). ` +
  "`Default set` is `yes` when `DEFAULT_PROFILE` in `src/dialect/profiles.ts` includes the id. " +
  "Run `npm run docs:dialect` after changing the registry.\n\n" +
  `${regTable}\n`;

const registryPath = join(root, "docs/DIALECT_FEATURES.md");
const registryDoc = readFileSync(registryPath, "utf8");
const registryStartMark = "<!-- DIALECT_FEATURE_REGISTRY_START -->";
const registryEndMark = "<!-- DIALECT_FEATURE_REGISTRY_END -->";
const registryStart = registryDoc.indexOf(registryStartMark);
const registryEnd = registryDoc.indexOf(registryEndMark, registryStart);
if (registryStart < 0 || registryEnd < 0) {
  console.error(
    "docs/DIALECT_FEATURES.md: feature registry markers not found",
  );
  process.exit(1);
}
const updatedRegistry =
  registryDoc.slice(0, registryStart + registryStartMark.length) +
  "\n" +
  registrySection +
  registryDoc.slice(registryEnd);

if (process.argv.includes("--check")) {
  let stale = false;
  if (updated !== doc) {
    console.error(
      "docs/DIALECTS.md: Features table does not match the registry; run npm run docs:dialect",
    );
    stale = true;
  }
  if (updatedRegistry !== registryDoc) {
    console.error(
      "docs/DIALECT_FEATURES.md: feature registry does not match the registry; run npm run docs:dialect",
    );
    stale = true;
  }
  if (stale) process.exit(1);
} else {
  if (updated !== doc) writeFileSync(docPath, updated);
  if (updatedRegistry !== registryDoc) {
    writeFileSync(registryPath, updatedRegistry);
  }
}
