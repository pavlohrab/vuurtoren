/**
 * How much Dutch: three answers, or a check of 20 words. Both save where the common words start
 * (`starterFrom`) and the level of the first stories.
 */
import { Button, PageHead, Spinner } from "@app/ui";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowRight } from "lucide-react";
import { useMemo } from "react";
import { useServices } from "../../../services/context.js";
import { firstLevelOf } from "../../../services/startStop.js";
import {
  START_LEVEL_KEY,
  type StoryLevel,
  markFoundLevel,
  readStartLevel,
  startLevelHere,
  writeStartLevel,
} from "../../../services/stories.js";
import { writeLocal } from "../../../storage/local.js";
import { DictionaryPack } from "../../settings/DictionaryPack.js";
import { LevelCheck, LevelResult, estimateLevel, levelWords } from "../FirstSteps.js";
import type { StepProps } from "../unfinished.js";
import { NotSaved } from "./NotSaved.js";

const ANSWERS = [
  ["A1", "I am starting"],
  ["A2", "I can read short texts"],
  ["B1", "I can follow the news"],
] as const;

export function Level({
  draft,
  set,
  next,
  canCheck,
  onMarking,
}: StepProps & {
  /** Not with words in Anki: their reviews show what you know. */
  canCheck: boolean;
  /** The words of the check are being saved: the common words are added after them. */
  onMarking: (saved: Promise<unknown>) => void;
}) {
  const services = useServices();
  const qc = useQueryClient();
  // The answer of before, or what the reviews from Anki say.
  const found = draft.level ?? startLevelHere() ?? readStartLevel();
  const save = useMutation({
    mutationFn: async (level: StoryLevel) => {
      const profile = (await services.languageProfile()) ?? {
        ...draft.profile,
        lang: draft.lang,
        tags: [draft.lang],
      };
      await services.saveLanguageProfile({ ...profile, starterFrom: firstLevelOf(level) });
    },
    onSuccess: async (_, level) => {
      writeStartLevel(level);
      markFoundLevel(null);
      set({ level });
      await qc.invalidateQueries({ queryKey: ["languageProfile"] });
      next();
    },
  });
  const bands = useQuery({
    queryKey: ["onboarding", "placement"],
    queryFn: () => services.placementWords(),
    enabled: draft.check === "words",
  });
  const words = useMemo(() => (bands.data ? levelWords(bands.data) : []), [bands.data]);
  const markKnown = async (keys: string[]) => {
    // Kept from the press: reading twenty words takes longer than the next step does.
    const marks = keys.map(
      (key) =>
        services.keepKnown?.(key) ??
        (async () => services.markKnown(await services.inspectWord(key))),
    );
    await Promise.all(
      marks.map(async (mark) => {
        try {
          await mark();
        } catch {
          // Not found (not in the dictionary): this word is skipped.
        }
      }),
    );
    await Promise.all(
      ["learner", "review", "words", "home"].map((k) => qc.invalidateQueries({ queryKey: [k] })),
    );
  };

  if (draft.check === "words")
    return (
      <>
        <PageHead
          key="words"
          title="Check your level"
          line="We'll show you up to 20 words and suggest where to start."
        />
        {words.length ? (
          <LevelCheck
            words={words}
            onDone={(known) => {
              const estimate = estimateLevel(words, known);
              writeStartLevel(estimate.band as StoryLevel);
              // Marked like I know it in Words.
              onMarking(markKnown(known.map((w) => w.key)));
              set({ check: "result", estimate });
            }}
          />
        ) : bands.isError ? (
          <div className="stack">
            <p role="alert" className="error-text">
              Something went wrong.
            </p>
            <Button onClick={() => void bands.refetch()}>Try again</Button>
          </div>
        ) : (
          <Spinner label="Loading words" />
        )}
      </>
    );

  if (draft.check === "result" && draft.estimate) {
    const { words: count, band } = draft.estimate;
    return (
      <>
        <PageHead
          key="result"
          title={`You know about ${count.toLocaleString("en")} words`}
          line={`That’s around ${band}. Vuurtoren will:`}
        />
        <LevelResult estimate={draft.estimate} />
        <NotSaved error={save.error} />
        <Button
          data-enter=""
          variant="primary"
          size="lg"
          className="k-btn--block ob-go"
          busy={save.isPending}
          onClick={() => save.mutate(band as StoryLevel)}
        >
          Continue
        </Button>
      </>
    );
  }

  return (
    <>
      <PageHead key="level" title="How much Dutch do you know?" />
      <div className="ob-levels">
        {ANSWERS.map(([level, says]) => {
          // Reviews can say B2, which has no answer of its own: B1 stands for it and keeps it.
          const kept = level === "B1" && found === "B2" ? "B2" : level;
          return (
            <button
              key={level}
              type="button"
              className="ob-level-answer"
              aria-pressed={found ? kept === found : undefined}
              disabled={save.isPending}
              onClick={() => save.mutate(kept)}
            >
              {says} <span>{level}</span>
            </button>
          );
        })}
      </div>
      <NotSaved error={save.error} />
      {canCheck ? (
        <button
          type="button"
          className="k-link k-link--sm ob-link"
          disabled={save.isPending}
          onClick={() => {
            writeLocal(START_LEVEL_KEY, null);
            // The words say the level now, on the map too.
            set({ check: "words", level: undefined });
          }}
        >
          Check my level with 20 words
          <ArrowRight size={16} aria-hidden />
        </button>
      ) : null}
      {/* On a phone the dictionary comes down from here on, for everyone. */}
      <DictionaryPack autoStart onlyProblems />
    </>
  );
}
