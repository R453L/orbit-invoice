#!/usr/bin/env node
// Publish gate: scan every file that would go into the public repository
// for secret shaped strings. Prints file and rule only, never the value.
// Zero dependencies. Exit 1 on any hit, so CI fails before a leak ships.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(fileURLToPath(new URL(".", import.meta.url)), "..");
// Mirrors .gitignore: internal notes and runtime data never publish.
const SKIP_DIRS = new Set([".git", "node_modules", "data"]);
const SKIP_FILES = new Set(["ELIGIBILITY.md"]);
const SKIP_RE = [/^AUDIT-.*\.md$/, /\.mp4$/, /\.png$/, /\.tmp$/, /^\.env(\.(?!example$).*)?$/];
const RULES = [
  ["stellar-secret-seed", /\bS[A-Z2-7]{55}\b/],
  ["private-key-block", /-----BEGIN [A-Z ]*PRIVATE KEY-----/],
  ["aws-access-key", /\bAKIA[0-9A-Z]{16}\b/],
  ["github-token", /\b(ghp|gho|github_pat)_[A-Za-z0-9_]{20,}\b/],
  ["openai-style-key", /\bsk-[A-Za-z0-9_-]{20,}\b/],
  ["bearer-token", /Bearer\s+[A-Za-z0-9._-]{24,}/],
  ["assigned-secret", /(api[_-]?key|access[_-]?token|client[_-]?secret|password)\s*[:=]\s*["'][^"']{8,}["']/i],
];

let scanned = 0;
const hits = [];
function walk(dir) {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    const rel = relative(ROOT, path);
    if (statSync(path).isDirectory()) {
      if (!SKIP_DIRS.has(name)) walk(path);
      continue;
    }
    if (SKIP_FILES.has(name) || SKIP_RE.some((re) => re.test(name))) continue;
    if (rel === "scripts/secret-scan.mjs") continue; // the rules themselves
    scanned += 1;
    const text = readFileSync(path, "utf8");
    for (const [rule, re] of RULES) if (re.test(text)) hits.push(`${rel}: ${rule}`);
  }
}
walk(ROOT);
if (hits.length) {
  console.error(`secret scan FAILED, ${hits.length} hit(s), values not printed:`);
  for (const hit of hits) console.error("  " + hit);
  process.exit(1);
}
console.log(`secret scan clean: ${scanned} publishable files, ${RULES.length} rules, 0 hits`);
