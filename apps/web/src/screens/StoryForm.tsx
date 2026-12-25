/**
 * "Write a story": an AI-written text at your level, saved to Your texts (docs/ai.md, How generated text is checked).
 * The form is the last tab of Add text; a grammar topic page and a course unit link to it with
 * their topic or words preset. Shown only when an AI provider is configured (`useAIReady`).
 */
import { useIsMutating, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate, useRouter } from "@tanstack/react-router";
import { ArrowRight, ChevronRight, Sparkles } from "lucide-react";
import { useEffect, useRef, useSyncExternalStore } from "react";
import { STORY_WORDS, estimateStoryTokens } from "@app/ai";
import { grammarTopic, grammarTopics } from "@app/content";
import { Button, Input, knownPercent, NoticeLine, Spinner, Tabs, useToast } from "@app/ui";
import { useAIWaits } from "./useAIWaits.js";
import type { StoryLength, StoryStyle, StoryTargetSource } from "../services/aiTypes.js";
import { useAddTextHidden } from "../platform/canAddTexts.js";
import { useServices } from "../services/context.js";
import { errorText, STORY_NOT_WRITTEN } from "../services/errors.js";

/** The length stops: named for what they are, the word count beside the name. */
const LENGTHS: { value: StoryLength; label: string }[] = [
  { value: "short", label: "Quick" },
  { value: "medium", label: "Short" },
  { value: "long", label: "Medium" },
  { value: "xl", label: "Long" },
  { value: "xxl", label: "Extended" },
];
/** The text couldn't be written: why, in plain words (a timeout says so). */
function writeError(e: unknown): string {
  return `${STORY_NOT_WRITTEN} ${errorText(e)}`;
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

/** A link to "Write a story" with a preset. Renders nothing without a configured provider, or where
 *  Add text is hidden. */
export function WriteStoryLink({
  preset = {},
  variant = "secondary",
}: {
  preset?: StoryPreset;
  variant?: "primary" | "secondary" | "ghost" | "link";
}) {
  const ready = useAIReady();
  const hidden = useAddTextHidden();
  if (!ready || hidden) return null;
  if (variant === "link")
    return (
      <Link to="/import" search={storySearch(preset)} className="k-link">
        Write a story <ArrowRight size={16} aria-hidden />
      </Link>
    );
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
 * A story being written outlives the form: leave and come back, and the form still says it is
 * writing (its button busy, the step it is on); the toast says when it is ready.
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

/** What is chosen and typed in the form; Add text keeps it while another tab is open. */
export interface StoryFields {
  topic: string;
  length: StoryLength;
  style: StoryStyle;
  focus: Focus;
  grammarId: string;
  notes: string;
  checkDutch: boolean;
  /** Percentages of the story's words; known words are the rest. */
  learning: number;
  fresh: number;
}

/** The form as it opens from `preset`. */
export const storyFields = (preset: StoryPreset): StoryFields => ({
  topic: preset.topic ?? "",
  length: "medium",
  style: "story",
  focus: preset.unit ? "unit" : preset.grammarTopic ? "grammar" : "learning",
  grammarId: preset.grammarTopic ?? "",
  notes: "",
  // On by default: the extra call fixed real mistakes in nearly every story, from every model.
  checkDutch: true,
  learning: 15,
  // A few per page; each is used twice or more (story.ts).
  fresh: FRESH_SUGGESTED,
});

interface StoryFormProps {
  preset: StoryPreset;
  fields: StoryFields;
  onFields: (next: Partial<StoryFields>) => void;
  /** The story is saved. */
  onWritten: () => void;
}

export function StoryForm({ preset, fields, onFields, onWritten }: StoryFormProps) {
  const services = useServices();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const toast = useToast();
  const { topic, length, style, focus, grammarId, notes, checkDutch, learning, fresh } = fields;
  // An empty topic lets the AI choose (one field, no switch).
  const ownTopic = topic.trim() !== "";
  const waits = useAIWaits();
  const progress = useSyncExternalStore(subscribeStep, () => writingStep);
  // Two linked sliders: moving one past the 50% cap takes the room from the other.
  const setLearningPct = (v: number) =>
    onFields({ learning: v, fresh: Math.min(fresh, MIX_MAX - v) });
  const setFreshPct = (v: number) =>
    onFields({ fresh: v, learning: Math.min(learning, MIX_MAX - v) });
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
      onWritten();
      await qc.invalidateQueries({ queryKey: ["texts"] });
      const open = () => void navigate({ to: "/read/$textId", params: { textId: r.textId } });
      const detail = r.missingTargets.length
        ? `It does not use: ${r.missingTargets.join(", ")}.`
        : r.coverage !== null
          ? `You know about ${knownPercent(r.coverage)}% of its words.`
          : undefined;
      // Still on the form: the story opens. Gone to another screen meanwhile: it stays there,
      // and the toast offers the story. The form's own address, not only mounted: a lazily loaded
      // screen keeps the old one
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
        ? `Words to practice: ${practiseWords.slice(0, 3).join(", ")}${practiseWords.length > 3 ? ` + ${practiseWords.length - 3} more` : ""}`
        : "Words to practice, grammar, notes";
  const setFocus = (next: Focus) => onFields({ focus: next });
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
        data-look="0.5"
        onSubmit={(e) => {
          e.preventDefault();
          if (writing || waits) return;
          create.mutate();
          toast(
            "Writing your story",
            "You can leave this screen: it says when the story is ready.",
          );
        }}
      >
        {waits ? (
          <NoticeLine>
            Write with AI needs a connection to your AI provider. Your earlier stories are saved in
            Library.
          </NoticeLine>
        ) : null}
        <Input
          label="Topic (optional)"
          value={topic}
          placeholder="Leave blank to let the AI choose."
          disabled={writing}
          onChange={(e) => onFields({ topic: e.target.value })}
        />

        <fieldset className="story-choice" disabled={writing}>
          <legend className="k-label">Format</legend>
          <Tabs
            aria-label="Format"
            items={STYLES}
            value={style}
            onValueChange={(v) => onFields({ style: v as StoryStyle })}
          />
        </fieldset>

        <fieldset className="story-choice story-length" disabled={writing}>
          <legend className="k-label">Length</legend>
          <Tabs
            aria-label="Length"
            items={LENGTHS}
            value={length}
            onValueChange={(v) => onFields({ length: v as StoryLength })}
          />
          <p className="k-hint story-length-now">
            {LENGTHS[lengthAt]!.label}, about {STORY_WORDS[length].toLocaleString("en")} words
          </p>
          {STORY_WORDS[length] > 1000 ? (
            <p className="k-hint story-length-slow">takes a few minutes</p>
          ) : null}
        </fieldset>

        {/* The rest folds away: the words to practice, grammar, the mix and notes. */}
        <details className="k-disclosure story-options">
          <summary>
            <ChevronRight size={16} className="k-disclosure-icon" aria-hidden />
            Story options
            <span className="k-disclosure-hint">{optionsHint}</span>
          </summary>
          <div className="k-disclosure-body stack">
            <fieldset className="practice-group">
              <legend className="k-label">Words to practice</legend>
              <div className="practice-options">
                {option<Focus>("learning", focus, setFocus, "Words I'm learning")}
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
                    onChange={(e) => onFields({ grammarId: e.target.value })}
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
                  We suggest at most {FRESH_SUGGESTED}% new words.
                </p>
              ) : null}
              <p className="k-hint" style={{ margin: 0 }}>
                About {Math.round((storyWords * known) / 100)} known,{" "}
                {Math.round((storyWords * learning) / 100)} learning and{" "}
                {Math.round((storyWords * fresh) / 100)} new words.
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
                onChange={(e) => onFields({ notes: e.target.value })}
              />
            </label>
            {/* An editor reads the draft and fixes what reads wrong. */}
            <label className="row story-check" style={{ gap: 8, alignItems: "flex-start" }}>
              <input
                type="checkbox"
                checked={checkDutch}
                disabled={writing}
                onChange={(e) => onFields({ checkDutch: e.target.checked })}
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

        <details className="k-disclosure story-usage">
          <summary>
            <ChevronRight size={16} className="k-disclosure-icon" aria-hidden />
            Usage details
          </summary>
          <div className="k-disclosure-body">
            <p className="k-hint">
              Your AI provider gets the request, up to {PROMPT_LEMMAS} of your words and your
              practice words.
            </p>
            <p className="k-hint">
              About {tokensText(est.input)} tokens in and {tokensText(est.output)} out. Your AI
              provider sets the price.
            </p>
          </div>
        </details>
        {/* What happened, and the way on beside it; the form keeps what was chosen. */}
        {create.isError ? (
          <div role="alert" className="story-error">
            <p className="error-text" style={{ margin: 0 }}>
              {writeError(create.error)}
            </p>
            <Button type="submit" variant="secondary" size="sm" disabled={waits}>
              Try again
            </Button>
          </div>
        ) : null}
        <div className="story-write">
          <Button
            type="submit"
            variant="primary"
            size="lg"
            busy={writing}
            disabled={waits || (focus === "grammar" && !topicPage)}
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
