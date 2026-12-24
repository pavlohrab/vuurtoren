import { beforeEach, describe, expect, it, vi } from "vitest";
import { ONBOARDING_DRAFT } from "../onboarding/unfinished.js";
import {
  INTRO_SEEN,
  introAtStart,
  introDue,
  introSeen,
  markIntroSeen,
  profileAtStart,
  sameStart,
} from "./due.js";

const file = vi.hoisted(() => ({
  canDraw: true,
  asked: 0,
  load: (): Promise<void> => Promise.resolve(),
}));
vi.mock("./canDraw.js", () => ({ canDraw: () => file.canDraw }));
vi.mock("./load.js", () => ({
  loadIntro: () => {
    file.asked += 1;
    return file.load();
  },
}));

const PROFILE = { language: "nl" } as never;
function person(profile: unknown = null, link: string | null = null) {
  return {
    languageProfile: vi.fn(async () => profile as never),
    pendingConnectLink: vi.fn(async () => link),
  };
}

beforeEach(() => {
  localStorage.clear();
  Object.assign(file, { canDraw: true, asked: 0, load: () => Promise.resolve() });
  return () => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  };
});

describe("introDue", () => {
  it("only a new person", () => {
    const none = {
      profile: false,
      draft: false,
      seen: false,
      link: false,
      demo: false,
      canDraw: true,
    };
    expect(introDue(none)).toBe(true);
    for (const k of ["profile", "draft", "seen", "link", "demo"] as const)
      expect(introDue({ ...none, [k]: true }), k).toBe(false);
    expect(introDue({ ...none, canDraw: false })).toBe(false);
  });
});

describe("introAtStart", () => {
  it("a new person gets it, with its file loaded and no mark", async () => {
    expect(await introAtStart(person(), false)).toBe(true);
    expect(file.asked).toBe(1);
    expect(localStorage).toHaveLength(0);
  });

  // The loading screen would wait for an intro that never takes over from it.
  it("opened at the questions' own address: no intro", async () => {
    window.history.replaceState(null, "", "/welcome");
    try {
      expect(await introAtStart(person(), false)).toBe(false);
      expect(file.asked).toBe(0);
    } finally {
      window.history.replaceState(null, "", "/");
    }
  });

  it.each(["/welcome/", "/intro?from=settings"])("nor at %s", async (address) => {
    window.history.replaceState(null, "", address);
    try {
      expect(await introAtStart(person(), false)).toBe(false);
    } finally {
      window.history.replaceState(null, "", "/");
    }
  });

  it("no canvas: the questions, and the file is not loaded", async () => {
    file.canDraw = false;
    expect(await introAtStart(person(), false)).toBe(false);
    expect(file.asked).toBe(0);
  });

  it("the file does not load: the questions", async () => {
    file.load = () => Promise.reject(new Error("blocked"));
    expect(await introAtStart(person(), false)).toBe(false);
    expect(introSeen()).toBe(false);
  });

  it("the database fails: the questions", async () => {
    const services = person();
    services.languageProfile.mockRejectedValue(new Error("closed"));
    expect(await introAtStart(services, false)).toBe(false);
  });

  it.each(["the file", "the database"])("%s takes over 3 s: the questions", async (what) => {
    vi.useFakeTimers();
    const never = new Promise<never>(() => {});
    const services = person();
    if (what === "the file") file.load = () => never;
    else services.languageProfile.mockReturnValue(never);
    const answer = vi.fn();
    void introAtStart(services, false).then(answer);
    await vi.advanceTimersByTimeAsync(2999);
    expect(answer).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(answer).toHaveBeenCalledExactlyOnceWith(false);
  });

  it.each([
    ["a profile", person(PROFILE)],
    ["a pairing link", person(null, "https://vuurtoren.app/connect#code=A")],
  ])("%s sets the mark and loads no file", async (_, services) => {
    expect(await introAtStart(services, false)).toBe(false);
    expect(localStorage.getItem(INTRO_SEEN)).toBe("seen");
    expect(file.asked).toBe(0);
  });

  it.each([
    ["the mark", () => markIntroSeen(), false],
    ["a draft", () => localStorage.setItem(ONBOARDING_DRAFT, "{}"), false],
    ["the demo", () => {}, true],
  ])("with %s nothing is asked and nothing loaded", async (_, before, demo) => {
    before();
    const services = person();
    expect(await introAtStart(services, demo)).toBe(false);
    expect(services.languageProfile).not.toHaveBeenCalled();
    expect(services.pendingConnectLink).not.toHaveBeenCalled();
    expect(file.asked).toBe(0);
  });

  it("asked twice, one answer, also by the app's own wrapper of the services", async () => {
    const services = person();
    const first = introAtStart(services, false);
    const wrapped = { ...services };
    sameStart(services, wrapped);
    markIntroSeen();
    expect(await introAtStart(wrapped, false)).toBe(await first);
    expect(services.languageProfile).toHaveBeenCalledOnce();
  });
});

describe("the profile that the start read", () => {
  it("is there for the app, so the database is asked once", async () => {
    const services = person(PROFILE);
    expect(profileAtStart(services)).toEqual({});
    const answer = introAtStart(services, false);
    expect(await profileAtStart(services).pending).toBe(PROFILE);
    await answer;
    expect(profileAtStart(services)).toEqual({ data: PROFILE });
  });
});

describe("the mark", () => {
  it("lasts for this visit when the storage is blocked", async () => {
    vi.resetModules();
    const due = await import("./due.js");
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("blocked");
    });
    expect(due.introSeen()).toBe(false);
    due.markIntroSeen();
    expect(due.introSeen()).toBe(true);
  });
});
