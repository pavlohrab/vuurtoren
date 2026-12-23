/**
 * The feedback Worker at issue.vuurtoren.app. The app sends a report (text, a voice note, a
 * screenshot, device facts); it is stored (D1; the files in R2 when a bucket is bound) and sent to Pavlo's Telegram with two
 * buttons. "Make issue" shows him the exact GitHub issue, and only "Make it public" under it makes
 * that issue. "Done" closes the report. Pavlo's reply to the message goes back to the sender's app.
 *
 *   POST /v1/report            multipart: report (JSON), screenshot?, voice?   (x-vuurtoren-key)
 *   GET  /v1/replies?to=<id>   Pavlo's replies for this device, once each      (x-vuurtoren-key)
 *   POST /v1/contact           the website's contact form (vuurtoren.app only, no key)
 *   POST /tg/hook              Telegram's webhook (X-Telegram-Bot-Api-Secret-Token)
 *   cron                       what is older than 90 days is deleted here and in Telegram, a
 *                              half-made issue is freed, and unsent reports go out again
 *
 * "/delete" in Telegram deletes one sender. What is deleted and how is in sent.ts.
 */
import {
  CONTACT_ORIGINS,
  LIMITS,
  contactCaption,
  contactMessage,
  isEmail,
  readContact,
  addressHash,
  cut,
  hasContent,
  headline,
  issueBody,
  issueLabels,
  issuePreview,
  issueTitle,
  message,
  readReport,
  shortHash,
  topicTitle,
  type Report,
} from "./logic.js";
import {
  STANDS,
  cleanUp,
  confirmContacts,
  confirmSender,
  counted,
  deleteContact,
  deleteSender,
  room,
  send,
  takeOver,
  tg,
  topicGone,
  writeDown,
  type About,
  type Used,
} from "./sent.js";

// The few Cloudflare types used here (no @cloudflare/workers-types needed).
interface D1Result<T> {
  results: T[];
}
interface D1Statement {
  bind(...v: unknown[]): D1Statement;
  first<T>(): Promise<T | null>;
  all<T>(): Promise<D1Result<T>>;
  run(): Promise<unknown>;
}
interface D1Database {
  prepare(sql: string): D1Statement;
  batch<T>(statements: D1Statement[]): Promise<D1Result<T>[]>;
}
interface R2Object {
  arrayBuffer(): Promise<ArrayBuffer>;
}
interface R2Bucket {
  put(
    key: string,
    value: ArrayBuffer,
    opts?: { httpMetadata?: { contentType?: string } },
  ): Promise<unknown>;
  get(key: string): Promise<R2Object | null>;
  delete(keys: string | string[]): Promise<void>;
}
interface Ai {
  run(model: string, input: unknown): Promise<{ text?: string }>;
}

export interface Env {
  DB: D1Database;
  /** Optional: keeps the files too. Without it they live only in Pavlo's Telegram chat. */
  FILES?: R2Bucket;
  AI?: Ai;
  /** The key built into the app; change it if someone abuses the endpoint. */
  APP_KEY: string;
  TG_TOKEN: string;
  /** Pavlo's chat with the bot: only it is answered. */
  TG_CHAT_ID: string;
  /** The webhook's secret token (setWebhook secret_token). */
  TG_SECRET: string;
  /** A fine-grained token that can only make issues in the repo. */
  GITHUB_TOKEN: string;
  /** "pavlohrab/Vuurtoren" */
  GITHUB_REPO: string;
  /** For the hourly limit's address hash. */
  SALT: string;
  /** What this run has used of the free plan's limits, where that is counted. */
  used?: Used;
}

const CORS = {
  "access-control-allow-origin": "*",
  "access-control-allow-methods": "GET, POST, OPTIONS",
  "access-control-allow-headers": "content-type, x-vuurtoren-key",
  "access-control-max-age": "86400",
};

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", ...CORS },
  });

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    const url = new URL(req.url);
    if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });
    try {
      if (url.pathname === "/tg/hook" && req.method === "POST") return await telegram(req, env);
      if (url.pathname === "/v1/contact") return await contact(req, env);
      if (req.headers.get("x-vuurtoren-key") !== env.APP_KEY)
        return json(401, { error: "This version of Vuurtoren can't send feedback. Update it." });
      if (url.pathname === "/v1/report" && req.method === "POST") return await report(req, env);
      if (url.pathname === "/v1/replies" && req.method === "GET") return await replies(url, env);
      return json(404, { error: "Not here." });
    } catch (e) {
      console.error(e);
      return json(500, { error: "Something went wrong. Try again later." });
    }
  },

  /**
   * Hourly: what is old is deleted first. Then reports that are still "making" are freed, and
   * reports Telegram refused are sent again.
   */
  async scheduled(_event: unknown, plain: Env): Promise<void> {
    const env = counted(plain);
    await cleanUp(env);
    try {
      // A request that died while GitHub was asked: Pavlo can press Make it public again.
      await env.DB.prepare("UPDATE reports SET status = 'new' WHERE status = 'making'").run();
      await sendUnsent(env);
    } catch (e) {
      console.error(e);
    }
  },
};

/**
 * Reports that Telegram refused. One that fails again goes after the others next time. A report of
 * the last five minutes can be on its way to Telegram at this moment, so it waits.
 */
