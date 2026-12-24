/**
 * What the reader is showing, for a report sent from a text (the same text highlighted differently
 * on the phone and the computer). The reader keeps it current; the feedback sheet
 * adds it to the report's log, so a report from each device can be compared line by line.
 */
let facts: string | null = null;

/** Set by the reader while a text is open; null when it closes. */
export function setReadingFacts(lines: Record<string, unknown> | null): void {
  facts = lines
    ? Object.entries(lines)
        .map(([k, v]) => `${k}: ${typeof v === "string" ? v : JSON.stringify(v)}`)
        .join("\n")
    : null;
}

/** The facts as text, or null away from a text. */
export function readingFacts(): string | null {
  return facts;
}

/** Is a text open? Asked without reading anything about it. */
export function hasReadingFacts(): boolean {
  return facts !== null;
}
