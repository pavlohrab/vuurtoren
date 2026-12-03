// The daily writer: node dist/run.js --out <dir> [--date YYYY-MM-DD]
// Reads both feeds, writes the day's texts and a drafts file. Exit 1 only when a feed cannot
// be fetched or there is no provider key; drops are not an error.
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { createProvider, type AIProvider, type ProviderId, type StoryDeps } from "@app/ai";
import { normalizeKey } from "@app/core";
import { feedPool } from "./feeds.js";
import { writeDay } from "./write.js";

const NU_URL = "https://www.nu.nl/rss/Algemeen";
const RTL_URL = "https://www.rtl.nl/rss.xml";
const KNOWN_RANK = 2000;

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

const providerId = (process.env["NEWS_PROVIDER"] ?? "openai") as ProviderId;
const anthropic = providerId === "anthropic";
const model = process.env["NEWS_MODEL"] ?? (anthropic ? "claude-sonnet-5-5" : "gpt-6.2-sol");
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

// The known band: the starter list up to rank 2000.
const starterPath =
  process.env["NEWS_STARTER"] ??
  fileURLToPath(new URL("../../../content/starter/nl-5000.json", import.meta.url));
const starter = (
  JSON.parse(readFileSync(starterPath, "utf8")) as { words: { rank: number; word: string }[] }
).words.filter((w) => w.rank <= KNOWN_RANK);
const band = {
  model: new Map(starter.map((w) => [normalizeKey(w.word), { state: "known" as const, pKnown: 1 }])),
  lite: starter.map((w) => ({ key: normalizeKey(w.word), state: "known", pKnown: 1 })),
};

const nlp = (process.env["NLP_URL"] ?? "http://nlp:8000").replace(/\/+$/, "");
const analyze: StoryDeps["analyze"] = async (text) => {
  const res = await fetch(`${nlp}/analyze/text`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ lang: "nl", texts: [text] }),
  });
  if (!res.ok) throw new Error(`analyze ${res.status}`);
  const body = (await res.json()) as { tokens: Awaited<ReturnType<StoryDeps["analyze"]>> }[];
  return body[0]?.tokens ?? [];
};

let pool;
try {
  const [nu, rtl] = await Promise.all([fetchFeed(NU_URL), fetchFeed(RTL_URL)]);
  pool = feedPool(nu, rtl, new Date());
} catch (e) {
  fail(`feed fetch failed: ${e instanceof Error ? e.message : String(e)}`);
}

const file = await writeDay({ provider, analyze, band }, pool ?? [], { date, model });
mkdirSync(out, { recursive: true });
const target = `${out}/drafts-${date}.json`;
const temp = `${target}.tmp`;
writeFileSync(temp, JSON.stringify(file, null, 2));
renameSync(temp, target);

const whys = [...new Set(file.dropped.map((d) => d.why))].join("; ");
console.log(
  `news ${date}: ${file.items.length} items, ${file.dropped.length} dropped${whys ? ` (${whys})` : ""}, ` +
    `${tokens.input}/${tokens.output} tokens in/out`,
);
