import { PRESETS } from "./presets.js";
import { AIError, type FetchLike } from "./types.js";

/** localhost, a private range, a .local name or a name without a dot. */
const atHome = (name: string) =>
  name === "localhost" ||
  name === "[::1]" ||
  /^(127|10)\.\d+\.\d+\.\d+$/.test(name) ||
  /^192\.168\.\d+\.\d+$/.test(name) ||
  /^172\.(1[6-9]|2\d|3[01])\.\d+\.\d+$/.test(name) ||
  name.endsWith(".local") ||
  // An IPv6 address has no dot either: it starts with a bracket.
  (!name.includes(".") && !name.startsWith("["));

/** The host of an unreachable address, and whether it is one the learner may have mistyped. */
function unreached(url: string): { host: string; check: boolean } {
  const { host, hostname } = new URL(url);
  const preset = PRESETS.some((p) => p.baseUrl && new URL(p.baseUrl).hostname === hostname);
  return { host, check: atHome(hostname) || !preset };
}

/** POST JSON and return the parsed body, mapping failures to AIError kinds. */
export async function postJson(
  fetchImpl: FetchLike,
  url: string,
  headers: Record<string, string>,
  body: unknown,
  signal?: AbortSignal,
): Promise<unknown> {
  let res: Response;
  try {
    res = await fetchImpl(url, {
      method: "POST",
      headers: { "content-type": "application/json", ...headers },
      body: JSON.stringify(body),
      ...(signal ? { signal } : {}),
    });
  } catch (e) {
    if (e instanceof DOMException && e.name === "AbortError") throw e;
    // fetch() rejects with a bare TypeError for network failures and for blocked CORS alike.
    const address = unreached(url);
    throw new AIError(
      `Could not reach ${address.host}. Check the address, your connection and (for local servers) that CORS is allowed for this site.`,
      "cors",
      undefined,
      address,
    );
  }
  const text = await res.text();
  if (!res.ok) {
    let detail = text.slice(0, 300);
    let codes: (string | undefined)[] = [];
    try {
      const j = JSON.parse(text) as {
        error?: { message?: string; code?: string; type?: string } | string;
        message?: string;
      };
      if (typeof j.error === "object") codes = [j.error?.code, j.error?.type];
      const m = typeof j.error === "string" ? j.error : (j.error?.message ?? j.message);
      if (m) detail = m;
    } catch {
      /* keep raw text */
    }
    const quota =
      res.status === 402 ||
      codes.includes("insufficient_quota") ||
      /credit balance is too low|exceeded your current quota/i.test(text);
    const kind = quota
      ? "quota"
      : res.status === 401 || res.status === 403
        ? "auth"
        : res.status === 429
          ? "rate-limit"
          : res.status >= 500
            ? "server"
            : "bad-request";
    throw new AIError(`${res.status}: ${detail}`, kind, res.status);
  }
  try {
    return JSON.parse(text);
  } catch {
    throw new AIError("The provider answered with something that is not JSON.", "unusable");
  }
}
