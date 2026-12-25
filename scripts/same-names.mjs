// Windows and macOS see no difference between LibraryNotes.tsx and libraryNotes.ts in an import,
// so such a pair builds on Linux only. This check fails when the repository has one.
import { execFileSync } from "node:child_process";

const files = execFileSync("git", ["ls-files", "-z"], { encoding: "utf8" }).split("\0");
const seen = new Map();
const pairs = [];
for (const file of files) {
  const name = file.replace(/(?<!\.d)\.(tsx?|mjs|cjs|js)$/, "");
  const key = name.toLowerCase();
  const other = seen.get(key);
  if (other !== undefined && other.name !== name) pairs.push(`${other.file} and ${file}`);
  else seen.set(key, { name, file });
}
if (pairs.length > 0) {
  console.error("These names differ only in capital letters:\n" + pairs.join("\n"));
  process.exit(1);
}