async function sendUnsent(env: Env): Promise<void> {
  const unsent = await env.DB.prepare(
    `SELECT id, body, transcript FROM reports LEFT JOIN state ON what = 'unsent:' || id
     WHERE status = 'unsent' AND reports.created < ? AND NOT EXISTS (SELECT 1 FROM deleting d WHERE d.who = 'device:' || reply_to AND reports.created <= d.created)
     ORDER BY tried, created LIMIT 20`,
  )
    .bind(Date.now() - 5 * 60_000)
    .all<{ id: string; body: string; transcript: string | null }>();
  for (const u of unsent.results) {
    const log = await env.FILES?.get(`${u.id}/log`)
      .then((file) => file?.arrayBuffer())
      .catch((e) => console.error(e));
    // The most that one report takes. A log takes more.
    if (!room(env, log ? 11 : 8, log ? 13 : 8)) return;
    let messageId: number | null = null;
    let report: Report | null = null;
    try {
      const shot = await env.FILES?.get(`${u.id}/screenshot`);
      const voice = await env.FILES?.get(`${u.id}/voice`);
      const body = JSON.parse(u.body) as Stored;
      report = body;
      messageId = await sendToPavlo(
        env,
        body,
        u.transcript,
        shot ? await shot.arrayBuffer() : null,
        "image/jpeg",
        voice ? await voice.arrayBuffer() : null,
        "audio/webm",
        {
          screenshot: !!shot,
          voice: !!voice,
          missing: !!body.picture && !shot,
          voiceMissing: !!body.voice && !voice,
        },
      );
    } catch (e) {
      console.error(e);
    }
    const now = Date.now();
    await env.DB.batch(
      messageId
        ? [
            env.DB.prepare("UPDATE reports SET tg_message = ?, status = 'new' WHERE id = ?").bind(
              messageId,
              u.id,
            ),
            env.DB.prepare("DELETE FROM state WHERE what = 'unsent:' || ?").bind(u.id),
          ]
        : [
            env.DB.prepare(
              `INSERT INTO state (what, since, tried) VALUES ('unsent:' || ?, ?, ?)
               ON CONFLICT (what) DO UPDATE SET tried = excluded.tried`,
            ).bind(u.id, now, now),
          ],
    );
    if (messageId && report && log)
      await sendLog(env, report, messageId, log, true).catch((e) => console.error(e));
  }
}

async function report(req: Request, env: Env): Promise<Response> {
  const form = await req.formData();
  const read = readReport(JSON.parse(String(form.get("report") ?? "null")));
  if ("error" in read) return json(400, { error: read.error });
  const r = read.report;
  const screenshot = form.get("screenshot");
  const voice = form.get("voice");
  const shot = screenshot instanceof File && screenshot.size > 0 ? screenshot : null;
  const audio = voice instanceof File && voice.size > 0 ? voice : null;
  // A computer's language-server log: too big is cut to its end, never refused.
  const logFile = form.get("log");
  const logBytes =
    logFile instanceof File && logFile.size > 0
      ? (await logFile.arrayBuffer()).slice(-LIMITS.logBytes)
      : null;
  if (shot && shot.size > LIMITS.screenshotBytes)
    return json(413, { error: "The picture is too big." });
  if (audio && audio.size > LIMITS.voiceBytes)
    return json(413, { error: "The voice note is too long." });
  if (!hasContent(r, { screenshot: !!shot, voice: !!audio }))
    return json(400, { error: "Say what went wrong first." });

  // Sent twice (offline, then online): stored once.
  if (await env.DB.prepare("SELECT id FROM reports WHERE id = ?").bind(r.id).first())
    return json(200, { ok: true, id: r.id });

  const ip = await addressHash(req.headers.get("cf-connecting-ip") ?? "", env.SALT);
  const recent = await env.DB.prepare(
    "SELECT COUNT(*) AS n FROM reports WHERE ip = ? AND created > ?",
  )
    .bind(ip, Date.now() - 3_600_000)
    .first<{ n: number }>();
  if ((recent?.n ?? 0) >= LIMITS.perHour)
    return json(429, { error: "That's a lot of feedback in one hour. Try again later." });

  const shotBytes = shot ? await shot.arrayBuffer() : null;
  const audioBytes = audio ? await audio.arrayBuffer() : null;
  // A full store takes no file. The report goes on: Telegram still gets the files from here.
  const keep = async (file: string, bytes: ArrayBuffer | null, contentType: string | undefined) => {
    if (!bytes || !env.FILES) return false;
    try {
      await env.FILES.put(`${r.id}/${file}`, bytes, {
        httpMetadata: { contentType: contentType! },
      });
      return true;
    } catch (e) {
      console.error(e);
      return false;
    }
  };
  const kept = {
    screenshot: await keep("screenshot", shotBytes, shot?.type),
    voice: await keep("voice", audioBytes, audio?.type),
    missing: false,
    voiceMissing: false,
  };
  const logKept = await keep("log", logBytes, "text/plain");
  const transcript = audioBytes ? await transcribe(env, audioBytes) : null;

  await env.DB.prepare(
    "INSERT INTO reports (id, created, ip, body, transcript, status, reply_to) VALUES (?, ?, ?, ?, ?, 'unsent', ?)",
  )
    .bind(
      r.id,
      Date.now(),
      ip,
      JSON.stringify({
        ...r,
        ...(shotBytes ? { picture: true } : {}),
        ...(audioBytes ? { voice: true } : {}),
      }),
      transcript,
      r.replyTo ?? null,
    )
    .run();

  await takeOver(env).catch((e) => console.error(e));
  const messageId = await sendToPavlo(
    env,
    r,
    transcript,
    shotBytes,
    shot?.type,
    audioBytes,
    audio?.type,
    kept,
  ).catch(() => null);
  // Telegram said no (an outage, a limit): the report stays "unsent" and the hourly job tries again.
  await env.DB.prepare("UPDATE reports SET tg_message = ?, status = ? WHERE id = ?")
    .bind(messageId, messageId ? "new" : "unsent", r.id)
    .run();
  if (messageId && logBytes) await sendLog(env, r, messageId, logBytes, logKept).catch(() => null);
  return json(200, { ok: true, id: r.id });
}

