import {
  createRootRoute,
  createRoute,
  createRouter,
  lazyRouteComponent,
  Link,
  redirect,
} from "@tanstack/react-router";
import type { RouterHistory } from "@tanstack/react-router";
import { loadIntro } from "./screens/intro/load.js";
import { Root } from "./shell/Root.js";
import { IntroError, RouteError } from "./shell/CrashScreens.js";
import { LonePage } from "./shell/LonePage.js";
import { OLD_WORDS, useNoTopBar } from "./shell/pages.js";
import { routerViewTransition } from "./shell/viewTransition.js";

/** An unknown URL: a short message and the way back, inside the shell. */
function NotFound() {
  useNoTopBar();
  return (
    <LonePage title="Page not found">
      <p>This page does not exist.</p>
      <Link to="/" className="k-btn k-btn--primary">
        Open Today
      </Link>
    </LonePage>
  );
}

const rootRoute = createRootRoute({ component: Root });

/** A path kept for old links and bookmarks that redirects to its new home. */
function alias(path: string, to: "/" | "/talk") {
  return createRoute({
    getParentRoute: () => rootRoute,
    path,
    beforeLoad: () => {
      throw redirect({ to, replace: true });
    },
  });
}

/** Declare a code-split screen route. */
function screen<P extends string>(
  path: P,
  file: () => Promise<Record<string, unknown>>,
  name: string,
) {
  return createRoute({
    getParentRoute: () => rootRoute,
    path,
    component: lazyRouteComponent(file as never, name),
  });
}

/**
 * Optional string search params of a screen (filters, seeds). Numbers the router parsed from
 * the URL (`?q=12`) come back as strings; anything else is dropped.
 */
function stringParams<K extends string>(...keys: K[]) {
  return (raw: Record<string, unknown>): { [P in K]?: string } => {
    const out: { [P in K]?: string } = {};
    for (const k of keys) {
      const v = raw[k];
      if (typeof v === "string" && v !== "") out[k] = v;
      else if (typeof v === "number") out[k] = String(v);
    }
    return out;
  };
}

/**
 * `stringParams` with `from`, where a page was opened from. Read is called Library now, and an
 * old link with `from=read` still leads there.
 */
function fromSearch<K extends string>(...keys: K[]) {
  const params = stringParams<K | "from">(...keys, "from");
  return (raw: Record<string, unknown>) => {
    const out = params(raw);
    if (out.from === "read") out.from = "library";
    return out;
  };
}

/** A code-split screen whose URL carries optional string search params. */
function searchScreen<P extends string, K extends string>(
  path: P,
  file: () => Promise<Record<string, unknown>>,
  name: string,
  keys: K[],
) {
  return createRoute({
    getParentRoute: () => rootRoute,
    path,
    validateSearch: stringParams(...keys),
    component: lazyRouteComponent(file as never, name),
  });
}

/** Today: the app opens here. /home leads here too. */
const todayRoute = screen("/", () => import("./screens/today/Today.js"), "Today");
const homeAlias = alias("/home", "/");
/** Library: the day's story and news, Stories for you, Your texts. */
const libraryRoute = screen("/library", () => import("./screens/Library.js"), "Library");
/**
 * /lesson?from=today|library|words: the day's lesson. After the day's list: &due=1 (more words that are
 * due) &more=1 (more new words). &next=1 (from the command menu or Enter): a day with no lesson
 * goes on to Practice.
 */
const lessonRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/lesson",
  validateSearch: fromSearch("due", "more", "next"),
  component: lazyRouteComponent(() => import("./screens/lesson/LessonPage.js"), "LessonPage"),
});
/** /read/<id>?done=1 opens on the text's finish screen (a lesson from it returns there). */
const readRoute = searchScreen(
  "/read/$textId",
  () => import("./screens/ReaderPage.js"),
  "ReaderRoute",
  ["done"],
);
const wordsOfTextRoute = screen(
  "/read/$textId/words",
  () => import("./screens/words/TextWords.js"),
  "TextWordsRoute",
);
/**
 * /import?tab=paste|web|pdf|photo|story (story presets: topic, grammar, course + unit;
 * shared: a text or link shared from another Android app waits in platform/share.ts;
 * url: a link to fill in, as "Read the full article" under a news text gives)
 */
