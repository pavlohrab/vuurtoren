/**
 * "Write a story": an AI-written text at your level, saved to Your texts (docs/ai.md, Stories).
 * The form is the last tab of Add text; a grammar topic page and a course unit link to it with
 * their topic or words preset. Shown only when an AI provider is configured (`useAIReady`).
 */
import { pct } from "../format.js";
import { useIsMutating, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate, useRouter } from "@tanstack/react-router";
import { ChevronRight, Sparkles } from "lucide-react";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { STORY_WORDS, estimateStoryTokens } from "@app/ai";
import { grammarTopic, grammarTopics } from "@app/content";
import { Button, Input, Spinner, useToast } from "@app/ui";
import type { StoryLength, StoryStyle, StoryTargetSource } from "../services/aiTypes.js";
import { useServices } from "../services/context.js";

/** The length stops (AI5): named for what they are, the word count beside the name. */
const LENGTHS: { value: StoryLength; label: string }[] = [
  { value: "short", label: "Quick" },
  { value: "medium", label: "Short" },
  { value: "long", label: "Medium" },
  { value: "xl", label: "Long" },
  { value: "xxl", label: "Extended" },
];
/** The text couldn't be written: why, in plain words (a timeout says so). */
function writeError(e: unknown): string {
  const msg = e instanceof Error ? e.message : String(e);
  const slow =
    (e instanceof Error && (e.name === "TimeoutError" || e.name === "AbortError")) ||
    /time(d)? ?out|took too long/i.test(msg);
  return slow
    ? "The text couldn't be written: the AI provider took too long."
    : `The text couldn't be written: ${msg}`;
}

/** What the button writes, per format. */
const WRITE_WHAT: Record<StoryStyle, string> = {
  story: "story",
  dialogue: "dialogue",
  news: "article",
  letter: "letter",
};
const STYLES: { value: StoryStyle; label: string }[] = [
  { value: "story", label: "Story" },
  { value: "dialogue", label: "Dialogue" },
  { value: "news", label: "News" },
  { value: "letter", label: "Letter" },
];
/** Known words sent with the prompt (see liveAI createStory). */
const PROMPT_LEMMAS = 300;

export interface StoryPreset {
  topic?: string;
  /** Grammar topic page id: the story features it. */
  grammarTopic?: string;
  /** Course unit: its new words are the default targets. */
  unit?: { courseId: string; unitN: number };
}

/** True when an AI provider is configured (AI buttons are hidden otherwise). */
export function useAIReady(): boolean {
  const services = useServices();
  const q = useQuery({ queryKey: ["ai-status"], queryFn: () => services.aiStatus() });
  return q.data?.configured === true;
}

/** The search params of Add text that open "Write a story" with a preset. */
export function storySearch(preset: StoryPreset = {}) {
  return {
    tab: "story",
    ...(preset.topic ? { topic: preset.topic } : {}),
    ...(preset.grammarTopic ? { grammar: preset.grammarTopic } : {}),
    ...(preset.unit ? { course: preset.unit.courseId, unit: String(preset.unit.unitN) } : {}),
  };
}

/** A link to "Write a story" with a preset. Renders nothing without a configured provider. */
export function WriteStoryLink({
  preset = {},
  variant = "secondary",
}: {
  preset?: StoryPreset;
  variant?: "primary" | "secondary" | "ghost";
}) {
  const ready = useAIReady();
  if (!ready) return null;
  return (
    <Link to="/import" search={storySearch(preset)} className={`k-btn k-btn--${variant}`}>
      <Sparkles size={16} aria-hidden /> Write a story
    </Link>
  );
}

const tokensText = (n: number) =>
  n >= 1000 ? `${(Math.round(n / 100) / 10).toLocaleString("en")}K` : String(n);

/** Learning and new words together stay under this share of the story. */
const MIX_MAX = 50;

/**
 * B8 · A story being written outlives the form: leave and come back, and the form still says
 * it is writing (its button busy, the step it is on); the toast says when it is ready.
 */
const WRITING = ["story-write"];
let writingStep: string | null = null;
const stepListeners = new Set<() => void>();
const setWritingStep = (step: string | null) => {
  writingStep = step;
  for (const l of stepListeners) l();
};
const subscribeStep = (l: () => void) => {
  stepListeners.add(l);
  return () => stepListeners.delete(l);
};

/**
 * New words: up to 5%, 3% suggested. Reading research advises keeping words left to guess
 * under about 2–3% (Nation 2014); past that they start to get in the way of reading.
 */
