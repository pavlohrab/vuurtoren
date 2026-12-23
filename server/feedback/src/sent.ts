/**
 * What the server sent to Telegram, and how it is deleted again: 90 days after the report, or when
 * Pavlo confirms a /delete. Deleting can't be undone. When Telegram does not clearly say that
 * something is gone, the row stays, the next hour tries again, and Pavlo is told after three days.
 */
import type { Env } from "./index.js";

const DAY = 86_400_000;
/** One day early in Telegram, so that a refused hour does not go past 90 days. */
const telegramAge = () => Date.now() - 89 * DAY;
const cloudflareAge = () => Date.now() - 90 * DAY;

/** What a message is about: whose it is, and with which report or form message it goes. */
export interface About {
  device?: string | null;
  report?: string | null;
  contact?: number | null;
}

export interface TgAnswer {
  ok?: boolean;
  error_code?: number;
  description?: string;
  result?: { message_id?: number; message_thread_id?: number; can_delete_messages?: boolean };
}

// --- the limits of one run ---

/** The free plan allows 50 calls and 50 queries in one run. We stop at 40 of either. */
const MOST = 40;

/** What one run has used and learned. */
export interface Used {
  calls: number;
  queries: number;
  /** Where the part that runs now has to stop. */
  end: number;
  start: number;
  /** Telegram does not answer now. */
  down: boolean;
  /** Per chat: may the bot delete there? */
  rights: Map<string, boolean>;
}

/** The same env, with a count of the calls to Telegram and the queries to D1. */
export function counted(env: Env): Env & { used: Used } {
  const used: Used = {
    calls: 0,
    queries: 0,
    end: MOST,
    start: Date.now(),
    down: false,
    rights: new Map(),
  };
  const one = <T>(query: T) => {
    used.queries += 1;
    return query;
  };
  type Statement = ReturnType<Env["DB"]["prepare"]>;
  // batch() needs D1's own statements, so each of ours knows the one it stands for.
  const own = new WeakMap<Statement, Statement>();
  const wrap = (s: Statement): Statement => {
    const w: Statement = {
      bind: (...v) => wrap(s.bind(...v)),
      first: () => one(s.first()),
      all: () => one(s.all()),
      run: () => one(s.run()),
    };
    own.set(w, s);
    return w;
  };
  return {
    ...env,
    used,
    DB: {
      prepare: (sql) => wrap(env.DB.prepare(sql)),
      batch: (statements) => one(env.DB.batch(statements.map((s) => own.get(s) ?? s))),
    },
  };
}

/** Is there room for this many more calls and queries? Always, where nobody counts. */
export function room({ used }: Env, calls: number, queries: number): boolean {
  return !used || (used.calls + calls <= used.end && used.queries + queries <= used.end);
}

/** The next part of the run may go on until this many calls or queries are used. */
function until(env: Env, end: number) {
  if (env.used) env.used.end = end;
}

// --- sending ---

export async function tg(
  env: Env,
  method: string,
  body: FormData | Record<string, unknown>,
): Promise<TgAnswer> {
  if (env.used) env.used.calls += 1;
  const res = await fetch(`https://api.telegram.org/bot${env.TG_TOKEN}/${method}`, {
    method: "POST",
    ...(body instanceof FormData
      ? { body }
      : { body: JSON.stringify(body), headers: { "content-type": "application/json" } }),
  });
  return (await res.json().catch(() => ({}))) as TgAnswer;
}

/** tg(), and writes the message down, so that it can be deleted again. */
export async function send(
  env: Env,
  method: string,
  body: FormData | Record<string, unknown>,
  about: About,
): Promise<TgAnswer> {
  const answer = await tg(env, method, body);
  if (answer.ok && answer.result?.message_id) await writeDown(env, answer.result.message_id, about);
  return answer;
}

