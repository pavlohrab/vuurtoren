/**
 * What stands over the list: how many words it holds, Select words and the menu, then the filters
 * that the menu put on, and the lines that have something to say.
 */
import { useQuery } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import { MoreHorizontal, X } from "lucide-react";
import { Button, DropdownMenu, type DropdownMenuEntry } from "@app/ui";
import { readPracticeAgain } from "../../lastPractice.js";
import { useServices } from "../../services/context.js";
import { bandName } from "./levels.js";
import { useListName } from "./useListName.js";
import { columnItems } from "./WordFilters.js";
import { type WordColumns, type WordRow, parseView } from "./wordsList.js";
import type { WordsPageProps } from "./WordsPage.js";
import { WordSuggestions } from "./WordSuggestions.js";
import { pileOfView } from "./wordPiles.js";

const num = new Intl.NumberFormat("en");
/** Practice takes at most this many of the list's words. */
const PRACTICE_MAX = 30;

export function WordMenu({
  params,
  setSearch,
  native,
  desk,
  rows,
  columns,
  onColumns,
  chosenItems,
  onSelect,
  onSelectAll,
}: WordsPageProps & {
  desk: boolean;
  rows: WordRow[];
  columns: WordColumns;
  onColumns: (columns: WordColumns) => void;
  /** While words are chosen: what the menu does with them. */
  chosenItems: DropdownMenuEntry[] | null;
  onSelect: () => void;
  onSelectAll: () => void;
}) {
  const services = useServices();
  const navigate = useNavigate();
  const selecting = chosenItems !== null;
  const { index, texts, level, levelName, source, sourceName, name } = useListName(params);
  const starter = useQuery({
    queryKey: ["starter-levels"],
    queryFn: () => services.starterLevels(),
    enabled: native,
  }).data;
  const hasStarter = native && (starter?.held.length ?? 0) > 0;
  const grouped = params.group === undefined ? hasStarter : params.group === "level";

  const items: DropdownMenuEntry[] = [
    { label: "Select all", disabled: !rows.length, onSelect: onSelectAll },
    {
      label: "Group by level",
      checked: grouped,
      onChange: (on) => setSearch({ group: on === hasStarter ? undefined : on ? "level" : "none" }),
    },
    {
      label: "Level",
      value: level === null ? "all" : String(level),
      options: [
        { value: "all", label: "All levels" },
        ...(index?.levels ?? []).map((l) => ({
          value: String(l.level),
          label: bandName(index, l.level),
        })),
        { value: "other", label: "Other words" },
      ],
      onPick: (v) => setSearch({ level: v === "all" ? undefined : v }),
    },
    {
      label: "Source",
      value: params.source ?? "all",
      options: [
        { value: "all", label: "All words" },
        ...(readPracticeAgain().length || source?.kind === "practice-again"
          ? [{ value: "practice-again", label: "Last practice session" }]
          : []),
        ...(texts ?? []).map((t) => ({ value: `text:${t.id}`, label: t.title })),
        ...(source?.kind === "unit" ? [{ value: params.source!, label: sourceName! }] : []),
      ],
      onPick: (v) => setSearch({ source: v === "all" ? undefined : v }),
    },
    // On a computer they have a button of their own.
    ...(desk ? [] : columnItems(columns, onColumns)),
    ...(chosenItems ?? [
      {
        label: "Practice these words",
        disabled: !rows.length,
        onSelect: () =>
          void navigate({
            to: "/practice",
            search: {
              words: rows
                .slice(0, PRACTICE_MAX)
                .map((r) => r.key)
                .join(","),
            },
          }),
      },
    ]),
    {
      label: "Show as cards",
      onSelect: () => {
        const pile = pileOfView(params);
        void navigate({ to: "/words/sort", search: pile ? { pile } : {} });
      },
    },
  ];

  const chip = (label: string, onRemove: () => void) => (
    <li key={label}>
      <button
        type="button"
        className="k-fchip"
        aria-pressed="true"
        aria-label={`Remove filter ${label}`}
        onClick={onRemove}
      >
        <span className="k-fchip-t">{label}</span>
        <X size={14} aria-hidden />
      </button>
    </li>
  );

  return (
    <div className="wm" data-choosing={selecting ? "" : undefined}>
      {/* On a computer the title says it, and All takes it off. */}
      {!desk && (sourceName || levelName) ? (
        <ul className="wm-on" aria-label="Active filters">
          {sourceName ? chip(`From: ${sourceName}`, () => setSearch({ source: undefined })) : null}
          {levelName ? chip(`Level: ${levelName}`, () => setSearch({ level: undefined })) : null}
          <li>
            <button
              type="button"
              className="k-link k-link--sm"
              onClick={() => setSearch({ source: undefined, level: undefined })}
            >
              Clear filters
            </button>
          </li>
        </ul>
      ) : null}
      {grouped && native && starter?.held.length === 0 ? (
        <p className="wm-line">
          <Link to="/settings" search={{ section: "words" }} className="k-link k-link--sm">
            Add the common-word levels in Settings → Cards and new words
          </Link>
        </p>
      ) : null}
      <WordSuggestions />
      {parseView(params.state) === "decide" && rows.length ? (
        <p className="wm-line">
          New words from your reading wait here. Open one to add it to your words, mark it known or
          leave it.
        </p>
      ) : null}
      {desk || rows.length || selecting ? (
        <div className="wm-head">
          {desk ? (
            <h2 id="wp-list-h" className="k-section-title">
              {name}
            </h2>
          ) : null}
          <span className="wm-count" role="status">
            {desk && !rows.length ? null : (
              <>
                {num.format(rows.length)} {rows.length === 1 ? "word" : "words"}
              </>
            )}
          </span>
          <span className="wm-acts">
            {selecting || desk ? null : (
              <button type="button" className="k-link k-link--sm" onClick={onSelect}>
                Select words
              </button>
            )}
            <DropdownMenu
              align="end"
              className="wm-menu"
              items={items}
              trigger={
                <Button variant="ghost" icon aria-label="Menu of the word list">
                  <MoreHorizontal size={18} aria-hidden />
                </Button>
              }
            />
          </span>
        </div>
      ) : null}
    </div>
  );
}