/**
 * The sender's own topic in Pavlo's Telegram group: made the first time a device writes, renamed
 * when the sender gives a name. In a chat without topics (Pavlo's private chat) there
 * is none, and everything goes there as before.
 */
async function topicFor(env: Env, r: Report): Promise<number | null> {
  if (!r.replyTo) return null;
  // Only a topic of this chat, and not one that is being deleted.
  const row = await env.DB.prepare(
    `SELECT t.name, p.topic FROM testers t
     LEFT JOIN topics p ON p.device = t.device AND p.chat = ? AND p.closing IS NULL WHERE t.device = ?`,
  )
    .bind(env.TG_CHAT_ID, r.replyTo)
    .first<{ name: string | null; topic: number | null }>();
  if (row?.topic) {
    if (r.name && r.name !== row.name) {
      await tg(env, "editForumTopic", {
        chat_id: env.TG_CHAT_ID,
        message_thread_id: row.topic,
        name: topicTitle(r),
      });
      await env.DB.prepare("UPDATE testers SET name = ? WHERE device = ?")
        .bind(r.name, r.replyTo)
        .run();
    }
    return row.topic;
  }
  const made = await tg(env, "createForumTopic", {
    chat_id: env.TG_CHAT_ID,
    name: topicTitle(r),
  });
  const topic = made.ok ? (made.result?.message_thread_id ?? null) : null;
  // The report can be deleted while Telegram makes the topic. Then the topic goes too.
  const there = `EXISTS (${STANDS})`;
  await env.DB.batch([
    env.DB.prepare(
      `INSERT INTO testers (device, name, topic, created) SELECT ?, ?, ?, ? WHERE ${there}
       ON CONFLICT (device) DO UPDATE SET name = excluded.name, topic = excluded.topic`,
    ).bind(r.replyTo, r.name ?? null, topic, Date.now(), r.id),
    env.DB.prepare(
      `INSERT OR IGNORE INTO topics (chat, topic, device, closing)
       SELECT ?, ?, ?, CASE WHEN ${there} THEN NULL ELSE 0 END WHERE ? IS NOT NULL`,
    ).bind(env.TG_CHAT_ID, topic, r.replyTo, r.id, topic),
  ]);
  return topic;
}

/** Workers AI Whisper; null when it isn't bound or fails (the audio still goes to Pavlo). */
async function transcribe(env: Env, audio: ArrayBuffer): Promise<string | null> {
  if (!env.AI) return null;
  try {
    const out = await env.AI.run("@cf/openai/whisper", { audio: [...new Uint8Array(audio)] });
    return out.text?.trim() || null;
  } catch {
    return null;
  }
}

const buttons = (id: string) => ({
  inline_keyboard: [
    [
      { text: "Make issue", callback_data: `issue:${id}` },
      { text: "Done", callback_data: `done:${id}` },
    ],
  ],
});

/** A report as it is in D1. `picture` and `voice` say that one came with it, stored or not. */
type Stored = Report & { picture?: boolean; voice?: boolean };

/** Which files are in the store, and whether one is gone before it is sent. */
interface Kept {
  screenshot: boolean;
  voice: boolean;
  missing: boolean;
  voiceMissing: boolean;
}