/** A report that is not being deleted. A message or topic made for another one has to go again. */
export const STANDS = `SELECT created FROM reports WHERE id = ? AND NOT EXISTS
  (SELECT 1 FROM deleting d WHERE d.who = 'device:' || reports.reply_to AND reports.created <= d.created)`;

/**
 * A message has the age of its report or form message, because it holds the same words. If that is
 * gone already, someone asked to delete it while this message was on its way: 0 lets it go next.
 * Pavlo's own messages have their own age.
 */
export async function writeDown(env: Env, message: number, about: About, own = false): Promise<void> {
  const { device = null, report = null, contact = null } = about;
  const id = own ? null : (report ?? contact);
  const age = report ? STANDS : "SELECT created FROM contacts WHERE id = ?";
  const created = id === null ? "?" : `COALESCE((${age}), 0)`;
  const write = async () =>
    env.DB.prepare(
      `INSERT OR IGNORE INTO sent (chat, message, created, device, report_id, contact) VALUES (?, ?, ${created}, ?, ?, ?)`,
    )
      .bind(env.TG_CHAT_ID, message, id ?? Date.now(), device, report, contact)
      .run();
  try {
    await write().catch(write);
  } catch (e) {
    // The message is there and can't be called back here, so the report must not fail on it.
    console.error(`message ${message} in ${env.TG_CHAT_ID} is not written down`, e);
  }
}

/**
 * The messages and topics from before the table `sent`, once: later the chat can be another one.
 * Numbers rise with time in one chat. A report with a higher number than a later one is from a chat
 * the bot used before, so it stays unknown. Gives the time of this first run.
 */
export async function takeOver(env: Env): Promise<number> {
  const done = await env.DB.prepare("SELECT since FROM state WHERE what = 'taken over'").first<{
    since: number;
  }>();
  if (done) return done.since;
  const first = "NOT EXISTS (SELECT 1 FROM state WHERE what = 'taken over')";
  const now = Date.now();
  await env.DB.batch([
    env.DB.prepare(
      `INSERT OR IGNORE INTO sent (chat, message, created, device, report_id)
       SELECT ?, tg_message, created, reply_to, id FROM reports r WHERE tg_message IS NOT NULL AND ${first}
       AND NOT EXISTS (SELECT 1 FROM reports l WHERE l.created > r.created AND l.tg_message < r.tg_message)`,
    ).bind(env.TG_CHAT_ID),
    env.DB.prepare(
      `INSERT OR IGNORE INTO topics (chat, topic, device)
       SELECT ?, topic, device FROM testers t WHERE topic > 1 AND ${first}
       AND NOT EXISTS (SELECT 1 FROM testers o WHERE o.topic = t.topic AND o.device != t.device)`,
    ).bind(env.TG_CHAT_ID),
    env.DB.prepare("INSERT OR IGNORE INTO state (what, since, tried) VALUES ('taken over', ?, ?)").bind(now, now),
  ]);
  return now;
}

// --- deleting in Telegram ---

const logged = (e: unknown) => {
  console.error(e);
};

/** Writes down what was refused. `since` stays the first time. */
function refused(env: Env, what: string[]) {
  const now = env.used?.start ?? Date.now();
  return env.DB.prepare(
    `INSERT INTO state (what, since, tried) SELECT value, ?, ? FROM json_each(?) WHERE true
     ON CONFLICT (what) DO UPDATE SET tried = excluded.tried`,
  ).bind(now, now, JSON.stringify(what));
}

function forget(env: Env, what: string[]) {
  return env.DB.prepare("DELETE FROM state WHERE what IN (SELECT value FROM json_each(?))").bind(JSON.stringify(what));
}

/** A call that deletes. Only 400 and 403 are about what was asked; the rest is an outage. */
async function ask(env: Env, method: string, body: Record<string, unknown>): Promise<TgAnswer> {
  const answer = await tg(env, method, body).catch((e): TgAnswer => ({ description: String(e) }));
  if (!answer.ok) {
    console.error(`${method}: ${answer.error_code} ${answer.description}`);
    if (env.used && answer.error_code !== 400 && answer.error_code !== 403) env.used.down = true;
  }
  return answer;
}

