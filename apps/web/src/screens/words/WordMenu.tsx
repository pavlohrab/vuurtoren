/**
 * What stands over the list: how many words it holds, Select words and the menu, then the filters
 * that the menu put on, and the lines that have something to say.
 */
import { useQuery } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import { MoreHorizontal, X } from "lucide-react";
import { starterBand } from "@app/anki";
import { Button, DropdownMenu, type DropdownMenuEntry } from "@app/ui";
import { readPracticeAgain } from "../../lastPractice.js";
import { useServices } from "../../services/context.js";
import { useIsComputer } from "../../shell/isComputer.js";
import { writeLocalJSON } from "../../storage/local.js";
import { type StarterIndex, parseLevel } from "./levels.js";
import { loadStarterIndex } from "./WordsRoom.js";
import {
  COLUMNS_KEY,
  type WordColumns,
  type WordRow,
  parseSource,
  parseView,
} from "./wordsList.js";
import type { WordsPageProps } from "./WordsPage.js";
import { WordSuggestions } from "./WordSuggestions.js";

const num = new Intl.NumberFormat("en");
/** Practice takes at most this many of the list's words. */
const PRACTICE_MAX = 30;

const bandName = (index: StarterIndex | undefined, level: number) => {
  const at = index?.levels.find((l) => l.level === level);
  return at
    ? `${starterBand(level)} ${num.format(at.from)} to ${num.format(at.to)}`
    : starterBand(level);
};

export function WordMenu({
  params,
  setSearch,
  native,
  rows,
  columns,
  onColumns,
  selecting,
  onSelect,
  onSelectAll,
}: WordsPageProps & {
  rows: WordRow[];
  columns: WordColumns;
  onColumns: (columns: WordColumns) => void;
  selecting: boolean;
  onSelect: () => void;
  onSelectAll: () => void;
}) {
  const services = useServices();
  const navigate = useNavigate();
  const computer = useIsComputer(false);
  const source = parseSource(params.source);
  const index = useQuery({
    queryKey: ["starter-index"],
    queryFn: loadStarterIndex,
    staleTime: Infinity,
  }).data;
  const starter = useQuery({
    queryKey: ["starter-levels"],
    queryFn: () => services.starterLevels(),
    enabled: native,
  }).data;
  const texts = useQuery({ queryKey: ["texts"], queryFn: () => services.listTexts() }).data;
  const unit = useQuery({
    queryKey: [
      "unit",
      source?.kind === "unit" ? source.courseId : null,
      source?.kind === "unit" ? source.unit : null,
    ],
    queryFn: () => (source?.kind === "unit" ? services.unit(source.courseId, source.unit) : null),
    enabled: source?.kind === "unit",
  }).data;

  const level = parseLevel(params.level, index);
  const hasStarter = native && (starter?.held.length ?? 0) > 0;
  const grouped = params.group === undefined ? hasStarter : params.group === "level";
  const levelName =
    level === null ? null : level === "other" ? "Other words" : bandName(index, level);
  const sourceName =
    source?.kind === "text"
      ? (texts?.find((t) => t.id === source.textId)?.title ?? "a text")
      : source?.kind === "unit"
        ? unit
          ? `${unit.course.title}, ${unit.unit.title}`
          : `Unit ${source.unit}`
        : source?.kind === "practice-again"
          ? "Last practice session"
          : null;

  const column = (key: keyof WordColumns, on: boolean) => {
    const next = { ...columns, [key]: on };
    writeLocalJSON(COLUMNS_KEY, next);
    onColumns(next);
  };

  const items: DropdownMenuEntry[] = [
    { label: "Select all", onSelect: onSelectAll },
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
    { label: "Recall", checked: columns.recall, onChange: (on) => column("recall", on) },
    { label: "Decks", checked: columns.decks, onChange: (on) => column("decks", on) },
    {
      label: "Practice these words",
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
    {
      label: "Show as cards",
      onSelect: () => {
        const { state, source: from, level: at } = params;
        void navigate({
          to: "/words/all",
          search: {
            layout: "cards",
            ...(state ? { state } : {}),
            ...(from ? { source: from } : {}),
            ...(at ? { level: at } : {}),
          },
        });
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
    <div className="wm">
      {sourceName || levelName ? (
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
      {rows.length ? (
        <div className="wm-head">
          <span className="wm-count" role="status">
            {num.format(rows.length)} {rows.length === 1 ? "word" : "words"}
          </span>
          <span className="wm-acts">
            {selecting || computer ? null : (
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