/** The message with the picture (or without), then the voice note under it. */
async function sendToPavlo(
  env: Env,
  r: Report,
  transcript: string | null,
  shot: ArrayBuffer | null,
  shotType: string | undefined,
  audio: ArrayBuffer | null,
  audioType: string | undefined,
  kept: Kept,
): Promise<number | null> {
  const text = message(r, transcript);
  const about: About = { device: r.replyTo, report: r.id };
  const topic = await topicFor(env, r).catch(() => null);
  const where = topic ? { message_thread_id: topic } : {};
  const keptAs = (file: "screenshot" | "voice") =>
    kept[file] ? ` It is at Cloudflare, in the R2 bucket, as ${r.id}/${file}.` : "";
  const again = !kept.screenshot && r.replyTo ? " Ask the sender to send it again." : "";
  const note = `We could not send the picture to Telegram.${keptAs("screenshot")}${again}`;
  /** The report had a picture that Pavlo does not see. `noted`: he reads so already. */
  let lost = kept.missing;
  let noted = false;
  const photo = async (image: ArrayBuffer, caption: string, replyTo?: number) => {
    const f = new FormData();
    f.set("chat_id", env.TG_CHAT_ID);
    if (topic) f.set("message_thread_id", String(topic));
    if (replyTo) f.set("reply_to_message_id", String(replyTo));
    f.set("caption", caption);
    if (!replyTo) f.set("reply_markup", JSON.stringify(buttons(r.id)));
    f.set("photo", new Blob([image], { type: shotType ?? "image/png" }), "screen.png");
    return send(env, "sendPhoto", f, about);
  };
  let sent;
  if (text.length > 4096) {
    const opening = (r.text || transcript || "").split(/\r?\n\s*\r?\n/, 1)[0]?.trim() ?? "";
    const start = cut(opening, 300);
    const preview = start === opening ? opening : `${start.trimEnd()}…`;
    const f = new FormData();
    f.set("chat_id", env.TG_CHAT_ID);
    if (topic) f.set("message_thread_id", String(topic));
    f.set(
      "caption",
      [headline(r), preview, "The full report is in the file."].filter(Boolean).join("\n\n"),
    );
    f.set("reply_markup", JSON.stringify(buttons(r.id)));
    f.set("document", new Blob([text], { type: "text/plain" }), `${r.id}-feedback.txt`);
    sent = await send(env, "sendDocument", f, about);
  } else if (shot && text.length <= 1024) {
    sent = await photo(shot, text).catch(() => null);
    lost = !sent?.ok;
  }
  if (!sent?.ok && text.length <= 4096) {
    const both = `${text}\n\n${note}`;
    noted = lost && both.length <= 4096;
    sent = await send(
      env,
      "sendMessage",
      { chat_id: env.TG_CHAT_ID, ...where, text: noted ? both : text, reply_markup: buttons(r.id) },
      about,
    );
  }
  // Pavlo deleted the topic himself: the next hour makes a new one.
  if (topic && sent && topicGone(sent))
    await env.DB.prepare("DELETE FROM topics WHERE chat = ? AND topic = ?")
      .bind(env.TG_CHAT_ID, topic)
      .run();
  const id = sent?.ok ? (sent.result?.message_id ?? null) : null;
  if (id && shot && text.length > 1024)
    lost = !(await photo(shot, "Screenshot", id).catch(() => null))?.ok;
  if (id && lost && !noted)
    await send(
      env,
      "sendMessage",
      { chat_id: env.TG_CHAT_ID, ...where, reply_to_message_id: id, text: note },
      about,
    ).catch(() => null);
  if (id && kept.voiceMissing)
    await send(
      env,
      "sendMessage",
      {
        chat_id: env.TG_CHAT_ID,
        ...where,
        reply_to_message_id: id,
        text: `We could not send the voice note to Telegram.${r.replyTo ? " Ask the sender to send it again." : ""}`,
      },
      about,
    ).catch(() => null);
  if (id && audio) {
    // Telegram plays OGG/Opus as a voice message and M4A/MP3 as audio; anything else (WebM)
    // only as a file. The recording is in R2 either way.
    const type = (audioType ?? "audio/webm").split(";")[0]!.trim();
    const [method, field, name] =
      type === "audio/ogg"
        ? (["sendVoice", "voice", "voice.ogg"] as const)
        : type === "audio/mp4" || type === "audio/x-m4a" || type === "audio/mpeg"
          ? (["sendAudio", "audio", type === "audio/mpeg" ? "voice.mp3" : "voice.m4a"] as const)
          : (["sendDocument", "document", "voice.webm"] as const);
    const f = new FormData();
    f.set("chat_id", env.TG_CHAT_ID);
    if (topic) f.set("message_thread_id", String(topic));
    if (id) f.set("reply_to_message_id", String(id));
    f.set(field, new Blob([audio], { type }), name);
    const voiceSent = await send(env, method, f, about).catch(() => ({ ok: false }));
    // Refused: say so, instead of a report that looks like it had no voice note.
    if (!voiceSent.ok)
      await send(
        env,
        "sendMessage",
        {
          chat_id: env.TG_CHAT_ID,
          ...where,
          ...(id ? { reply_to_message_id: id } : {}),
          text: `We could not send the voice note to Telegram (${(voiceSent as { description?: string }).description ?? "Telegram gave no reason"}).${keptAs("voice")}`,
        },
        about,
      ).catch(() => null);
  }
  return id;
}

/** The log as a file under the report's message. If it does not arrive, Pavlo reads where it is. */
async function sendLog(
  env: Env,
  r: Report,
  messageId: number,
  log: ArrayBuffer,
  kept: boolean,
): Promise<void> {
  const topic = await topicFor(env, r).catch(() => null);
  const f = new FormData();
  f.set("chat_id", env.TG_CHAT_ID);
  if (topic) f.set("message_thread_id", String(topic));
  f.set("reply_to_message_id", String(messageId));
  f.set("document", new Blob([log], { type: "text/plain" }), `${r.id}-log.txt`);
  const about = { device: r.replyTo, report: r.id };
  const sent = await send(env, "sendDocument", f, about).catch(() => null);
  if (sent?.ok) return;
  const place = kept ? ` It is at Cloudflare, in the R2 bucket, as ${r.id}/log.` : "";
  await send(
    env,
    "sendMessage",
    {
      chat_id: env.TG_CHAT_ID,
      ...(topic ? { message_thread_id: topic } : {}),
      reply_to_message_id: messageId,
      text: `We could not send the log to Telegram.${place}`,
    },
    about,
  );
}

interface TgMessage {
  message_id: number;
  chat: { id: number };
  message_thread_id?: number;
  is_topic_message?: boolean;
}

/**
 * What a person can send in Telegram that is no text. None of it reaches the app. Telegram's own
 * messages (a new topic name, a pinned message) are not in the list.
 */
const NOT_TEXT = [
  "photo",
  "live_photo",
  "document",
  "video",
  "animation",
  "audio",
  "voice",
  "video_note",
  "sticker",
  "location",
  "venue",
  "contact",
  "poll",
  "checklist",
  "dice",
  "game",
  "story",
  "paid_media",
] as const;

interface TgUpdate {
  callback_query?: {
    id: string;
    data?: string;
    message?: TgMessage;
  };
  message?: TgMessage &
    Partial<Record<(typeof NOT_TEXT)[number], unknown>> & {
      text?: string;
      reply_to_message?: { message_id: number };
    };
}