/** Without this right deleteMessages may say True and delete nothing, so we ask first. */
async function allowed(env: Env, chat: string): Promise<boolean> {
  const known = env.used?.rights.get(chat);
  if (known !== undefined) return known;
  if (env.used?.down || !room(env, 1, 1)) return false;
  const me = Number(env.TG_TOKEN.split(":")[0]);
  const answer = await ask(env, "getChatMember", { chat_id: chat, user_id: me });
  if (env.used?.down) return false;
  const can = answer.ok === true && answer.result?.can_delete_messages === true;
  await (can ? forget(env, [`right:${chat}`]) : refused(env, [`right:${chat}`])).run();
  env.used?.rights.set(chat, can);
  return can;
}

/** One message that can't go stops the whole call, so a refused list is asked again in halves. */
async function remove(env: Env, chat: string, ids: number[]): Promise<{ gone: number[]; stuck: number[] }> {
  if (env.used?.down || !room(env, 1, 0)) return { gone: [], stuck: [] };
  const answer = await ask(env, "deleteMessages", { chat_id: chat, message_ids: ids });
  if (answer.ok) return { gone: ids, stuck: [] };
  if (env.used?.down) return { gone: [], stuck: [] };
  if (ids.length === 1) return { gone: [], stuck: ids };
  const half = Math.ceil(ids.length / 2);
  const a = await remove(env, chat, ids.slice(0, half));
  const b = await remove(env, chat, ids.slice(half));
  return { gone: [...a.gone, ...b.gone], stuck: [...a.stuck, ...b.stuck] };
}

/** Deletes messages in Telegram and forgets the ones that are gone. The new ones go first. */
export async function deleteSent(
  plain: Env,
  where: { before: number } | { device: string } | { contact: number },
): Promise<{ deleted: number; left: number }> {
  const env = plain.used ? plain : counted(plain);
  const [which, value] =
    "before" in where
      ? ["sent.created <= ?", where.before]
      : "contact" in where
        ? ["sent.contact = ?", where.contact]
        : // Only what is marked to go. No row in `deleting` can mean that another run just finished.
          ["sent.device = ? AND sent.created = 0", where.device];
  let deleted = 0;
  const chats = await env.DB.prepare(`SELECT DISTINCT chat FROM sent WHERE ${which}`)
    .bind(value)
    .all<{ chat: string }>();
  const open: string[] = [];
  for (const { chat } of chats.results) if (await allowed(env, chat)) open.push(chat);
  // The refused ones last, and the one that waits longest first, so that no chat waits for another.
  for (const next of ["state.what IS NULL", `state.tried != ${env.used!.start}`]) {
    while (open.length && !env.used!.down && room(env, 1, 2)) {
      const { results } = await env.DB.prepare(
        `SELECT chat, message FROM sent LEFT JOIN state ON state.what = 'message:' || chat || ':' || message
         WHERE ${which} AND chat IN (SELECT value FROM json_each(?)) AND ${next}
         ORDER BY state.tried, sent.created, message LIMIT 100`,
      )
        .bind(value, JSON.stringify(open))
        .all<{ chat: string; message: number }>();
      const chat = results[0]?.chat;
      if (!chat) break;
      const ids = results.filter((r) => r.chat === chat).map((r) => r.message);
      const { gone, stuck } = await remove(env, chat, ids);
      if (!gone.length && !stuck.length) break;
      const names = (list: number[]) => list.map((id) => `message:${chat}:${id}`);
      await env.DB.batch([
        env.DB.prepare("DELETE FROM sent WHERE chat = ? AND message IN (SELECT value FROM json_each(?))").bind(
          chat,
          JSON.stringify(gone),
        ),
        forget(env, names(gone)),
        refused(env, names(stuck)),
      ]);
      deleted += gone.length;
    }
  }
  const left = await env.DB.prepare(`SELECT COUNT(*) AS n FROM sent WHERE ${which}`).bind(value).first<{ n: number }>();
  return { deleted, left: left?.n ?? 0 };
}

