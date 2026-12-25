import { useEffect, useRef, useState } from "react";
import { Merge, Plus, ScanSearch, Trash2 } from "lucide-react";
import { mergeOutlineRow, splitOutlineAt } from "@app/core";
import { Button, Input, scrollBehavior, Select } from "@app/ui";
import type { OutlineRow, PagePreview } from "../../services/courseTypes.js";
import { CourseMenu } from "./CourseMenu.js";
import { addUnit, type EditRow, type OutlineProblem, withIds } from "./outlineRows.js";

const KINDS: { value: OutlineRow["kind"]; label: string }[] = [
  { value: "theme", label: "Unit" },
  { value: "grammar", label: "Grammar" },
  { value: "transcripts", label: "Transcripts" },
  { value: "wordlist", label: "Word list" },
  { value: "other", label: "Other" },
];

/** A page number. It keeps what is typed, so an empty field stays empty; the row then has a 0. */
function PageField({
  value,
  onChange,
  label,
  problemId,
}: {
  value: number;
  onChange: (n: number) => void;
  label: string;
  problemId: string | undefined;
}) {
  const [text, setText] = useState(String(value));
  if (Number(text) !== value) setText(String(value));
  return (
    <input
      className="k-input cs-ol-num"
      type="number"
      inputMode="numeric"
      min={1}
      aria-label={label}
      aria-invalid={problemId ? true : undefined}
      aria-describedby={problemId}
      value={text}
      onChange={(e) => {
        setText(e.target.value);
        onChange(Number(e.target.value));
      }}
    />
  );
}

/**
 * The outline editor: the units (title, kind, first and last page, and a menu with Merge and
 * Remove) and every page of the book with its first lines. A click on a page starts a unit there.
 * Below 700 px the pages are a row under the units, on a wide window they stand beside them.
 */
