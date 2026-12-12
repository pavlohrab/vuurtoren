// The server's one page: sign in, connect a device (a pairing code as a QR code and a link), list
// the devices and remove one, start new sync, and put back or delete earlier sync data. It calls
// /api/auth/* and, for the sync actions, /api/sync/pair-code, /archived, /start-new and /put-back.
// No data of the app is here: the devices keep it.
"use strict";

const $ = (id) => document.getElementById(id);
const JSON_HEADERS = { "content-type": "application/json", "x-vuurtoren": "1" };

async function api(path, init = {}) {
  const res = await fetch(path, { credentials: "same-origin", cache: "no-store", ...init });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(
      body.error || `The server returned an error (${res.status}). Try again later.`,
    );
    err.status = res.status;
    throw err;
  }
  return body;
}

function show(which) {
  $("sign-in").hidden = which !== "sign-in";
  $("devices").hidden = which !== "devices";
  $("sign-out").hidden = which !== "devices";
}

function problem(el, text) {
  el.textContent = text || "";
  el.hidden = !text;
}

// The date and time of a moment (ms or an ISO string), or "" when it is unknown.
function when(at) {
  const d = new Date(at);
  return at && !Number.isNaN(d.getTime())
    ? d.toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })
    : "";
}

// A 401 on any action means the session ended: go back to sign-in. Other errors stay in `el`.
function fail(e, el = $("error")) {
  if (e.status === 401) {
    $("code").hidden = true;
    show("sign-in");
  } else problem(el, e.message);
}

async function loadDevices() {
  const { tokens } = await api("/api/auth/sync-tokens");
  const list = $("list");
  list.replaceChildren();
  for (const t of tokens) {
    const li = document.createElement("li");
    const text = document.createElement("div");
    const name = document.createElement("strong");
    name.textContent = t.label || "A device";
    const meta = document.createElement("span");
    meta.className = "hint";
    meta.textContent = t.lastUsedAt
      ? `Last synced ${when(t.lastUsedAt)}`
      : `Added ${when(t.createdAt)}, not synced yet`;
    text.append(name, meta);
    const remove = document.createElement("button");
    remove.type = "button";
    remove.textContent = "Remove";
    remove.addEventListener("click", async () => {
      const ok = await ask(
        "Remove this device?",
        "It will be logged out from the server, and it syncs again only after you connect it again.",
        "Remove",
      );
      if (!ok) return;
      problem($("error"), "");
      try {
        await api(`/api/auth/sync-tokens/${encodeURIComponent(t.id)}`, {
          method: "DELETE",
          headers: JSON_HEADERS,
        });
        await loadDevices();
      } catch (e) {
        fail(e);
      }
    });
    li.append(text, remove);
    list.append(li);
  }
  $("empty").hidden = tokens.length > 0;
}

const KB = 1024;
const MB = KB * 1024;
const GB = MB * 1024;

// KB while it rounds to under 1024 KB (at least 1 KB for anything above 0), then MB while it
// rounds to under 1024 MB, then GB. MB and GB have one decimal.
function size(bytes) {
  if (!(bytes > 0)) return "0 KB";
  const kb = Math.round(bytes / KB);
  if (kb < 1024) return `${Math.max(1, kb)} KB`;
  const mb = Math.round((bytes / MB) * 10) / 10;
  if (mb < 1024) return `${mb.toFixed(1)} MB`;
  return `${(bytes / GB).toFixed(1)} GB`;
}

// One dialog for the four confirmations (remove, start new sync, put back, delete); resolves true on the confirm button.
function ask(title, note, okText) {
  const dlg = $("confirm");
  $("confirm-title").textContent = title;
  $("confirm-note").textContent = note;
  $("confirm-ok").textContent = okText;
  return new Promise((resolve) => {
    dlg.addEventListener("close", () => resolve(dlg.returnValue === "ok"), { once: true });
    dlg.returnValue = "cancel";
    dlg.showModal();
  });
}

async function loadArchives() {
  const { archives } = await api("/api/sync/archived");
  const list = $("archives");
  list.replaceChildren();
  for (const c of archives) {
    const li = document.createElement("li");
    const text = document.createElement("div");
    const name = document.createElement("strong");
    name.textContent = when(c.at) || "Date unknown";
    const meta = document.createElement("span");
    meta.className = "hint";
    meta.textContent = size(c.bytes);
    text.append(name, meta);
    const actions = document.createElement("div");
    actions.className = "actions";
    const put = document.createElement("button");
    put.type = "button";
    put.textContent = "Put back";
    put.addEventListener("click", () => putBack(c));
    const del = document.createElement("button");
    del.type = "button";
    del.textContent = "Delete";
    del.addEventListener("click", () => deleteArchive(c));
    actions.append(put, del);
    li.append(text, actions);
    list.append(li);
  }
  $("no-archives").hidden = archives.length > 0;
}

