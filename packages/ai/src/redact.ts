/**
 * What a provider says about a failed request is kept for "Technical details". Some providers
 * repeat the key or the request in it, so both are taken out before the text goes anywhere.
 */

const GONE = "<removed>";

/** Keys by their usual prefixes (also masked with stars), bearer tokens, long letter-digit runs. */
const KEY_LIKE =
  /\b(?:sk|gsk|rk|pk|xai)[-_][\w*.-]{4,}|\bAIza[\w*-]{8,}|\bBearer\s+\S+|\b(?=\w*\d)(?=\w*[A-Za-z])\w{32,}\b/g;

/** The shortest run of the request's text that counts as a repeat of it. */
const REPEAT = 16;

/** Every text of the request's prompt and messages (not images, not the model's name). */
function texts(value: unknown, out: string[] = []): string[] {
  if (typeof value === "string") out.push(value);
  else if (Array.isArray(value)) for (const v of value) texts(v, out);
  else if (value && typeof value === "object") {
    const o = value as { content?: unknown; text?: unknown };
    texts(o.content, out);
    texts(o.text, out);
  }
  return out;
}

/** What the learner typed, line by line, with and without its label ("Sentence: "). */
function typed(messages: unknown): string[] {
  if (!Array.isArray(messages)) return [];
  const own = messages.filter((m) => (m as { role?: unknown }).role === "user");
  return texts(own)
    .flatMap((t) => t.split("\n"))
    .flatMap((line) => [line, line.replace(/^\w+: /, "")])
    .map((line) => line.trim())
    .filter((line) => line.length >= 4)
    .sort((a, b) => b.length - a.length);
}

/** Runs of `said` that are also in the request, taken out. */
function withoutRepeats(said: string, request: string): string {
  let out = "";
  let i = 0;
  while (i < said.length) {
    let end = i + REPEAT;
    if (end > said.length || !request.includes(said.slice(i, end))) {
      out += said[i++];
      continue;
    }
    while (end < said.length && request.includes(said.slice(i, end + 1))) end++;
    out += GONE;
    i = end;
  }
  return out;
}

export function redact(said: string, headers: Record<string, string>, body: unknown): string {
  const { system, messages } = (body ?? {}) as { system?: unknown; messages?: unknown };
  let out = said;
  for (const [name, value] of Object.entries(headers)) {
    if (!/^(authorization|x-api-key)$/i.test(name)) continue;
    const key = value.replace(/^Bearer\s+/i, "");
    if (key.length >= 4) out = out.replaceAll(key, GONE);
  }
  for (const line of typed(messages)) out = out.replaceAll(line, GONE);
  out = withoutRepeats(out, texts([system, messages]).join("\n"));
  return out.replace(KEY_LIKE, GONE);
}