export function OutlineEditor({
  rows,
  onChange,
  pages,
  problem,
  actions,
  locked,
}: {
  rows: EditRow[];
  onChange: (rows: EditRow[]) => void;
  pages: PagePreview[] | undefined;
  problem: OutlineProblem | null;
  /** The button that saves, beside Add a unit. */
  actions: React.ReactNode;
  /** While it is being saved: nothing but the actions takes a key or a tap. */
  locked: boolean;
}) {
  const root = useRef<HTMLDivElement>(null);
  const strip = useRef<HTMLOListElement>(null);
  // What a merge or a removal did, for a screen reader.
  const [said, setSaid] = useState("");
  // Where the focus goes once the change is drawn: what was pressed may be gone.
  const focus = useRef<string | null>(null);
  useEffect(() => {
    if (!focus.current) return;
    root.current?.querySelector<HTMLElement>(focus.current)?.focus({ preventScroll: true });
    focus.current = null;
  }, [rows]);

  const change = (next: readonly (OutlineRow & { id?: number })[], to: string, what = "") => {
    focus.current = to;
    setSaid(what);
    onChange(withIds(next));
  };
  const menuOf = (r: EditRow | undefined) =>
    r ? `[data-unit="${r.id}"] .lib-menu-btn` : "[data-add]";
  const update = (i: number, patch: Partial<OutlineRow>) =>
    onChange(rows.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  const starts = new Map(rows.map((r, i) => [r.pages[0], i]));
  const inUnit = (page: number) => rows.some((r) => page >= r.pages[0] && page <= r.pages[1]);
  const show = (page: number) =>
    strip.current
      ?.querySelector(`[data-page="${page}"]`)
      ?.scrollIntoView({ block: "nearest", inline: "start", behavior: scrollBehavior() });
  const split = (p: PagePreview) =>
    change(
      splitOutlineAt(rows, p.n, p.lines[0]?.slice(0, 60) || `Unit ${rows.length + 1}`),
      `[data-page="${p.n}"] .cs-ol-start`,
    );
  const add = () => {
    const next = addUnit(rows, pages?.length ?? 0);
    change(next.rows, `[data-unit="${next.rows[next.at]!.id}"] .cs-ol-title input`);
  };

  return (
    <div className="cs-ol" ref={root}>
      <div className="cs-ol-grid">
        <div>
          <ol className="cs-ol-units" aria-label="Units" inert={locked}>
            {rows.map((r, i) => {
              const above = rows[i - 1];
              const joins = above ? `Its pages join Unit ${i}, ${above.title}.` : "";
              const left = "Its pages are left out of the course.";
              const lineId = `outline-problem-${r.id}`;
              const at = (end: 0 | 1) =>
                problem?.row === i && problem.end === end ? lineId : undefined;
              return (
                <li key={r.id} className="cs-ol-unit" data-unit={r.id}>
                  <span className="cs-meta cs-ol-n">Unit {i + 1}</span>
                  <div className="cs-ol-title">
                    <Input
                      dir="auto"
                      aria-label={`Title of unit ${i + 1}`}
                      value={r.title}
                      onChange={(e) => update(i, { title: e.target.value })}
                    />
                  </div>
                  <div className="cs-ol-facts">
                    <div className="cs-ol-kind">
                      <Select
                        aria-label={`Kind of unit ${i + 1}`}
                        value={r.kind}
                        onValueChange={(v) => update(i, { kind: v as OutlineRow["kind"] })}
                        options={KINDS}
                      />
                    </div>
                    <span className="cs-ol-range">
                      <span className="cs-meta">Pages</span>
                      <PageField
                        label={`First page of unit ${i + 1}`}
                        value={r.pages[0]}
                        onChange={(n) => update(i, { pages: [n, r.pages[1]] })}
                        problemId={at(0)}
                      />
                      <span className="cs-ol-to">
                        <span className="cs-meta">to</span>
                        <PageField
                          label={`Last page of unit ${i + 1}`}
                          value={r.pages[1]}
                          onChange={(n) => update(i, { pages: [r.pages[0], n] })}
                          problemId={at(1)}
                        />
                      </span>
                    </span>
                  </div>
                  <div className="cs-ol-menu">
                    <CourseMenu
                      title={`Unit ${i + 1}: ${r.title}`}
                      label={`Menu of unit ${i + 1}`}
                      items={[
                        ...(above
                          ? [
                              {
                                label: "Merge with the unit above",
                                line: joins,
                                icon: <Merge size={16} aria-hidden />,
                                onSelect: () =>
                                  change(mergeOutlineRow(rows, i), menuOf(above), joins),
                              },
                            ]
                          : []),
                        ...(pages?.length
                          ? [
                              {
                                label: "Show pages",
                                icon: <ScanSearch size={16} aria-hidden />,
                                onSelect: () => show(r.pages[0]),
                              },
                            ]
                          : []),
                        {
                          label: "Remove",
                          line: left,
                          icon: <Trash2 size={16} aria-hidden />,
                          onSelect: () =>
                            change(
                              rows.filter((_, j) => j !== i),
                              menuOf(rows[i + 1] ?? above),
                              left,
                            ),
                        },
                      ]}
                    />
                  </div>
                  {problem?.row === i ? (
                    <p id={lineId} className="cs-bad cs-ol-problem" role="status">
                      {problem.message}
                    </p>
                  ) : null}
                </li>
              );
            })}
          </ol>
          <p className="k-sr" role="status" data-testid="outline-said">
            {said}
          </p>
          <div className="cs-actions cs-ol-actions">
            <Button onClick={add} data-add="" inert={locked}>
              <Plus size={16} aria-hidden /> Add a unit
            </Button>
            {actions}
          </div>
        </div>
        {pages && pages.length > 0 ? (
          <section className="cs-ol-book" aria-labelledby="outline-pages" inert={locked}>
            <h2 id="outline-pages" className="k-section-title">
              Pages of the book
            </h2>
            <ol ref={strip} className="cs-ol-pages">
              {pages.map((p) => {
                const start = starts.get(p.n);
                return (
                  // The button in it does the same for the keyboard and a screen reader.
                  <li
                    key={p.n}
                    data-page={p.n}
                    className="cs-ol-page"
                    data-start={start === undefined ? undefined : ""}
                    data-outside={inUnit(p.n) ? undefined : ""}
                    onClick={start === undefined ? () => split(p) : undefined}
                  >
                    <span className="cs-ol-pic" lang="nl" dir="auto">
                      {p.lines.length ? (
                        p.lines.slice(0, 3).map((l, k) => <span key={k}>{l}</span>)
                      ) : (
                        <span lang="en">No text on this page</span>
                      )}
                    </span>
                    <span className="cs-meta" id={`outline-page-${p.n}`}>
                      Page {p.n}
                    </span>
                    {inUnit(p.n) ? null : <span className="cs-meta">Left out</span>}
                    {start === undefined ? (
                      <button
                        type="button"
                        className="k-link k-link--sm cs-ol-split"
                        aria-describedby={`outline-page-${p.n}`}
                      >
                        Start a unit here
                      </button>
                    ) : (
                      <span className="cs-ol-start" tabIndex={-1}>
                        Unit {start + 1}
                      </span>
                    )}
                  </li>
                );
              })}
            </ol>
          </section>
        ) : null}
      </div>
    </div>
  );
}
