/**
 * The language profile: per language, which Anki decks Vuurtoren reads (confirmed by
 * the user; detection is only a suggestion) and where new words go. Pure data and rules, shared
 * by the web app, the database projections and the MCP server.
 */
import { normalizeKey } from "./match.js";

/** A deck the user confirmed as a source of known words. Missing fields are auto-detected. */
export interface ProfileSource {
  deck: string;
  /** Note type in that deck (detected); absent = every note type detection accepts. */
  modelName?: string;
  wordField?: string;
  sentenceField?: string;
  glossField?: string;
}

/** Where a word was added from. Each can have its own destination deck. */
export type AddSource = "reading" | "converse" | "ai" | "mcp" | "course";

/** Destination deck names. Unset per-source entries fall back to `default`. */
export interface ProfileDestinations {
  default: string;
  reading?: string;
  converse?: string;
  ai?: string;
  mcp?: string;
}

/**
 * Where words added from a course go: one subdeck per unit
 * (`Vuurtoren::<Lang>::<Course>::<Unit>`), one deck per course (`Vuurtoren::<Lang>::<Course>`), or
 * the default deck.
 */
export type CourseDeckMode = "unit" | "course" | "default";

/**
 * Who holds the cards. `connected`: Anki is the record of known words and runs the reviews.
 * `native`: Vuurtoren holds the cards and runs the reviews itself.
 */
export type ProfileMode = "connected" | "native";

export interface LanguageProfile {
  lang: string;
  /** Absent in profiles saved before modes existed: those are `connected`. */
  mode?: ProfileMode;
  sources: ProfileSource[];
  destinations: ProfileDestinations;
  courseDecks: CourseDeckMode;
  /** Tags put on every note Vuurtoren adds for this language (e.g. the language code). */
  tags: string[];
  /**
   * Native mode: the starter level new words start from (1 = words 1–500). The levels below it
   * get no new cards. Absent: 1.
   */
  starterFrom?: number;
}

/** Languages the app knows about; only the enabled ones can be chosen. */
export const PROFILE_LANGUAGES: {
  code: string;
  name: string;
  english: string;
  enabled: boolean;
}[] = [{ code: "nl", name: "Nederlands", english: "Dutch", enabled: true }];

/** Native name of a language, used in deck names ("Nederlands"). */
function langName(lang: string): string {
  return PROFILE_LANGUAGES.find((l) => l.code === lang)?.name ?? lang.toUpperCase();
}

/** Root deck of a language: `Vuurtoren::Nederlands`. */
export function rootDeck(lang: string): string {
  return `Vuurtoren::${langName(lang)}`;
}

/** The mode of a profile: no profile yet is `native` (the default for new learners); a profile without a mode is `connected`. */
export function profileMode(
  profile: Pick<LanguageProfile, "mode"> | null | undefined,
): ProfileMode {
  // No profile yet: a new learner, and Vuurtoren's own cards are the default. A profile from
  // before modes existed (no `mode`) was made with Anki and stays connected.
  if (!profile) return "native";
  return profile.mode === "native" ? "native" : "connected";
}

/**
 * Words are in Vuurtoren. Only then are they planned, dated or counted for a goal (spec S64).
 */
export function wordsHere(profile: Pick<LanguageProfile, "mode"> | null | undefined): boolean {
  return profileMode(profile) === "native";
}

/**
 * A fresh profile: everything goes to `Vuurtoren::<Lang>` (reading/Converse/AI subdecks). New
 * learners hold their cards in Vuurtoren unless they say they use Anki.
 */
export function defaultProfile(
  lang: string,
  sources: ProfileSource[] = [],
  mode: ProfileMode = "native",
): LanguageProfile {
  const root = rootDeck(lang);
  return {
    lang,
    mode,
    sources,
    destinations: {
      default: root,
      reading: `${root}::Reading`,
      converse: `${root}::Converse`,
      ai: `${root}::Stories`,
    },
    courseDecks: "unit",
    tags: [lang],
  };
}

