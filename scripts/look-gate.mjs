#!/usr/bin/env node
/**
 * The look gate: `LOOK=1 node scripts/look-gate.mjs [--base <ref>] [--workers <n>]`.
 *
 * Takes every still of apps/web/e2e/look.e2e.ts on the base commit (the merge base with
 * origin/main unless `--base` names one) and compares the branch's stills with them at 0 pixels.
 * The base runs in a temporary worktree with this branch's spec, the files it imports and the
 * Playwright config copied in (with every file of
 * apps/web/e2e/look/, which the spec reads as a folder), so both runs use the same spec byte for byte. The base stills are
 * kept in .look/base/<sha>/, so later runs build only the branch. `--workers` is Playwright's.
 *
 * Writes .look/report.md (both commits, both dist hashes, the shot count, each differing shot)
 * and the differing shots' images in .look/head/. Exits 0 when every test of the spec ran, nothing
 * but a still failed, every differing shot is listed in a file of apps/web/e2e/look-allow/ and
 * every listed shot still differs, else 1.
 */
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { createServer } from "node:net";
import { dirname, join, relative, resolve } from "node:path";

const SPEC = "apps/web/e2e/look.e2e.ts";
/** The screens of each area: the spec reads the whole folder. */
const SCREENS = "apps/web/e2e/look";
const CONFIG = "apps/web/playwright.config.ts";
/** One list of allowed shots for each change. */
const ALLOW = "apps/web/e2e/look-allow";
/**
 * Both builds carry the same commit id, so it cannot show as a difference, and both are the build
 * of the browser tests, whose demo has a day of Today for `?day=`.
 */
const BUILD_ENV = { VUURTOREN_COMMIT: "look", VITE_ELEMENTS: "1" };

const git = (...args) => execFileSync("git", args, { encoding: "utf8" }).trim();
const repo = git("rev-parse", "--show-toplevel");
const look = join(repo, ".look");

function arg(name) {
  const i = process.argv.indexOf(name);
  return i === -1 ? undefined : process.argv[i + 1];
}

/** Playwright's worker count from `--workers`, as its own arguments. */
function workerArgs() {
  if (!process.argv.includes("--workers")) return [];
  const n = arg("--workers") ?? "";
  if (!/^[1-9]\d*$/.test(n)) throw new Error("--workers needs a number of 1 or more");
  return ["--workers", n];
}

/** Run a command, its output shown; stop the gate when it fails. */
function run(cmd, args, cwd, env = {}) {
  console.log(`\n$ ${cmd} ${args.join(" ")}   (in ${relative(repo, cwd) || "."})`);
  const r = spawnSync(cmd, args, { cwd, stdio: "inherit", env: { ...process.env, ...env } });
  return r.status ?? 1;
}

function mustRun(cmd, args, cwd, env = {}) {
  const status = run(cmd, args, cwd, env);
  if (status !== 0) throw new Error(`${cmd} ${args.join(" ")} failed (exit ${status})`);
}

/** A free TCP port for one run's preview server. */
function freePort() {
  return new Promise((done, fail) => {
    const s = createServer();
    s.once("error", fail);
    s.listen(0, () => {
      const { port } = s.address();
      s.close(() => done(port));
    });
  });
}

/** Every file under `dir`, relative to it, sorted. */
function filesUnder(dir, base = dir) {
  return readdirSync(dir, { withFileTypes: true })
    .flatMap((e) =>
      e.isDirectory() ? filesUnder(join(dir, e.name), base) : [relative(base, join(dir, e.name))],
    )
    .sort();
}

/** sha256 over the sorted file list of a dist folder and each file's contents. */
function distHash(dist) {
  const hash = createHash("sha256");
  for (const f of filesUnder(dist)) {
    hash.update(f);
    hash.update("\0");
    hash.update(readFileSync(join(dist, f)));
    hash.update("\0");
  }
  return hash.digest("hex");
}

