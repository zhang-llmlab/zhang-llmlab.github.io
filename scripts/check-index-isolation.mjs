#!/usr/bin/env node
// Post-build sanity check: confirm that dist/ artifacts do not leak
// /projects/ or /gated/ URLs into public indices. Fails build if they do.
import { readFileSync, existsSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const distDir = join(dirname(fileURLToPath(import.meta.url)), "..", "dist");

const checks = [
  { file: "rss.xml", forbidden: ["/projects/", "/gated/"] },
  { file: "sitemap-0.xml", forbidden: ["/projects/", "/gated/"] },
  { file: "search-index.json", forbidden: ["/projects/", "/gated/"] }
];

let failed = false;
for (const { file, forbidden } of checks) {
  const path = join(distDir, file);
  if (!existsSync(path)) {
    console.warn(`[skip] ${file} not found`);
    continue;
  }
  const content = readFileSync(path, "utf8");
  for (const needle of forbidden) {
    if (content.includes(needle)) {
      console.error(`[FAIL] ${file} contains forbidden path: ${needle}`);
      failed = true;
    }
  }
  if (!failed) console.log(`[ok] ${file}`);
}

if (failed) {
  console.error("Index isolation check failed. Protected paths leaked into a public index.");
  process.exit(1);
}
console.log("Index isolation OK.");
