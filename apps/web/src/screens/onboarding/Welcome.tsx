/**
 * The first visit. Which steps a person sees, and in which order, is in order.ts:
 * - No Anki: the level, the minutes a day, the most common words, ready.
 * - Yes, and move to Vuurtoren: connect Anki → confirm decks → where new words go → the decks are
 *   imported with their review history (native mode), then the same questions.
 * - Yes, and keep using Anki (connected mode): connect Anki → confirm decks → where new words
 *   go → (start fresh) placement check → the level → ready.
 * - A device that joins the data of another one: none of the questions the other has answered.
 * On a phone or a tablet, Yes asks for a deck file instead: AnkiConnect needs a computer.
 * In the Android app, Connect your phone comes after "Do you use Anki?": new texts and translations
 * come from the server ("Not now" goes on without one).
 * Not skippable: the step and choices are kept in localStorage until the last step, so leaving
 * the app (or a reload) brings the learner back where they were. Nothing is written to Anki here.
 */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Navigate, useNavigate } from "@tanstack/react-router";
import {
  type CSSProperties,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { type LanguageProfile, type ProfileSource, defaultProfile, profileMode } from "@app/core";
import { STARTER_LEVELS, STARTER_LEVEL_SIZE, starterBand } from "@app/anki";
import { LogoMark } from "@app/ui";
import { ChevronLeft } from "lucide-react";
import { ServicesProvider, useServices } from "../../services/context.js";
import { useLevelProgress } from "../words/levelData.js";
import "../settings/settings.css";
import { currentDevice } from "../../platform/index.js";
import { onScreenKeyboard, screenKeyboard } from "../../platform/screenKeyboard.js";
import { START_LEVEL_KEY, type StoryLevel, writeStartLevel } from "../../services/stories.js";
import { useAppInfo } from "../../shell/AppInfo.js";
import { tourWasAsked, waitForTour } from "../../shell/Tour.js";
import { onMobileBrowser } from "../../pwa/pwa.js";
import { useBackClose } from "../../shell/backStack.js";
import { useIsComputer } from "../../shell/isComputer.js";
import "./onboarding.css";
import "./welcomeComputer.css";
import { answerKeys } from "./answerKeys.js";
import {
  type Draft,
  type StepProps,
  onboardingUnfinished,
  readDraft,
  writeDraft,
} from "./unfinished.js";
import {
  FIRST_STEP,
  type StepId,
  type VisitFacts,
  nextStep,
  stepBefore,
  stepNumber,
  visitSteps,
} from "./order.js";
import type { LevelEstimate } from "./FirstSteps.js";
import { joinedHere, syncFirst, visitServices } from "./joined.js";
import { Choice } from "./steps/Choice.js";
import { ConnectAnki } from "./steps/ConnectAnki.js";
import { Convert } from "./steps/Convert.js";
import { DeckFile } from "./steps/DeckFile.js";
import { Decks } from "./steps/Decks.js";
import { Destinations } from "./steps/Destinations.js";
import { Known } from "./steps/Known.js";
import { Language } from "./steps/Language.js";
import { Moving } from "./steps/Moving.js";
import { Phone } from "./steps/Phone.js";
import { Placement } from "./steps/Placement.js";
import { Practise } from "./steps/Practise.js";
import { Server } from "./steps/Server.js";
import { CommonWords } from "./steps/CommonWords.js";
import { Join } from "./steps/Join.js";
import { Level } from "./steps/Level.js";
import { MinutesStep } from "./steps/MinutesStep.js";
import { Ready } from "./steps/Ready.js";
import { WelcomeMap } from "./WelcomeMap.js";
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
/** The steps that a device can stand at beside its list: it leaves them by itself. */
const ASIDE: readonly StepId[] = ["join", "practise"];

/**
 * Whether the first visit is behind the person as this page opens: its last step was left on this
 * device, no new one was begun, and the profile is there. A device that only synced has not had
 * it. Someone whose decks are not chosen yet can still set them up here. Null: not known yet.
 * Read once, because the steps save the profile early and a sync can bring one.
 */
function useVisitOver(): boolean | null {
  const services = useServices();
  const { demo } = useAppInfo();
  const [asks] = useState(() => !demo && tourWasAsked() && !onboardingUnfinished());
  const profile = useQuery({
    queryKey: ["languageProfile"],
    queryFn: () => services.languageProfile(),
    enabled: asks,
    staleTime: Infinity,
  });
  const [over, setOver] = useState<boolean | null>(asks ? null : false);
  if (over === null && !profile.isPending) {
    const p = profile.data;
    const now = !!p && (profileMode(p) === "native" || p.sources.length > 0);
    setOver(now);
    return now;
  }
  return over;
}

/**
 * A tablet's window while its keyboard is up: the height without it, for welcomeComputer.css, and
 * whether the tablet is upright, which the low window does not say. Null without a keyboard.
 */
function useHeldWindow(on: boolean) {
  const held = useSyncExternalStore(onScreenKeyboard, () => {
    const k = screenKeyboard();
    return on && k?.up ? k.full : null;
  });
  return {
    "data-upright": held && held.height >= held.width ? "" : undefined,
    style: held ? ({ "--full": `${held.height}px` } as CSSProperties) : undefined,
  };
}

export function Welcome() {
  const over = useVisitOver();
  if (over === null) return null;
  return over ? <Navigate to="/" replace /> : <Visit />;
}

function Visit() {
  const app = useServices();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const [draft, setDraftState] = useState<Draft>(readDraft);
  const [phone] = useState(() => currentDevice().kind === "android");
  // AnkiConnect needs Anki on a computer: a phone brings Anki decks in as a file instead, so
  // its cards are Vuurtoren's own either way.
  const [ankiFile] = useState(() => phone || onMobileBrowser());
  const otherDevice = draft.otherDevice === true;
  // Every step gets these: after a join they keep what joined (joined.ts).
  const { services, joined } = useMemo(
    () =>
      visitServices(app, { phone, otherDevice }, () =>
        qc.invalidateQueries({ queryKey: ["sync", "status"] }),
      ),
    [app, qc, phone, otherDevice],
  );
  const setDraft = (patch: Partial<Draft>) =>
    setDraftState((d) => {
      const next = { ...d, ...patch };
      writeDraft(next);
      return next;
    });
  const startFresh = draft.sources.length === 0;
  const sync = useQuery({ queryKey: ["sync", "status"], queryFn: () => services.syncStatus() });
  const fromFile = ankiFile && draft.usesAnki === true;
  const native = draft.usesAnki === false || fromFile;
  const moving = !fromFile && draft.usesAnki === true && draft.move && !draft.noAnki && !startFresh;
  // Bring them in, but no Dutch deck is ticked (or none exists): nothing to move.
  const bringNoDecks =
    !fromFile && draft.usesAnki === true && draft.move && !draft.noAnki && startFresh;
  const place = sync.data?.place ?? null;
  const joinedData = joinedHere(sync.data, { phone, otherDevice });
  const account = useQuery({
    queryKey: ["languageProfile", "joined", sync.data?.last?.at ?? null],
    queryFn: () => services.languageProfile(),
    enabled: joinedData,
  });
  const wordsInAnki = joinedData && !!account.data && profileMode(account.data) === "connected";
  const facts: VisitFacts = {
    phone,
    ankiFile,
    joined: joinedData ? (wordsInAnki ? "anki" : "native") : null,
    // Until the first sync has brought the account's profile, where the words live isn't known.
    hasProfile: joinedData && !!sync.data?.last && !!account.data,
    anki: draft.usesAnki === true,
    keepsAnki: !draft.move,
    freshDecks: startFresh,
    asksServer: phone && (draft.step === "server" || (!!sync.data && !place)),
    // Joined, or began the sync itself: past the way in either way.
    otherDevice: draft.step === "join" && !place,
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
    !steps.includes(draft.step) &&
    !ASIDE.includes(draft.step) &&
    !account.isPending
  )
    setDraft({ step: nextStep(draft.step, facts) });

  /** The first question without an answer, for a person whose account has none either. */
  const firstOpen = (): StepId => {
    if (draft.usesAnki === null) return "uses";
    let step = nextStep("uses", facts);
    if (step === "level" && draft.level) step = nextStep(step, facts);
    if (step === "minutes" && draft.minutes) step = nextStep(step, facts);
    return step;
  };
  // The questions were passed over before the first sync said that the account has no answers.
  if (sync.data?.noProfile && !draft.level && ["phone", "ready"].includes(draft.step))
    setDraft({ step: firstOpen() });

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

  // ---- Save the profile when leaving "where new words go"
  const save = useMutation({
    mutationFn: async (opts: {
      native?: boolean;
      answer?: Pick<Draft, "sources" | "noAnki">;
      /** The step after it, else the next one in the list. */
      to?: StepId;
    }) => {
      if (opts.answer && !(await joined())) {
        // An answer to "Do you use Anki?" never takes the words out of Anki, however this device
        // got that profile. A computer gets the page that has the way to move them.
        const profile = await services.languageProfile();
        if (profile && profileMode(profile) === "connected")
          return phone ? "kept" : ankiFile ? "stay" : "ask";
      }
      // A phone that began the sync itself keeps its profile too when it comes back here (S67).
      if (phone && (await services.syncStatus()).place && (await services.languageProfile()))
        return "kept";
      // Once the decks have moved in, the words stay here, also after Back to an earlier step.
      const own = opts.native ?? (native || draft.moved === true);
      // Native from the start, or connected until the move has imported the decks.
      const profile: LanguageProfile = {
        ...draft.profile,
        lang: draft.lang,
        mode: own ? "native" : "connected",
        sources: own ? [] : draft.sources,
        tags: [draft.lang],
      };
      await services.saveLanguageProfile(profile);
      return "saved";
    },
    onSuccess: async (came, { answer, to }) => {
      // Without AnkiConnect they can't move from here, and a deck file would move them.
      if (came === "stay")
        return setDraft({ usesAnki: true, ...answer, move: false, step: "level" });
      if (came === "ask") return setDraft({ usesAnki: true, ...answer, step: "choice" });
      await qc.invalidateQueries({ queryKey: ["languageProfile"] });
      await qc.invalidateQueries({ queryKey: ["deckChoices"] });
      // Read the confirmed decks in the background while the learner finishes the welcome steps.
      const connected = qc.getQueryData<{ connected: boolean }>(["onboarding", "ankiStatus"]);
      if (!native && !moving && draft.sources.length > 0 && connected?.connected && !draft.noAnki)
        void runAnkiSync(services, qc).catch(() => undefined);
      if (to) go(to);
      else next();
    },
  });

  // ---- Move from Anki: import the confirmed decks with their history
  const [moveMsg, setMoveMsg] = useState<string | null>(null);
  const move = useMutation({
    mutationFn: () => services.moveFromAnki(setMoveMsg),
    onSuccess: async () => {
      setDraft({ moved: true });
      for (const k of ["languageProfile", "learner", "review", "words", "texts", "today"]) {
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
  const [added, setAdded] = useState<{ done: number; total: number } | null>(null);
  // The words known in the check of 20 words get a card of their own. Added while these are saved,
  // the common words would give them a second one.
  const marking = useRef<Promise<unknown>>(Promise.resolve());
  const starter = useMutation({
    mutationFn: async () => {
      // With sync set up (a phone joining a computer), bring the other devices' words in first:
      // the starter words they already have are then skipped, not added a second time.
      // At most 15 s: offline or slow, the words are added and compaction drops repeats later.
      if (place) await syncFirst(services);
      // At most 15 s here too: a word that is still held twice then is merged later.
      await Promise.race([marking.current, new Promise((done) => setTimeout(done, 15_000))]);
      // Looked at once more, now that the other devices' changes are here: words in Anki get none.
      const profile = await services.languageProfile();
      if (profile && profileMode(profile) === "connected") return null;
      return services.addStarterLevels(
        {
          levels: Array.from({ length: STARTER_LEVELS }, (_, i) => i + 1),
          // The level's own, or what the reviews from Anki say.
          from: profile?.starterFrom ?? 1,
        },
        (done, total) => setAdded({ done, total }),
      );
    },
    onSuccess: async (added) => {
      for (const k of ["languageProfile", "learner", "review", "words", "home", "today"]) {
        await qc.invalidateQueries({ queryKey: [k] });
      }
      go(added ? nextStep("starter", facts) : "ready");
    },
  });
  // ---- A phone that joined: what the computer has done meanwhile comes in first.
  const leavePhone = useMutation({
    mutationFn: () => syncFirst(services),
    onSettled: async () => {
      for (const k of ["learner", "review", "words", "home"]) {
        await qc.invalidateQueries({ queryKey: [k] });
      }
      go("ready");
    },
  });

  const levels = useLevelProgress(draft.step === "known");
  // ---- An Anki user: convert the words, then what the reviews say they know.
  // Nothing to convert, or no reviews: those pages are left out.
  const afterAnkiImport = async () => {
    const [c, l] = await Promise.all([
      qc
        .fetchQuery({ queryKey: ["anki-conversion"], queryFn: () => services.ankiConversion() })
        .catch(() => null),
      levels.refetch(),
    ]);
    const found = { converts: !!c?.words, reviewsKnown: !!l && knownWords(l) >= SAYS_A_LEVEL };
    setDraft({ ...found, step: nextStep(draft.step, { ...facts, ...found }) });
  };
  const leaveConvert = async (done: boolean) => {
    // Converted words can say more than the cards did.
    const l = done ? await levels.refetch() : undefined;
    const reviewsKnown = l ? knownWords(l) >= SAYS_A_LEVEL : facts.reviewsKnown;
    // Done: Back does not lead to a page with nothing left to convert.
    const step = nextStep("convert", { ...facts, reviewsKnown });
    setDraft({ reviewsKnown, converts: !done, step });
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
        await app.saveLanguageProfile(defaultProfile(draft.lang));
        await qc.invalidateQueries({ queryKey: ["languageProfile"] });
      }
    },
  });
  const leave = (to: "/" | "/import") =>
    openToday.mutate(undefined, {
      onSuccess: () => {
        finish();
        // Read before the level was known, when the app opened: Today would show A1 for a moment.
        qc.removeQueries({ queryKey: ["route"] });
        // A short tour of the reader follows, once, when a text is open.
        waitForTour();
        // In its place: Back from the first Today does not lead here again.
        void navigate({ to, replace: true });
      },
    });

  const pressMove = () => {
    if (move.isSuccess || draft.moved) void afterAnkiImport();
    else if (!move.isPending) move.mutate();
  };
  const leaveDecks = () => {
    if (!bringNoDecks) return next();
    // Nothing to bring in: Vuurtoren's own cards, with the same steps as no Anki.
    setDraft({ usesAnki: false, sources: [], noAnki: false });
    save.mutate({ native: true });
  };
  const withoutAnki = useMutation({
    mutationFn: async () => {
      const profile = draft.move ? await services.languageProfile() : null;
      if (!profile || profileMode(profile) !== "connected") return null;
      // Decks were chosen, or Vuurtoren made cards there: words that would be left behind.
      const inAnki =
        profile.sources.length > 0 || (await services.words()).some((w) => w.noteIds.length > 0);
      return inAnki ? profile : null;
    },
    onSuccess: (kept) => {
      if (kept) {
        // Nothing was moved, so the words stay where they are, as after Keep using Anki.
        const { sources } = kept;
        setDraft({ move: false, sources, decksInit: true, profile: kept, step: "level" });
      } else if (draft.move) {
        // Moving needs Anki; without it Vuurtoren starts fresh with its own cards.
        setDraft({ usesAnki: false, sources: [], noAnki: false });
        save.mutate({ native: true, to: "level" });
      } else {
        setDraft({ noAnki: true, sources: [], step: "decks" });
      }
    },
  });
  // Pre-tick the suggestions once; later visits keep the learner's choice.
  const tickSuggested = (rows: readonly { suggested: boolean; source: ProfileSource }[]) =>
    setDraftState((d) => {
      if (d.decksInit) return d;
      const next = {
        ...d,
        decksInit: true,
        sources: rows.filter((r) => r.suggested).map((r) => r.source),
      };
      writeDraft(next);
      return next;
    });
  const answerAnki = (usesAnki: boolean) => {
    if (usesAnki && !ankiFile) return setDraft({ usesAnki, step: "choice" });
    // Vuurtoren's cards, saved now with the default decks. A phone brings its Anki decks in as a
    // file, so its cards are Vuurtoren's too.
    const { sources, noAnki } = draft;
    setDraft({ usesAnki, move: true, ...(usesAnki ? {} : { sources: [], noAnki: false }) });
    save.mutate({ native: true, answer: { sources, noAnki } });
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
    } else if (draft.step === "server" && draft.connect) setDraft({ connect: undefined });
    else if (draft.step === "practise") go("ready");
    else if (draft.step === "join") go("uses");
    else back();
  };
  useBackClose(showBack, stepBack);
  const joinOther = () => {
    // A computer that synced before this visit has joined already. The mark is for a join here.
    if (place && !sync.data?.began && !sync.data?.noProfile && !phone) go("ready");
    else setDraft({ otherDevice: true, step: "join" });
  };

  const desk = useIsComputer(false);
  const answers = answerKeys(desk);
  const held = useHeldWindow(desk);
  const step: StepProps = { draft, set: setDraft, next, back: stepBack };

  return (
    <div className="ob-shell" data-look="0.5" data-frame={desk ? "computer" : undefined} {...held}>
      {desk ? (
        <WelcomeMap
          draft={draft}
          fromReviews={fromReviews?.band as StoryLevel | undefined}
          joined={facts.hasProfile}
        />
      ) : null}
      <main className="ob-card" data-step={draft.step} {...answers}>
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
        <ServicesProvider services={services}>
          <section className="ob-step" key={draft.step}>
            {draft.step === "uses" ? (
              <>
                <Uses busy={save.isPending} onAnswer={answerAnki} onOtherDevice={joinOther} />
                <NotSaved error={save.error} />
              </>
            ) : draft.step === "language" ? (
              <Language {...step} />
            ) : draft.step === "join" ? (
              <Join
                {...step}
                // Sync that began here, or data without a profile, has no answers.
                next={() => (joinedData ? next() : go(firstOpen()))}
                joined={!!place}
              />
            ) : draft.step === "server" ? (
              <Server {...step} />
            ) : draft.step === "choice" ? (
              <Choice {...step} />
            ) : draft.step === "anki" ? (
              <ConnectAnki
                onNext={() => {
                  setDraft({ noAnki: false });
                  next();
                }}
                onWithout={() => withoutAnki.isPending || withoutAnki.mutate()}
              />
            ) : draft.step === "decks" ? (
              <Decks {...step} onFound={tickSuggested} onContinue={leaveDecks} />
            ) : draft.step === "apkg" ? (
              <DeckFile leaving={leaving} onContinue={() => void leaveDeckFile()} />
            ) : draft.step === "destinations" ? (
              <Destinations
                {...step}
                saving={save.isPending}
                error={save.error}
                onSave={() => save.mutate({})}
              />
            ) : draft.step === "moving" ? (
              <Moving
                pending={move.isPending}
                progress={moveMsg}
                done={move.data}
                moved={draft.moved === true}
                error={move.error}
                onPress={pressMove}
              />
            ) : draft.step === "placement" ? (
              <Placement
                bands={bands.data}
                lang={draft.lang}
                known={known}
                setKnown={setKnown}
                saving={placement.isPending}
                onSave={() => placement.mutate()}
              />
            ) : draft.step === "phone" ? (
              <Phone leaving={leavePhone.isPending} onNext={() => leavePhone.mutate()} />
            ) : draft.step === "convert" ? (
              <Convert onLeave={(done) => void leaveConvert(done)} />
            ) : draft.step === "known" ? (
              <Known estimate={fromReviews} counting={levels.isPending} onNext={next} />
            ) : draft.step === "practise" ? (
              <Practise bands={bands.data} onDone={() => go("ready")} />
            ) : draft.step === "level" ? (
              <Level
                {...step}
                canCheck={!draft.usesAnki || (ankiFile && (phone || draft.move))}
                onMarking={(saved) => {
                  marking.current = Promise.allSettled([marking.current, saved]);
                }}
              />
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
                joined={joinedData}
                asksRecordings={phone && !joinedData}
                busy={openToday.isPending}
                error={openToday.error}
                onToday={() => leave("/")}
                onAddText={() => leave("/import")}
                onPractice={() => go("practise")}
              />
            )}
          </section>
        </ServicesProvider>
      </main>
    </div>
  );
}

/** Fewer known words than this say no level. */
const SAYS_A_LEVEL = 50;
const knownWords = (levels: readonly { known: number }[]) =>
  levels.reduce((n, p) => n + p.known, 0);
