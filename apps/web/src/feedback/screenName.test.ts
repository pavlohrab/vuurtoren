import { describe, expect, it } from "vitest";
import { createAppRouter } from "../router.js";
import { screenName } from "./screenName.js";

/** Every route of router.tsx, with a path that could hold a person's words. */
const ROUTES: Record<string, [string, string]> = {
  "/": ["/", "Today"],
  "/home": ["/home", "Today"],
  "/library": ["/library", "Library"],
  "/lesson": ["/lesson?from=today", "Lesson"],
  "/read/$textId": ["/read/t42", "Reader"],
  "/read/$textId/words": ["/read/t42/words", "Words"],
  "/import": ["/import?url=https://voorbeeld.nl/huis", "Add text"],
  "/words": ["/words?word=huis", "Words"],
  "/words/all": ["/words/all?q=huis", "Words"],
  "/words/sort": ["/words/sort?q=huis", "Words"],
  "/words/map": ["/words/map?word=huis", "Words"],
  "/practice": ["/practice?words=huis,boom", "Practice"],
  "/talk": ["/talk?topic=huis", "Talk"],
  "/converse": ["/converse", "Talk"],
  "/grammar": ["/grammar", "Grammar"],
  "/grammar/$topic": ["/grammar/past-tense", "Grammar"],
  "/grammar/$topic/practice": ["/grammar/past-tense/practice", "Grammar"],
  "/progress": ["/progress?from=more", "Progress"],
  "/route": ["/route", "Your route"],
  "/review": ["/review?more=new", "Review"],
  "/settings": ["/settings?section=data", "Settings"],
  "/exam": ["/exam", "Exam"],
  "/exam/$part": ["/exam/reading?theme=huis", "Exam"],
  "/welcome": ["/welcome", "First visit"],
  "/intro": ["/intro?from=settings", "First visit"],
  "/courses": ["/courses", "Courses"],
  "/courses/import": ["/courses/import", "Courses"],
  "/courses/$courseId/edit": ["/courses/c1/edit", "Courses"],
  "/courses/$courseId": ["/courses/c1", "Courses"],
  "/courses/$courseId/$unit": ["/courses/c1/2", "Courses"],
  "/elements": ["/elements", "Other"],
};

describe("screenName", () => {
  it("has a case for every route", () => {
    const paths = Object.keys(createAppRouter().routesByPath).map((p) => p.replace(/(.)\/$/, "$1"));
    expect(paths.filter((p) => !(p in ROUTES))).toEqual([]);
  });

  it.each([
    ...Object.values(ROUTES),
    ["/more", "More"],
    ["/iets/geheim", "Other"],
    ["/read", "Other"],
    ["/words#huis", "Words"],
    ["/library/", "Library"],
    ["/constructor", "Other"],
  ])("%s is %s", (path, name) => expect(screenName(path)).toBe(name));
});