const importRoute = searchScreen("/import", () => import("./screens/Import.js"), "ImportScreen", [
  "tab",
  "shared",
  "url",
  "topic",
  "grammar",
  "course",
  "unit",
]);
const WORDS_SEARCH = ["state", "source", "level", "group", "q", "word"] as const;
/** /words?state=&source=text:<id>|unit:<course>/<n>|practice-again&level=1…10|other&group=level&q=&word=<key> */
const wordsRoute = searchScreen(
  "/words",
  () => import("./screens/words/WordsPage.js"),
  "WordsPage",
  [...WORDS_SEARCH],
);
/** The old address of the list, with the same search. &layout=cards was Sort new words. */
const oldWordsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: OLD_WORDS,
  validateSearch: stringParams<(typeof WORDS_SEARCH)[number] | "layout">(...WORDS_SEARCH, "layout"),
  beforeLoad: async ({ search: { layout, ...search } }) => {
    if (layout !== "cards") throw redirect({ to: "/words", search, replace: true });
    const { pileOfView } = await import("./screens/words/wordPiles.js");
    const pile = pileOfView(search);
    throw redirect({
      to: "/words/sort",
      search: { ...(pile ? { pile } : {}), ...(search.word ? { word: search.word } : {}) },
      replace: true,
    });
  },
});
/**
 * /words/sort?pile=stop:A2|level:3|level|reading|learning|new&word=<key>: Sort new words.
 * &check=1: opened as Check your level.
 */
const sortRoute = searchScreen(
  "/words/sort",
  () => import("./screens/words/SortWords.js"),
  "SortWords",
  ["pile", "word", "check"],
);
/** /words/map?word=<key>: the 5,000 words as a picture, on a computer. */
const wordMapRoute = searchScreen(
  "/words/map",
  () => import("./screens/words/WordMap.js"),
  "WordMap",
  ["word"],
);
/**
 * /practice?words=a,b,c (practise these words) &start=1 (start at once, with the last options)
 * &rung=2 (ask these words at Build; 1 Understand, 3 Write)
 * &all=1 (all of these words, also more than a lesson has)
 * &from=text:<id>|today|library|words (where the lesson began: its end leads back there)
 */
const practiceRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/practice",
  validateSearch: fromSearch("words", "rung", "start", "all"),
  component: lazyRouteComponent(() => import("./screens/Practice.js"), "Practice"),
});
/** /talk?words=a,b&topic=… (seeded from Practice, Words, a unit or a text) */
const talkRoute = searchScreen("/talk", () => import("./screens/Converse.js"), "Converse", [
  "words",
  "topic",
]);
const converseAlias = alias("/converse", "/talk");
const grammarRoute = screen("/grammar", () => import("./screens/grammar/Grammar.js"), "Grammar");
const grammarTopicRoute = screen(
  "/grammar/$topic",
  () => import("./screens/grammar/Grammar.js"),
  "GrammarTopicRoute",
);
const topicPracticeRoute = screen(
  "/grammar/$topic/practice",
  () => import("./screens/Practice.js"),
  "TopicPracticeRoute",
);
/**
 * /review?more=new|learning|due|met: today's cards, or more of them after the day's cards are done.
 * `from=today|library`: where it was started, so close and Back go there.
 */
const reviewRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/review",
  validateSearch: fromSearch("more"),
  component: lazyRouteComponent(() => import("./screens/review/Review.js"), "Review"),
});
/** /progress?from=practice|more (where it was opened from: its back link leads there) */
const progressRoute = searchScreen(
  "/progress",
  () => import("./screens/progress/Progress.js"),
  "Progress",
  ["from"],
);
/** /route: Your route, opened from Progress. */
const yourRoute = screen("/route", () => import("./screens/route/RoutePage.js"), "RoutePage");
/**
 * /settings?section=words|reading|devices|ai|data|app&fold=advanced|schedule|claude (older names:
 * language, sync, account, advanced; screens/settings/places.ts)
 */
