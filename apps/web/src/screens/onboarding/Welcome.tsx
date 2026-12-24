/**
 * The first visit. Which steps a person sees, and in which order, is in order.ts:
 * - No Anki: the level, the minutes a day, the most common words, ready.
 * - Yes, and move to Vuurtoren: connect Anki → confirm decks → where new words go → the decks are
 *   imported with their review history (native mode), then the same questions.
 * - Yes, and keep using Anki (connected mode): connect Anki → confirm decks → where new words
 *   go → (start fresh) placement check → the level → ready.
 * - A device that joins the data of another one: none of the questions the other has answered.
 * On a phone, Connect your phone comes after "Do you use Anki?": new texts and translations
 * come from the server ("Not now" goes on without one).
 * Not skippable: the step and choices are kept in localStorage until the last step, so leaving
 * the app (or a reload) brings the learner back where they were. Nothing is written to Anki here.
 */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import {
  type CSSProperties,
  type FormEvent,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { type LanguageProfile, defaultProfile, profileMode, rootDeck } from "@app/core";
import { STARTER_LEVELS, STARTER_LEVEL_SIZE, starterBand } from "@app/anki";
import { Button, LogoMark, Spinner } from "@app/ui";
import { savedBefore } from "../../format.js";
import { ChevronLeft } from "lucide-react";
import { useServices } from "../../services/context.js";
import type { AnkiStatus } from "../../services/types.js";
import { AnkiConnectionHelp } from "../settings/AnkiSettings.js";
import { ConnectYourServer } from "../settings/devices/Connect.js";
import { ImportPackage } from "../settings/cards/DeckFiles.js";
import { useAnkiConversion, useConvert } from "../settings/ConvertAnki.js";
import { useLevelProgress } from "../words/WordsRoom.js";
import { DictionaryPack } from "../settings/DictionaryPack.js";
import { RecordingsPack } from "../settings/RecordingsPack.js";
import "../settings/settings.css";
import { currentDevice } from "../../platform/index.js";
import { packPlace } from "../../dictionary/device.js";
import { START_LEVEL_KEY, type StoryLevel, writeStartLevel } from "../../services/stories.js";
import { startTour } from "../../shell/Tour.js";
import { useBackClose } from "../../shell/backStack.js";
import { DeckChecklist, DestinationFields, LanguageChoice, deckRows } from "./deckParts.js";
import "./onboarding.css";
import { type Draft, type StepProps, readDraft, writeDraft } from "./unfinished.js";
import {
  FIRST_STEP,
  type StepId,
  type VisitFacts,
  nextStep,
  stepBefore,
  stepNumber,
  visitSteps,
} from "./order.js";
import { type LevelEstimate, LevelResult, TryPractice } from "./FirstSteps.js";
import { CommonWords } from "./steps/CommonWords.js";
import { Join } from "./steps/Join.js";
import { Level } from "./steps/Level.js";
import { MinutesStep } from "./steps/MinutesStep.js";
import { Ready } from "./steps/Ready.js";
import { NotSaved } from "./steps/NotSaved.js";
import { Uses } from "./steps/Uses.js";
import { writeLocal } from "../../storage/local.js";
import { runAnkiSync } from "../../shell/ankiSync.js";

/** The parts of the first visit, for screen readers. */
const PARTS = ["Getting started", "Your words", "Start reading"] as const;
const PART: Record<StepId, number> = {
  language: 0,
  uses: 0,
  join: 0,
  server: 0,
  choice: 0,
  anki: 0,
  decks: 0,
  apkg: 1,
  destinations: 1,
  moving: 1,
  placement: 1,
  convert: 1,
  known: 1,
  level: 1,
  minutes: 1,
  starter: 1,
  phone: 2,
  practise: 2,
  ready: 2,
};
/** The steps in files of their own. The others are a form with one button at its end. */
const OWN: readonly StepId[] = ["uses", "join", "level", "minutes", "starter", "ready"];
/** What a device that joined has answered elsewhere. */
const ANSWERED: readonly StepId[] = ["level", "minutes", "starter"];

export function Welcome() {
  const services = useServices();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const [draft, setDraftState] = useState<Draft>(readDraft);
  const setDraft = (patch: Partial<Draft>) =>
    setDraftState((d) => {
      const next = { ...d, ...patch };
      writeDraft(next);
      return next;
    });
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => heading.current?.focus(), [draft.step]);

  const startFresh = draft.sources.length === 0;
  const sync = useQuery({ queryKey: ["sync", "status"], queryFn: () => services.syncStatus() });
  const [phone] = useState(() => currentDevice().kind === "android");
  // AnkiConnect needs Anki on a computer: a phone brings Anki decks in as a file instead, so
  // its cards are Vuurtoren's own either way.
  const phoneAnki = phone && draft.usesAnki === true;
  const native = draft.usesAnki === false || phoneAnki;
  const moving =
    !phoneAnki && draft.usesAnki === true && draft.move && !draft.noAnki && !startFresh;
  // Bring them in, but no Dutch deck is ticked (or none exists): nothing to move.
  const bringNoDecks =
    !phoneAnki && draft.usesAnki === true && draft.move && !draft.noAnki && startFresh;
  const place = sync.data?.place ?? null;
  // Only a device that took over data that was there joined. One that began the sync itself did
  // not, whether or not its first sync finished (`began`), and neither did one that is alone there.
  const joinedData =
    !!place &&
    !sync.data?.began &&
    !(!!sync.data?.last && sync.data.devices.length === 1 && sync.data.devices[0]!.self);
  const account = useQuery({
    queryKey: ["languageProfile", "joined", sync.data?.last?.at ?? null],
    queryFn: () => services.languageProfile(),
    enabled: joinedData,
  });
  const wordsInAnki = joinedData && !!account.data && profileMode(account.data) === "connected";
  const facts: VisitFacts = {
    phone,
    joined: joinedData ? (wordsInAnki ? "anki" : "native") : null,
    // Until the first sync has brought the account's profile, where the words live isn't known.
    hasProfile: joinedData && !!sync.data?.last && !!account.data,
    anki: draft.usesAnki === true,
    keepsAnki: !draft.move,
    freshDecks: startFresh,
    asksServer: phone && (draft.step === "server" || (!!sync.data && !place)),
    // Joined, or began the sync itself: past the way in either way.
    otherDevice: draft.otherDevice === true && !place,
    converts: draft.converts === true,
    reviewsKnown: draft.reviewsKnown === true,
  };
  const steps = visitSteps(facts);
  const { at: stepNo, of: stepCount } = stepNumber(draft.step, facts);
  const go = (step: StepId) => setDraft({ step });
  // From the facts of now, also when an answer or the joining just changed them.
  const next = () => go(nextStep(draft.step, facts));
  const back = () => go(stepBefore(draft.step, facts));
  // Left at a step that joining has answered meanwhile.
  if (
    joinedData &&
    (ANSWERED.includes(draft.step) ||
      (draft.step === "apkg" && !account.isPending && !steps.includes("apkg")))
  )
    setDraft({ step: nextStep(draft.step, facts) });

  const [server, setServer] = useState<"none" | "paired" | "on">("none");
  const onServerState = useCallback((s: "none" | "paired" | "on") => setServer(s), []);
  const finish = () => writeDraft(null);
  // The deck file is in, or not: what it brought says which pages follow.
  const [leaving, setLeaving] = useState(false);
  const leaveDeckFile = async () => {
    setLeaving(true);
    try {
      await afterAnkiImport();
    } finally {
      setLeaving(false);
    }
  };

  // ---- Anki
  const status = useQuery({
    queryKey: ["onboarding", "ankiStatus"],
    queryFn: () => services.ankiStatus(),
    enabled: draft.step === "anki" || draft.step === "decks",
  });
  const [denied, setDenied] = useState(false);
  const connect = useMutation({
    mutationFn: () => services.connectAnki(),
    onSuccess: (r) => {
      setDenied(r.denied);
      qc.setQueryData(["onboarding", "ankiStatus"], r.status);
    },
  });
  const connected = status.data?.connected === true;

  // ---- Decks
  const decks = useQuery({
    queryKey: ["onboarding", "suggestDecks"],
    queryFn: async () => {
      const found = await services.suggestDecks();
      // Pre-tick the suggestions once; later visits keep the learner's choice.
      setDraftState((d) => {
        if (d.decksInit) return d;
        const next = {
          ...d,
          decksInit: true,
          sources: deckRows(found, [])
            .filter((r) => r.suggested)
            .map((r) => r.source),
        };
        writeDraft(next);
        return next;
      });
      return found;
    },
    enabled: draft.step === "decks" && connected && !draft.noAnki,
    staleTime: Infinity,
  });

  // ---- Save the profile when leaving "where new words go"
  const save = useMutation({
    mutationFn: async (opts: { native?: boolean }) => {
      // A phone that has joined and comes back to the Anki question keeps the synced profile: a
      // save here would be the newer one and move the words on every device (S67).
      if (phone && (await services.syncStatus()).place && (await services.languageProfile()))
        return;
      const own = opts.native ?? native;
      // Native from the start, or connected until the move has imported the decks.
      const profile: LanguageProfile = {
        ...draft.profile,
        lang: draft.lang,
        mode: own ? "native" : "connected",
        sources: own ? [] : draft.sources,
        tags: [draft.lang],
      };
      await services.saveLanguageProfile(profile);
    },
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: ["languageProfile"] });
      await qc.invalidateQueries({ queryKey: ["deckChoices"] });
      // Read the confirmed decks in the background while the learner finishes the welcome steps.
      if (!native && !moving && draft.sources.length > 0 && connected && !draft.noAnki)
        void runAnkiSync(services, qc).catch(() => undefined);
      next();
    },
  });

  // ---- Move from Anki: import the confirmed decks with their history
  const [moveMsg, setMoveMsg] = useState<string | null>(null);
  const move = useMutation({
    mutationFn: () => services.moveFromAnki(setMoveMsg),
    onSuccess: async () => {
      for (const k of ["languageProfile", "learner", "review", "words", "texts"]) {
        await qc.invalidateQueries({ queryKey: [k] });
      }
    },
  });

  // ---- Placement
  const bands = useQuery({
    queryKey: ["onboarding", "placement"],
    queryFn: () => services.placementWords(),
    enabled: ["placement", "practise"].includes(draft.step),
  });
  const [known, setKnown] = useState<Set<string>>(new Set());
  const placement = useMutation({
    mutationFn: () => services.savePlacement([...known]),
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: ["learner"] });
      next();
    },
  });

  // ---- Native: the most common words, all levels, new cards from the level that was chosen
  const syncFirst = () =>
    Promise.race([
      services.syncNow().catch(() => undefined),
      new Promise((done) => setTimeout(done, 15_000)),
    ]);
  const [added, setAdded] = useState<{ done: number; total: number } | null>(null);
  const starter = useMutation({
    mutationFn: async () => {
      // With sync set up (a phone joining a computer), bring the other devices' words in first:
      // the starter words they already have are then skipped, not added a second time.
      // At most 15 s: offline or slow, the words are added and compaction drops repeats later.
      if (place) await syncFirst();
      const profile = await services.languageProfile();
      return services.addStarterLevels(
        {
          levels: Array.from({ length: STARTER_LEVELS }, (_, i) => i + 1),
          // The level's own, or what the reviews from Anki say.
          from: profile?.starterFrom ?? 1,
        },
        (done, total) => setAdded({ done, total }),
      );
    },
    onSuccess: async () => {
      for (const k of ["learner", "review", "words", "home"]) {
        await qc.invalidateQueries({ queryKey: [k] });
      }
      setDraft({ words: true, step: nextStep("starter", facts) });
    },
  });
  // ---- A phone that joined: what the computer has done meanwhile comes in first.
  const leavePhone = useMutation({
    mutationFn: syncFirst,
    onSettled: async () => {
      for (const k of ["learner", "review", "words", "home"]) {
        await qc.invalidateQueries({ queryKey: [k] });
      }
      go("ready");
    },
  });

  const levels = useLevelProgress(draft.step === "known");
  // ---- An Anki user: convert the words, then what the reviews say they know.
  const conversion = useAnkiConversion(draft.step === "convert");
  const { run: convert, progress: converting } = useConvert(false);
  // Nothing to convert, or no reviews: those pages are left out.
  const afterAnkiImport = async () => {
    const [c, l] = await Promise.all([
      qc
        .fetchQuery({ queryKey: ["anki-conversion"], queryFn: () => services.ankiConversion() })
        .catch(() => null),
      levels.refetch().then((r) => r.data),
    ]);
    const found = { converts: !!c?.words, reviewsKnown: !!l && knownWords(l) >= SAYS_A_LEVEL };
    setDraft({ ...found, step: nextStep(draft.step, { ...facts, ...found }) });
  };
  const leaveConvert = (done: boolean) => {
    const seen = { ...facts, reviewsKnown: true };
    // Done: Back does not lead to a page with nothing left to convert.
    setDraft({ reviewsKnown: true, converts: !done, step: nextStep("convert", seen) });
  };
  const fromReviews = useMemo((): LevelEstimate | null => {
    if (!levels.data) return null;
    const known = knownWords(levels.data);
    if (known < SAYS_A_LEVEL) return null;
    return {
      words: Math.round(known / 100) * 100,
      band: starterBand(Math.max(1, Math.ceil(known / STARTER_LEVEL_SIZE))),
    };
  }, [levels.data]);
  // The level from the Anki reviews starts the stories too, like the level check's.
  useEffect(() => {
    if (fromReviews) writeStartLevel(fromReviews.band as StoryLevel);
  }, [fromReviews]);

  // ---- Ready
  const openToday = useMutation({
    mutationFn: async () => {
      // Joined, and the first sync has not finished: the app needs a profile to open. The joined
      // data's own takes its place when it comes.
      if (joinedData && !(await services.languageProfile())) {
        await services.saveLanguageProfile(defaultProfile(draft.lang));
        await qc.invalidateQueries({ queryKey: ["languageProfile"] });
      }
    },
  });
  const leave = (to: "/" | "/import") =>
    openToday.mutate(undefined, {
      onSuccess: () => {
        finish();
        // A short walkthrough of the app follows, once, but not over Add text.
        if (to === "/") startTour();
        void navigate({ to });
      },
    });

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (draft.step === "apkg") {
      if (!leaving) void leaveDeckFile();
    } else if (draft.step === "decks" && bringNoDecks) {
      // Nothing to bring in: Vuurtoren's own cards, with the same steps as no Anki.
      setDraft({ usesAnki: false, sources: [], noAnki: false });
      save.mutate({ native: true });
    } else if (draft.step === "destinations") save.mutate({});
    else if (draft.step === "moving") {
      if (move.isSuccess) void afterAnkiImport();
      else if (!move.isPending) move.mutate();
    } else if (draft.step === "placement") placement.mutate();
    else if (draft.step === "phone") leavePhone.mutate();
    else if (!["practise", "convert"].includes(draft.step)) next();
  };
  const answerAnki = (usesAnki: boolean) => {
    if (usesAnki && !phone) return setDraft({ usesAnki, otherDevice: false, step: "choice" });
    // Vuurtoren's cards, saved now with the default decks. A phone brings its Anki decks in as a
    // file, so its cards are Vuurtoren's too.
    setDraft({ usesAnki, otherDevice: false, ...(usesAnki ? {} : { sources: [], noAnki: false }) });
    save.mutate({ native: true });
  };

  // The round back button, and the system Back while it is shown (from the first step Back
  // moves the app to the background).
  const busy = starter.isPending || leavePhone.isPending;
  const showBack = draft.step !== FIRST_STEP;
  const stepBack = () => {
    if (busy) return;
    if (draft.step === "level" && draft.check) {
      // From the 20 words, or from what they said, to the question: a wrong tap can be fixed.
      writeLocal(START_LEVEL_KEY, null);
      setDraft({ check: undefined, estimate: undefined, level: undefined });
    } else if (draft.step === "practise") go("ready");
    else if (draft.step === "join") setDraft({ otherDevice: false, step: "uses" });
    else back();
  };
  useBackClose(showBack, stepBack);

  const errorOf = (e: unknown) => (e instanceof Error && e.message ? e.message : "Try again.");
  const root = rootDeck(draft.lang);
  const step: StepProps = { draft, set: setDraft, next, back: stepBack };

  return (
    <div className="ob-shell" data-look="0.5">
      <main className="ob-card" data-step={draft.step}>
        <div className="ob-brand">
          <LogoMark size={28} />
          Vuurtoren
          <span className="beta-tag">Beta</span>
        </div>
        {/* A round Back and one bar; the words are for screen readers, which hear each new step. */}
        <div className="ob-top">
          {showBack ? (
            <button
              type="button"
              className="ob-back"
              aria-label="Back"
              onClick={stepBack}
              disabled={busy}
            >
              <ChevronLeft size={18} aria-hidden />
            </button>
          ) : null}
          <div className="ob-progress">
            <span className="k-sr" aria-live="polite">
              Step {stepNo} of {stepCount}
            </span>
            <i aria-hidden>
              <b style={{ "--p": stepNo / stepCount } as CSSProperties} />
            </i>
          </div>
        </div>
        <ol className="ob-steps k-sr" aria-label="Setup steps">
          {PARTS.map((name, i) => (
            <li
              key={name}
              aria-current={i === PART[draft.step] ? "step" : undefined}
              data-done={i < PART[draft.step] || undefined}
            >
              <span className="k-sr">
                {i + 1}. {name}
              </span>
            </li>
          ))}
        </ol>
        {OWN.includes(draft.step) ? (
          <section className="ob-step" key={draft.step}>
            {draft.step === "uses" ? (
              <>
                <Uses
                  busy={save.isPending}
                  onAnswer={answerAnki}
                  onOtherDevice={() => setDraft({ otherDevice: true, step: "join" })}
                />
                <NotSaved error={save.error} />
              </>
            ) : draft.step === "join" ? (
              <Join {...step} joined={!!place} />
            ) : draft.step === "level" ? (
              <Level {...step} canCheck={!(draft.usesAnki && !phone)} />
            ) : draft.step === "minutes" ? (
              <MinutesStep {...step} />
            ) : draft.step === "starter" ? (
              <CommonWords
                {...step}
                adding={starter.isPending}
                progress={added}
                error={starter.error}
                onAdd={() => starter.mutate()}
              />
            ) : (
              <Ready
                today={joinedData ? null : draft.words ? "lesson" : "story"}
                asksRecordings={phone && !joinedData}
                busy={openToday.isPending}
                error={openToday.error}
                onToday={() => leave("/")}
                onAddText={() => leave("/import")}
                onPractice={() => go("practise")}
              />
            )}
          </section>
        ) : draft.step === "server" ? (
          <section aria-labelledby="ob-server-h">
            <h1 id="ob-server-h" ref={heading} tabIndex={-1}>
              Connect your phone
            </h1>
            <p className="ob-lede">Your phone needs a computer or a server to read new texts.</p>
            <ConnectYourServer onState={onServerState} />
            <div className="ob-nav">
              <span className="ob-nav-spacer" />
              <Button variant={server === "on" ? "primary" : "secondary"} onClick={next}>
                {server === "on" ? "Continue" : "Not now"}
              </Button>
            </div>
          </section>
        ) : (
          <form onSubmit={submit}>
            {draft.step === "language" ? (
              <>
                <h1 ref={heading} tabIndex={-1}>
                  Welcome to Vuurtoren
                </h1>
                <p className="ob-lede">
                  A few questions first. You can change everything later in Settings.
                </p>
                <LanguageChoice value={draft.lang} onChange={(lang) => setDraft({ lang })} />
              </>
            ) : null}

            {draft.step === "choice" ? (
              <>
                <h1 ref={heading} tabIndex={-1}>
                  Your Anki cards
                </h1>

                <fieldset className="ob-choices">
                  <legend className="k-sr">Who schedules your reviews</legend>
                  <Choice
                    name="move"
                    checked={draft.move}
                    onChange={() => setDraft({ move: true })}
                    title="Move them into Vuurtoren"
                    sub="Your decks and their review history are copied once. Anki stays as it is."
                  />
                  <Choice
                    name="move"
                    checked={!draft.move}
                    onChange={() => setDraft({ move: false })}
                    title="Keep using Anki"
                    sub="You review in Anki. Keep it open to send it new words."
                  />
                </fieldset>
              </>
            ) : null}

            {draft.step === "moving" ? (
              <>
                <h1 ref={heading} tabIndex={-1}>
                  Importing your decks
                </h1>

                {move.isPending ? (
                  <p role="status">
                    <Spinner label="Importing" /> {moveMsg ?? "Starting"}
                  </p>
                ) : move.isSuccess ? (
                  <p role="status">
                    Imported {move.data.cards} cards from {move.data.notes} notes, with{" "}
                    {move.data.reviews} past reviews. Your reviews now happen in Vuurtoren.
                    {move.data.backup ? ` ${savedBefore(move.data.backup)}` : ""}
                  </p>
                ) : move.isError ? (
                  <p role="alert" className="error-text">
                    The import did not finish. {errorOf(move.error)}
                  </p>
                ) : (
                  <p>This can take a minute.</p>
                )}
              </>
            ) : null}

            {draft.step === "anki" ? (
              <>
                <h1 ref={heading} tabIndex={-1}>
                  Connect Anki
                </h1>
                <p className="ob-lede">
                  Vuurtoren reads your decks through AnkiConnect while Anki is open.
                </p>
                <AnkiStep
                  status={status.data}
                  checking={status.isFetching}
                  denied={denied}
                  connecting={connect.isPending}
                  onConnect={() => connect.mutate()}
                  onCheck={() => void status.refetch()}
                />
              </>
            ) : null}

            {draft.step === "decks" ? (
              <>
                <h1 ref={heading} tabIndex={-1}>
                  Decks Vuurtoren reads
                </h1>
                <p className="ob-lede">Tick the decks with your Dutch words.</p>
                {draft.noAnki || !connected ? (
                  <p className="ob-note">
                    Without Anki, Vuurtoren starts fresh. You can connect Anki later in Settings.
                  </p>
                ) : decks.isPending ? (
                  <p role="status">
                    <Spinner label="Looking at your decks" /> Looking at your decks…
                  </p>
                ) : decks.isError ? (
                  <div className="stack" style={{ gap: 8 }}>
                    <p role="alert" className="error-text" style={{ margin: 0 }}>
                      Could not look at your decks. {errorOf(decks.error)}
                    </p>
                    <div className="row">
                      <Button onClick={() => void decks.refetch()}>Try again</Button>
                    </div>
                  </div>
                ) : (
                  <div className="stack" style={{ gap: 12 }}>
                    {decks.data.length ? (
                      <DeckChecklist
                        rows={deckRows(decks.data, draft.sources)}
                        chosen={draft.sources}
                        onChange={(sources) => setDraft({ sources })}
                      />
                    ) : (
                      <p className="ob-note">No Dutch vocabulary decks found in your collection.</p>
                    )}
                    <label className="ob-check">
                      <input
                        type="checkbox"
                        checked={startFresh}
                        onChange={(e) =>
                          setDraft({
                            sources: e.target.checked
                              ? []
                              : deckRows(decks.data, [])
                                  .filter((r) => r.suggested)
                                  .map((r) => r.source),
                          })
                        }
                      />
                      <span>
                        Start fresh
                        <span className="ob-choice-sub">
                          Vuurtoren creates {root} and fills it with the words you add while
                          reading.
                        </span>
                      </span>
                    </label>
                  </div>
                )}
              </>
            ) : null}

            {draft.step === "apkg" ? (
              <>
                <h1 ref={heading} tabIndex={-1}>
                  Your Anki cards
                </h1>
                <p className="ob-lede">
                  In Anki, choose File → Export → Anki Deck Package (.apkg), with scheduling
                  information, and choose that file here.
                </p>
                <ImportPackage />
                <p className="ob-note">
                  You can also import it later in Settings → Cards and new words.
                </p>
              </>
            ) : null}

            {draft.step === "destinations" ? (
              <>
                <h1 ref={heading} tabIndex={-1}>
                  Where new words go
                </h1>
                <DestinationFields
                  compact
                  profile={{ ...draft.profile, lang: draft.lang }}
                  onChange={(profile) => setDraft({ profile })}
                />
                {save.isError ? (
                  <p role="alert" className="error-text">
                    Could not save your choices. {errorOf(save.error)}
                  </p>
                ) : null}
              </>
            ) : null}

            {draft.step === "placement" ? (
              <>
                <h1 ref={heading} tabIndex={-1}>
                  Words you already know
                </h1>
                <p className="ob-lede">Tick the words you know. No cards are made for them.</p>
                {bands.data ? (
                  <div className="ob-bands">
                    {bands.data.map((b) => (
                      <section key={b.label} className="ob-band" aria-label={b.label}>
                        <h2>{b.label}</h2>
                        <div className="ob-words">
                          {b.words.map((w) => (
                            <label key={w.key} className="ob-word">
                              <input
                                type="checkbox"
                                checked={known.has(w.key)}
                                onChange={(e) =>
                                  setKnown((s) => {
                                    const n = new Set(s);
                                    if (e.target.checked) n.add(w.key);
                                    else n.delete(w.key);
                                    return n;
                                  })
                                }
                              />
                              <span lang={draft.lang}>{w.word}</span>
                              <span className="ob-word-gloss">{w.gloss}</span>
                            </label>
                          ))}
                        </div>
                      </section>
                    ))}
                  </div>
                ) : (
                  <Spinner label="Loading words" />
                )}
              </>
            ) : null}

            {draft.step === "phone" ? (
              <>
                {/* No words are added: only the dictionary and the recordings are offered. */}
                <h1 ref={heading} tabIndex={-1} className="k-sr">
                  Dictionary {packPlace()}
                </h1>
                <DictionaryPack autoStart onlyProblems />
                {/* Nothing else may be left here: Not now goes on. */}
                <RecordingsPack
                  ask
                  onNotNow={() => void (leavePhone.isPending || leavePhone.mutate())}
                />
              </>
            ) : null}

            {draft.step === "convert" ? (
              <>
                <h1 ref={heading} tabIndex={-1}>
                  Make your Anki words Vuurtoren words?
                </h1>
                {conversion.data ? (
                  <>
                    <p className="ob-lede">
                      {conversion.data.words.toLocaleString("en")} of your notes are Dutch words
                      Vuurtoren knows.
                    </p>
                    <ul className="ob-result-list">
                      <li>Your reviews stay.</li>
                      <li>
                        Each card gets Vuurtoren&rsquo;s meaning, example sentence and recordings.
                      </li>
                      <li>Pictures stay.</li>
                    </ul>
                    <div className="ob-first-actions">
                      <Button
                        variant="primary"
                        disabled={convert.isPending}
                        onClick={() =>
                          convert.mutate(undefined, { onSuccess: () => leaveConvert(true) })
                        }
                      >
                        {convert.isPending ? <Spinner label="Converting" /> : null}
                        {convert.isPending && converting ? converting : "Yes, convert them"}
                      </Button>
                      <button
                        type="button"
                        className="ob-skip"
                        disabled={convert.isPending}
                        onClick={() => leaveConvert(false)}
                      >
                        Keep my Anki cards
                      </button>
                    </div>
                    {convert.isError ? (
                      <p role="alert" className="error-text">
                        {errorOf(convert.error)}
                      </p>
                    ) : null}
                  </>
                ) : (
                  <Spinner label="Looking at your words" />
                )}
              </>
            ) : null}

            {draft.step === "known" ? (
              <>
                <h1 ref={heading} tabIndex={-1}>
                  {fromReviews
                    ? `You know about ${fromReviews.words.toLocaleString("en")} words`
                    : "You start at A1"}
                </h1>
                {fromReviews ? (
                  <>
                    <p className="ob-lede">
                      From your Anki reviews. That&rsquo;s around {fromReviews.band}. Vuurtoren
                      will:
                    </p>
                    <LevelResult estimate={fromReviews} bars={false} />
                  </>
                ) : levels.isPending ? (
                  <Spinner label="Counting" />
                ) : null}
              </>
            ) : null}

            {draft.step === "practise" ? (
              <>
                <h1 ref={heading} tabIndex={-1}>
                  Try a lesson
                </h1>
                <p className="ob-lede">Three questions with your first words.</p>
                {bands.data ? (
                  <TryPractice bands={bands.data} onDone={() => go("ready")} />
                ) : (
                  <Spinner label="Loading words" />
                )}
              </>
            ) : null}

            <div className="ob-nav">
              <span className="ob-nav-spacer" />
              {draft.step === "anki" && !connected ? (
                <Button
                  onClick={() => {
                    // Moving needs Anki; without it Vuurtoren starts fresh with its own cards.
                    if (draft.move) {
                      setDraft({ usesAnki: false, sources: [], noAnki: false });
                      save.mutate({ native: true });
                    } else {
                      setDraft({ noAnki: true, sources: [] });
                      go("decks");
                    }
                  }}
                >
                  Continue without Anki
                </Button>
              ) : null}
              {draft.step !== "practise" &&
              draft.step !== "convert" &&
              !(draft.step === "anki" && !connected) ? (
                <Button
                  type="submit"
                  variant="primary"
                  disabled={
                    save.isPending ||
                    placement.isPending ||
                    leavePhone.isPending ||
                    leaving ||
                    move.isPending ||
                    (draft.step === "decks" &&
                      connected &&
                      !draft.noAnki &&
                      (decks.isPending || decks.isError)) ||
                    (draft.step === "destinations" && !draft.profile.destinations.default.trim())
                  }
                  onClick={() => {
                    if (draft.step === "anki") setDraft({ noAnki: false });
                  }}
                >
                  {draft.step === "destinations"
                    ? "Save and continue"
                    : draft.step === "moving"
                      ? move.isSuccess
                        ? "Continue"
                        : move.isError
                          ? "Try again"
                          : "Import"
                      : draft.step === "placement"
                        ? `Continue${known.size ? ` with ${known.size} known` : ""}`
                        : draft.step === "phone"
                          ? "Next"
                          : "Continue"}
                </Button>
              ) : null}
            </div>
          </form>
        )}
      </main>
    </div>
  );
}

