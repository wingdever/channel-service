// Boundary gate: this repo must stand alone.
//
// The extraction is only worth anything if channel-service never reaches back
// into the agent checkout. A relative import that climbs out of the repo, or a
// leftover `channels/…` / `lib/agent-profile` reference, is a silent re-coupling
// that no test would catch. Run in CI before tests.

import fs from "node:fs";
import path from "node:path";

const ROOT = path.resolve(new URL("..", import.meta.url).pathname);
const SCAN = ["packages", "services", "test"];
const FORBIDDEN = [
  /from\s+"\.\.[^"]*\/\.\.[^"]*\/[^"]*"/, // climbs above the repo root
  /from\s+"[^"]*\/(channels|accounts)\//,
  /from\s+"[^"]*agent-profile[^"]*"/,
];

function walk(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === "node_modules") continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, out);
    else if (entry.name.endsWith(".js") || entry.name.endsWith(".mjs")) out.push(full);
  }
  return out;
}

const problems = [];
let scanned = 0;
for (const target of SCAN) {
  const dir = path.join(ROOT, target);
  if (!fs.existsSync(dir)) continue;
  for (const file of walk(dir)) {
    scanned++;
    const src = fs.readFileSync(file, "utf8");
    for (const rule of FORBIDDEN) {
      const match = src.match(rule);
      if (match) problems.push(`${path.relative(ROOT, file)}: ${match[0]}`);
    }
  }
}

// Each workspace package may only depend on lower layers.
const ALLOWED = {
  contract: [],
  "platform-kit": [],
  host: ["contract", "platform-kit"],
  "driver-qq": ["contract", "platform-kit"],
  "driver-feishu": ["contract", "platform-kit"],
  "driver-yunhu": ["contract", "platform-kit"],
  admin: ["contract", "platform-kit", "host"],
};
for (const [pkg, allowed] of Object.entries(ALLOWED)) {
  const dir = path.join(ROOT, "packages", pkg);
  if (!fs.existsSync(dir)) continue;
  for (const file of walk(dir)) {
    const src = fs.readFileSync(file, "utf8");
    for (const m of src.matchAll(/@channel-service\/([a-z-]+)/g)) {
      const dep = m[1];
      if (dep !== pkg && !allowed.includes(dep)) {
        problems.push(`${path.relative(ROOT, file)}: package "${pkg}" must not depend on "${dep}"`);
      }
    }
  }
}

if (problems.length) {
  console.error(`boundary violations (${problems.length}):`);
  for (const p of problems) console.error("  " + p);
  process.exit(1);
}
console.log(`boundaries ok (${scanned} files)`);