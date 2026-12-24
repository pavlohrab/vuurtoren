import { errorText } from "../../../services/errors.js";
import { plural } from "../../../format.js";
import { rootDeck } from "@app/core";
import { Button, Checkbox, PageHead, Spinner } from "@app/ui";
import { useQuery } from "@tanstack/react-query";
import { useServices } from "../../../services/context.js";
import { deckRows } from "../deckParts.js";
import type { StepProps } from "../unfinished.js";
import { StepForm } from "./StepForm.js";

/** Which decks hold the Dutch words, or none of them: Start fresh. */
export function Decks({
  draft,
  set,
  onFound,
  onContinue,
}: StepProps & {
  /** The decks that were found, to tick the suggested ones once. */
  onFound: (rows: ReturnType<typeof deckRows>) => void;
  onContinue: () => void;
}) {
  const services = useServices();
  const status = useQuery({
    queryKey: ["onboarding", "ankiStatus"],
    queryFn: () => services.ankiStatus(),
  });
  const reads = status.data?.connected === true && !draft.noAnki;
  const decks = useQuery({
    queryKey: ["onboarding", "suggestDecks"],
    queryFn: async () => {
      const found = await services.suggestDecks();
      onFound(deckRows(found, []));
      return found;
    },
    enabled: reads,
    staleTime: Infinity,
  });
  const rows = decks.data ? deckRows(decks.data, draft.sources) : [];
  const same = (a: { deck: string; modelName?: string | undefined }, model?: string) =>
    !a.modelName || a.modelName === model;
  return (
    <StepForm disabled={reads && (decks.isPending || decks.isError)} onSubmit={onContinue}>
      <PageHead title="Which decks hold your Dutch words?" line="Suggested decks are ticked." />
      {!reads ? (
        <p>Without Anki, Vuurtoren starts fresh. You can connect Anki later in Settings.</p>
      ) : decks.isPending ? (
        <p role="status">
          <Spinner label="Looking at your decks" /> Looking at your decks…
        </p>
      ) : decks.isError ? (
        <>
          <p role="alert" className="error-text">
            Could not look at your decks. {errorText(decks.error)}
          </p>
          <Button onClick={() => void decks.refetch()}>Try again</Button>
        </>
      ) : (
        <div className="ob-picks">
          {rows.length ? null : <p>No Dutch vocabulary decks found in your collection.</p>}
          {rows.map((r) => (
            <div className="ob-pick" key={`${r.deck} ${r.modelName ?? ""}`}>
              <Checkbox
                checked={draft.sources.some((c) => c.deck === r.deck && same(c, r.modelName))}
                onCheckedChange={(on) =>
                  set({
                    sources: [
                      ...draft.sources.filter((c) => !(c.deck === r.deck && same(c, r.modelName))),
                      ...(on ? [r.source] : []),
                    ],
                  })
                }
              >
                <span dir="auto">{r.deck}</span>
                {r.suggested ? <span className="ob-pick-meta">Suggested</span> : null}
                <span className="ob-pick-meta">
                  {r.noteCount === undefined ? "Not checked yet" : plural(r.noteCount, "note")}
                  {r.modelName && rows.some((o) => o !== r && o.deck === r.deck)
                    ? `, ${r.modelName}`
                    : ""}
                </span>
                {r.examples.length ? (
                  <span className="ob-pick-meta" lang="nl">
                    {r.examples.join(", ")}
                  </span>
                ) : null}
              </Checkbox>
            </div>
          ))}
          <div className="ob-pick ob-pick--fresh">
            <Checkbox
              checked={draft.sources.length === 0}
              onCheckedChange={(on) =>
                set({
                  sources: on
                    ? []
                    : deckRows(decks.data, [])
                        .filter((r) => r.suggested)
                        .map((r) => r.source),
                })
              }
            >
              Start fresh
              <span className="ob-pick-meta">
                Vuurtoren creates {rootDeck(draft.lang)} and fills it with the words you add while
                reading.
              </span>
            </Checkbox>
          </div>
        </div>
      )}
    </StepForm>
  );
}
