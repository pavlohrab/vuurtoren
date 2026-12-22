import { PRESETS } from "./presets.js";
import { redact } from "./redact.js";
import { AIError, type AIErrorKind, type FetchLike } from "./types.js";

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
  let at: URL;
  try {
    at = new URL(url);
  } catch {
    // Typed without http://, so it is no URL at all.
    return { host: url.split("/")[0]!, check: true };
  }
  const { host, hostname } = at;
  const preset = PRESETS.some((p) => p.baseUrl && new URL(p.baseUrl).hostname === hostname);
  return { host, check: atHome(hostname) || !preset };
}

/** The provider says that it does not have the model, by a code or in words. */
const noModel = (said: string, codes: (string | undefined)[]) =>
  codes.includes("model_not_found") ||
  codes.includes("model_decommissioned") ||
  (/model/i.test(said) &&
    /not found|not exist|not a valid model|(invalid|unknown|no such) model/i.test(said));

interface ErrorBody {
  error?: { message?: string; code?: string; type?: string } | string;
  message?: string;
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
  let text: string;
  try {
    text = await res.text();
  } catch (e) {
    if (e instanceof DOMException && e.name === "AbortError") throw e;
    // The connection dropped. The provider did answer, so the address is not in question.
    throw new AIError(e instanceof Error ? e.message : String(e), "network");
  }
  if (!res.ok) {
    let detail = text;
    let codes: (string | undefined)[] = [];
    try {
      const parsed = JSON.parse(text) as ErrorBody | ErrorBody[];
      // Gemini wraps its error in a list of one.
      const j = Array.isArray(parsed) && parsed.length === 1 ? parsed[0]! : (parsed as ErrorBody);
      if (typeof j.error === "object") codes = [j.error?.code, j.error?.type];
      const m = typeof j.error === "string" ? j.error : (j.error?.message ?? j.message);
      if (m) detail = m;
    } catch {
      /* keep raw text */
    }
    // The case is judged on the provider's own text, before anything is taken out of it.
    const said = detail.slice(0, 2000);
    detail = redact(said, headers, body).slice(0, 300);
    const quota =
      res.status === 402 ||
      codes.includes("insufficient_quota") ||
      /credit balance is too low|exceeded your current quota/i.test(text);
    const kind = (): AIErrorKind => {
      if (quota) return "quota";
      if (/API_KEY_INVALID|API key not valid/i.test(text)) return "auth";
      if (res.status === 404 || ([400, 403].includes(res.status) && noModel(said, codes)))
        return "model";
      if (res.status === 401 || res.status === 403) return "auth";
      if (res.status === 408) return "timeout";
      if (res.status === 429) return "rate-limit";
      return res.status >= 500 ? "server" : "bad-request";
    };
    throw new AIError(`${res.status}: ${detail}`, kind(), res.status);
  }
  try {
    return JSON.parse(text);
  } catch {
    throw new AIError("The provider answered with something that is not JSON.", "unusable");
  }
}
