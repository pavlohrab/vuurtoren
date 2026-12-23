/** Days and events for the tests of Today's data. */
import { nextStudyDayStart, studyDayStart } from "@app/core";
import type { AppEvent } from "@app/db";
import { DAY0, HOUR, MIN, topicAnswered } from "./todayTestKit.js";

export const D1 = DAY0;
export const D2 = nextStudyDayStart(D1);
export const D3 = nextStudyDayStart(D2);
export const D4 = nextStudyDayStart(D3);
export const D5 = nextStudyDayStart(D4);

/** The study days of two weeks from Monday 7 December 2026. */
const december = (date: number) => studyDayStart(new Date(2026, 11, date, 12).getTime());
export const MON1 = december(7);
export const TUE1 = december(8);
export const WED1 = december(9);
export const THU1 = december(10);
export const FRI1 = december(11);
export const SAT1 = december(12);
export const SUN1 = december(13);
export const MON2 = december(14);
export const TUE2 = december(15);
export const WED2 = december(16);
export const THU2 = december(17);
export const FRI2 = december(18);
export const SAT2 = december(19);
export const SUN2 = december(20);

export const startDayOn = (day: number): AppEvent[] => [
  { type: "SettingChanged", key: "start:nl", value: day },
];

/** `n` answers in a grammar lesson, a minute apart from 9:00 of `day`. */
export const topicAnswersOn = (topic: string, n: number, day: number): AppEvent[] =>
  Array.from({ length: n }, (_, i) => topicAnswered(topic, day + 5 * HOUR + i * MIN));

const text = (textId: string, chars: number, kind: "paste" | "pdf"): AppEvent[] => [
  {
    type: "TextImported",
    textId,
    title: textId,
    lang: "nl",
    source: { kind },
    content: "woord ".repeat(Math.ceil(chars / 6)).slice(0, chars),
  },
];
export const textOf = (textId: string, chars: number): AppEvent[] => text(textId, chars, "paste");
/** A text the learner brought as a file. */
export const importedText = (id: string, chars: number): AppEvent[] => text(id, chars, "pdf");

/** On each day a text of its own, seen whole at 9:00. */
export const readPages = (days: readonly number[]): AppEvent[] =>
  days.flatMap((day): AppEvent[] => [
    ...textOf(`read-${day}`, 1000),
    { type: "TextRangeSeen", textId: `read-${day}`, start: 0, end: 1000, at: day + 5 * HOUR },
  ]);

/** Words looked up in a text. The event has no time of its own, so `todaySetup` reads `at`. */
export const tapped = (textId: string, keys: readonly string[], at: number): AppEvent[] =>
  keys.map((key) => ({ type: "WordLookedUp", lang: "nl", key, textId, at }) as AppEvent);
