import type { ReactNode } from "react";

/**
 * Dutch text with its words lit: amber behind them and an amber line under them. A span is the
 * place of a word in `text`, from and to, as `slice` takes them.
 */
export function Lit({
  text,
  spans,
}: {
  text: string;
  spans: readonly (readonly [number, number])[];
}) {
  const parts: ReactNode[] = [];
  let done = 0;
  for (const [from, to] of [...spans].sort((a, b) => a[0] - b[0])) {
    const start = Math.max(from, done);
    const end = Math.min(to, text.length);
    if (end <= start) continue;
    parts.push(
      text.slice(done, start),
      <mark key={start} className="k-lit">
        {text.slice(start, end)}
      </mark>,
    );
    done = end;
  }
  parts.push(text.slice(done));
  return <>{parts}</>;
}
