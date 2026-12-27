/**
 * Which page of Settings has which setting, and what the old addresses open now. A new field of
 * the settings or of the reader's preferences without a line here does not build.
 */
import type { Settings } from "../../services/types.js";
import type { ReaderPrefs } from "../reader/readerPrefs.js";

/** The id of the row with the level that new words start from, for a link to it. */
export const LEVEL_ROW = "starter-h";

/** The pages, by their name in an address (`?section=`). A phone has "app" under its list. */
export type SettingsSection = "words" | "reading" | "devices" | "ai" | "data" | "app";
/** The parts that are folded away; `?fold=` opens one. */
export type SettingsFold = "advanced" | "schedule" | "claude";
export interface SettingPlace {
  section: SettingsSection;
  fold?: SettingsFold;
}

export const PAGE_NAMES: Record<SettingsSection, string> = {
  words: "Cards and new words",
  reading: "Reading",
  devices: "Your devices",
  ai: "AI settings",
  data: "Data",
  app: "This app",
};

/** `none`: why no page of Settings shows it. */
export const SETTING_PLACES: Record<keyof Settings, SettingPlace | { none: string }> = {
  ankiUrl: { section: "words", fold: "advanced" },
  ankiKey: { section: "words", fold: "advanced" },
  nlpUrl: { section: "devices", fold: "advanced" },
  analyseOnServer: { section: "devices", fold: "advanced" },
  lang: { none: "There is one language." },
  targetDeck: { none: "It is kept to migrate older users." },
  theme: { section: "app" },
  help: { section: "reading" },
  newWords: { section: "reading" },
  glossClozes: { section: "reading" },
  grammarMarks: { section: "reading" },
  reviewWeek: { section: "words", fold: "schedule" },
  newWordsPerDay: { none: "Only 0.4.x uses it, as its limit." },
  minutesPerDay: { section: "words" },
  lessonSize: { section: "words" },
  mixRounds: { none: "Its checkbox comes with the new day on Today." },
  daysInARow: { section: "words" },
  minutesNotice: { none: "The app sets it when the minutes are new." },
  reverseCards: { section: "words", fold: "schedule" },
  voice: { section: "reading" },
  autoplayWord: { section: "words" },
  autoplaySentence: { section: "words" },
  audioRate: { section: "reading" },
  translationSource: { section: "reading" },
  translationSourceSince: { none: "The app sets it when English from AI is turned on." },
};

const IN_AA = { none: "Aa in the reader has it." };

export const PREF_PLACES: Record<keyof ReaderPrefs, SettingPlace | { none: string }> = {
  size: IN_AA,
  leading: IN_AA,
  margins: IN_AA,
  font: IN_AA,
  theme: IN_AA,
  clozeMeaning: { section: "reading" },
  english: { section: "reading" },
  pages: IN_AA,
  spread: IN_AA,
  turn: IN_AA,
  justify: IN_AA,
  volumeKeys: IN_AA,
  highlightParagraph: IN_AA,
  daily: { section: "reading" },
};

/** What the names of today and of older links and bookmarks open. */
const ADDRESSES = new Map<string, { section: SettingsSection; fold?: SettingsFold }>([
  ...(Object.keys(PAGE_NAMES) as SettingsSection[]).map(
    (section) => [section, { section }] as const,
  ),
  ["language", { section: "words" }],
  ["sync", { section: "devices" }],
  ["account", { section: "data" }],
  // The server's address moved there from Data.
  ["advanced", { section: "devices", fold: "advanced" }],
]);

export const settingsAddress = (
  old: string,
): { section: SettingsSection; fold?: SettingsFold } | null => ADDRESSES.get(old) ?? null;

const FOLDS: readonly string[] = ["advanced", "schedule", "claude"] satisfies SettingsFold[];

export const isFold = (v: string | undefined): v is SettingsFold =>
  v !== undefined && FOLDS.includes(v);