/** Telegram does not document these words. Anything else keeps the topic, and is in the log. */
export const topicGone = ({ error_code, description = "" }: TgAnswer) =>
  error_code === 400 && (/not found/i.test(description) ? !/chat|user|member/i.test(description) : /TOPIC_ID_INVALID/.test(description));

/** Deletes the topics that nobody uses any more, or only those of one sender. */
async function deleteTopics(env: Env, device: string | null = null): Promise<void> {
  const { results } = await env.DB.prepare(
    `SELECT chat, topic FROM topics LEFT JOIN state ON state.what = 'topic:' || chat || ':' || topic
     WHERE closing IS NOT NULL AND (?1 IS NULL OR device = ?1) ORDER BY state.tried, closing LIMIT 100`,
  )
    .bind(device)
    .all<{ chat: string; topic: number }>();
  const gone: string[] = [];
  const stuck: string[] = [];
  for (const { chat, topic } of results) {
    // 1 is the General topic of a group. The bot never made it, so it is never deleted.
    if (topic > 1) {
      if (!(await allowed(env, chat))) continue;
      if (env.used?.down || !room(env, 1, 1)) break;
      const answer = await ask(env, "deleteForumTopic", { chat_id: chat, message_thread_id: topic });
      if (env.used?.down) break;
      if (!answer.ok && !topicGone(answer)) {
        stuck.push(`topic:${chat}:${topic}`);
        continue;
      }
    }
    gone.push(`topic:${chat}:${topic}`);
  }
  if (gone.length || stuck.length)
    await env.DB.batch([
      env.DB.prepare("DELETE FROM topics WHERE 'topic:' || chat || ':' || topic IN (SELECT value FROM json_each(?))").bind(
        JSON.stringify(gone),
      ),
      forget(env, gone),
      refused(env, stuck),
    ]);
}

// --- deleting one sender ---

/** Deletes up to a hundred reports with their files. The files first: only the row knows them. */
async function deleteReports(env: Env, ids: string[]): Promise<void> {
  try {
    await env.FILES?.delete(ids.flatMap((id) => [`${id}/screenshot`, `${id}/voice`, `${id}/log`]));
  } catch (e) {
    await refused(env, ["files"]).run();
    throw e;
  }
  await env.DB.batch([
    env.DB.prepare("DELETE FROM reports WHERE id IN (SELECT value FROM json_each(?))").bind(JSON.stringify(ids)),
    forget(env, ["files", ...ids.map((id) => `unsent:${id}`)]),
  ]);
}

/**
 * Writes down a deletion that Pavlo confirmed, and marks at once what goes: up to the report
 * `newest`. A sender who wrote after it keeps that report, the topic, the name and the answers. The
 * marks are never made again, because a deletion can run for months when Telegram refuses.
 */
export async function confirmSender(env: Env, device: string, newest: number): Promise<void> {
  const who = `device:${device}`;
  const newer = "SELECT 1 FROM reports r WHERE r.reply_to = ?1 AND r.created > ?2";
  await env.DB.batch([
    env.DB.prepare(
      // An older press can arrive last. What a newer one confirmed still goes.
      `INSERT INTO deleting (who, created) VALUES (?, ?)
       ON CONFLICT (who) DO UPDATE SET created = MAX(created, excluded.created)`,
    ).bind(who, newest),
    env.DB.prepare(
      `UPDATE topics SET closing = ?3 WHERE device = ?1 AND closing IS NULL AND NOT EXISTS (${newer})`,
    ).bind(device, newest, Date.now()),
    env.DB.prepare(`DELETE FROM testers WHERE device = ?1 AND NOT EXISTS (${newer})`).bind(device, newest),
    env.DB.prepare(
      `DELETE FROM replies WHERE reply_to = ?1 AND NOT EXISTS (${newer} AND r.id = replies.report_id)`,
    ).bind(device, newest),
    env.DB.prepare(
      `UPDATE sent SET created = 0 WHERE device = ?1 AND NOT EXISTS (${newer} AND r.id = sent.report_id)`,
    ).bind(device, newest),
  ]);
}