async function telegram(req: Request, plain: Env): Promise<Response> {
  if (req.headers.get("x-telegram-bot-api-secret-token") !== plain.TG_SECRET)
    return new Response("no", { status: 401 });
  const env = counted(plain);
  const u = (await req.json()) as TgUpdate;
  const ok = new Response("ok");
  await takeOver(env).catch((e) => console.error(e));

  const cb = u.callback_query;
  if (cb?.data && String(cb.message?.chat.id) === env.TG_CHAT_ID) {
    if (cb.data.startsWith("delete:")) await pressedDelete(env, cb.id, cb.data, cb.message!);
    else await pressed(env, cb.id, cb.data, cb.message!);
    return ok;
  }

  // Pavlo writes to a sender: in their topic, or as a reply to a message of a report. It goes to
  // the sender's app, but a /delete never does.
  const m = u.message;
  if (m && String(m.chat.id) === env.TG_CHAT_ID) {
    const about = await aboutOf(env, m);
    const text = m.text;
    if (text && /^\s*\/delete/i.test(text)) {
      await askDelete(env, m, text, about);
      return ok;
    }
    // What is no text too: it does not go to the app, but it has to be deleted one day.
    // Telegram can bring the same message again. The row in `sent` says that it was here already.
    if (text && about.device)
      await env.DB.prepare(
        `INSERT INTO replies (report_id, reply_to, text, created) SELECT ?, ?, ?, ?
         WHERE NOT EXISTS (SELECT 1 FROM sent WHERE chat = ? AND message = ?)`,
      )
        .bind(about.report ?? "", about.device, text, Date.now(), env.TG_CHAT_ID, m.message_id)
        .run();
    if ((about.device || about.contact) && m.message_id)
      await writeDown(env, m.message_id, about, true);
    // A confirmation that breaks must not make Telegram bring the message again.
    if (text && about.device) {
      await send(
        env,
        "sendMessage",
        { ...under(env, m), text: "✓ The sender gets this answer in the app, under Feedback." },
        about,
      ).catch((e) => console.error(e));
    } else if (about.device && NOT_TEXT.some((kind) => m[kind])) {
      await send(
        env,
        "sendMessage",
        { ...under(env, m), text: "The sender gets only text. Write your answer as text." },
        about,
      ).catch((e) => console.error(e));
    }
  }
  return ok;
}

/** An answer under a message, in its topic. The General topic has no number here. */
const under = (env: Env, m: TgMessage) => ({
  chat_id: env.TG_CHAT_ID,
  ...(m.is_topic_message && m.message_thread_id ? { message_thread_id: m.message_thread_id } : {}),
  reply_to_message_id: m.message_id,
});

/** Whose message this is: of the sender of the topic, or of the message that is answered. */
async function aboutOf(env: Env, m: NonNullable<TgUpdate["message"]>): Promise<About> {
  if (m.is_topic_message && m.message_thread_id) {
    const row = await env.DB.prepare(
      `SELECT device, (SELECT id FROM reports WHERE reply_to = device ORDER BY created DESC LIMIT 1) AS report
       FROM topics WHERE chat = ? AND topic = ? AND device IS NOT NULL`,
    )
      .bind(env.TG_CHAT_ID, m.message_thread_id)
      .first<{ device: string; report: string | null }>();
    if (row) return row;
  }
  return (m.reply_to_message && (await aboutMessage(env, m.reply_to_message.message_id))) || {};
}

/** What the bot wrote down about a message, and whether Pavlo has confirmed that it goes. */
function aboutMessage(env: Env, message: number): Promise<(About & { confirmed: number }) | null> {
  return env.DB.prepare(
    `SELECT s.device, r.id AS report, s.contact, s.created = 0 AS confirmed FROM sent s LEFT JOIN reports r ON r.id = s.report_id
     WHERE s.chat = ? AND s.message = ?`,
  )
    .bind(env.TG_CHAT_ID, message)
    .first<About & { confirmed: number }>();
}

const DELETE_USAGE =
  "Write /delete in the topic of a sender, or as a reply to a report. For the form on the site, write /delete name@example.org.";
const DELETE_ISSUE = "You have to delete this public issue on GitHub yourself:";
const DELETE_ISSUES = "You have to delete these public issues on GitHub yourself:";
const DELETED = "Everything is deleted.";
const DELETED_KNOWN = "Everything that we know about is deleted.";
const DELETE_GOES_ON = "Not everything is deleted yet. We try again every hour.";
const NOTHING_LEFT = "This button no longer works. If something is left, write /delete again.";

/** What a /delete is about, as Pavlo reads it before he confirms. */
interface Question {
  about: About;
  /** The newest message that goes: its time, or its row in contacts. An old button takes no more. */
  newest: number;
  text: string;
  /** What Pavlo has to do himself. */
  notes: string[];
  /** The rows in contacts. */
  contacts: number[];
}

const allOf = (n: number, one: string) =>
  n === 1 ? `the 1 ${one}` : `all ${new Intl.NumberFormat("en").format(n)} ${one}s`;

/** The messages from before the first run with `sent` are not all known. */
async function unknown(env: Env, any: boolean): Promise<string[]> {
  if (!any) return [];
  const when = new Date(await takeOver(env)).toLocaleString("en-GB", {
    dateStyle: "long",
    timeStyle: "short",
    timeZone: "Europe/Amsterdam",
  });
  const day = when.replace(" at ", ", ");
  return [
    `We don't know all messages in Telegram from before ${day}. Look for the ones that are left and delete them yourself.`,
  ];
}

async function questionFor(env: Env, device: string): Promise<Question> {
  const since = await takeOver(env);
  const [facts, last, issues] = await env.DB.batch<Record<string, unknown>>([
    env.DB.prepare(
      `SELECT COUNT(*) AS n, MAX(created) AS newest,
       SUM(created < ?1 AND (NOT EXISTS (SELECT 1 FROM topics WHERE chat = ?2 AND device = ?3)
         OR NOT EXISTS (SELECT 1 FROM sent WHERE report_id = reports.id))) AS unknown
       FROM reports WHERE reply_to = ?3`,
    ).bind(since, env.TG_CHAT_ID, device),
    // Not one that goes already: the question would count as confirmed before Pavlo pressed.
    env.DB.prepare(
      `SELECT id FROM reports WHERE reply_to = ? AND NOT EXISTS
       (SELECT 1 FROM deleting d WHERE d.who = 'device:' || reply_to AND reports.created <= d.created)
       ORDER BY created DESC LIMIT 1`,
    ).bind(device),
    env.DB.prepare(
      "SELECT issue FROM reports WHERE reply_to = ? AND issue IS NOT NULL ORDER BY created",
    ).bind(device),
  ]);
  const {
    n,
    newest,
    unknown: old,
  } = facts!.results[0] as { n: number; newest: number | null; unknown: number | null };
  const links = issues!.results.map((r) => String(r.issue));
  const text = n
    ? `This deletes ${allOf(n, "report")} from this sender in Telegram and at Cloudflare, with the pictures, voice notes and logs. It also deletes your answers and the sender's name. You can't undo it.`
    : "This deletes your answers to this sender and the sender's name, in Telegram and at Cloudflare. You can't undo it.";
  return {
    about: { device, report: (last!.results[0]?.id as string | undefined) ?? null },
    newest: newest ?? 0,
    text,
    notes: [
      ...(await unknown(env, !!old)),
      // Telegram takes 4096 characters.
      ...(links.length
        ? [
            [
              links.length === 1 ? DELETE_ISSUE : DELETE_ISSUES,
              ...links.slice(0, 40),
              ...(links.length > 40 ? [`and ${links.length - 40} more`] : []),
            ].join("\n"),
          ]
        : []),
    ],
    contacts: [],
  };
}

