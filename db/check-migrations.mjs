// Guards db/migrations numbering. Run by CI (job "migrations") and by hand: node db/check-migrations.mjs
//
// The runner (services/api/scripts/migrate.mjs) applies the files once each in FILENAME order, so two files with the same number still run,
// but their order is then only alphabetical. Parallel branches created exactly that more than once, so this check:
//   * every file is named NNN_snake_case.sql,
//   * the numbers have no gaps,
//   * a number may be used twice ONLY if it is in KNOWN_DUPLICATES below (already applied in production, never rename those files:
//     the runner remembers applied files by name),
//   * every NEW migration therefore needs the next free number. If two branches collide, the one merged second renames its file.
import fs from "node:fs";
import path from "node:path";

const KNOWN_DUPLICATES = new Set(["017", "022", "026"]);
const dir = path.resolve(import.meta.dirname, process.argv[2] ?? "migrations");
const files = fs.readdirSync(dir).filter((f) => f.endsWith(".sql")).sort();
const problems = [];

for (const f of files) if (!/^\d{3}_[a-z0-9_]+\.sql$/.test(f)) problems.push(`bad name: ${f} (use NNN_snake_case.sql)`);

const byNumber = new Map();
for (const f of files) {
  const n = f.slice(0, 3);
  byNumber.set(n, [...(byNumber.get(n) ?? []), f]);
}
for (const [n, list] of byNumber) {
  if (list.length > 1 && !KNOWN_DUPLICATES.has(n)) problems.push(`number ${n} is used by ${list.length} files: ${list.join(", ")} (rename the newer one to the next free number)`);
}
const nums = [...byNumber.keys()].map(Number).filter(Number.isFinite).sort((a, b) => a - b);
for (let i = 1; i < nums.length; i++) {
  if (nums[i] - nums[i - 1] > 1) problems.push(`gap in numbering between ${String(nums[i - 1]).padStart(3, "0")} and ${String(nums[i]).padStart(3, "0")}`);
}

if (problems.length) {
  console.error("Migration check FAILED:\n - " + problems.join("\n - "));
  process.exit(1);
}
console.log(`Migration check OK: ${files.length} files, last number ${String(nums.at(-1)).padStart(3, "0")}.`);
