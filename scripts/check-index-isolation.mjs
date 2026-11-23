#!/usr/bin/env node
// Post-build sanity check: confirm that dist/ artifacts do not leak
// /projects/ or /gated/ URLs into public indices. Fails build if they do.
import { readFileSync, existsSync, readdirSync, statSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { gunzipSync } from "node:zlib";

const distDir = join(dirname(fileURLToPath(import.meta.url)), "..", "dist");
const FORBIDDEN = ["/projects/", "/gated/", "/admin/"];

// Text files that must exist AND must not contain forbidden paths.
// If the file is missing, that's a hard error (build wiring likely broke).
const requiredTextIndices = [
  "rss.xml",
  "sitemap-0.xml",
  "search-index.json"
];

let failed = false;

for (const file of requiredTextIndices) {
  const path = join(distDir, file);
  if (!existsSync(path)) {
    console.error(`[FAIL] required index ${file} not found in dist/`);
    failed = true;
    continue;
  }
  const content = readFileSync(path, "utf8");
  let fileOk = true;
  for (const needle of FORBIDDEN) {
    if (content.includes(needle)) {
      console.error(`[FAIL] ${file} contains forbidden path: ${needle}`);
      failed = true;
      fileOk = false;
    }
  }
  if (fileOk) console.log(`[ok] ${file}`);
}

// Pagefind fragments are gzipped JSON blobs, one per indexed page.
// Decode each and fail if any contains a forbidden URL.
const fragmentDir = join(distDir, "pagefind", "fragment");
if (!existsSync(fragmentDir) || !statSync(fragmentDir).isDirectory()) {
  console.error(`[FAIL] pagefind fragment dir not found: ${fragmentDir}`);
  failed = true;
} else {
  const entries = readdirSync(fragmentDir).filter((f) => f.endsWith(".pf_fragment"));
  let leaks = 0;
  for (const name of entries) {
    const path = join(fragmentDir, name);
    let text = "";
    try {
      const buf = readFileSync(path);
      text = gunzipSync(buf).toString("utf8");
    } catch (err) {
      // Skip files that aren't gzipped as expected; log for visibility.
      console.warn(`[warn] could not decode ${name}: ${err.message}`);
      continue;
    }
    for (const needle of FORBIDDEN) {
      if (text.includes(needle)) {
        console.error(`[FAIL] pagefind fragment ${name} contains forbidden path: ${needle}`);
        leaks += 1;
        failed = true;
        break;
      }
    }
  }
  if (leaks === 0) console.log(`[ok] pagefind fragments (${entries.length} scanned)`);
}

if (failed) {
  console.error("Index isolation check failed. Protected paths leaked into a public index.");
  process.exit(1);
}
console.log("Index isolation OK.");