/** The same for an address of the form on the site. Compared here: SQLite knows only a to z. */
async function questionForAddress(env: Env, address: string): Promise<Question | null> {
  const since = await takeOver(env);
  const same = (email: string) => email.normalize().toLowerCase();
  const rows = await env.DB.prepare("SELECT id, email, created FROM contacts ORDER BY id").all<{
    id: number;
    email: string;
    created: number;
  }>();
  const mine = rows.results.filter((c) => same(c.email) === same(address));
  const last = mine.at(-1);
  if (!last) return null;
  return {
    about: { contact: last.id },
    newest: last.id,
    text: `This deletes ${allOf(mine.length, "message")} from ${address}, in Telegram and at Cloudflare. You can't undo it.`,
    notes: await unknown(
      env,
      mine.some((c) => c.created < since),
    ),
    contacts: mine.map((c) => c.id),
  };
}

/** The question with its buttons. Deletes nothing. */
async function askQuestion(env: Env, at: TgMessage, q: Question): Promise<boolean> {
  // A button holds 64 bytes. An address can be longer, and so can a device: the bot finds the
  // device by the message under which the button is.
  const data = `delete:${q.about.contact ? "contact" : "device"}:${q.newest}`;
  const sent = await send(
    env,
    "sendMessage",
    {
      ...under(env, at),
      text: [q.text, ...q.notes].join("\n\n"),
      link_preview_options: { is_disabled: true },
      reply_markup: {
        inline_keyboard: [
          [
            { text: "Delete everything", callback_data: data },
            { text: "Cancel", callback_data: "delete:cancel" },
          ],
        ],
      },
    },
    q.about,
  );
  if (!sent.ok) console.error(`Telegram did not show the question: ${sent.description}`);
  return sent.ok === true;
}

/** Pavlo writes /delete: in a topic, as an answer, or with an address. */
async function askDelete(env: Env, m: TgMessage, text: string, about: About): Promise<void> {
  const [, address = null] = /^\s*\/delete(?:@\w+)?(?:\s+(\S+))?\s*$/i.exec(text) ?? [null, ""];
  let q: Question | null = null;
  let answer = DELETE_USAGE;
  if (address !== null) {
    if (isEmail(address)) {
      q = await questionForAddress(env, address);
      answer = `We have no messages from ${address}.`;
    }
  } else if (about.device) q = await questionFor(env, about.device);
  else if (about.contact) {
    const row = await env.DB.prepare("SELECT email FROM contacts WHERE id = ?")
      .bind(about.contact)
      .first<{ email: string }>();
    if (row) q = await questionForAddress(env, row.email);
  }
  // Both hold a name or an address, so both are deleted too.
  if (m.message_id) await writeDown(env, m.message_id, q?.about ?? {}, !q);
  if (q) await askQuestion(env, m, q);
  else await send(env, "sendMessage", { ...under(env, m), text: answer }, {});
}

/** Delete everything, or Cancel. */
async function pressedDelete(
  env: Env,
  callback: string,
  data: string,
  at: TgMessage,
): Promise<void> {
  // The press must not come again because an answer failed: it can be on its way already.
  const answer = (text?: string, more: { show_alert?: boolean } = {}) =>
    tg(env, "answerCallbackQuery", {
      callback_query_id: callback,
      ...(text ? { text } : {}),
      ...more,
    }).catch(() => null);
  const noButtons = () =>
    tg(env, "editMessageReplyMarkup", {
      chat_id: env.TG_CHAT_ID,
      message_id: at.message_id,
      reply_markup: { inline_keyboard: [] },
    }).catch(() => null);
  const [, what, last] = data.split(":");
  if (what === "cancel") {
    await noButtons();
    await answer();
    return;
  }

  const newest = Number(last);
  let q: Question | null = null;
  let who = `contact:${newest}`;
  let confirmed = false;
  if (what === "device") {
    const asked = await aboutMessage(env, at.message_id);
    const device = asked?.device;
    confirmed = asked?.confirmed === 1;
    if (device) q = await questionFor(env, device);
    who = `device:${device}`;
  } else {
    const row = await env.DB.prepare("SELECT email FROM contacts WHERE id = ?")
      .bind(newest)
      .first<{ email: string }>();
    if (row) q = await questionForAddress(env, row.email);
  }
  const running = await env.DB.prepare("SELECT created FROM deleting WHERE who = ?")
    .bind(who)
    .first();
  if (q && q.newest > newest) {
    const asked = await askQuestion(env, at, q);
    if (asked) await noButtons();
    await answer(
      asked
        ? "The sender wrote again. Read the new question."
        : "The sender wrote again, but Telegram did not show the new question. Press Delete everything again.",
    );
    return;
  }
  // A confirmed question deletes nothing more. A newer one does: Pavlo's newer answers go too.
  if (!q || confirmed) {
    await noButtons();
    await answer(running ? DELETE_GOES_ON : NOTHING_LEFT);
    return;
  }

  // Written down first, so that the next hour finishes what is cut short here.
  if (q.about.device) await confirmSender(env, q.about.device, newest);
  else await confirmContacts(env, newest, q.contacts);
  // The question is deleted with the rest, so what Pavlo has to do himself comes again.
  if (q.notes.length)
    await send(
      env,
      "sendMessage",
      {
        chat_id: env.TG_CHAT_ID,
        text: q.notes.join("\n\n"),
        link_preview_options: { is_disabled: true },
      },
      {},
    ).catch((e) => console.error(e));
  if (env.used) env.used.end = 34;
  const { left } = q.about.device
    ? await deleteSender(env, q.about.device)
    : await deleteContact(env, newest);
  const known = q.notes.some((n) => !n.startsWith(DELETE_ISSUE) && !n.startsWith(DELETE_ISSUES));
  await answer(
    left ? DELETE_GOES_ON : known ? DELETED_KNOWN : DELETED,
    left ? { show_alert: true } : {},
  );
}

