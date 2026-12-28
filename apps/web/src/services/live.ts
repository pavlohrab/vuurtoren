/**
 * Real services: local database (@app/db), planner (@app/core), NLP service (@app/nlp-client)
 * and AnkiConnect (@app/anki). The UI only sees the AppServices interface.
 *
 * This is the composition root: each domain lives in its own module and gets what it needs
 * from here (settings and clients, the learner-model cache, the dictionary, texts).
 */
import { createAsked } from "./asked.js";
import { noteSync } from "./syncSeen.js";
import { carryOver050 } from "./carryOver.js";
import { type Turn, type VuurtorenRepository, ensureStartDay, takeTurn } from "@app/db";
import { createPracticeData } from "@app/nlp-client";
import { normalizeKey, profileMode, studyDayStart } from "@app/core";
import { androidListenAvailable } from "../platform/androidListen.js";
import { dutchVoiceAvailable } from "../practice/speech.js";
import { createLiveAI } from "./liveAI.js";
import { createLiveCourses } from "./liveCourses.js";
import { composeGlosses, createLiveDictionary } from "./liveDictionary.js";
import { createLiveExam } from "./liveExam.js";
import { createLiveExtras, englishSource, shownMarks } from "./liveExtras.js";
import { createLiveGrammar } from "./liveGrammar.js";
import { createLiveLibrary } from "./liveLibrary.js";
import { createLiveNative } from "./liveNative.js";
import { createLivePairs } from "./livePairs.js";
import { workerOptimizer } from "../native/optimizer.js";
import { browserSqlite } from "../native/openSqlite.js";
import { createLearnerCache } from "./liveLearner.js";
import { createLivePractice } from "./livePractice.js";
import { createLiveStories } from "./liveStories.js";
import { watchServer, watchWrites } from "./studyWrites.js";
import { firstStoryFor, loadStories, readStartLevel, storyToStart } from "./stories.js";
import { firstLevelOf, storyStart } from "./startStop.js";
import { createLiveRoute } from "./liveRoute.js";
import { createProgressData } from "./progressData.js";
import { routePlace } from "./routePlace.js";
import { createLiveToday } from "./liveToday.js";
import { createTodayCards } from "./todayCards.js";
import { createTodayServices } from "./todayServices.js";
import type { TodayDataDeps } from "./todayTypes.js";
import { createNewsSource, newsBaseUrl } from "./news.js";
import { createLiveProfile } from "./liveProfile.js";
import { createLiveSettings } from "./liveSettings.js";
import { chunkText, createLiveTexts } from "./liveTexts.js";
import { assumedFamiliarKeys } from "./assumedFamiliar.js";
import { loadStarterWords } from "./starterWords.js";
import { createLiveWords } from "./liveWords.js";
import { createWordCards } from "./wordCards.js";
import { createLiveSync } from "./liveSync.js";
import { desktopBridge } from "../desktop/bridge.js";
import { currentDevice, isAndroidApp } from "../platform/index.js";
import type { PageScanner } from "../platform/pageScan.js";
import { deviceDictionary } from "../dictionary/device.js";
import type { DeviceAudio } from "../desktop/bridge.js";
import { clearDegraded, reportSyncFailed } from "./degraded.js";
import { thisDevice } from "../shell/isComputer.js";
import { type Platform, browserPlatform } from "./platform.js";
import type { AutoSync } from "./syncTypes.js";
import type { AppServices } from "./types.js";
import { saveFile } from "../saveFile.js";
import { onboardingAnswered, onboardingUnfinished } from "../screens/onboarding/unfinished.js";
import { readPrefs } from "../screens/reader/readerPrefs.js";

export interface LiveServicesOptions {
  /** Network and device storage; the browser's by default. */
  platform?: Platform;
  /** Scan pages on the phone; the device's by default (Android only). */
  pageScanner?: PageScanner | null;
}

/** The phone's recordings as clips: an mp3 Blob, or null when the pack has none. */
function localClipOf(audio: DeviceAudio | undefined) {
  if (!audio) return undefined;
  return async (voice: string, id: string): Promise<Blob | null> => {
    const bytes = await audio.clip(voice, id);
    return bytes && bytes.byteLength > 0 ? new Blob([bytes], { type: "audio/mpeg" }) : null;
  };
}