/**
 * Deletes a sender, at Cloudflare and in Telegram, or goes on with a deletion that was cut short.
 * Only after confirmSender: without its row there is nothing to do, also when another run has just
 * finished and the sender has written again.
 */
export async function deleteSender(plain: Env, device: string): Promise<{ reports: number; left: number }> {
  const env = plain.used ? plain : counted(plain);
  const who = `device:${device}`;
  let reports = 0;
  let confirmed: number | null = null;
  try {
    const row = await env.DB.prepare("SELECT created AS confirmed FROM deleting WHERE who = ?")
      .bind(who)
      .first<{ confirmed: number }>();
    if (row?.confirmed == null) return { reports: 0, left: 0 };
    confirmed = row.confirmed;
    while (room(env, 0, 2)) {
      const { results } = await env.DB.prepare(
        "SELECT id FROM reports WHERE reply_to = ? AND created <= (SELECT created FROM deleting WHERE who = ?) ORDER BY created LIMIT 100",
      )
        .bind(device, who)
        .all<{ id: string }>();
      if (results.length) await deleteReports(env, results.map((r) => r.id));
      reports += results.length;
      if (results.length < 100) break;
    }
  } catch (e) {
    // Telegram is still asked, and `left` counts what stays.
    logged(e);
  }
  await deleteTopics(env, device);
  const { left } = await deleteSent(env, { device });
  const rest = await env.DB.prepare(
    `SELECT (SELECT COUNT(*) FROM reports WHERE reply_to = ?1 AND created <= (SELECT created FROM deleting WHERE who = ?2))
     + (SELECT COUNT(*) FROM topics WHERE device = ?1 AND closing IS NOT NULL) AS n`,
  )
    .bind(device, who)
    .first<{ n: number }>();
  const all = left + (rest?.n ?? 0);
  await finish(env, who, confirmed, all);
  return { reports, left: all };
}

/**
 * The deletion is over, or it goes after the others in the next hour. Only the row that this run
 * worked for is removed: Pavlo can have confirmed a newer one in the meantime.
 */
async function finish(env: Env, who: string, confirmed: number | null, left: number): Promise<void> {
  if (left) await refused(env, [who]).run();
  else
    await env.DB.batch([
      env.DB.prepare("DELETE FROM deleting WHERE who = ? AND created = ?").bind(who, confirmed),
      forget(env, [who]),
    ]);
}

/** The same for an address. It goes at once: its messages stay known under its newest row. */
export async function confirmContacts(env: Env, newest: number, ids: number[]): Promise<void> {
  const all = JSON.stringify(ids);
  await env.DB.batch([
    env.DB.prepare("INSERT OR IGNORE INTO deleting (who, created) VALUES (?, ?)").bind(`contact:${newest}`, newest),
    env.DB.prepare("UPDATE sent SET contact = ? WHERE contact IN (SELECT value FROM json_each(?))").bind(newest, all),
    env.DB.prepare("DELETE FROM contacts WHERE id IN (SELECT value FROM json_each(?))").bind(all),
  ]);
}

/** The messages in Telegram of an address. Its rows in `contacts` went when Pavlo confirmed. */
export async function deleteContact(env: Env, id: number): Promise<{ left: number }> {
  const { left } = await deleteSent(env, { contact: id });
  // The row of an address has its newest row in `contacts` as its time.
  await finish(env, `contact:${id}`, id, left);
  return { left };
}

// --- the hourly run ---

/**
 * Each part has its own `try` and its own end, so that neither an error nor a long list in one part
 * keeps the others waiting for ever.
 */
