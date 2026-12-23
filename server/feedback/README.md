# Feedback Worker (issue.vuurtoren.app)

The app's feedback button sends reports here. Each one is stored for up to 90 days, at Cloudflare and
in your Telegram, where it comes with **Make issue** and **Done**. If you answer in Telegram, the
sender sees your answer in the app. **Done** takes the buttons away.
A message from the form on the site that is too long for one Telegram message comes as a file.
If a picture does not reach your Telegram, the report says so.

**Make issue** shows you the exact GitHub issue. It becomes public only when you press **Make it
public** under it. **Write it myself** opens an empty new issue on GitHub, and **Cancel** takes the
buttons away. A long issue comes as a file. The issue holds the text or the voice note as text,
the app version, the kind of device, the errors and the name of the screen. In an error, we leave
out quoted words and what follows `/home/`, `/Users/`, `/media/`, `/Volumes/` or a drive letter. An
address in an error keeps its host. In the body, the text of the sender is in a code block, so an
@name in it notifies nobody. The title is taken from that text and is not in a code block.

It runs on Cloudflare's free plan: a Worker, one D1 database, one R2 bucket for the screenshots and
voice notes (optional: they're in your Telegram chat too) and Workers AI for the voice notes.

## Set it up once

You need `npx wrangler login` with the Cloudflare account that has vuurtoren.app.

1. **The bot.** In Telegram, talk to @BotFather: `/newbot`, any name, and keep the token. Send
   your new bot one message, then open
   `https://api.telegram.org/bot<TOKEN>/getUpdates` and note `"chat":{"id":…}`. That's your chat id.
2. **The GitHub token.** github.com → Settings → Developer settings → Fine-grained tokens → new
   token, only the Vuurtoren repository, permission **Issues: Read and write**. Also make the
   labels `from a sender`, `desktop`, `phone`, `android`, `windows`, `macos` and `linux` in the
   repository.
3. **Storage.** From this folder:
   ```sh
   npx wrangler d1 create vuurtoren-feedback      # put its database_id into wrangler.toml
   npx wrangler r2 bucket create vuurtoren-feedback   # optional, needs R2 turned on
   npx wrangler d1 execute vuurtoren-feedback --remote --file=schema.sql
   npx wrangler r2 bucket lifecycle add vuurtoren-feedback feedback-90-days --expire-days 90   # with R2
   ```
4. **Secrets.** Each one asks for its value:
   ```sh
   npx wrangler secret put TG_TOKEN       # from step 1
   npx wrangler secret put TG_CHAT_ID     # from step 1
   npx wrangler secret put GITHUB_TOKEN   # from step 2
   npx wrangler secret put APP_KEY        # any long random text: openssl rand -hex 16
   npx wrangler secret put TG_SECRET      # another one: openssl rand -hex 16
   npx wrangler secret put SALT           # and another
   ```
5. **Deploy**, and point the bot at the Worker:
   ```sh
   npx wrangler deploy
   curl "https://api.telegram.org/bot<TOKEN>/setWebhook?url=https://issue.vuurtoren.app/tg/hook&secret_token=<TG_SECRET>"
   ```
6. **The app.** Builds take the key from `VITE_FEEDBACK_KEY` (the same APP_KEY). Put it in
   `apps/web/.env.local`:
   ```sh
   VITE_FEEDBACK_KEY=<APP_KEY>
   ```
   Without it the app doesn't show the feedback button.

## One topic per sender

Each sender gets their own topic in a Telegram group, and what you write in that topic goes back
to their app. Only text goes back. A photo or a file stays in Telegram, and the bot tells you so.
If you edit an answer later, the sender keeps the first text.
To switch it on once:

1. Make a Telegram group, open its settings and turn on Topics.
2. Add the bot and make it an admin with "Manage topics" and "Delete messages" (an admin bot sees
   every message).
3. Send any message in the group and copy the link of that message.
   `https://t.me/c/1234567890/5` means that the chat id is `-1001234567890`.
4. If the bot ever sent reports to another chat with a version that had no `/delete`, or you are
   not sure, clear the old numbers first. A message's number counts per chat, so in the new group
   the same number is another message. After it, each sender gets a new topic with the next report.
   What you write in an old topic no longer reaches the sender. Delete the old messages in Telegram
   yourself.
   ```sh
   npx wrangler d1 execute vuurtoren-feedback --remote --command "UPDATE reports SET tg_message = NULL; UPDATE testers SET topic = NULL"
   ```
5. `npx wrangler secret put TG_CHAT_ID` with that id.

Keep this group for you and the bot. Everyone in it can read the reports and make them public.

Without a group the bot keeps posting to your private chat, and you answer by replying to a
report.

## What is deleted, and when

Every hour the server deletes what is old:

- In Telegram, it deletes reports, form messages and your answers after 89 days. This is one day
  early, so that they are gone within 90 days even if Telegram refuses for a few hours. A preview of
  an issue is deleted with its report.
- At Cloudflare, it deletes reports, files, answers and form messages after 90 days.
- It deletes the topic, the name and the number of a sender when the last report is 90 days old and
  you wrote nothing in the topic in that time.

The bot has to be an admin of a group with "Manage topics" and "Delete messages". Only there a bot
can delete messages that are older than two days. In a private chat they stay until you delete them,
and the server tells you so. If Telegram refuses something else, the server tries again every hour
and tells you after three days what is still there.

The free plan allows 50 calls and 50 queries in one run. The server stops at 40, so a long list
takes a few hours.

### /delete

Someone can ask us to delete everything. Write `/delete` in the topic of that sender. In a chat
without topics, write it as a reply to a report. The bot says what goes, and it deletes only when
you press **Delete everything**. Then the reports, files, answers, messages in Telegram, the topic
and the name are deleted at once. If something is left, the server tries again every hour. If the
sender wrote again after the question, the bot asks you again, so nothing is deleted that you did not
read about.

For the form on the site, write `/delete name@example.org` in the General topic. Capitals make no
difference.

The bot can't delete a public issue. It gives you the links, and you delete those on GitHub.

### What the server does not know

- Of the reports from before this version it knows at most the first message in Telegram. Delete
  everything else from that time yourself, also your own answers. Without `/delete`, a topic goes only
  when its sender has been quiet for 90 days, so old messages in a topic that is in use stay until
  you delete them.
- Someone who cleared the app's data, or uses a second device, is a new sender with a new topic.
  Write `/delete` in each topic.
- If the connection breaks at the moment a message is sent, the server may not get its number. In a
  topic the message goes with the topic. In the log of the Worker you find "is not written down" when
  only the database failed.
- Your own messages in the General topic stay, apart from `/delete` and what you answer to a message
  of the bot about a sender.

### The backup at Cloudflare

D1 can restore what was deleted for 7 more days, or 30 days on the paid plan. That can't be turned
off.

## If someone abuses it

Each address can send 20 reports an hour (`LIMITS.perHour` in `src/logic.ts`). If a key gets misused, set a new `APP_KEY`.
Older builds then read "This version of Vuurtoren can't send feedback. Update it."

## Tests

`../../apps/web/node_modules/.bin/vitest run --root .` runs the tests. They use the fakes in `src/fakes.ts` and reach neither Telegram nor GitHub.