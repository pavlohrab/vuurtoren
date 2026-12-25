import { starterBand } from "@app/anki";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useRouterState } from "@tanstack/react-router";
import { useEffect, useLayoutEffect, useRef } from "react";
import { Button, Select, SettingRow, Spinner, useToast } from "@app/ui";
import { plural } from "../../../format.js";
import { useServices } from "../../../services/context.js";
import { errorText } from "../../../services/errors.js";
import { keepInView } from "../Fold.js";
import { LEVEL_ROW } from "../places.js";
import { AFFECTED } from "./imported.js";

/**
 * The most common words, 500 a level: add the levels, and choose the level new words start
 * from (the levels below it get no new cards).
 */
export function CommonWords() {
  const services = useServices();
  const qc = useQueryClient();
  const toast = useToast();
  const levels = useQuery({
    queryKey: ["review", "starter"],
    queryFn: () => services.starterLevels(),
  });
  const refresh = async () => {
    for (const k of AFFECTED) await qc.invalidateQueries({ queryKey: [k] });
  };
  const add = useMutation({
    mutationFn: (which: number[]) => services.addStarterLevels({ levels: which }),
    onSuccess: async (r) => {
      await refresh();
      toast(
        "Words added",
        `${plural(r.added, "new card")}${r.skipped ? `; ${plural(r.skipped, "word")} you already had` : ""}.`,
      );
    },
  });
  const start = useMutation({
    mutationFn: (level: number) => services.setStarterFrom(level),
    onSuccess: async () => {
      await refresh();
      toast("Saved");
    },
  });
  // Change my level leads here: the row comes into view, with the focus on its control.
  const row = useRef<HTMLElement>(null);
  const named = useRouterState({ select: (s) => s.location.hash === LEVEL_ROW });
  const here = named && levels.data !== undefined;
  useLayoutEffect(() => {
    if (here && row.current) return keepInView(row.current, "center");
  }, [here]);
  // After the page's title, which takes the focus when the page opens.
  useEffect(() => {
    if (here)
      row.current?.querySelector<HTMLElement>("select, button")?.focus({ preventScroll: true });
  }, [here]);
  if (!levels.data) return null;
  const { held, all, from } = levels.data;
  const missing = Array.from({ length: all }, (_, i) => i + 1).filter((l) => !held.includes(l));
  const range = (l: number) => `${(l - 1) * 500 + 1}–${l * 500}`;
  return (
    <section ref={row} className="part-words" aria-labelledby={LEVEL_ROW}>
      <SettingRow
        label={<h3 id={LEVEL_ROW}>Common words</h3>}
        line="Vuurtoren has about 5,000 of the most common Dutch words. New words start from the level you choose."
        control={
          held.length ? (
            <Select
              aria-label="Start new words from level"
              value={String(from)}
              shown={starterBand(from)}
              busy={start.isPending}
              options={Array.from({ length: all }, (_, i) => ({
                value: String(i + 1),
                label: `${starterBand(i + 1)} (words ${range(i + 1)})`,
              }))}
              onValueChange={(v) => start.mutate(Number(v))}
            />
          ) : null
        }
      />
      {missing.length ? (
        <div className="row">
          <Button busy={add.isPending} onClick={() => add.mutate(missing)}>
            {add.isPending ? <Spinner label="Adding words" /> : null}
            {held.length ? "Add the missing levels" : "Add the most common words"}
          </Button>
        </div>
      ) : null}
      {add.isError || start.isError ? (
        <p role="alert" className="error-text" style={{ margin: 0 }}>
          Could not change the words. {errorText(add.error ?? start.error)}
        </p>
      ) : null}
    </section>
  );
}