export async function cleanUp(env: Env & { used: Used }): Promise<void> {
  await takeOver(env).catch(logged);

  until(env, 12);
  await deleteConfirmed(env).catch(logged);

  until(env, 22);
  await deleteSent(env, { before: telegramAge() }).catch(logged);

  until(env, 25);
  await deleteRows(env).catch(logged);
  await deleteOldReports(env).catch(logged);

  until(env, 28);
  await closeOldTopics(env).catch(logged);
  await deleteTopics(env).catch(logged);

  until(env, 36);
  await tell(env).catch(logged);

  until(env, MOST);
}

async function deleteConfirmed(env: Env): Promise<void> {
  const { results } = await env.DB.prepare(
    "SELECT who FROM deleting LEFT JOIN state ON what = who ORDER BY tried, deleting.created LIMIT 20",
  ).all<{ who: string }>();
  for (const { who } of results) {
    // What one sender takes at least.
    if (!room(env, 1, 8)) return;
    const id = who.slice(who.indexOf(":") + 1);
    await (who.startsWith("device:") ? deleteSender(env, id) : deleteContact(env, Number(id))).catch(logged);
  }
}

/** Answers and form messages, and whose a message was that Telegram still refuses to delete. */
async function deleteRows(env: Env): Promise<void> {
  const before = cloudflareAge();
  await env.DB.batch([
    env.DB.prepare("DELETE FROM replies WHERE created <= ?").bind(before),
    env.DB.prepare("DELETE FROM contacts WHERE created <= ?").bind(before),
    env.DB.prepare(
      `UPDATE sent SET device = NULL, report_id = NULL, contact = NULL
       WHERE created <= ? AND (device IS NOT NULL OR report_id IS NOT NULL OR contact IS NOT NULL)`,
    ).bind(before),
    env.DB.prepare("UPDATE topics SET device = NULL WHERE closing <= ?").bind(before),
  ]);
}

async function deleteOldReports(env: Env): Promise<void> {
  while (room(env, 0, 2)) {
    const { results } = await env.DB.prepare("SELECT id FROM reports WHERE created <= ? ORDER BY created LIMIT 100")
      .bind(cloudflareAge())
      .all<{ id: string }>();
    if (results.length) await deleteReports(env, results.map((r) => r.id));
    if (results.length < 100) return;
  }
}

/**
 * The senders without a report, an answer or a younger message of Pavlo. Their name and number go
 * now, and their topic is marked: a report that comes in at this moment gets a new one.
 */
async function closeOldTopics(env: Env): Promise<void> {
  const old = `SELECT device FROM testers t WHERE t.created <= ?1
    AND NOT EXISTS (SELECT 1 FROM reports WHERE reply_to = t.device)
    AND NOT EXISTS (SELECT 1 FROM replies WHERE reply_to = t.device)
    AND NOT EXISTS (SELECT 1 FROM sent WHERE device = t.device AND created > ?2)`;
  await env.DB.batch([
    env.DB.prepare(`UPDATE topics SET closing = ?3, device = NULL WHERE closing IS NULL AND device IN (${old})`).bind(
      cloudflareAge(),
      telegramAge(),
      Date.now(),
    ),
    env.DB.prepare(`DELETE FROM testers WHERE device IN (${old})`).bind(cloudflareAge(), telegramAge()),
  ]);
}

// --- telling Pavlo ---

const count = (n: number, one: string, more: string) =>
  `${new Intl.NumberFormat("en").format(n)} ${n === 1 ? one : more}`;

const noRight = (env: Env, chat: string) =>
  chat !== env.TG_CHAT_ID
    ? "The bot can't delete the old messages in a chat that it used before. Delete them there yourself."
    : chat.startsWith("-")
      ? "The bot can't delete messages in this group, so the old ones stay. Open the admin rights of the bot and turn on \"Delete messages\"."
      : "The bot can't delete old messages in a private chat, so they stay here until you delete them. In a group it can.";