/**
 * Profile for a user from before profiles existed: their old target deck receives everything
 * (no per-source subdecks, course words too) and the decks of their last sync stay the sources,
 * so nothing changes for them.
 */
export function migratedProfile(
  lang: string,
  targetDeck: string | undefined,
  lastSources: string[],
): LanguageProfile {
  const deck = targetDeck?.trim() || rootDeck(lang);
  return {
    lang,
    mode: "connected",
    sources: [...new Set(lastSources)].filter((d) => d !== deck).map((d) => ({ deck: d })),
    destinations: { default: deck },
    courseDecks: "default",
    tags: [lang],
  };
}

/** Anki deck names cannot contain `"`, and `::` separates levels: keep titles tidy. */
function deckPart(s: string): string {
  return s.replace(/::+/g, " ").replace(/["]/g, "").replace(/\s+/g, " ").trim() || "Untitled";
}

/** What the word is being added from, for deck resolution. */
export interface AddContext {
  source: AddSource;
  /** Course words: the course and unit titles. */
  course?: { title: string; unitTitle?: string };
  /** An explicit choice from the deck picker wins over every rule. */
  deck?: string;
}

/** The deck a new word goes to. */
export function resolveDeck(profile: LanguageProfile, ctx: AddContext): string {
  if (ctx.deck?.trim()) return ctx.deck.trim();
  const d = profile.destinations;
  if (ctx.source === "course") {
    if (ctx.course && profile.courseDecks !== "default") {
      const course = `${rootDeck(profile.lang)}::${deckPart(ctx.course.title)}`;
      if (profile.courseDecks === "course" || !ctx.course.unitTitle) return course;
      return `${course}::${deckPart(ctx.course.unitTitle)}`;
    }
    return d.default;
  }
  return d[ctx.source]?.trim() || d.default;
}

/** Every destination deck of a profile (deduplicated, default first). */
export function destinationDecks(profile: LanguageProfile): string[] {
  const d = profile.destinations;
  return [
    ...new Set([d.default, d.reading, d.converse, d.ai, d.mcp].filter((x): x is string => !!x)),
  ];
}

/** Tags for a note added from `source`: the profile's tags plus `vuurtoren::from::<source>`. */
export function noteTags(
  profile: LanguageProfile,
  source: AddSource,
  extra: string[] = [],
): string[] {
  return [...new Set([...profile.tags, `vuurtoren::from::${source}`, ...extra])];
}

const ARTICLES: Record<string, RegExp> = { nl: /^(de|het|een|'t)$/i };
const REFLEXIVES: Record<string, RegExp> = { nl: /^(zich|me|je|ons|jullie)$/i };

/**
 * The one learner-model key rule for a word added to Anki. An analysed key (from the reader's
 * token matching) wins; otherwise the headword is reduced to its lemma: a leading article or
 * reflexive pronoun is dropped ("de fiets" -> "fiets", "zich vergissen" -> "vergissen") and the
 * result normalised, so the card matches in the reader and the Words list.
 */
export function wordKey(lang: string, word: string, analysedKey?: string): string {
  if (analysedKey?.trim()) return normalizeKey(analysedKey);
  const words = word.trim().split(/\s+/);
  const art = ARTICLES[lang];
  const refl = REFLEXIVES[lang];
  if (art && words.length > 1 && art.test(words[0] ?? "")) words.shift();
  if (refl && words.length > 1 && refl.test(words[0] ?? "")) words.shift();
  return normalizeKey(words.join(" "));
}

/** True if the value has the shape of a LanguageProfile (for data read back from storage). */
export function isLanguageProfile(v: unknown): v is LanguageProfile {
  if (!v || typeof v !== "object") return false;
  const p = v as Partial<LanguageProfile>;
  return (
    typeof p.lang === "string" &&
    Array.isArray(p.sources) &&
    !!p.destinations &&
    typeof p.destinations.default === "string" &&
    Array.isArray(p.tags) &&
    (p.mode === undefined || p.mode === "connected" || p.mode === "native")
  );
}
