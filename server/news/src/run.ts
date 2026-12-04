// The daily writer: node dist/run.js --out <dir> [--date YYYY-MM-DD] [--feeds <dir>]
// --feeds reads nu.xml and rtl.xml saved in that folder instead of fetching, for tuning;
// the newest item's time then stands for now.
// Reads both feeds, writes the day's texts and a drafts file, and adds the story's theme to
// stories-history.json in the same folder. Exit 1 only when a feed cannot
// be fetched, the provider is unknown or there is no provider key; drops are not an error.
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { createProvider, type AIProvider } from "@app/ai";
import { normalizeKey } from "@app/core";
import { providerOf } from "./config.js";
import { feedPool, parseRss } from "./feeds.js";
import { readHistory, readPreviousLabels, recordTheme } from "./history.js";
import { makeAnalyze, probeNlp } from "./nlp.js";
import { writeDay } from "./write.js";

const NU_URL = "https://www.nu.nl/rss/Algemeen";
const RTL_URL = "https://www.rtl.nl/rss.xml";
const A2_RANK = 2000;
const B1_RANK = 3500;

const fail = (msg: string): never => {
  console.error(`news: ${msg}`);
  process.exit(1);
};

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

async function fetchFeed(url: string): Promise<string> {
  const res = await fetch(url, { signal: AbortSignal.timeout(20_000) });
  if (!res.ok) throw new Error(`${url} answered ${res.status}`);
  return res.text();
}

const out = arg("out") ?? fail("--out <dir> is required");
const date = arg("date") ?? new Date().toISOString().slice(0, 10);
if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) fail(`bad --date ${date}`);

const providerId =
  providerOf(process.env["NEWS_PROVIDER"]) ??
  fail(`NEWS_PROVIDER must be openai or anthropic, not ${process.env["NEWS_PROVIDER"]}`);
const anthropic = providerId === "anthropic";
const model = process.env["NEWS_MODEL"] || (anthropic ? "claude-sonnet-5-5" : "gpt-6.2-sol");
const apiKey = anthropic ? process.env["ANTHROPIC_API_KEY"] : process.env["OPENAI_API_KEY"];
if (!apiKey) fail(`no API key (${anthropic ? "ANTHROPIC_API_KEY" : "OPENAI_API_KEY"})`);

// Sum the tokens of every call for the summary line.
const base = createProvider({
  provider: providerId,
  baseUrl: anthropic ? "https://api.anthropic.com" : "https://api.openai.com/v1",
  model,
  ...(apiKey ? { apiKey } : {}),
});
const tokens = { input: 0, output: 0 };
const provider: AIProvider = {
  config: base.config,
  async chat(req) {
    const res = await base.chat(req);
    tokens.input += res.usage?.inputTokens ?? 0;
    tokens.output += res.usage?.outputTokens ?? 0;
    return res;
  },
};

// The known bands: the starter list up to rank 2000 (A2) and 3500 (B1).
const starterPath =
  process.env["NEWS_STARTER"] ??
  fileURLToPath(new URL("../../../content/starter/nl-5000.json", import.meta.url));
const starterWords = (
  JSON.parse(readFileSync(starterPath, "utf8")) as { words: { rank: number; word: string }[] }
).words;
const bandOf = (maxRank: number) => {
  const words = starterWords.filter((w) => w.rank <= maxRank);
  return {
    model: new Map(
      words.map((w) => [normalizeKey(w.word), { state: "known" as const, pKnown: 1 }]),
    ),
    lite: words.map((w) => ({ key: normalizeKey(w.word), state: "known", pKnown: 1 })),
  };
};
const bands = { A2: bandOf(A2_RANK), B1: bandOf(B1_RANK) };

const nlp = (process.env["NLP_URL"] ?? "http://nlp:8000").replace(/\/+$/, "");
if (!(await probeNlp(nlp))) fail(`the language server is not reachable at ${nlp}`);
const { analyze, failures } = makeAnalyze(nlp);

const feeds = arg("feeds");
let pool;
try {
  const [nu, rtl] = feeds
    ? [readFileSync(`${feeds}/nu.xml`, "utf8"), readFileSync(`${feeds}/rtl.xml`, "utf8")]
    : await Promise.all([fetchFeed(NU_URL), fetchFeed(RTL_URL)]);
  const newest = Math.max(
    ...[...parseRss(nu, "NU.nl"), ...parseRss(rtl, "RTL Nieuws")]
      .map((i) => i.published.getTime())
      .filter((t) => !Number.isNaN(t)),
  );
  pool = feedPool(nu, rtl, feeds && Number.isFinite(newest) ? new Date(newest) : new Date());
} catch (e) {
  fail(`feed fetch failed: ${e instanceof Error ? e.message : String(e)}`);
}

mkdirSync(out, { recursive: true });
const file = await writeDay({ provider, analyze, bands }, pool ?? [], {
  date,
  model,
  history: readHistory(out),
  previous: readPreviousLabels(out, date),
});
const target = `${out}/drafts-${date}.json`;
const temp = `${target}.tmp`;
writeFileSync(temp, JSON.stringify(file, null, 2));
renameSync(temp, target);
if (file.theme) recordTheme(out, date, file.theme);

console.log(
  `news ${date}: ${file.items.filter((i) => i.kind === "news").length} news, ${file.items.filter((i) => i.kind === "story").length} stories, ${file.dropped.length} dropped, ` +
    `${tokens.input}/${tokens.output} tokens in/out` +
    (failures() ? `, ${failures()} analyze failures` : ""),
);
// One line per drop says what tripped; the drafts file holds the details.
for (const d of file.dropped) console.log(`  dropped ${d.label}: ${d.why}`);