const FRESH_MAX = 5;
const FRESH_SUGGESTED = 3;

type Focus = "learning" | "unit" | "grammar";

export function StoryForm({ preset = {} }: { preset?: StoryPreset }) {
  const services = useServices();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const toast = useToast();
  const [length, setLength] = useState<StoryLength>("medium");
  const [style, setStyle] = useState<StoryStyle>("story");
  const [focus, setFocus] = useState<Focus>(
    preset.unit ? "unit" : preset.grammarTopic ? "grammar" : "learning",
  );
  const [grammarId, setGrammarId] = useState(preset.grammarTopic ?? "");
  const [topic, setTopic] = useState(preset.topic ?? "");
  // An empty topic lets the AI choose (S1: one field, no switch).
  const ownTopic = topic.trim() !== "";
  const [notes, setNotes] = useState("");
  // Off until the comparison (AI4) shows the extra call improves the Dutch.
  // On by default (AI4): it fixed real mistakes in nearly every story, from every model.
  const [checkDutch, setCheckDutch] = useState(true);
  // Percentages of the story's words; known words are the rest.
  const [learning, setLearning] = useState(15);
  // New words: a few per page; each is used twice or more (story.ts).
  const [fresh, setFresh] = useState(FRESH_SUGGESTED);
  const progress = useSyncExternalStore(subscribeStep, () => writingStep);
  // Two linked sliders: moving one past the 50% cap takes the room from the other.
  const setLearningPct = (v: number) => {
    setLearning(v);
    if (v + fresh > MIX_MAX) setFresh(MIX_MAX - v);
  };
  const setFreshPct = (v: number) => {
    setFresh(v);
    if (learning + v > MIX_MAX) setLearning(MIX_MAX - v);
  };
  const known = 100 - learning - fresh;

  const storyWords = STORY_WORDS[length];
  // About one learning word per three uses of the share, so each comes back a few times.
  const targetCount = Math.max(3, Math.min(20, Math.round((storyWords * learning) / 100 / 3)));
  const targetSource: StoryTargetSource | null =
    learning === 0
      ? null
      : focus === "unit" && preset.unit
        ? { kind: "unit", ...preset.unit }
        : { kind: "learn-now", limit: targetCount };
  const targets = useQuery({
    queryKey: ["story-targets", targetSource],
    queryFn: () => services.storyTargets(targetSource!),
    enabled: targetSource !== null,
  });
  const topicPage =
    (focus === "grammar" || (focus === "unit" && preset.grammarTopic)) && grammarId
      ? grammarTopic(grammarId)
      : undefined;

  const est = estimateStoryTokens({
    length,
    knownLemmas: Array.from({ length: PROMPT_LEMMAS }, () => ""),
    checkDutch,
  });

  const mounted = useRef(true);
  const router = useRouter();
  const formPath = useRef(router.latestLocation.pathname);
  useEffect(
    () => () => {
      mounted.current = false;
    },
    [],
  );
  const create = useMutation({
    mutationKey: WRITING,
    mutationFn: () =>
      services.createStory(
        {
          topic: ownTopic ? topic.trim() : "",
          length,
          style,
          targetWords: learning > 0 ? (targets.data ?? []) : [],
          mix: { learning: learning / 100, fresh: fresh / 100 },
          ...(notes.trim() ? { notes: notes.trim() } : {}),
          ...(checkDutch ? { checkDutch: true } : {}),
          ...(topicPage ? { grammarTopic: topicPage.id } : {}),
        },
        setWritingStep,
      ),
    onSuccess: async (r) => {
      await qc.invalidateQueries({ queryKey: ["texts"] });
      const open = () => void navigate({ to: "/read/$textId", params: { textId: r.textId } });
      const detail = r.missingTargets.length
        ? `It does not use: ${r.missingTargets.join(", ")}.`
        : r.coverage !== null
          ? `You know about ${pct(r.coverage)} of its words.`
          : undefined;
      // Still on the form: the story opens. Gone to another screen meanwhile: it stays there,
      // and the toast offers the story (RC2).
      // The form's own address, not only mounted: a lazily loaded screen keeps the old one
      // mounted while it loads.
      if (mounted.current && router.latestLocation.pathname === formPath.current) {
        toast(`Saved “${r.title}” to Your texts`, detail);
        open();
      } else toast(`Story saved: “${r.title}”`, detail, { label: "Open story", onAct: open });
    },
    onError: (e) => {
      // Gone to another screen meanwhile: the form's message would go unseen.
      if (!(mounted.current && router.latestLocation.pathname === formPath.current))
        toast("The story wasn't written", writeError(e));
    },
    onSettled: () => setWritingStep(null),
  });

  // Writing here, or still writing from an earlier visit to the form.
  const writing = useIsMutating({ mutationKey: WRITING }) > 0;
  const lengthAt = Math.max(
    0,
    LENGTHS.findIndex((l) => l.value === length),
  );
  const practiseWords = learning > 0 ? (targets.data ?? []) : [];
  const optionsHint =
    focus === "grammar" && topicPage
      ? topicPage.title
      : practiseWords.length
        ? `Words to practise: ${practiseWords.slice(0, 3).join(", ")}${practiseWords.length > 3 ? ` + ${practiseWords.length - 3} more` : ""}`
        : "Words to practise, grammar, notes";
  const option = <T extends string>(value: T, current: T, set: (v: T) => void, label: string) => (
    <button
      key={value}
      type="button"
      className="practice-option"
      aria-pressed={value === current}
      disabled={writing}
      onClick={() => set(value)}
    >
      {label}
    </button>
  );

  return (
    <>
      <form
        className="stack story-form"
        onSubmit={(e) => {
          e.preventDefault();
          if (writing) return;
          create.mutate();
          toast(
            "Writing your story",
            "You can leave this screen: it says when the story is ready.",
          );
        }}
      >
        <fieldset className="practice-group">
          <legend className="k-label">Format</legend>
          <div className="practice-options">
            {STYLES.map((st) => option(st.value, style, setStyle, st.label))}
          </div>
        </fieldset>

        <Input
          label="Topic (optional)"
          value={topic}
          placeholder="Leave blank to let the AI choose."
          disabled={writing}
          onChange={(e) => setTopic(e.target.value)}
        />

        {/* Length as stops on one line (AI5): the chosen one in full above. */}
        <label className="story-length">
          <span className="k-label">Length</span>
          <b className="story-length-now">
            {LENGTHS[lengthAt]!.label} · about {STORY_WORDS[length].toLocaleString("en")} words
            {STORY_WORDS[length] > 1000 ? (
              <span className="k-hint story-length-slow"> · takes a few minutes</span>
            ) : null}
          </b>
          <input
            type="range"
            min={0}
            max={LENGTHS.length - 1}
            step={1}
            value={lengthAt}
            disabled={writing}
            aria-valuetext={`${LENGTHS[lengthAt]!.label}, about ${STORY_WORDS[length].toLocaleString("en")} words`}
            onChange={(e) => setLength(LENGTHS[Number(e.target.value)]!.value)}
          />
          <span className="story-length-stops" aria-hidden>
            {LENGTHS.map((l, i) => (
              <span key={l.value} data-on={i === lengthAt ? "" : undefined}>
                {l.label}
              </span>
            ))}
          </span>
        </label>

        {/* The rest folds away (S1): the words to practise, grammar, the mix and notes. */}
        <details className="k-disclosure story-options">
          <summary>
            <ChevronRight size={16} className="k-disclosure-icon" aria-hidden />
            Story options
            <span className="k-disclosure-hint">{optionsHint}</span>
          </summary>
          <div className="k-disclosure-body stack">
            <fieldset className="practice-group">
              <legend className="k-label">Words to practise</legend>
              <div className="practice-options">
                {option<Focus>("learning", focus, setFocus, "My learning words")}
                {preset.unit
                  ? option<Focus>(
                      "unit",
                      focus,
                      setFocus,
                      preset.grammarTopic && grammarTopic(preset.grammarTopic)
                        ? `This unit's words and ${grammarTopic(preset.grammarTopic)?.title}`
                        : "This unit's words",
                    )
                  : null}
                {option<Focus>("grammar", focus, setFocus, "A grammar topic")}
              </div>
              {focus === "grammar" ? (
                <label className="k-field">
                  <span className="k-label">Grammar topic</span>
                  <select
                    className="k-input"
                    value={grammarId}
                    disabled={writing}
                    onChange={(e) => setGrammarId(e.target.value)}
                  >
                    <option value="">Choose a topic</option>
                    {grammarTopics().map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.title} ({t.level})
                      </option>
                    ))}
                  </select>
                </label>
              ) : null}
              {learning > 0 && targets.data?.length ? (
                <p className="k-hint" style={{ margin: 0 }}>
                  It uses: {targets.data.join(", ")}
                </p>
              ) : null}
            </fieldset>

            <fieldset className="practice-group">
              <legend className="k-label">Suggested word mix</legend>
              <div
                className="story-mix"
                role="img"
                aria-label={`${known}% known words, ${learning}% learning words, ${fresh}% new words`}
              >
                <span className="story-mix-known" style={{ flexBasis: `${known}%` }}>
                  Known {known}%
                </span>
                {learning > 0 ? (
                  <span className="story-mix-learning" style={{ flexBasis: `${learning}%` }}>
                    {learning >= 10 ? `${learning}%` : ""}
                  </span>
                ) : null}
                {fresh > 0 ? (
                  <span className="story-mix-new" style={{ flexBasis: `${fresh}%` }}>
                    {fresh >= 10 ? `${fresh}%` : ""}
                  </span>
                ) : null}
              </div>
              <label className="story-slider">
                <span>
                  Practice words <b>{learning}%</b>
                </span>
                <input
                  type="range"
                  min={0}
                  max={MIX_MAX}
                  step={5}
                  value={learning}
                  disabled={writing}
                  onChange={(e) => setLearningPct(Number(e.target.value))}
                />
              </label>
              <label className="story-slider">
                <span>
                  New words <b>{fresh}%</b>
                </span>
                <input
                  type="range"
                  min={0}
                  max={FRESH_MAX}
                  step={1}
                  value={fresh}
                  disabled={writing}
                  onChange={(e) => setFreshPct(Math.min(FRESH_MAX, Number(e.target.value)))}
                />
              </label>
              {fresh > FRESH_SUGGESTED ? (
                <p className="k-hint story-warn" role="status" style={{ margin: 0 }}>
                  We suggest at most {FRESH_SUGGESTED}% new words. More than that starts to get in
                  the way of reading.
                </p>
              ) : null}
              <p className="k-hint" style={{ margin: 0 }}>
                About {Math.round((storyWords * known) / 100)} known,{" "}
                {Math.round((storyWords * learning) / 100)} learning and{" "}
                {Math.round((storyWords * fresh) / 100)} new words. Learning and new words together
                stay under {MIX_MAX}%.
              </p>
            </fieldset>

            <label className="k-field">
              <span className="k-label">Notes (optional)</span>
              <textarea
                className="k-input story-notes"
                rows={2}
                value={notes}
                placeholder="Make it funny, set it in Amsterdam, …"
                disabled={writing}
                onChange={(e) => setNotes(e.target.value)}
              />
            </label>
            {/* AI3: an editor reads the draft and fixes what reads wrong. */}
            <label className="row story-check" style={{ gap: 8, alignItems: "flex-start" }}>
              <input
                type="checkbox"
                checked={checkDutch}
                disabled={writing}
                onChange={(e) => setCheckDutch(e.target.checked)}
              />
              <span>
                Check the Dutch
                <span className="k-hint" style={{ display: "block" }}>
                  One extra AI call.
                </span>
              </span>
            </label>
          </div>
        </details>

        <p className="k-hint" style={{ margin: 0 }}>
          Your AI provider gets the request, up to {PROMPT_LEMMAS} of your words and your practice
          words.
        </p>
        <details className="k-disclosure story-usage">
          <summary>
            <ChevronRight size={16} className="k-disclosure-icon" aria-hidden />
            Usage details
          </summary>
          <p className="k-hint k-disclosure-body">
            About {tokensText(est.input)} tokens in and {tokensText(est.output)} out, with one
            rewrite{checkDutch ? " and Check the Dutch" : ""}. Your AI provider sets the price.
          </p>
        </details>
        {/* What happened, and the way on beside it; the form keeps what was chosen (S1). */}
        {create.isError ? (
          <div role="alert" className="story-error">
            <p className="error-text" style={{ margin: 0 }}>
              {writeError(create.error)}
            </p>
            <Button type="submit" variant="secondary" size="sm">
              Try again
            </Button>
          </div>
        ) : null}
        <div className="row">
          <Button
            type="submit"
            variant="primary"
            disabled={writing || (focus === "grammar" && !topicPage)}
          >
            {writing ? <Spinner label="Writing" /> : null}
            Write the {WRITE_WHAT[style]}
          </Button>
          {progress ? (
            <span className="k-hint" role="status">
              {progress}
            </span>
          ) : null}
        </div>
      </form>
    </>
  );
}
