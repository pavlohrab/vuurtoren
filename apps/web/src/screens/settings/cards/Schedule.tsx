/** Cards and new words, how your cards are scheduled: recall, review days, reverse cards, tuning. */
import { starterLevelOf } from "@app/anki";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ChevronRight } from "lucide-react";
import { useRef, useState } from "react";
import { DEFAULT_DECK_OPTIONS, type DeckOptions } from "@app/core";
import { Button, Select, Spinner, useToast } from "@app/ui";
import { plural, relativeTime } from "../../../format.js";
import { useServices } from "../../../services/context.js";
import type { DeckWithLoad, NativeDeckSummary } from "../../../services/nativeTypes.js";
import { errorText } from "../../../services/errors.js";

const RETENTIONS = [0.8, 0.85, 0.87, 0.9, 0.92, 0.95, 0.97];

/** The starter deck of the start level (else the next one up, else the lowest), else any deck. */
function firstDeck(decks: DeckWithLoad[], from = 1): DeckWithLoad | undefined {
  const starters = decks
    .flatMap((deck) => {
      const level = starterLevelOf(deck.name);
      return level === null ? [] : [{ deck, level }];
    })
    .sort((a, b) => a.level - b.level);
  return (starters.find((s) => s.level >= from) ?? starters[0])?.deck ?? decks[0];
}