function report({ moved, loggedOut }, back) {
  const parts = back
    ? ["The earlier sync data is back on the server."]
    : [moved ? "The sync data on the server was moved aside." : "There was no sync data to move."];
  if (back && moved) parts.push("The sync data that was there before was moved aside.");
  // With sign-in off the server logs nobody out, so it says nothing about it.
  if (loggedOut !== null) {
    parts.push(
      loggedOut === 0
        ? "No device was logged out."
        : loggedOut === 1
          ? "1 device was logged out."
          : `${loggedOut} devices were logged out.`,
    );
  }
  problem($("start-new-result"), parts.join(" "));
}

async function change(path, init, back = false) {
  problem($("error"), "");
  problem($("start-new-result"), "");
  try {
    const out = await api(path, { method: init.method, headers: JSON_HEADERS });
    if (out.moved !== undefined) {
      report(out, back);
      // Every pairing code was cleared: a code still on screen is dead.
      $("code").hidden = true;
      $("make-code").textContent = "Show the QR code";
    }
    await Promise.all([loadDevices(), loadArchives()]);
  } catch (e) {
    fail(e);
  }
}

async function startNew() {
  const ok = await ask(
    "Are you sure? All your devices will be logged out from the server, so you will need to reconnect them.",
    "Data will be backed up, you will need to delete it manually.",
    "Start new sync",
  );
  if (ok) await change("/api/sync/start-new", { method: "POST" });
}

async function putBack(c) {
  const ok = await ask(
    "Put this earlier sync data back? Your devices will be logged out from the server, so you will need to reconnect them.",
    "The current sync data will be moved aside first.",
    "Put back",
  );
  if (ok)
    await change(`/api/sync/put-back?name=${encodeURIComponent(c.name)}`, { method: "POST" }, true);
}

async function deleteArchive(c) {
  const ok = await ask(
    "Delete this earlier sync data for good?",
    "This can't be undone.",
    "Delete",
  );
  if (ok)
    await change(`/api/sync/archived?name=${encodeURIComponent(c.name)}`, { method: "DELETE" });
}

function drawQr(text) {
  const qr = window.qrcode(0, "M");
  qr.addData(text, "Byte");
  qr.make();
  const n = qr.getModuleCount();
  const m = 4;
  let d = "";
  for (let y = 0; y < n; y++)
    for (let x = 0; x < n; x++) if (qr.isDark(y, x)) d += `M${x} ${y}h1v1h-1z`;
  const box = n + m * 2;
  $("qr").innerHTML =
    `<svg viewBox="${-m} ${-m} ${box} ${box}" shape-rendering="crispEdges">` +
    `<rect x="${-m}" y="${-m}" width="${box}" height="${box}" fill="#fff"/>` +
    `<path d="${d}" fill="#000"/></svg>`;
}

async function makeCode() {
  problem($("error"), "");
  try {
    const { code, expiresAt } = await api("/api/sync/pair-code", {
      method: "POST",
      headers: JSON_HEADERS,
      body: "{}",
    });
    const server = location.origin;
    const link = `vuurtoren://connect?${new URLSearchParams({ server, code })}`;
    drawQr(link);
    $("code-text").textContent = code;
    $("code-valid").textContent =
      `Works once, until ${new Date(expiresAt).toLocaleTimeString(undefined, { timeStyle: "short" })}.`;
    $("code-link").value = link;
    $("code").hidden = false;
    $("make-code").textContent = "Show a new QR code";
  } catch (e) {
    fail(e);
  }
}

async function start() {
  try {
    await api("/api/auth/me");
    show("devices");
    await Promise.all([loadDevices(), loadArchives()]);
  } catch (e) {
    if (e.status === 401) show("sign-in");
    else problem($("error"), e.message);
  }
}

$("sign-in-form").addEventListener("submit", async (ev) => {
  ev.preventDefault();
  problem($("sign-in-error"), "");
  try {
    await api("/api/auth/login", {
      method: "POST",
      headers: JSON_HEADERS,
      body: JSON.stringify({ user: $("user").value, password: $("password").value }),
    });
    $("password").value = "";
    await start();
  } catch (e) {
    problem($("sign-in-error"), e.message);
  }
});
$("sign-out").addEventListener("click", async () => {
  await api("/api/auth/logout", { method: "POST", headers: JSON_HEADERS }).catch(() => {});
  $("code").hidden = true;
  show("sign-in");
});
$("make-code").addEventListener("click", makeCode);
$("start-new-button").addEventListener("click", startNew);
$("copy-link").addEventListener("click", () => {
  const input = $("code-link");
  input.select();
  navigator.clipboard?.writeText(input.value).catch(() => {});
});

start();