interface ReportRow {
  body: string;
  transcript: string | null;
  issue: string | null;
  tg_message: number | null;
  reply_to: string | null;
}

const WARNING =
  "If you press Make it public, everyone can read this issue. Check first that nothing in it is personal.";
const NOT_SHOWN = "Telegram did not show the issue. Try again.";
const UNKNOWN = "We don't know if GitHub made the issue. Look on GitHub before you press again.";
const UNFINISHED =
  "We already asked GitHub to make this issue. If it is not on GitHub, try again in an hour.";

/** A button under one of Pavlo's messages. Only "public" reaches GitHub. */
async function pressed(env: Env, callback: string, data: string, at: TgMessage): Promise<void> {
  const [what, id = "", read] = data.split(":");
  const answer = (text?: string, more: { show_alert?: boolean } = {}) =>
    tg(env, "answerCallbackQuery", {
      callback_query_id: callback,
      ...(text ? { text } : {}),
      ...more,
    });
  const setButtons = (messageId: number, rows: object[][]) =>
    tg(env, "editMessageReplyMarkup", {
      chat_id: env.TG_CHAT_ID,
      message_id: messageId,
      reply_markup: { inline_keyboard: rows },
    });
  const row = await env.DB.prepare(
    "SELECT body, transcript, issue, tg_message, reply_to FROM reports WHERE id = ?",
  )
    .bind(id)
    .first<ReportRow>();
  if (!row) {
    await answer("This report is already deleted.");
    return;
  }
  const issueButton = (url: string) => ({ text: `Issue ${url.split("/").pop()}`, url });

  if (what === "done") {
    // "making" stays: it is what keeps a second press from making a second issue.
    await env.DB.prepare("UPDATE reports SET status = 'done' WHERE id = ? AND status != 'making'")
      .bind(id)
      .run();
    await setButtons(at.message_id, row.issue ? [[issueButton(row.issue)]] : []);
    await answer("This report is done.");
  } else if (what === "cancel") {
    await setButtons(at.message_id, []);
    await answer();
  } else if (what === "issue" || what === "public") {
    const made = (url: string) => [
      [issueButton(url), { text: "Done", callback_data: `done:${id}` }],
    ];
    if (row.issue) {
      await setButtons(at.message_id, made(row.issue));
      await answer("The issue is on GitHub.");
      return;
    }
    const r = JSON.parse(row.body) as Report;
    const preview = issuePreview(r, row.transcript);
    const hash = (await shortHash(preview)).slice(0, 12);
    // Nothing is public that was not read: an old button, or a changed text, shows it again.
    if (what === "issue" || read !== hash) {
      const shown = await showIssue(env, { device: row.reply_to, report: id }, preview, hash, at);
      if (!shown.ok) {
        console.error(`Telegram did not show the issue of ${id}: ${shown.description}`);
        await answer(NOT_SHOWN);
        return;
      }
      // Only now: until the new preview is there, the old buttons are all Pavlo has.
      if (what === "public") await setButtons(at.message_id, []);
      await answer();
      return;
    }
    // Two presses can arrive together. Only the one that gets the row asks GitHub.
    const mine = await env.DB.prepare(
      "UPDATE reports SET status = 'making' WHERE id = ? AND issue IS NULL AND status != 'making' RETURNING id",
    )
      .bind(id)
      .first<{ id: string }>();
    if (!mine) {
      await answer(UNFINISHED);
      return;
    }
    let url: string | null = null;
    try {
      url = await makeIssue(env, r, row.transcript);
      if (url)
        await env.DB.prepare("UPDATE reports SET issue = ?, status = 'issue' WHERE id = ?")
          .bind(url, id)
          .run();
      else await env.DB.prepare("UPDATE reports SET status = 'new' WHERE id = ?").bind(id).run();
    } catch (e) {
      // The issue may be there: "making" stays, so that another press can't make a second one.
      console.error(url, e);
      // An error here would make Telegram send the press again.
      await answer(UNKNOWN, { show_alert: true }).catch(() => null);
      return;
    }
    if (!url) {
      await answer(
        "GitHub refused the issue. Check if the GitHub token is still valid, and then press Make it public again.",
      );
      return;
    }
    await setButtons(at.message_id, made(url));
    if (row.tg_message && row.tg_message !== at.message_id)
      await setButtons(row.tg_message, made(url));
    await answer("The issue is on GitHub.");
  }
}

