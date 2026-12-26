/** Back from a text goes to where it was opened, by the link, a reload, and the system's Back. */
import { createMemoryHistory, type RouterHistory } from "@tanstack/react-router";
import { cleanup, renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { rememberReader } from "../screens/reader/readerReturn.js";
import { createAppRouter } from "../router.js";
import { levelUp, routerBackNav, systemBack } from "./backStack.js";
import { textOrigin, useFollowTextOrigin } from "./textOrigin.js";
import { followHistory } from "./viewTransition.js";

beforeEach(() => sessionStorage.clear());

function follow(history: RouterHistory) {
  renderHook(() => useFollowTextOrigin(history));
  return history;
}
const start = (...at: string[]) => follow(createMemoryHistory({ initialEntries: at }));

describe("where a text was opened from", () => {
  it.each([
    ["/", "/", "Today"],
    ["/library", "/library", "Library"],
    ["/words?word=huis", "/words", "Words"],
    ["/practice", "/practice", "Practice"],
    ["/progress", "/progress", "Progress"],
    ["/courses/c1/2", "/courses/c1/2", "Courses"],
    ["/courses/c1/2?tab=words", "/courses/c1/2?tab=words", "Courses"],
    ["/grammar/word-order", "/grammar/word-order", "Grammar"],
    // A lesson that is over is not opened again.
    ["/lesson", "/", "Today"],
    ["/practice?words=huis&from=library", "/library", "Library"],
    ["/review?from=today", "/", "Today"],
  ])("from %s", (from, to, name) => {
    const history = start(from);
    history.push("/read/a");
    expect(textOrigin("a")).toMatchObject({ to, name });
    expect(levelUp("/read/a")).toMatchObject({ to });
  });

  it("keeps the search of the page", () => {
    const history = start("/words?word=huis");
    history.push("/read/a");
    expect(levelUp("/read/a")).toEqual({
      to: "/words",
      search: { word: "huis" },
      href: "/words?word=huis",
    });
  });

  it("is not known for an address, a page that added it, or another text", () => {
    start("/read/a");
    expect(textOrigin("a")).toBeNull();
    const history = start("/import");
    history.push("/read/a");
    expect(textOrigin("a")).toBeNull();
    expect(textOrigin("b")).toBeNull();
    expect(levelUp("/read/a")).toBeNull();
  });

  it("the text's words, its topic and its lesson change nothing", () => {
    const history = start("/");
    history.push("/read/a");
    history.push("/read/a/words");
    history.replace("/read/a");
    expect(textOrigin("a")?.name).toBe("Today");
    rememberReader({ textId: "a", segment: 0, selected: null, focusTopic: null, topic: "er" });
    history.push("/grammar/er");
    history.replace("/read/a");
    expect(textOrigin("a")?.name).toBe("Today");
    history.push("/practice?words=huis&from=done:a");
    history.replace("/read/a?done=1");
    expect(textOrigin("a")?.name).toBe("Today");
  });

  it("the next text goes back to where the first one was opened", () => {
    const history = start("/");
    history.push("/read/a");
    history.push("/read/b");
    expect(textOrigin("b")?.name).toBe("Today");
  });

  it("the browser's Back to a text brings its own place again", () => {
    const history = start("/");
    history.push("/read/a");
    history.push("/words");
    history.push("/read/a");
    expect(textOrigin("a")?.name).toBe("Words");
    history.go(-2);
    expect(textOrigin("a")?.name).toBe("Today");
  });

  it("holds after a reload, and an address typed after it is a new visit", () => {
    const history = start("/words");
    history.push("/read/a");
    cleanup();
    // The entry as the browser keeps it, in a new page.
    follow({ ...history, subscribe: () => () => {} } as RouterHistory);
    expect(textOrigin("a")?.name).toBe("Words");
    cleanup();
    start("/read/a");
    expect(textOrigin("a")).toBeNull();
  });
});

describe("the system's Back from a text", () => {
  const back = (history: RouterHistory) => {
    const router = createAppRouter(history);
    const navigate = vi.spyOn(router, "navigate").mockResolvedValue(undefined);
    const { pathname } = history.location;
    return { did: systemBack({ pathname }, routerBackNav(router, vi.fn())), navigate };
  };

  it("goes history back when the page is the entry before", () => {
    const history = createMemoryHistory({ initialEntries: ["/"] });
    const stop = followHistory(history);
    follow(history);
    history.push("/read/a");
    const { did, navigate } = back(history);
    expect(did).toBe("up");
    expect(navigate).not.toHaveBeenCalled();
    expect(history.location.pathname).toBe("/");
    stop();
  });

  it("replaces the text when it is not, as after a reload", () => {
    const history = start("/words");
    history.push("/read/a");
    followHistory(history)();
    const { navigate } = back(history);
    expect(navigate).toHaveBeenCalledWith(expect.objectContaining({ to: "/words", replace: true }));
  });

  it("without a known place it goes to Library", () => {
    const { did, navigate } = back(start("/read/a"));
    expect(did).toBe("tab");
    expect(navigate).toHaveBeenCalledWith(expect.objectContaining({ to: "/library" }));
  });
});