/** The spec, the screens it reads and every file they import by a relative path, followed through those files too. */
function specFiles() {
  const out = new Set();
  const visit = (file) => {
    if (out.has(file)) return;
    out.add(file);
    const text = readFileSync(join(repo, file), "utf8");
    for (const m of text.matchAll(/(?:from|import)\s*\(?\s*["'](\.{1,2}\/[^"']+)["']/g)) {
      const target = relative(repo, resolve(dirname(join(repo, file)), m[1]));
      const ts = target.replace(/\.js$/, ".ts");
      visit(existsSync(join(repo, ts)) ? ts : target);
    }
  };
  visit(SPEC);
  for (const f of filesUnder(join(repo, SCREENS))) visit(`${SCREENS}/${f}`);
  return [...out, CONFIG];
}

/** The Playwright version and the Chromium build it drives (its folder names the revision). */
function browserVersion(root = repo) {
  // In a node of its own: Playwright refuses to be loaded twice in one process (head and base).
  const [version, chromium] = execFileSync(
    process.execPath,
    [
      "-e",
      'const need = require("node:module").createRequire(process.cwd() + "/package.json");' +
        'console.log(need("@playwright/test/package.json").version);' +
        'console.log(need("@playwright/test").chromium.executablePath());',
    ],
    { cwd: join(root, "apps/web"), encoding: "utf8" },
  )
    .trim()
    .split("\n");
  return `playwright ${version}, ${relative(dirname(dirname(dirname(chromium))), chromium)}`;
}

/**
 * sha256 over the spec files' names and contents, as they are on the branch, and the browser: a
 * new spec or a new Chromium retakes the base stills.
 */
function specHash(files) {
  const hash = createHash("sha256");
  hash.update(`${browserVersion()}\0`);
  for (const f of files)
    hash
      .update(`${f}\0`)
      .update(readFileSync(join(repo, f)))
      .update("\0");
  return hash.digest("hex");
}

/** Build the web app in `root` and return its dist hash. */
function build(root) {
  // From an empty dist: a build restored from turbo's cache adds its files to what is there, so
  // an earlier build's chunks would stay in the hash.
  rmSync(join(root, "apps/web/dist"), { recursive: true, force: true });
  mustRun("pnpm", ["exec", "turbo", "run", "build", "--filter=@app/web"], root, BUILD_ENV);
  return distHash(join(root, "apps/web/dist"));
}

/** How many tests the look spec has in `root`, as Playwright lists them without running any. */
function testCount(root) {
  const json = execFileSync(
    "pnpm",
    ["exec", "playwright", "test", "look.e2e.ts", "--list", "--reporter", "json"],
    {
      cwd: join(root, "apps/web"),
      encoding: "utf8",
      maxBuffer: 1 << 28,
      env: { ...process.env, LOOK: "1", PLAYWRIGHT_JSON_OUTPUT_NAME: "" },
    },
  );
  const count = [...testsOf({ suites: JSON.parse(json).suites })].length;
  if (count === 0) throw new Error("Playwright lists no test in the look spec");
  return count;
}

/**
 * Run the look spec in `root` against `lookDir`; returns the exit code, the JSON results and why
 * the run says nothing about the stills (empty when every test of the spec ran).
 */
async function shoot(root, lookDir, out, update) {
  const count = testCount(root);
  rmSync(out, { recursive: true, force: true });
  mkdirSync(out, { recursive: true });
  const json = join(out, "results.json");
  const status = run(
    "pnpm",
    [
      "exec",
      "playwright",
      "test",
      "look.e2e.ts",
      `--update-snapshots=${update ? "all" : "none"}`,
      "--output",
      join(out, "test-results"),
      ...workerArgs(),
      "--reporter",
      "line,json",
    ],
    join(root, "apps/web"),
    {
      LOOK: "1",
      LOOK_DIR: lookDir,
      E2E_PORT: String(await freePort()),
      PLAYWRIGHT_JSON_OUTPUT_NAME: json,
    },
  );
  const results = existsSync(json) ? JSON.parse(readFileSync(json, "utf8")) : null;
  return { status, results, broken: brokenRun(status, results, count) };
}

/** An error of Playwright's without its colors. */
const said = (e) =>
  // eslint-disable-next-line no-control-regex
  (e?.message ?? "failed").replace(/\x1b\[[0-9;]*m/g, "");
const firstLine = (e) => said(e).split("\n")[0];

/** Why a run cannot be trusted: no results, an error outside the tests, or tests that did not run. */
function brokenRun(status, results, count) {
  if (!results) return [`The look spec gave no results (exit ${status}).`];
  const broken = (results.errors ?? []).map(
    (e) => `Playwright stopped with an error: ${firstLine(e)}`,
  );
  const tests = [...testsOf({ suites: results.suites })];
  const ran = tests.filter(({ t }) => {
    const last = t.results.at(-1);
    return last && last.status !== "skipped" && last.status !== "interrupted";
  }).length;
  if (ran !== count) broken.push(`${ran} of the ${count} tests of the look spec ran.`);
  const failed = tests.some(({ t }) => t.status !== "expected" && t.status !== "skipped");
  if (status !== 0 && !failed && broken.length === 0)
    broken.push(`Playwright failed (exit ${status}) with no failed test.`);
  return broken;
}

/** Every test result of a Playwright JSON report. */
function* testsOf(suite) {
  for (const spec of suite.specs ?? []) for (const t of spec.tests) yield { spec, t };
  for (const s of suite.suites ?? []) yield* testsOf(s);
}

/**
 * The allowed shots of every `*.txt` in ALLOW: `<shot name> <reason>` per line; `#` starts a
 * comment. A shot's value keeps the file that lists it.
 */
function allowList() {
  const dir = join(repo, ALLOW);
  const allowed = new Map();
  if (!existsSync(dir)) return allowed;
  for (const f of filesUnder(dir).filter((f) => f.endsWith(".txt"))) {
    const file = `${ALLOW}/${f}`;
    for (const raw of readFileSync(join(repo, file), "utf8").split("\n")) {
      const line = raw.replace(/#.*/, "").trim();
      if (!line) continue;
      const [name, ...reason] = line.split(/\s+/);
      if (reason.length === 0) throw new Error(`${file}: "${name}" has no reason`);
      allowed.set(name.replace(/\.png$/, ""), { file, reason: reason.join(" ") });
    }
  }
  return allowed;
}

async function main() {
  workerArgs(); // A wrong number stops the gate before the builds.
  const baseRef = arg("--base");
  const baseSha = baseRef
    ? git("rev-parse", `${baseRef}^{commit}`)
    : git("merge-base", "HEAD", "origin/main");
  const headSha = git("rev-parse", "HEAD");
  const dirty = git("status", "--porcelain") !== "";
  const baseDir = join(look, "base", baseSha);
  const doneFile = join(baseDir, "done.json");
  mkdirSync(look, { recursive: true });

  // The base stills, unless a complete set for this commit, taken by this same spec, is kept.
  const files = specFiles();
  const spec = specHash(files);
  const kept = existsSync(doneFile) ? JSON.parse(readFileSync(doneFile, "utf8")) : null;
  let baseDist;
  let baseBrowser;
  if (kept?.spec === spec && kept.browser) {
    baseDist = kept.dist;
    baseBrowser = kept.browser;
    console.log(`Base stills for ${baseSha} are kept in ${relative(repo, baseDir)}.`);
  } else {
    // On the same disk as the pnpm store, so the install links instead of copying.
    const tree = mkdtempSync(join(look, "worktree-"));
    const partial = `${baseDir}.partial`;
    try {
      mustRun("git", ["worktree", "add", "--detach", tree, baseSha], repo);
      // The spec reads this folder whole: a file only the base has would add its screens.
      rmSync(join(tree, SCREENS), { recursive: true, force: true });
      for (const f of files) {
        mkdirSync(dirname(join(tree, f)), { recursive: true });
        copyFileSync(join(repo, f), join(tree, f));
        console.log(`copied ${f} into the base worktree`);
      }
      mustRun("pnpm", ["install", "--frozen-lockfile"], tree);
      // The base runs on its own installed Playwright and Chromium: kept with its stills.
      baseBrowser = browserVersion(tree);
      baseDist = build(tree);
      rmSync(partial, { recursive: true, force: true });
      const { status, broken } = await shoot(tree, partial, join(look, "out", "base"), true);
      if (status !== 0 || broken.length > 0)
        throw new Error(`the look spec failed on the base build; see above. ${broken.join(" ")}`);
      writeFileSync(
        join(partial, "done.json"),
        JSON.stringify({ sha: baseSha, dist: baseDist, spec, browser: baseBrowser }),
      );
      rmSync(baseDir, { recursive: true, force: true });
      mkdirSync(dirname(baseDir), { recursive: true });
      renameSync(partial, baseDir);
    } finally {
      run("git", ["worktree", "remove", "--force", tree], repo);
      rmSync(tree, { recursive: true, force: true });
      run("git", ["worktree", "prune"], repo);
    }
  }

  // The branch, compared with the base stills.
  const headDist = build(repo);
  const { results, broken } = await shoot(repo, baseDir, join(look, "out", "head"), false);
  const headOut = join(look, "head");
  rmSync(headOut, { recursive: true, force: true });
  mkdirSync(headOut, { recursive: true });

  const headBrowser = browserVersion();
  const allowed = allowList();
  const shots = readdirSync(baseDir).filter((f) => f.endsWith(".png")).length;
  const lines = [];
  let blocking = 0;
  if (baseBrowser !== headBrowser) {
    lines.push("- The base and the head stills come from different browsers. Not allowed.");
    blocking++;
  }
  for (const why of broken) {
    lines.push(`- ${why} Not allowed.`);
    blocking++;
  }
  const differs = new Set();
  for (const { spec, t } of testsOf({ suites: results?.suites ?? [] })) {
    const last = t.results.at(-1);
    if (!last || t.status === "expected" || t.status === "skipped") continue;
    const diffs = last.attachments.filter((a) => a.name.endsWith("-diff.png") && a.path);
    const names = diffs.map((d) => d.name.replace(/-diff\.png$/, ""));
    // An allowed shot does not cover what else failed in its test.
    const other = (last.errors ?? []).filter(
      (e) => !names.some((n) => said(e).includes(`Snapshot: ${n}.png`)),
    );
    if (diffs.length === 0 && other.length === 0) other.push(undefined);
    for (const e of other) {
      lines.push(
        `- ${spec.title}: the test failed apart from its stills (${firstLine(e)}). Not allowed.`,
      );
      blocking++;
    }
    for (const d of diffs) {
      const shot = d.name.replace(/-diff\.png$/, "");
      differs.add(shot);
      copyFileSync(d.path, join(headOut, `${shot}-diff.png`));
      const actual = last.attachments.find((a) => a.name === `${shot}-actual.png` && a.path);
      if (actual) copyFileSync(actual.path, join(headOut, `${shot}.png`));
      const reason = allowed.get(shot)?.reason;
      if (reason === undefined) blocking++;
      lines.push(
        `- ${shot}: [diff](head/${shot}-diff.png)` +
          (reason === undefined ? "" : `, allowed: ${reason}`),
      );
    }
  }
  // Once main has the change, a line left here would hide the next one. A failed test may have
  // stopped before its shot, so this waits until nothing else blocks.
  if (blocking === 0)
    for (const [shot, { file }] of allowed)
      if (!differs.has(shot)) {
        lines.push(`- ${shot} is in ${file} and does not differ: take its line out.`);
        blocking++;
      }

  const report = [
    "# Look gate",
    "",
    `- Base: ${baseSha}, dist sha256 ${baseDist}`,
    `- Head: ${headSha}${dirty ? " with uncommitted changes" : ""}, dist sha256 ${headDist}`,
    `- Browser: base ${baseBrowser}; head ${headBrowser}`,
    `- Shots: ${shots}`,
    "",
    lines.length === 0 ? "No shot differs." : lines.join("\n"),
    "",
  ].join("\n");
  writeFileSync(join(look, "report.md"), report);
  console.log(`\n${report}`);
  return blocking === 0 ? 0 : 1;
}

main().then(
  (code) => process.exit(code),
  (e) => {
    console.error(`look gate: ${e.message}`);
    process.exit(1);
  },
);
