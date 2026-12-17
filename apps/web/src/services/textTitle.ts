/** The title of a pasted text without one: its first line, cut at 60 characters. */
export function titleFrom(content: string): string {
  const first = content.trim().split(/\n/)[0] ?? "";
  return first.length > 60 ? `${first.slice(0, 57).trimEnd()}…` : first || "Untitled";
}