/** Fewer known words than this say no level. */
const SAYS_A_LEVEL = 50;
const knownWords = (levels: readonly { known: number }[]) =>
  levels.reduce((n, p) => n + p.known, 0);

/** One radio choice with a title and a line under it. */
function Choice({
  name,
  checked,
  onChange,
  title,
  sub,
}: {
  name: string;
  checked: boolean;
  onChange: () => void;
  title: string;
  sub?: string;
}) {
  return (
    <label className="ob-choice">
      <input type="radio" name={name} checked={checked} onChange={onChange} />
      <span className="ob-radio" aria-hidden />
      <span>
        <span className="ob-choice-title">{title}</span>
        {sub ? <span className="ob-choice-sub">{sub}</span> : null}
      </span>
    </label>
  );
}

/** Connection state with clear help for each problem; buttons to ask Anki and to re-check. */
function AnkiStep({
  status,
  checking,
  denied,
  connecting,
  onConnect,
  onCheck,
}: {
  status: AnkiStatus | undefined;
  checking: boolean;
  denied: boolean;
  connecting: boolean;
  onConnect: () => void;
  onCheck: () => void;
}) {
  return (
    <div className="stack" style={{ gap: 12 }}>
      {status ? (
        <AnkiConnectionHelp status={status} denied={denied} />
      ) : (
        <p role="status">
          <Spinner label="Checking" /> Looking for Anki
        </p>
      )}
      {status && !status.connected ? (
        <div className="row">
          {status.state === "not-allowed" ? (
            <Button variant="primary" disabled={connecting} onClick={onConnect}>
              {connecting ? <Spinner label="Waiting for Anki" /> : null}
              Allow Vuurtoren in Anki
            </Button>
          ) : null}
          <Button disabled={checking} onClick={onCheck}>
            {checking ? <Spinner label="Checking" /> : null}
            Check again
          </Button>
        </div>
      ) : null}
      {connecting ? (
        <p className="k-hint" style={{ margin: 0 }}>
          Switch to Anki: it asks whether to allow this site. Click Yes.
        </p>
      ) : null}
    </div>
  );
}
