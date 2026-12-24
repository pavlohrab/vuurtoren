import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { type ReactNode, useState } from "react";
import { type LanguageProfile, PROFILE_LANGUAGES, defaultProfile, profileMode } from "@app/core";
import { Button, SectionHead, SettingRow, Skeleton, Spinner, useToast } from "@app/ui";
import { useServices } from "../../services/context.js";
import { DeckChecklist, DestinationFields, deckRows } from "../onboarding/deckParts.js";

import { SavedNote } from "./SavedNote.js";
import { useAutosave } from "./useAutosave.js";
import { errorText } from "../../services/errors.js";

/** Settings → Cards and new words: the language profile, with the parts for where the words are. */
export function LanguageDecksSettings({
  cards,
}: {
  cards: Record<"vuurtoren" | "anki", { head?: ReactNode; rows: ReactNode; rest: ReactNode }>;
}) {
  const services = useServices();
  const qc = useQueryClient();
  const toast = useToast();
  const saved = useQuery({
    queryKey: ["languageProfile"],
    queryFn: () => services.languageProfile(),
  });
  // Only what was changed here: the rest follows the saved profile, which a sync can replace.
  const [draft, setDraft] = useState<Partial<LanguageProfile> | null>(null);
  const base = saved.data ?? (saved.isSuccess ? defaultProfile("nl") : null);
  // A change that could not be saved is not shown: the page keeps to what is saved.
  const [failed, setFailed] = useState<Partial<LanguageProfile> | null>(null);
  const unsaved = draft !== null && draft === failed;
  const profile = base ? { ...base, ...(unsaved ? null : draft) } : null;
  const change = (patch: Partial<LanguageProfile>) =>
    setDraft((d) => ({ ...(d === failed ? null : d), ...patch }));
  const detect = useMutation({ mutationFn: () => services.suggestDecks() });
  // Saved a moment after each change; an empty default deck is not saved.
  const save = useAutosave(
    draft,
    async (changed) => {
      const current = (await services.languageProfile()) ?? defaultProfile("nl");
      const p = { ...current, ...changed };
      const sourcesChanged = JSON.stringify(p.sources) !== JSON.stringify(current.sources);
      // The mode is changed only by the move to Vuurtoren, never by this form.
      try {
        await services.saveLanguageProfile({ ...p, mode: current.mode ?? "connected" });
      } catch (e) {
        setFailed(changed);
        throw e;
      }
      await qc.invalidateQueries({ queryKey: ["languageProfile"] });
      await qc.invalidateQueries({ queryKey: ["deckChoices"] });
      if (sourcesChanged) toast("Decks saved", "Sync from Anki to read the chosen decks.");
    },
    { valid: Boolean(draft && profile?.destinations.default.trim()) },
  );

  if (!profile) return <Skeleton style={{ height: 160 }} />;
  const rows = deckRows(detect.data ?? [], profile.sources);
  // The saved mode decides (a move to Vuurtoren changes it outside this form).
  const native = profileMode(saved.data ?? profile) === "native";

  const here = native ? cards.vuurtoren : cards.anki;
  const language = PROFILE_LANGUAGES.find((l) => l.code === profile.lang);

  return (
    <section className="stack" aria-label="Cards and new words">
      <SavedNote status={save.status} error={save.error} />
      {saved.data === null ? (
        <p className="ob-note">
          Vuurtoren does not know your decks yet. <Link to="/welcome">Set up step by step</Link>, or
          choose them here.
        </p>
      ) : null}
      <div className="cards-rows">
        {here.head}
        <SettingRow
          label="Language you are learning"
          control={
            language ? (
              <span className="k-hint">
                <span lang={language.code}>{language.name}</span> ({language.english})
              </span>
            ) : null
          }
        />
        {here.rows}
      </div>
      {here.rest}

      {native ? null : (
        <section className="cards-part" aria-labelledby="decks-h">
          <SectionHead id="decks-h" title="Decks Vuurtoren reads" />
          <p className="k-hint" style={{ margin: 0 }}>
            Words in these decks count as known or learning.
          </p>
          {rows.length ? (
            <DeckChecklist
              rows={rows}
              chosen={profile.sources}
              onChange={(sources) => change({ sources })}
            />
          ) : (
            <p style={{ margin: 0 }}>No decks chosen. Detect your decks to see suggestions.</p>
          )}
          <div className="row">
            <Button onClick={() => detect.mutate()} disabled={detect.isPending}>
              {detect.isPending ? <Spinner label="Looking at your decks" /> : null}
              {detect.data ? "Detect again" : "Detect decks"}
            </Button>
            {detect.data && detect.data.length === 0 ? (
              <span className="k-hint">No Dutch vocabulary decks found.</span>
            ) : null}
          </div>
          {detect.isError ? (
            <p role="alert" className="error-text" style={{ margin: 0 }}>
              Could not look at your decks. {errorText(detect.error)}
            </p>
          ) : null}
        </section>
      )}

      <section className="cards-part" aria-labelledby="new-words-h">
        <SectionHead id="new-words-h" title="Where new words go" />
        <DestinationFields
          profile={profile}
          onChange={(next) =>
            change(
              next.courseDecks === profile.courseDecks
                ? { destinations: next.destinations }
                : { courseDecks: next.courseDecks },
            )
          }
        />
        {draft && !profile.destinations.default.trim() ? (
          <p className="error-text" role="alert" style={{ margin: 0 }}>
            Name a default deck to save.
          </p>
        ) : null}
      </section>
    </section>
  );
}
