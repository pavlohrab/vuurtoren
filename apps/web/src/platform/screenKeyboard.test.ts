import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { installScreenKeyboard, isTextField, screenKeyboard } from "./screenKeyboard.js";

const root = document.documentElement;
let win = { width: 360, height: 760 };
let stop = () => {};
const resize = (width: number, height: number) => {
  win = { width, height };
  window.dispatchEvent(new Event("resize"));
};
const add = (html: string): HTMLElement => {
  document.body.insertAdjacentHTML("beforeend", html);
  return document.body.lastElementChild as HTMLElement;
};
const marked = () => root.hasAttribute("data-screen-keyboard");

beforeEach(() => {
  vi.useFakeTimers();
  win = { width: 360, height: 760 };
  vi.spyOn(root, "clientWidth", "get").mockImplementation(() => win.width);
  vi.spyOn(root, "clientHeight", "get").mockImplementation(() => win.height);
  stop = installScreenKeyboard();
});
afterEach(() => {
  stop();
  document.body.innerHTML = "";
  vi.restoreAllMocks();
  vi.useRealTimers();
});

it("a shorter window with a field in use is the keyboard", () => {
  add("<textarea></textarea>").focus();
  expect(marked(), "a keyboard that is plugged in takes no room").toBe(false);
  resize(360, 420);
  expect(marked()).toBe(true);
  expect(screenKeyboard()).toMatchObject({
    full: { width: 360, height: 760 },
    height: 420,
    up: true,
  });
  // Closed with Back: the field keeps the focus.
  resize(360, 760);
  expect(marked()).toBe(false);
  expect(screenKeyboard()?.field).not.toBeNull();
});

it("a shorter window with no field in use, or a little shorter, is not", () => {
  resize(360, 420);
  expect(marked()).toBe(false);
  resize(360, 760);
  add("<input>").focus();
  resize(360, 704);
  expect(marked()).toBe(false);
});

it("from field to field the keyboard stays", () => {
  const a = add("<input>");
  const b = add("<input>");
  a.focus();
  resize(360, 420);
  b.focus();
  vi.advanceTimersByTime(2000);
  expect(screenKeyboard()).toMatchObject({ field: b, full: { height: 760 }, up: true });
});

it("a field left waits for its keyboard to go", () => {
  const a = add("<input>");
  a.focus();
  resize(360, 420);
  a.blur();
  expect(screenKeyboard()).toMatchObject({ field: a, up: true });
  resize(360, 760);
  expect(screenKeyboard()).toMatchObject({ field: null, up: false });
});

it("a window still short after that is short for good", () => {
  const a = add("<input>");
  a.focus();
  resize(360, 420);
  a.blur();
  vi.advanceTimersByTime(800);
  expect(screenKeyboard()).toMatchObject({ field: null, full: { height: 420 }, up: false });
});

it("a window of another width is a new full size, the keyboard still up", () => {
  const a = add("<input>");
  a.focus();
  resize(360, 420);
  resize(760, 170);
  expect(screenKeyboard()).toMatchObject({ full: { width: 760, height: 170 }, up: true });
  resize(760, 360);
  expect(screenKeyboard()).toMatchObject({ full: { width: 760, height: 360 }, up: false });
});

it("knows a text field from a button", () => {
  const is = (html: string) => isTextField(add(html));
  expect(["<textarea></textarea>", "<input>", '<input type="search">'].map(is)).toEqual([
    true,
    true,
    true,
  ]);
  expect(
    ["<button></button>", '<input type="range">', '<input type="checkbox">', "<p></p>"].map(is),
  ).toEqual([false, false, false, false]);
});
