import "@testing-library/jest-dom/vitest";
import { cleanup, configure, getConfig, prettyDOM } from "@testing-library/react";
import { afterEach } from "vitest";
import { clearLesson } from "./screens/practiceReturn.js";
import { forgetRetries } from "./screens/review/reviewRetries.js";
import { sortLine } from "./screens/words/sortAnswers.js";

// A lesson kept for coming back and the saves that wait are the app's memory: each test starts without one.
afterEach(() => {
  cleanup();
  clearLesson();
  forgetRetries();
  sortLine.forget();
  // What was typed on Add text is kept on the device too.
  if (typeof window !== "undefined")
    for (const store of [localStorage, sessionStorage]) store.removeItem("vuurtoren-add-text");
});

// The DOM shims apply to jsdom suites only (a few suites run in plain Node).
if (typeof window !== "undefined") {
  // jsdom lacks these browser APIs used by Radix and cmdk.
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
  // Chrome gives a promise back, so an effect that returns the call breaks when it is cleaned up.
  Element.prototype.scrollIntoView ??= () => Promise.resolve();
  Element.prototype.scrollBy ??= () => Promise.resolve();
  // jsdom has window.scrollTo but only logs "Not implemented" (route changes scroll to the top).
  window.scrollTo = (() => {}) as typeof window.scrollTo;
  // Saving a file clicks an <a download>; jsdom would try (and fail, noisily) to navigate.
  const anchorClick = HTMLAnchorElement.prototype.click;
  HTMLAnchorElement.prototype.click = function (this: HTMLAnchorElement) {
    if (!this.hasAttribute("download")) anchorClick.call(this);
  };
  window.matchMedia ??= ((query: string) => ({
    matches: false,
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
    addListener: () => {},
    removeListener: () => {},
    onchange: null,
    dispatchEvent: () => false,
  })) as typeof window.matchMedia;
  // jsdom cannot play media (it only logs "Not implemented"): the player falls back quietly.
  HTMLMediaElement.prototype.play = () => Promise.reject(new Error("No audio in tests."));
  HTMLMediaElement.prototype.pause = () => {};
  // Radix Select uses pointer capture, which jsdom lacks.
  Element.prototype.hasPointerCapture ??= () => false;
  Element.prototype.setPointerCapture ??= () => {};
  Element.prototype.releasePointerCapture ??= () => {};
  // NumberFlow (counts) asks its shadow root for running animations; jsdom runs none.
  ShadowRoot.prototype.getAnimations ??= () => [];
}

// Routes are code-split: the first findBy in a file also pays for a cold screen import, which
// can exceed the 1 s default when several suites run in parallel.
//
// A miss while findBy or waitFor waits is thrown away, and the wait tries again on every change
// to the page. Printed with the page each time, it cost more than drawing the page (1.3 s of
// 7 s CPU in Read's stories test), so a busy machine ran out of the 5 s. Only the miss that ends the
// wait is printed with the page (and now once, not twice).
configure({
  asyncUtilTimeout: 5000,
  getElementError(message, container) {
    const waiting = (getConfig() as { _disableExpensiveErrorDiagnostics?: boolean })
      ._disableExpensiveErrorDiagnostics;
    const page = waiting
      ? null
      : `Ignored nodes: comments, ${getConfig().defaultIgnore}\n${prettyDOM(container)}`;
    const error = new Error([message, page].filter(Boolean).join("\n\n"));
    error.name = "TestingLibraryElementError";
    return error;
  },
});
