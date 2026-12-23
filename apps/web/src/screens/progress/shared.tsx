/** What the charts of the 0.5.0 Progress page and the old one have in common. */

/** The known-words line is drawn from this many known words (below it is a flat line). */
export const KNOWN_CHART_MIN = 20;

const DAY_FMT = new Intl.DateTimeFormat(undefined, { day: "numeric", month: "short" });

/** "2026-09-28" as the device writes a day and a short month. */
export const dayOf = (iso: string) => DAY_FMT.format(new Date(`${iso}T12:00:00`));

export interface ChartData {
  head: [string, string];
  rows: [string, string][];
}

/** A chart's numbers as a table for screen readers. */
export function ChartTable({ title, table }: { title: string; table: ChartData }) {
  return (
    // The hiding goes on a wrapper: a table never gets narrower than its cells, so hidden
    // itself it stuck out of the panel and Progress panned sideways on a phone.
    <div className="k-sr">
      <table>
        <caption>{title}</caption>
        <thead>
          <tr>
            <th scope="col">{table.head[0]}</th>
            <th scope="col">{table.head[1]}</th>
          </tr>
        </thead>
        <tbody>
          {table.rows.map(([a, b]) => (
            <tr key={a}>
              <td>{a}</td>
              <td>{b}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
