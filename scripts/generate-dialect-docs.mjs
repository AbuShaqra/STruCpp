// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * Generate or check the Features table in docs/DIALECTS.md and the full
 * feature registry in docs/DIALECT_FEATURES.md from the built feature registry
 * (dist/dialect/features.js and profiles.js) and the profiles in dialects/.
 * Run npm run build first. Pass --check to fail instead of writing.
 */
import {
  existsSync,
  readdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const featuresPath = join(root, "dist/dialect/features.js");
const profilesPath = join(root, "dist/dialect/profiles.js");
if (!existsSync(featuresPath) || !existsSync(profilesPath)) {
  console.error("dist/dialect is missing; run npm run build first");
  process.exit(1);
}
for (const [source, built] of [
  ["src/dialect/features.ts", featuresPath],
  ["src/dialect/profiles.ts", profilesPath],
]) {
  if (statSync(join(root, source)).mtimeMs > statSync(built).mtimeMs) {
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
const { resolveDialect } = await import(
  pathToFileURL(join(root, "dist/dialect/resolve.js")).href
);

/** One column of the matrix: the strict profile, no selection, then each profile of dialects/. */
const dialects = [
  { title: "`iec-3`", ...resolveDialect({ dialect: "iec-3" }) },
  { title: "No dialect", ...resolveDialect({}) },
  ...readdirSync(join(root, "dialects"))
    .filter((file) => file.endsWith(".json"))
    .sort()
    .map((file) => {
      const path = join(root, "dialects", file);
      const { id } = JSON.parse(readFileSync(path, "utf8"));
      const resolved = resolveDialect(
        { dialect: id, dialectFiles: [path] },
        (p) => readFileSync(p, "utf8"),
      );
      return { title: `\`${id}\``, ...resolved };
    }),
];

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
  const on = dialects.map((d) => (d.features.has(id) ? "yes" : "no"));
  return [`\`${id}\``, ...on, enables, constructs];
});
/** A Markdown table with its columns padded. */
const tableOf = (header, rows) => {
  const widths = header.map((title, col) =>
    Math.max(title.length, ...rows.map((r) => r[col].length)),
  );
  const row = (cells) =>
    `| ${cells.map((cell, i) => cell.padEnd(widths[i])).join(" | ")} |`;
  return [
    row(header),
    `| ${widths.map((w) => "-".repeat(w)).join(" | ")} |`,
    ...rows.map(row),
  ].join("\n");
};
const titles = dialects.map((d) => d.title);
const overview = tableOf(
  ["", ...titles],
  [
    [
      `Features on, of ${KNOWN_FEATURES.length}`,
      ...dialects.map((d) => String(d.features.size)),
    ],
    [
      "Libraries it loads",
      ...dialects.map(
        (d) => d.libraries.map((name) => `\`${name}\``).join(", ") || "none",
      ),
    ],
  ],
);
const registrySection =
  "Generated from `FEATURES` in `src/dialect/features.ts`, `DEFAULT_PROFILE` in " +
  "`src/dialect/profiles.ts` and the profiles in `dialects/`. " +
  "Run `npm run docs:dialect` after changing one of them.\n\n" +
  `${overview}\n\n` +
  `${tableOf(["Feature", ...titles, "Enables", "Constructs"], registryRows)}\n`;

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
