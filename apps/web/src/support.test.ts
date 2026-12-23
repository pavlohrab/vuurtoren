import { beforeEach, describe, expect, it } from "vitest";
import {
  answerSupport,
  countOpening,
  readSupport,
  countStart,
  recordUse,
  shouldAsk,
  type SupportState,
} from "./support.js";

const fresh: SupportState = { opens: 0, askedAt: null, never: false };

const open = (times: number) => {
  for (let i = 0; i < times; i++) recordUse();
};

describe("support ask", () => {
  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
  });

  it("counts each opening of the app", () => {
    open(3);
    expect(readSupport().opens).toBe(3);
    expect(countOpening(fresh).opens).toBe(1);
  });

  it("counts a start once for the session of a tab", () => {
    countStart();
    countStart();
    expect(readSupport().opens).toBe(1);
    sessionStorage.clear();
    countStart();
    expect(readSupport().opens).toBe(2);
  });

  it("Support asks at the 10th and the 20th opening", () => {
    open(9);
    expect(shouldAsk(readSupport())).toBe(false);
    open(1);
    expect(shouldAsk(readSupport())).toBe(true);
    answerSupport(false);
    open(9);
    expect(shouldAsk(readSupport())).toBe(false);
    open(1);
    expect(shouldAsk(readSupport())).toBe(true);
  });

  it("an answer given late still waits for the next 10", () => {
    open(19);
    answerSupport(false);
    open(9);
    expect(shouldAsk(readSupport())).toBe(false);
    open(1);
    expect(shouldAsk(readSupport())).toBe(true);
  });

  it("does not ask at once because of days counted before", () => {
    localStorage.setItem(
      "vuurtoren-support",
      '{"days":500,"lastDay":"2026-12-01","askedAt":480,"never":false}',
    );
    expect(readSupport()).toEqual(fresh);
    open(1);
    expect(shouldAsk(readSupport())).toBe(false);
  });

  it("Don't ask again of 0.4 still holds", () => {
    localStorage.setItem(
      "vuurtoren-support",
      '{"days":12,"lastDay":"2026-12-01","askedAt":null,"never":true}',
    );
    open(30);
    expect(shouldAsk(readSupport())).toBe(false);
  });

  it("treats a malformed value as a fresh start", () => {
    localStorage.setItem("vuurtoren-support", '{"opens":"x","never":"yes"}');
    expect(readSupport()).toEqual(fresh);
  });
});
