import { starterBand } from "@app/anki";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Button, Select, Spinner, useToast } from "@app/ui";
import { plural } from "../../../format.js";
import { useServices } from "../../../services/context.js";
import { errorText } from "../../../services/errors.js";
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
  if (!levels.data) return null;
  const { held, all, from } = levels.data;
  const missing = Array.from({ length: all }, (_, i) => i + 1).filter((l) => !held.includes(l));
  const range = (l: number) => `${(l - 1) * 500 + 1}–${l * 500}`;
  return (
    <section className="stack" aria-labelledby="starter-h">
      <h3 className="settings-h3" id="starter-h">
        Common words
      </h3>
      <p className="k-hint" style={{ margin: 0 }}>
        {held.length
          ? `The most common Dutch words, 500 per level. You have ${held.length} of the ${all} levels.`
          : "The most common Dutch words, 500 per level, each with an example sentence."}
      </p>
      {held.length ? (
        <div style={{ maxWidth: 320 }}>
          <Select
            label="Start new words from level"
            value={String(from)}
            disabled={start.isPending}
            options={Array.from({ length: all }, (_, i) => ({
              value: String(i + 1),
              label: `${starterBand(i + 1)} (words ${range(i + 1)})`,
            }))}
            onValueChange={(v) => start.mutate(Number(v))}
          />
          <p className="k-hint">The levels below it get no new cards.</p>
        </div>
      ) : null}
      {missing.length ? (
        <div className="row">
          <Button disabled={add.isPending} onClick={() => add.mutate(missing)}>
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