export function DeckTable({ decks }: { decks: DeckWithLoad[] }) {
  const services = useServices();
  const qc = useQueryClient();
  const toast = useToast();
  const save = useMutation({
    mutationFn: ({ deck, options }: { deck: string; options: DeckOptions }) =>
      services.setDeckOptions(deck, options),
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: ["review"] });
      toast("Saved");
    },
  });
  const set = (d: NativeDeckSummary, patch: Partial<DeckOptions>) =>
    save.mutate({ deck: d.name, options: { ...DEFAULT_DECK_OPTIONS, ...d.options, ...patch } });
  // Decks that have not started (no card answered yet: most starter levels) wait behind one
  // line, so the list shows what is in use. With none started, one of them stands in the table.
  const [showWaiting, setShowWaiting] = useState(false);
  const levels = useQuery({
    queryKey: ["review", "starter"],
    queryFn: () => services.starterLevels(),
  });
  const waiting = decks.filter((d) => d.fresh === d.total);
  const first = waiting.length === decks.length ? firstDeck(decks, levels.data?.from) : undefined;
  const behind = waiting.filter((d) => d !== first);
  // In a list of started decks a single one that waits is not worth a line.
  const folds = first ? behind.length > 0 : behind.length > 1;
  const shown = showWaiting || !folds ? decks : decks.filter((d) => !behind.includes(d));
  return (
    <div className="cards-table-wrap">
      <table className="cards-table" aria-label="Decks">
        <thead>
          <tr>
            <th scope="col">Deck</th>
            <th scope="col">Cards</th>
            <th scope="col">Target recall</th>
          </tr>
        </thead>
        <tbody>
          {shown.map((d) => (
            <tr key={d.name}>
              <th scope="row" title={d.name}>
                {d.name}
              </th>
              <td data-label="Cards">
                <span>
                  {d.total}
                  {d.due ? <span className="k-hint"> · {d.due} due</span> : null}
                </span>
              </td>
              <td data-label="Target recall">
                <select
                  className="k-input"
                  aria-label={`Target recall for ${d.name}`}
                  value={String(d.options.desiredRetention)}
                  onChange={(e) => set(d, { desiredRetention: Number(e.target.value) })}
                >
                  {[...new Set([...RETENTIONS, d.options.desiredRetention])].sort().map((r) => {
                    const perDay = d.load.find((l) => l.retention === r)?.perDay;
                    return (
                      <option key={r} value={String(r)}>
                        {Math.round(r * 100)}%
                        {perDay !== undefined ? ` · about ${perDay} a day` : ""}
                      </option>
                    );
                  })}
                </select>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {folds ? (
        <button
          type="button"
          className="link-button cards-waiting"
          aria-expanded={showWaiting}
          onClick={() => setShowWaiting((v) => !v)}
        >
          {showWaiting
            ? "Hide the decks that have not started"
            : `${plural(behind.length, "more deck")} not started yet`}
        </button>
      ) : null}
      <p className="k-hint" style={{ margin: 0 }}>
        How likely you are to still know a card when it comes back. Higher means more reviews a day.
      </p>
    </div>
  );
}

const WEEKDAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
const DAY_LOAD = [
  { value: "1", label: "Normal" },
  { value: "0.5", label: "Reduced" },
  { value: "0", label: "Minimum" },
];

/** English → Dutch cards for the words you learn, off at first. */
export function ReverseCards() {
  const services = useServices();
  const qc = useQueryClient();
  const settings = useQuery({ queryKey: ["settings"], queryFn: () => services.getSettings() });
  const save = useMutation({
    mutationFn: (reverseCards: boolean) => services.saveSettings({ reverseCards }),
    onSettled: async () => {
      await qc.invalidateQueries({ queryKey: ["settings"] });
      await qc.invalidateQueries({ queryKey: ["review"] });
    },
  });
  if (!settings.data) return null;
  return (
    <section className="stack" aria-labelledby="reverse-h" data-setting="reverseCards">
      <h3 className="settings-h3" id="reverse-h">
        English → Dutch
      </h3>
      <label className="row" style={{ gap: 8, alignItems: "flex-start" }}>
        <input
          type="checkbox"
          checked={settings.data.reverseCards === true}
          onChange={(e) => save.mutate(e.target.checked)}
          style={{ marginTop: 4 }}
        />
        <span>
          Also review English → Dutch
          <br />
          <small className="k-hint">A second card for each word once you know it.</small>
        </span>
      </label>
    </section>
  );
}

/** Lighter days: weekdays with fewer reviews; due dates spread away from them. */
export function ReviewWeek() {
  const services = useServices();
  const qc = useQueryClient();
  const settings = useQuery({ queryKey: ["settings"], queryFn: () => services.getSettings() });
  // The week as last chosen here: quick changes to several days build on each other, not on
  // settings that have not come back yet.
  const [draft, setDraft] = useState<number[] | null>(null);
  const saving = useRef(0);
  const save = useMutation({
    mutationFn: (reviewWeek: number[]) => services.saveSettings({ reviewWeek }),
    onMutate: () => void saving.current++,
    onSettled: async () => {
      await qc.invalidateQueries({ queryKey: ["settings"] });
      if (--saving.current === 0) setDraft(null);
    },
  });
  const week =
    draft ??
    (settings.data?.reviewWeek?.length === 7 ? settings.data.reviewWeek : [1, 1, 1, 1, 1, 1, 1]);
  const choose = (day: number, load: number) => {
    const next = week.map((x, j) => (j === day ? load : x));
    setDraft(next);
    save.mutate(next);
  };
  return (
    <section className="stack" aria-labelledby="review-week-h" data-setting="reviewWeek">
      <h3 className="settings-h3" id="review-week-h">
        Review days
      </h3>
      <p className="k-hint" style={{ margin: 0 }}>
        Days you want fewer reviews. Vuurtoren moves cards away from them where it can.
      </p>
      <div className="cards-week">
        {WEEKDAYS.map((day, i) => (
          <Select
            key={day}
            label={day}
            value={String(week[i] ?? 1)}
            onValueChange={(v) => choose(i, Number(v))}
            options={DAY_LOAD}
          />
        ))}
      </div>
    </section>
  );
}

const fmt = (n: number | undefined) => (n === undefined ? "–" : n.toFixed(4));

export function Tuning() {
  const services = useServices();
  const qc = useQueryClient();
  const [progress, setProgress] = useState<string | null>(null);
  const info = useQuery({ queryKey: ["review", "tuning"], queryFn: () => services.tuning() });
  const run = useMutation({
    mutationFn: () => services.optimiseNow(setProgress),
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: ["review"] });
      await qc.invalidateQueries({ queryKey: ["learner"] });
    },
  });
  const t = run.data ?? info.data;
  return (
    <section className="stack" aria-labelledby="tuning-h">
      <h3 className="settings-h3" id="tuning-h">
        Tuned to you
      </h3>
      <p className="k-hint" style={{ margin: 0 }}>
        Vuurtoren learns how quickly you forget from your past reviews. It does this by itself every
        30 days.
      </p>
      {t ? (
        <p style={{ margin: 0 }} role="status">
          {t.tuned
            ? `Tuned on ${plural(t.reviewsUsed, "review")}${t.at ? `, ${relativeTime(t.at)}` : ""}.`
            : "Using the standard settings."}{" "}
          {plural(t.history, "review")} in your history.
        </p>
      ) : null}
      {t?.logLoss !== undefined ? (
        <details className="k-disclosure">
          <summary>
            <ChevronRight size={16} className="k-disclosure-icon" aria-hidden />
            Technical details
          </summary>
          <div className="k-disclosure-body">
            <table className="cards-table cards-metrics" aria-label="Fit before and after tuning">
              <thead>
                <tr>
                  <th scope="col">Fit (lower is better)</th>
                  <th scope="col">Before</th>
                  <th scope="col">Now</th>
                </tr>
              </thead>
              <tbody>
                <tr>
                  <th scope="row">Log loss</th>
                  <td>{fmt(t.previousLogLoss)}</td>
                  <td>{fmt(t.logLoss)}</td>
                </tr>
                <tr>
                  <th scope="row">RMSE</th>
                  <td>{fmt(t.previousRmse)}</td>
                  <td>{fmt(t.rmse)}</td>
                </tr>
              </tbody>
            </table>
          </div>
        </details>
      ) : null}
      {run.isSuccess && !run.data.improved ? (
        <p className="k-hint" style={{ margin: 0 }}>
          The new settings were not better, so the old ones stay.
        </p>
      ) : null}
      <div className="row">
        <Button disabled={run.isPending} onClick={() => run.mutate()}>
          {run.isPending ? <Spinner label="Optimizing" /> : null}
          Optimize now
        </Button>
        {run.isPending && progress ? <span className="k-hint">{progress}</span> : null}
      </div>
      {run.isError ? (
        <p role="alert" className="error-text" style={{ margin: 0 }}>
          {errorText(run.error)}
        </p>
      ) : null}
    </section>
  );
}