/**
 * Tells Pavlo what could not be deleted or sent: a missing right at once, the rest after three days.
 * Each thing is told once, and everything that waits is told together.
 */
async function tell(env: Env & { used: Used }): Promise<void> {
  // Telegram answered again, or not at all.
  if (env.used.down) await refused(env, ["telegram"]).run();
  else if ([...env.used.rights.values()].includes(true)) await forget(env, ["telegram"]).run();

  const { results } = await env.DB.prepare(
    `SELECT what, since, told FROM state WHERE what LIKE 'message:%' OR what LIKE 'topic:%' OR what LIKE 'right:%'
     OR what IN ('telegram', 'files') OR (what LIKE 'unsent:%' AND since <= ?) ORDER BY since`,
  )
    .bind(Date.now() - 3 * DAY)
    .all<{ what: string; since: number; told: number | null }>();
  const say = async (text: string, what: string[]) => {
    if (!room(env, 1, 2)) return;
    const answer = await send(
      env,
      "sendMessage",
      { chat_id: env.TG_CHAT_ID, text, link_preview_options: { is_disabled: true } },
      {},
    );
    if (answer.ok)
      await env.DB.prepare("UPDATE state SET told = ? WHERE what IN (SELECT value FROM json_each(?))")
        .bind(Date.now(), JSON.stringify(what))
        .run();
  };

  const rights = results.filter((r) => r.what.startsWith("right:"));
  for (const { what, told } of rights) if (!told) await say(noRight(env, what.slice(6)), [what]);

  const rest = results.filter((r) => !r.what.startsWith("right:"));
  if (!rest.some((r) => !r.told && r.since <= Date.now() - 3 * DAY)) return;
  const has = (kind: string) => rest.filter((r) => r.what.startsWith(kind)).map((r) => r.what);
  const [messages, topics] = [has("message:"), has("topic:")];
  const parts: string[] = [];
  const stuck = messages.length + topics.length;
  if (stuck) {
    const things = [
      messages.length ? count(messages.length, "message", "messages") : "",
      topics.length ? count(topics.length, "topic", "topics") : "",
    ].filter(Boolean);
    // Only a supergroup has links to its messages.
    const links = [...topics, ...messages]
      .map((what) => what.split(":"))
      .filter(([, chat]) => chat!.startsWith("-100"))
      .map(([, chat, id]) => `https://t.me/c/${chat!.slice(4)}/${id}`);
    parts.push(
      [
        `For three days we could not delete ${things.join(" and ")} in Telegram. We try again every hour, or you can delete ${stuck === 1 ? "it" : "them"} yourself${links.length ? ":" : "."}`,
        ...links.slice(0, 20),
        ...(links.length > 20 ? [`and ${links.length - 20} more`] : []),
      ].join("\n"),
    );
  } else if (has("telegram").length)
    parts.push("For three days we could not delete the old messages, because Telegram did not answer. We try again every hour.");
  if (has("files").length) {
    const old = await env.DB.prepare(
      `SELECT COUNT(*) AS n FROM reports WHERE created <= ?
       OR created <= (SELECT created FROM deleting WHERE who = 'device:' || reply_to)`,
    )
      .bind(cloudflareAge())
      .first<{ n: number }>();
    parts.push(
      `For three days we could not delete the pictures, voice notes and logs of ${count(old?.n ?? 0, "report", "reports")} at Cloudflare. We try again every hour.`,
    );
  }
  const unsent = has("unsent:").map((what) => what.slice(7));
  if (unsent.length)
    parts.push(
      [
        `For three days we could not send ${count(unsent.length, "report", "reports")} to Telegram. We try again every hour. You can read ${unsent.length === 1 ? "it" : "them"} at Cloudflare, in the D1 database, in the table reports:`,
        ...unsent.slice(0, 20),
        ...(unsent.length > 20 ? [`and ${unsent.length - 20} more`] : []),
      ].join("\n"),
    );
  await say(parts.join("\n\n"), rest.map((r) => r.what));
}