/** The browser's localStorage, or null where site data is blocked. */
function browserStorage(): Storage | null {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
}

/** How long the start waits for what an earlier page left (the opening has its own part). */
const ASK_AGAIN_MS = 900;
/**
 * A long replay holds every read, so it begins when the first screen has read what it shows: after
 * this long without a call, or at the latest after `SCREEN_READ_MOST_MS`.
 */
const SCREEN_READ_MS = 1_500;
const SCREEN_READ_MOST_MS = 15_000;
/** What can ask a server: after this long the rest goes on, and it stays kept. */
const SERVER_ASKS_MS = 5_000;

export function createLiveServices(
  given: VuurtorenRepository,
  options: LiveServicesOptions = {},
): AppServices {
  const repo = watchWrites(given);
  const platform = options.platform ?? browserPlatform();
  const asked = createAsked(platform.storage, repo.deviceId, () => repo.press());
  // Resolved at call time: the learner cache needs the language from the settings.
  const changed = () => learner.changed();
  // Resolved at call time: sync is created below.
  const config = createLiveSettings({
    // Every screen waits for the settings.
    repo: takeTurn(repo, () => "first"),
    platform,
    changed,
    languageServer: () => sync.languageServer(),
    // A computer with its own language server still analyzes on the synced server.
    ...(currentDevice().languageServer === "bundled"
      ? { serverLanguageServer: () => sync.languageServer({ evenWithOwn: true }) }
      : {}),
    localClip: localClipOf(currentDevice().bridge?.audio),
    clipsInstalled: async () => !!(await currentDevice().bridge?.audio?.status())?.installed,
    // A phone paired with its computer adds texts through the computer's language server.
    ...(currentDevice().kind === "android"
      ? { computerLanguageServer: () => sync.computerLanguageServer() }
      : {}),
    noOwnLanguageServer:
      currentDevice().languageServer !== "bundled" && currentDevice().kind === "android",
  });
  const { settings, lang, nlp, alone, anki } = config;
  /** The turns of the plan's looks at what a lesson can ask: those reads go as early as the plan. */
  const looks = new Set<() => Turn>();
  const lookRepo = takeTurn(repo, () =>
    [...looks].some((turn) => turn() === "first") ? "first" : "normal",
  );
  const lookAs = async <T>(turn: (() => Turn) | undefined, work: () => Promise<T>): Promise<T> => {
    // A turn of its own, so that two looks of one caller end apart.
    const look = () => turn?.() ?? "normal";
    looks.add(look);
    try {
      return await work();
    } finally {
      looks.delete(look);
    }
  };
  const learner = createLearnerCache(lookRepo, lang);
  const dictionary = createLiveDictionary({
    repo,
    lang,
    nlp,
    alone,
    localGloss: deviceDictionary()?.gloss,
    localEntry: deviceDictionary()?.entry,
  });
  // Resolved at call time: the texts are created next.
  const { autoCover, ...library } = createLiveLibrary({
    repo,
    forget: (textId) => texts.forget(textId),
  });
  // A text's English and in-context meanings, made where there is a language server and
  // synced with the text's analysis (liveExtras.ts).
  // Resolved at call time: the stories are created below.
  // Texts the reader showed this session (`getReading`), never ones only planned: a re-make
  // keeps the English the learner saw.
  const readerOpened = new Set<string>();
  const extras = createLiveExtras({
    repo,
    nlp,
    dictionary,
    bundledFor: (ref) => stories.bundledFor(ref),
    opened: (textId) => readerOpened.has(textId),
    // Resolved at call time: the AI is created below.
    ai: {
      ready: () => ai.aiReady(),
      translate: (s) => ai.translateSentences(s),
      model: () => ai.aiModel(),
    },
    source: async () => englishSource(await settings()),
    shown: shownMarks(platform.storage, "vuurtoren.englishShown"),
    sent: shownMarks(platform.storage, "vuurtoren.englishSent"),
    added: shownMarks(platform.storage, "vuurtoren.englishAdded"),
    // Resolved at call time: the texts are created next.
    changed: (textId) => texts.forget(textId),
  });
  // Native evidence is bound late: native mode is created after texts and practice.
  const evidence = () => native.evidence;
  // The stored profile, read as it is: planning never migrates or saves one.
  const belowLevel = () =>
    assumedFamiliarKeys({
      starterFrom: async () => (await repo.languageProfile(await lang()))?.starterFrom,
      starterWords: loadStarterWords,
      wordsByKeys: async (keys) => repo.wordsByKeys(await lang(), keys),
    });
  const texts = createLiveTexts({
    repo,
    settings,
    nlp,
    importNlp: config.importNlp,
    learner,
    dictionary,
    autoCover,
    evidence,
    extras,
    // Resolved at call time: the stories are created below.
    bundledAnalysis: (t) => stories.bundledAnalysis(t),
    pageScanner: () =>
      options.pageScanner !== undefined ? options.pageScanner : currentDevice().pageScanner,
    // Resolved at call time: the AI services are created below.
    careful: (page, opts) => ai.carefulCorrect(page, opts),
    assumedFamiliar: belowLevel,
  });
  const model = learner.model;

  const newsStorage = browserStorage();
  const stories = createLiveStories({
    repo,
    startLevel: async () => storyStart(await repo.languageProfile(await lang())),
    model,
    lang,
    // No news where the browser's storage is blocked.
    ...(newsStorage
      ? {
          news: createNewsSource({
            fetch: (input, init) => globalThis.fetch(input, init),
            storage: newsStorage,
            now: Date.now,
            baseUrl: newsBaseUrl(),
          }),
        }
      : {}),
    daily: () => readPrefs().daily,
  });

  const grammar = createLiveGrammar({
    repo,
    nlp,
    view: texts.view,
    model,
    chunkText,
    translate: dictionary.translateSentences,
    storyGrammar: (t) => stories.storyGrammar(t, t.tokens ?? []),
    storyLines: (t, tokens) => stories.storyLines(t, tokens),
    noServer: async () => ["alone", "none"].includes((await config.connection()).where),
  });

  const profile = createLiveProfile({ repo, settings, anki, nlp, changed, asked });
  // The shell can ask for counts before setup finishes and supplies the first cards.
  const studyReady = async () =>
    onboardingAnswered() && (await profile.services.languageProfile()) !== null;

  const words = createLiveWords({
    repo,
    asked,
    lang,
    anki,
    learner,
    dictionary,
    texts,
    profile: profile.current,
    ankiSnapshot: profile.snapshot,
    nlp,
    starterWords: loadStarterWords,
    belowLevel,
    // Native mode is created later: bound late, as `evidence` is.
    todayWords: () => native.todayWords(),
    storyLines: (text, tokens) => stories.storyLines(text, tokens),
    pairAlign: async (text, tokens, i, ask) => {
      const story = await stories.storyAlign(text, tokens, i);
      return story === undefined ? extras.joinedAlign(text, tokens, i, ask) : story;
    },
    synced: () => {
      changed();
      texts.clearPlans();
      dictionary.clearGlosses();
      // Words read from Anki say where the route starts, once.
      void native
        .saveFoundStart()
        .catch((e: unknown) => console.warn("Could not save the start level:", e));
    },
  });

  const ai = createLiveAI({
    repo,
    settings,
    nlp,
    analyzeText: texts.analyzeText,
    profile: profile.current,
    model,
    vocabEstimate: async () => (await learner.summary()).vocabEstimate,
    anki: () => anki(),
    glossLemmas: async (lemmas) =>
      Object.fromEntries(
        (await dictionary.lookupGlosses(lemmas.map((l) => ({ key: l, lemma: l })))).found,
      ),
    changed,
    // Resolved at call time: the course services are created below.
    unitGrammar: (courseId, n) => courses.unitGrammar(courseId, n),
    saveText: texts.saveText,
    storage: platform.storage,
    fetch: platform.fetch,
  });

  // One cached practice-data source for practice and courses.
  const practiceData = watchServer(createPracticeData(nlp));

  const {
    buildWordData,
    lessonFromRefs,
    sentenceLesson,
    grammarAhead,
    grammarShown,
    askableKeys,
    wordNames,
    askableRefs,
    englishAsked,
    englishOpen,
    serverLimit,
    counting,
    countTopics,
    topicCounted,
    invalidate: invalidatePractice,
    again: answersAgain,
    ...practice
  } = createLivePractice({
    repo: lookRepo,
    asked,
    storage: platform.storage,
    studyReady,
    lang,
    nativeMode: async () => profileMode(await profile.current()) === "native",
    model,
    dictionary: dictionary.dictionaryFor,
    searchDictionary: (lemmas) => dictionary.dictionaryOnDevice(lemmas, { orServer: true }),
    dictionaryHere: dictionary.dictionaryHere,
    composeGlosses,
    data: practiceData,
    translate: dictionary.translateSentences,
    // Speaking: only a phone with its own recogniser for now. On a computer (Whisper in the
    // language server) it's switched off until after the release.
    canListen: () => androidListenAvailable(),
    canHear: () => dutchVoiceAvailable(),
    topicMaterial: grammar.topicMaterial,
    starter: {
      words: loadStarterWords,
      stop: async () => routePlace(repo, await lang(), await profile.current()),
    },
    aiSentences: { ready: ai.aiReady, fill: ai.fillSentences },
    aiUse: { ready: ai.aiReady, check: ai.checkUse },
    optimizer: workerOptimizer,
    evidence,
    dayCounted: () => today.dayCounted(),
    dayListed: (o) => today.dayListed(o),
    // Forms seen in the bundled stories, for blanks without the language server.
    storyTokens: async () => (await loadStories()).map((s) => s.tokens),
  });

  const courses = createLiveCourses({
    repo,
    asked,
    settings,
    profile: profile.current,
    nlp,
    anki,
    model,
    wordData: async (l, entries) => (await buildWordData(l, entries)).words,
    importText: (input) => services.importText(input),
    deckOptions: async () => (await services.deckChoices("course")).options.map((o) => o.deck),
    changed,
    storage: platform.storage,
  });

  const pairs = createLivePairs({
    view: texts.view,
    nlp,
    alone,
    storyLines: (v) => stories.storyLines(v.text, v.tokens),
    storyPairs: (v) => stories.storyPairs(v.text, v.tokens),
    textPairs: (v) => extras.pairs(v.text),
  });

  const exam = createLiveExam({ repo, lang, changed });

  /** What an earlier page left is still being done, behind the screen. */
  let catching: Promise<void> | null = null;
  /** It ended there, and the screens have not read again since. */
  let caught = false;
  /** The sync that waited for it, and comes after the screens. */
  let owed: AutoSync | undefined;

  /** Languages whose start day was seen since the app opened. */
  const started = new Set<string>();
  let starting: Promise<void> | null = null;
  /**
   * The start day, on the first open. A joining device may get an earlier one by sync first. The
   * start of the app and Today both ask for it, and one of them writes it.
   */
  const startDay = async (): Promise<void> => {
    if (sync.firstSyncPending()) return;
    const l = await lang();
    const first = takeTurn(repo, () => "first");
    await (starting ??= ensureStartDay(first, l, Date.now()).finally(() => (starting = null)));
    started.add(l);
  };

  /** Ends of the syncs that a start, a focus or the timer asked for. */
  let syncedAt = 0;
  const waiting = new Set<() => void>();
  /** No sync of this study day is on its way that Today has to wait for. */
  const syncEnded = (day: number) => !sync.configured() || syncedAt >= day;
  const todayDeps: Omit<TodayDataDeps, "services" | "list" | "coverageOf"> = {
    repo,
    storage: platform.storage,
    lang,
    settings,
    profile: profile.current,
    practice: {
      lessonFromRefs,
      sentenceLesson,
      grammarAhead,
      grammarShown,
      askableKeys: (keys, textId, { turn, ...opts } = {}) =>
        lookAs(turn, () => askableKeys(keys, textId, opts)),
      wordNames: (keys, { turn } = {}) => lookAs(turn, () => wordNames(keys)),
      askableRefs: (refs, { turn, ...opts }) => lookAs(turn, () => askableRefs(refs, opts)),
      englishAsked,
      englishOpen,
      serverLimit,
      counting,
      countTopics,
      topicCounted,
      freshCount: practice.freshCount,
    },
    wordCards: { make: (...a) => wordCards.make(...a), ensure: (keys) => wordCards.ensure(keys) },
    starterWords: loadStarterWords,
    firstStory: async (stop) => {
      const shelf = await stories.services.storyShelf();
      // The story they opened, else the one the first visit offers.
      const slug =
        shelf.find((c) => c.textId !== null)?.slug ??
        (stop === "A1" ? null : firstStoryFor(stop, shelf)) ??
        storyToStart(shelf, readStartLevel())?.slug;
      const story = (await loadStories()).find((s) => s.slug === slug);
      return story?.tokens.map((t) => normalizeKey(t.lemma)) ?? null;
    },
    adoptStart: async () => {
      const found = readStartLevel();
      if (!found) return;
      const p = await profile.current();
      if (profileMode(p) !== "native" || p.starterFrom !== undefined) return;
      await profile.services.saveLanguageProfile({ ...p, starterFrom: firstLevelOf(found) });
    },
    ready: async () => {
      // What is said of a day or a level stays in the log, so not from tables that are behind.
      if (catching) await catching;
      return (
        (await studyReady()) &&
        // A joining device has no plan of its own before the learner's words are here.
        (!sync.firstSyncPending() || (await repo.lastActiveAt(await lang())) !== null)
      );
    },
    behind: () => catching !== null,
    // The sync that comes after what an earlier page left is not waited for.
    synced: (day) =>
      catching || caught || owed || syncEnded(day)
        ? Promise.resolve()
        : new Promise((done) => waiting.add(done)),
    // Not before a sync that still runs: it can bring the start day of another device.
    startDay: async () => {
      if (!catching && syncEnded(studyDayStart(Date.now())) && !started.has(await lang()))
        await startDay();
    },
  };
  const today = createLiveToday(todayDeps);

  const wordCards = createWordCards({
    repo,
    lang,
    profile: profile.current,
    starterWords: loadStarterWords,
    dictionaryHere: dictionary.dictionaryHere,
    searchDictionary: (lemmas) => dictionary.dictionaryOnDevice(lemmas, { orServer: true }),
  });
  const native = createLiveNative({
    repo,
    wordCards,
    notAsked: { on: today.notAskedOn, note: today.noteNotAsked },
    serverLimit,
    asked,
    storage: platform.storage,
    plan: today.reviewPlan,
    lang,
    profile: profile.current,
    saveProfile: profile.services.saveLanguageProfile,
    saveFoundStart: profile.saveFoundStart,
    anki: () => anki(),
    nlp,
    changed: () => {
      changed();
      texts.clearPlans();
    },
    optimizer: workerOptimizer,
    sqlite: browserSqlite,
    reviewWeek: async () => (await settings()).reviewWeek ?? [],
    reverseCards: async () => (await settings()).reverseCards === true,
    audioClip: config.clipHere,
    exportClips: config.exportClips,
    // Not in the Android app: a download saves nothing there yet. The log keeps every card.
    ...(isAndroidApp(desktopBridge())
      ? {}
      : {
          saveBackup: (bytes: Uint8Array, name: string) =>
            saveFile(bytes, name, "application/octet-stream"),
        }),
  });

  /** Another device changed the data: drop everything derived from it. */
  const dropCaches = () => {
    config.invalidate();
    learner.invalidate();
    texts.clearPlans();
    dictionary.clearGlosses();
    profile.invalidate();
    native.invalidate();
    invalidatePractice();
    today.invalidate();
  };

  const device = currentDevice();
  const sync = createLiveSync({
    repo,
    storage: platform.storage,
    fetch: platform.fetch,
    desktop: device.bridge?.sync,
    places: device.syncPlaces,
    bundledLanguageServer: device.languageServer === "bundled",
    phone: device.kind === "android",
    scanQr: device.scanQr,
    cancelScan: device.cancelScan,
    links: device.links,
    changed: dropCaches,
    newerBundle: (textId) => extras.takesNewerBundle(textId),
    lanMoved: device.bridge?.lan?.moved ? () => device.bridge!.lan!.moved!() : undefined,
  });

  // 0.4.x's settings are carried over once (carryOver.ts), when the learner is set up and what
  // the other devices wrote is here. A sync of an earlier run doesn't count: since then another
  // device may have carried over, and this one writes nothing on top of it.
  const openedAt = Date.now();
  let arrive!: () => void;
  const arrived = new Promise<void>((done) => (arrive = done));
  let carriedSomething = false;
  const carrying = carryOver050({
    stored: config.stored,
    inTurn: config.inTurn,
    save: async (s) => {
      await config.keep050(s);
      carriedSomething = true;
    },
    // localStorage itself where it can be read: 0.4.x's options are there when it is full, too.
    storage: (options.platform?.storage ?? browserStorage() ?? platform.storage) as Storage,
    synced: () => arrived,
  }).catch((e: unknown) => console.warn("Could not carry the settings over:", e));
  let carried = false;
  /** True when this call wrote the settings. */
  const carryOver = async (): Promise<boolean> => {
    if (carried || onboardingUnfinished() || !(await studyReady())) return false;
    if (sync.configured()) {
      const last = (await sync.services.syncStatus()).last;
      if (!last || last.at < openedAt) return false;
    }
    carried = true;
    arrive();
    await carrying;
    return carriedSomething;
  };

  const services: AppServices = {
    ...profile.services,
    ...library,
    ...practice,
    ...ai,
    ...courses,
    ...exam,
    ...stories.services,
    ...native.services,
    today: today.today,
    startToday: today.startToday,
    todayCounted: today.todayCounted,
    ...createTodayServices({
      ...todayDeps,
      list: today,
      services: () => services,
      coverageOf: stories.newsKnown,
    }),
    ...createTodayCards({
      ...todayDeps,
      list: today,
      services: () => services,
      coverageOf: stories.newsKnown,
      wordCards,
    }),
    ...createLiveRoute({ ...todayDeps, services: () => services }),
    ...createProgressData({ ...todayDeps, services: () => services, aiReady: ai.aiReady }),
    textGrammar: grammar.textGrammar,
    storedGrammar: grammar.storedGrammar,
    sentencePairs: pairs.sentencePairs,
    grammarOverview: grammar.grammarOverview,
    practisedTopics: grammar.practisedTopics,
    markTopicPractised: grammar.markTopicPractised,
    grammarScores: grammar.grammarScores,
    fillGrammar: grammar.fillGrammar,
    grammarExamples: grammar.grammarExamples,
    ...texts.services,
    getReading: async (textId) => {
      // Opened the first time: a running AI pass for its English is waited for a moment, then
      // the English shown stays (liveExtras.ts).
      if (!readerOpened.has(textId)) await extras.prepareOpen(textId);
      readerOpened.add(textId);
      return texts.services.getReading(textId);
    },
    ...words.services,
    ...config.services,
    // With words in Anki there are no minutes to point to. What the carry-over
    // wrote stays, for a later move to Vuurtoren.
    minutesNotice: async () =>
      profileMode(await profile.current()) === "native" ? config.services.minutesNotice() : null,

    ...sync.services,
    async syncNow(onProgress) {
      await catching;
      return sync.services.syncNow(onProgress);
    },
    // The database is busy with what is left, and the next start goes on with it.
    syncBeforeLeaving: () =>
      catching ? Promise.resolve() : (sync.services.syncBeforeLeaving?.() ?? Promise.resolve()),
    async stopSync() {
      try {
        await sync.services.stopSync();
      } finally {
        // The top bar's line about sync goes at once, not at the next automatic check.
        clearDegraded("sync");
      }
    },
    wordEntry: (word, pos) => dictionary.entry(word, pos),
    async packSource() {
      const server = await sync.languageServer();
      return server ? { nlp: server.url, token: server.token } : null;
    },
    async autoSync(asked) {
      await catching;
      if (caught) {
        // The screens first: the sync can take long, and comes with the next look at the log.
        caught = false;
        owed = asked;
        return true;
      }
      const why = owed ?? asked;
      owed = undefined;
      // Sync when it is due (the caches drop on new changes, also when it failed after them).
      const r = await sync.auto(why).finally(() => {
        if (why === "local") return;
        syncedAt = Date.now();
        for (const done of waiting) done();
        waiting.clear();
      });
      // Texts analysed here (or arrived) may still need their English: made in the background.
      // Not on every 5 s look at the log (it read the texts each time).
      if (why !== "local" || r.changed) extras.fillLater();
      if (r.error && r.place)
        reportSyncFailed(
          r.place,
          r.error,
          r.stopped,
          undefined,
          r.restored ? thisDevice() : undefined,
        );
      else if (r.ran || !sync.configured()) clearDegraded("sync");
      if (r.ran && !r.error) noteSync(r.applied);
      await startDay();
      const wrote = await carryOver();
      return r.changed || wrote;
    },
  };
  /** One replay for all that is older than the end of the log; a long one lets the screen in first. */
  const replay = async (letIn: () => void): Promise<void> => {
    const due = await repo.replayDue();
    if (due === "none") return;
    if (due === "long") {
      letIn();
      await repo.quiet(SCREEN_READ_MS, SCREEN_READ_MOST_MS);
    }
    await repo.importEvents([]);
  };
  const atMost = (work: Promise<unknown>) =>
    Promise.race([work, new Promise<void>((done) => setTimeout(done, SERVER_ASKS_MS))]);
  const doAgain = async (letIn: () => void): Promise<void> => {
    await repo.writeKept();
    // Before the questions: their answers go by the cards as they are now.
    await replay(letIn);
    await asked.again({
      review: native.reviewAgain,
      undoReview: (...undo: Parameters<NonNullable<AppServices["keepUndo"]>>) =>
        native.services.keepUndo!(...undo)(),
      profile: profile.services.saveLanguageProfile,
      cloze: (...blank: Parameters<typeof native.evidence.keepCloze>) =>
        native.evidence.keepCloze(...blank)(),
      known: (...asked: Parameters<NonNullable<AppServices["keepKnown"]>>) =>
        atMost(words.services.keepKnown!(...asked)()),
      bookItem: (...item: Parameters<AppServices["checkBookItem"]>) =>
        atMost(courses.checkBookItem(...item)),
      ...answersAgain,
    });
    await replay(letIn);
  };
  services.askAgain = async () => {
    let shown = false;
    let letIn!: () => void;
    const screen = new Promise<void>((done) => (letIn = done));
    const work = doAgain(letIn)
      .catch((e: unknown) => console.warn("What was left waits:", e))
      .then(() => {
        catching = null;
        if (!shown) return;
        dropCaches();
        caught = true;
      });
    catching = work;
    asked.after(work);
    const limit = setTimeout(letIn, ASK_AGAIN_MS);
    await Promise.race([work, screen]);
    clearTimeout(limit);
    shown = true;
  };
  services.caughtUp = async () => void (await catching);
  // No card comes on the screen while an answer to it can still be on its way.
  const waits =
    <A extends unknown[], R>(ask: (...args: A) => Promise<R>) =>
    async (...args: A): Promise<R> => {
      await catching;
      return ask(...args);
    };
  services.reviewQueue = waits(services.reviewQueue);
  services.moreDueCards = waits(services.moreDueCards);
  services.moreNewCards = waits(services.moreNewCards);
  services.metCards = waits(services.metCards);
  services.lastReview = waits(services.lastReview);
  services.startPractice = waits(services.startPractice);
  services.startTopicPractice = waits(services.startTopicPractice);
  services.startMoreWords = waits(services.startMoreWords);
  services.startKnownWords = waits(services.startKnownWords);
  services.startMoreDue = waits(services.startMoreDue);
  services.startToday = waits(services.startToday);
  services.unitPractice = waits(services.unitPractice);
  services.moreLikeThis = waits(services.moreLikeThis);
  // The speed test (e2e/today-speed.e2e.ts) calls the services itself. Its init script sets this.
  const page = globalThis as { __vuurtorenTiming?: unknown; __vuurtoren?: unknown };
  if (page.__vuurtorenTiming === true) page.__vuurtoren = { services };
  return services;
}