const settingsRoute = searchScreen(
  "/settings",
  () => import("./screens/settings/Settings.js"),
  "SettingsScreen",
  ["section", "fold", "page"],
);
/** /exam: the A2 inburgeringsexamen overview; /exam/<part>?mode=practice|exam&set=1&theme=… */
const examRoute = screen("/exam", () => import("./screens/exam/Exam.js"), "Exam");
const examPartRoute = searchScreen(
  "/exam/$part",
  () => import("./screens/exam/ExamPart.js"),
  "ExamPartRoute",
  ["mode", "set", "theme"],
);
const welcomeRoute = screen("/welcome", () => import("./screens/onboarding/Welcome.js"), "Welcome");
/** /intro?from=settings: the story of the first start. From Settings it goes back there. */
const introRoute = searchScreen("/intro", loadIntro, "Intro", ["from"]);
// Never "Your words are saved" to a person who has none.
introRoute.update({ errorComponent: IntroError });

const coursesRoute = screen("/courses", () => import("./screens/courses/Courses.js"), "Courses");
/** /courses/import?tab=web|pack */
const courseImportRoute = searchScreen(
  "/courses/import",
  () => import("./screens/courses/routes.js"),
  "CourseImportRoute",
  ["tab"],
);
const courseEditRoute = screen(
  "/courses/$courseId/edit",
  () => import("./screens/courses/routes.js"),
  "CourseEditRoute",
);
const courseRoute = screen(
  "/courses/$courseId",
  () => import("./screens/courses/routes.js"),
  "CourseRouteScreen",
);
/** /courses/<id>/<n>?tab=read|words|exercises|grammar */
const unitRoute = searchScreen(
  "/courses/$courseId/$unit",
  () => import("./screens/courses/routes.js"),
  "UnitRouteScreen",
  ["tab"],
);

/**
 * The element gallery, for review and the phone check: the dev server and `VITE_ELEMENTS=1` only.
 * The expression stays spelled out here (dev/elementsEnabled.ts has its test), so a release build
 * drops the page.
 */
const galleryRoutes =
  import.meta.env.DEV || import.meta.env.VITE_ELEMENTS === "1"
    ? [screen("/elements", () => import("./dev/Elements.js"), "Elements")]
    : [];

const routeTree = rootRoute.addChildren([
  todayRoute,
  homeAlias,
  libraryRoute,
  lessonRoute,
  readRoute,
  wordsOfTextRoute,
  importRoute,
  wordsRoute,
  oldWordsRoute,
  sortRoute,
  wordMapRoute,
  practiceRoute,
  talkRoute,
  converseAlias,
  grammarRoute,
  grammarTopicRoute,
  topicPracticeRoute,
  progressRoute,
  yourRoute,
  reviewRoute,
  settingsRoute,
  examRoute,
  examPartRoute,
  welcomeRoute,
  introRoute,
  coursesRoute,
  courseImportRoute,
  courseEditRoute,
  courseRoute,
  unitRoute,
  // Left out of the route types: no link in the app leads there.
  ...(galleryRoutes as []),
]);

/** Build the app router; pass a memory history in tests. */
export function createAppRouter(history?: RouterHistory) {
  // Screen changes through typed view transitions (shell/viewTransition.ts): a push slides
  // forward, history back slides back, a replace changes at once. styles.css draws them and
  // turns them off under reduced motion.
  const router = createRouter({
    routeTree,
    defaultViewTransition: routerViewTransition(),
    // A screen that fails to draw says so, with Try again and Back to library (not a black app).
    defaultErrorComponent: RouteError,
    defaultNotFoundComponent: NotFound,
    ...(history ? { history } : {}),
  });
  return router;
}

declare module "@tanstack/react-router" {
  interface Register {
    router: ReturnType<typeof createAppRouter>;
  }
}