/** The exact issue, under the report, with the button that makes it public. */
async function showIssue(env: Env, about: About, preview: string, hash: string, at: TgMessage) {
  const id = about.report;
  const thread = at.is_topic_message ? at.message_thread_id : undefined;
  const markup = {
    inline_keyboard: [
      [{ text: "Make it public", callback_data: `public:${id}:${hash}` }],
      [{ text: "Write it myself", url: `https://github.com/${env.GITHUB_REPO}/issues/new` }],
      [{ text: "Cancel", callback_data: `cancel:${id}` }],
    ],
  };
  const text = `${preview}\n\n${WARNING}`;
  // No parse_mode: Telegram shows Markdown and HTML as they are written.
  if (text.length <= 4096)
    return send(env, "sendMessage", { ...under(env, at), text, reply_markup: markup }, about);
  const f = new FormData();
  f.set("chat_id", env.TG_CHAT_ID);
  if (thread) f.set("message_thread_id", String(thread));
  f.set("reply_to_message_id", String(at.message_id));
  f.set("caption", WARNING);
  f.set("reply_markup", JSON.stringify(markup));
  f.set("document", new Blob([preview], { type: "text/plain" }), `${id}-issue.txt`);
  return send(env, "sendDocument", f, about);
}

/** The new issue's address, or null when GitHub refused it (4xx). Throws when nobody can tell. */
async function makeIssue(env: Env, r: Report, transcript: string | null): Promise<string | null> {
  const res = await fetch(`https://api.github.com/repos/${env.GITHUB_REPO}/issues`, {
    method: "POST",
    headers: {
      authorization: `Bearer ${env.GITHUB_TOKEN}`,
      accept: "application/vnd.github+json",
      "user-agent": "vuurtoren-feedback",
      "content-type": "application/json",
    },
    body: JSON.stringify({
      title: issueTitle(r, transcript),
      body: issueBody(r, transcript),
      labels: issueLabels(r),
    }),
    signal: AbortSignal.timeout(10_000),
  });
  if (res.status >= 400 && res.status < 500) {
    console.error(`GitHub refused the issue: ${res.status}`);
    return null;
  }
  const out = res.ok ? ((await res.json()) as { html_url?: string }) : {};
  if (!out.html_url) throw new Error(`GitHub answered ${res.status} without an issue's address`);
  return out.html_url;
}

async function replies(url: URL, env: Env): Promise<Response> {
  const to = url.searchParams.get("to") ?? "";
  if (!/^[a-z0-9-]{8,64}$/i.test(to)) return json(400, { error: "No device." });
  const rows = await env.DB.prepare(
    "SELECT id, report_id, text, created FROM replies WHERE reply_to = ? AND delivered IS NULL ORDER BY created",
  )
    .bind(to)
    .all<{ id: number; report_id: string; text: string; created: number }>();
  // Only the replies read here: one that came in meanwhile waits for the next ask.
  const ids = rows.results.map((r) => r.id);
  if (ids.length)
    await env.DB.prepare(
      `UPDATE replies SET delivered = ? WHERE id IN (${ids.map(() => "?").join(",")})`,
    )
      .bind(Date.now(), ...ids)
      .run();
  return json(200, {
    replies: rows.results.map((r) => ({ report: r.report_id, text: r.text, at: r.created })),
  });
}

/** The website's contact form: to Pavlo's Telegram, kept in D1; 5 an hour per address. */
async function contact(req: Request, env: Env): Promise<Response> {
  const origin = req.headers.get("origin") ?? "";
  const allowed = CONTACT_ORIGINS.includes(origin);
  const cors = {
    "access-control-allow-origin": allowed ? origin : CONTACT_ORIGINS[0]!,
    "access-control-allow-methods": "POST, OPTIONS",
    "access-control-allow-headers": "content-type",
    vary: "origin",
  };
  const answer = (status: number, body: unknown) =>
    new Response(JSON.stringify(body), {
      status,
      headers: { "content-type": "application/json", ...cors },
    });
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
  if (req.method !== "POST") return answer(405, { error: "Not here." });
  if (!allowed) return answer(403, { error: "Send it from vuurtoren.app." });
  const read = readContact(await req.json().catch(() => null));
  if ("bot" in read) return answer(200, { ok: true });
  if ("error" in read) return answer(400, { error: read.error });
  const ip = await addressHash(req.headers.get("cf-connecting-ip") ?? "", env.SALT);
  const recent = await env.DB.prepare(
    "SELECT COUNT(*) AS n FROM contacts WHERE ip = ? AND created > ?",
  )
    .bind(ip, Date.now() - 3_600_000)
    .first<{ n: number }>();
  if ((recent?.n ?? 0) >= 5)
    return answer(429, { error: "That's a lot of messages in one hour. Try again later." });
  const c = read.contact;
  await takeOver(env).catch((e) => console.error(e));
  const row = await env.DB.prepare(
    "INSERT INTO contacts (created, ip, name, email, message) VALUES (?, ?, ?, ?, ?) RETURNING id",
  )
    .bind(Date.now(), ip, c.name, c.email, c.message)
    .first<{ id: number }>();
  const about = { contact: row?.id };
  const text = contactMessage(c);
  // Telegram takes 4096 characters. A longer one comes as a file, like a long report.
  let sent;
  if (text.length <= 4096)
    sent = await send(env, "sendMessage", { chat_id: env.TG_CHAT_ID, text }, about).catch(
      () => null,
    );
  else {
    const f = new FormData();
    f.set("chat_id", env.TG_CHAT_ID);
    f.set("caption", contactCaption(c));
    f.set("document", new Blob([text], { type: "text/plain" }), `${row?.id}-message.txt`);
    sent = await send(env, "sendDocument", f, about).catch(() => null);
  }
  // Refused or broken: nothing stays, so that the visitor can send it again.
  if (!sent?.ok) {
    await env.DB.prepare("DELETE FROM contacts WHERE id = ?")
      .bind(row?.id ?? null)
      .run();
    return answer(503, { error: "We could not send your message. Try again later." });
  }
  return answer(200, { ok: true });
}
