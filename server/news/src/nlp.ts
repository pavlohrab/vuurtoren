// The language server: a startup probe and the analyze call, with failures counted
// (generateStory swallows analyze errors and skips its level check).
import type { StoryDeps } from "@app/ai";

type Tokens = Awaited<ReturnType<StoryDeps["analyze"]>>;

export async function probeNlp(url: string, fetchImpl: typeof fetch = fetch): Promise<boolean> {
  try {
    const res = await fetchImpl(`${url.replace(/\/+$/, "")}/health`, {
      signal: AbortSignal.timeout(5000),
    });
    return res.ok;
  } catch {
    return false;
  }
}

export function makeAnalyze(url: string, fetchImpl: typeof fetch = fetch) {
  let failed = 0;
  const analyze: StoryDeps["analyze"] = async (text) => {
    try {
      const res = await fetchImpl(`${url.replace(/\/+$/, "")}/analyze/text`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ lang: "nl", texts: [text] }),
      });
      if (!res.ok) throw new Error(`analyze ${res.status}`);
      return ((await res.json()) as { tokens: Tokens }[])[0]?.tokens ?? [];
    } catch (e) {
      failed++;
      throw e;
    }
  };
  return { analyze, failures: () => failed };
}
