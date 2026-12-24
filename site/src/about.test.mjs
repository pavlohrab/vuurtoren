// The form of About, site/about.js, run against a page and a server that are both made up here.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const code = readFileSync(new URL("../about.js", import.meta.url), "utf8");
const ADDRESS = "https://issue.vuurtoren.app/v1/contact";
const SENT = "Sent. Thank you, I'll answer by email.";
const FILLED = { name: "Ann", email: "ann@example.nl", message: "Hallo", website: "" };

// Submits the form once. answer: what the server does.
async function submit(values, answer) {
  const sent = [];
  const notes = [];
  const state = { reset: false, focus: "" };
  const field = (name) => ({
    setAttribute() {},
    removeAttribute() {},
    focus: () => (state.focus = name),
  });
  const elements = { email: field("email"), message: field("message") };
  const button = { disabled: false };
  let listener;
  const form = {
    elements,
    querySelector: () => button,
    querySelectorAll: () => Object.values(elements),
    addEventListener: (_, f) => (listener = f),
    reset: () => (state.reset = true),
  };
  const note = {
    set textContent(text) {
      notes.push(text);
    },
    toggleAttribute: (_, on) => (state.bad = on),
  };
  const timers = [];
  vm.runInNewContext(code, {
    AbortController,
    // No test waits: a server that never answers gets its time limit at once.
    setTimeout: (f, ms) => timers.push([f, ms]),
    clearTimeout: (id) => delete timers[id - 1],
    document: { querySelector: () => form, querySelectorAll: () => [], getElementById: () => note },
    FormData: class {
      *[Symbol.iterator]() {
        yield* Object.entries(values);
      }
    },
    fetch: async (url, init) => {
      sent.push({ url, ...init, disabled: button.disabled });
      return answer(init.signal, timers);
    },
  });
  await listener({ preventDefault() {} });
  return { sent, notes, button, timers: timers.filter(Boolean), ...state };
}

const reply = (ok, body) => () => ({ ok, json: async () => body });

test("a filled in form is sent with its four fields, and then emptied", async () => {
  const got = await submit(FILLED, reply(true, {}));
  assert.equal(got.sent.length, 1);
  const [{ url, method, headers, body, disabled }] = got.sent;
  assert.equal(url, ADDRESS);
  assert.equal(method, "POST");
  assert.equal(headers["content-type"], "application/json");
  assert.deepEqual(JSON.parse(body), FILLED);
  assert.ok(disabled, "Send is off while it sends");
  assert.equal(got.button.disabled, false);
  assert.deepEqual(got.notes, ["Sending…", SENT]);
  assert.ok(got.reset);
});

test("nothing is sent without an address or a message", async () => {
  for (const [values, note, focus] of [
    [{ ...FILLED, email: "ann" }, "Write your email address, so I can answer.", "email"],
    [{ ...FILLED, message: " a " }, "Write a message first.", "message"],
  ]) {
    const got = await submit(values, reply(true, {}));
    assert.equal(got.sent.length, 0);
    assert.deepEqual(got.notes, [note]);
    assert.equal(got.focus, focus);
  }
});

test("when it fails, the reason shows and the words stay", async () => {
  const lost = () => {
    throw new Error("Failed to fetch");
  };
  // A server that never answers, until the page ends it.
  const slow = (signal, [[end, ms]]) => {
    assert.equal(ms, 20000);
    return new Promise((_, no) => {
      signal.addEventListener("abort", () => no(new Error("The user aborted a request.")));
      end();
    });
  };
  for (const [answer, note] of [
    [reply(false, { error: "Too many messages." }), "Too many messages. You can also email me."],
    [reply(false, {}), "It didn't go through. You can also email me."],
    [lost, "It didn't go through. You can also email me."],
    [slow, "It didn't go through. You can also email me."],
  ]) {
    const got = await submit(FILLED, answer);
    assert.equal(got.notes.at(-1), note);
    assert.equal(got.reset, false);
    assert.deepEqual(got.timers, []);
    assert.equal(got.button.disabled, false);
  }
});
