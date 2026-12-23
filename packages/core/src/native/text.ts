/** Text and day helpers shared by native mode and the Anki export. */

/** Field text without HTML tags, with `&nbsp;` as a space. Not trimmed. */
export function stripHtml(s: string): string {
  return s.replace(/<[^>]*>/g, "").replace(/&nbsp;/g, " ");
}

/** Escape `&`, `<`, `>` and `"` for use in HTML text and attribute values. */
export const escapeHtml = (s: string) =>
  s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

/** Start of the study day (4:00 local time) that `ms` falls in. */
export function studyDayStart(ms: number): number {
  const d = new Date(ms);
  d.setHours(4, 0, 0, 0);
  if (d.getTime() > ms) d.setDate(d.getDate() - 1);
  return d.getTime();
}

/** Start of the next study day, in local time. */
export function nextStudyDayStart(ms: number): number {
  const d = new Date(studyDayStart(ms));
  d.setDate(d.getDate() + 1);
  return d.getTime();
}

/**
 * How many dates lie between `from` and `to`, in local time: 0 on the same date. It counts from
 * midnight, as the next review is said everywhere, and a change of the clock adds no day.
 */
export function calendarDays(from: number, to: number): number {
  const midnight = (ms: number) => new Date(ms).setHours(0, 0, 0, 0);
  return Math.round((midnight(to) - midnight(from)) / 86_400_000);
}
