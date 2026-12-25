/**
 * "Suggested by Claude": words that Claude Code queued over MCP (suggest_words_for_anki). Nothing
 * is added until Add is pressed here, and Dismiss drops a word.
 */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ChevronRight } from "lucide-react";
import { useState } from "react";
import { AddToAnki, Button, deckName, useNativeMode, useToast } from "@app/ui";
import { useServices } from "../../services/context.js";
import { errorText } from "../../services/errors.js";
import { useDeckChoice } from "../useDeckChoice.js";
// The fold of Levels.
import "./wordLevels.css";

export function WordSuggestions() {
  const services = useServices();
  const qc = useQueryClient();
  const toast = useToast();
  const native = useNativeMode();
  const deckChoice = useDeckChoice("mcp");
  const [open, setOpen] = useState(false);
  const q = useQuery({ queryKey: ["suggested-words"], queryFn: () => services.suggestedWords() });
  const refresh = () => {
    for (const k of ["suggested-words", "words", "inspect-word", "home", "learner"])
      void qc.invalidateQueries({ queryKey: [k] });
  };
  const add = useMutation({
    mutationFn: (key: string) =>
      services.addSuggestedToAnki(key, deckChoice.chosen ? { deck: deckChoice.chosen } : undefined),
    onSuccess: ({ deck }) => {
      toast(native ? "Added to your words" : "Added to Anki", deckName(deck));
      refresh();
    },
    onError: (e) =>
      toast(native ? "Could not add the word" : "Could not add to Anki", errorText(e)),
  });
  const dismiss = useMutation({
    mutationFn: (key: string) => services.dismissSuggestion(key),
    onSuccess: refresh,
  });
  const list = q.data ?? [];
  if (list.length === 0) return null;

  return (
    <div className="ws">
      {/* The fold of Levels. */}
      <h2 className="lv-h">
        <button
          type="button"
          className="lv-fold"
          aria-expanded={open}
          onClick={() => setOpen((o) => !o)}
        >
          <ChevronRight size={16} aria-hidden />
          Suggested by Claude{" "}
          <span className="lv-meta">
            {list.length} {list.length === 1 ? "word" : "words"} to add
          </span>
        </button>
      </h2>
      {open ? (
        <ul aria-label="Suggested words">
          {list.map((s) => (
            <li key={s.key}>
              <div className="ws-text">
                <b lang="nl">{s.word}</b> {s.gloss ? <span>{s.gloss}</span> : null}
                {s.sentence ? <p lang="nl">{s.sentence}</p> : null}
                {s.note ? <p className="ws-note">{s.note}</p> : null}
              </div>
              <div className="ws-acts">
                {deckChoice.addDeck ? (
                  <AddToAnki
                    {...deckChoice.addDeck}
                    size="sm"
                    subject={s.word}
                    disabled={add.isPending}
                    onAdd={() => add.mutate(s.key)}
                  />
                ) : (
                  <Button size="sm" disabled={add.isPending} onClick={() => add.mutate(s.key)}>
                    {native ? "Add to my words" : "Add to Anki"}
                  </Button>
                )}
                <Button
                  size="sm"
                  variant="ghost"
                  aria-label={`Dismiss ${s.word}`}
                  onClick={() => dismiss.mutate(s.key)}
                >
                  Dismiss
                </Button>
              </div>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
