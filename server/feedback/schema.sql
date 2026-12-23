-- The feedback Worker's tables (D1). Apply with:
--   npx wrangler d1 execute vuurtoren-feedback --remote --file=schema.sql

CREATE TABLE IF NOT EXISTS reports (
  id TEXT PRIMARY KEY,           -- made by the app
  created INTEGER NOT NULL,      -- ms
  ip TEXT NOT NULL,              -- a salted hash, for the hourly limit
  body TEXT NOT NULL,            -- the report, JSON
  transcript TEXT,               -- the voice note as text (Workers AI Whisper)
  status TEXT NOT NULL,          -- new | unsent (Telegram refused) | making (GitHub is asked) | issue | done
  issue TEXT,                    -- the GitHub issue's address
  tg_message INTEGER,            -- Pavlo's Telegram message, for replies
  reply_to TEXT                  -- the sender's device id for replies, or null
);
CREATE INDEX IF NOT EXISTS reports_ip ON reports (ip, created);
CREATE INDEX IF NOT EXISTS reports_tg ON reports (tg_message);

CREATE TABLE IF NOT EXISTS replies (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  report_id TEXT NOT NULL,
  reply_to TEXT NOT NULL,
  text TEXT NOT NULL,
  created INTEGER NOT NULL,
  delivered INTEGER              -- when the app took it
);
CREATE INDEX IF NOT EXISTS replies_to ON replies (reply_to, delivered);

-- The website's contact form (about.html).
CREATE TABLE IF NOT EXISTS contacts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  created INTEGER NOT NULL,
  ip TEXT NOT NULL,
  name TEXT,
  email TEXT NOT NULL,
  message TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS contacts_ip ON contacts (ip, created);

-- One sender per device (FB2): their name and their topic in Pavlo's Telegram group.
CREATE TABLE IF NOT EXISTS testers (
  device TEXT PRIMARY KEY,
  name TEXT,
  topic INTEGER,                 -- message_thread_id, or null in a chat without topics
  created INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS testers_topic ON testers (topic);
CREATE INDEX IF NOT EXISTS reports_reply ON reports (reply_to, created);

-- Every message in Telegram that holds feedback, so that it can be deleted again.
CREATE TABLE IF NOT EXISTS sent (
  chat TEXT NOT NULL,            -- a message id counts per chat, and the chat can change
  message INTEGER NOT NULL,      -- Telegram's message id
  created INTEGER NOT NULL,      -- ms; a copy has the age of its report, so it goes on time
  device TEXT,                   -- the sender, or null; null again after 90 days
  report_id TEXT,
  contact INTEGER,               -- the row in contacts, or null
  PRIMARY KEY (chat, message)
);
CREATE TABLE IF NOT EXISTS deleting (  -- a deletion Pavlo confirmed, until it is done
  who TEXT PRIMARY KEY,                -- "device:<id>" or "contact:<id>"
  created INTEGER NOT NULL             -- the newest report (or contact) that goes; what came later stays
);
CREATE INDEX IF NOT EXISTS sent_created ON sent (created);
CREATE INDEX IF NOT EXISTS sent_device ON sent (device);

-- The topics the bot made. A topic's number counts per chat too, and the table testers has no chat.
CREATE TABLE IF NOT EXISTS topics (
  chat TEXT NOT NULL,
  topic INTEGER NOT NULL,
  device TEXT,                   -- null when only the topic itself still has to go
  closing INTEGER,               -- ms, when it has to be deleted: no new message goes there
  PRIMARY KEY (chat, topic)
);
CREATE INDEX IF NOT EXISTS topics_device ON topics (device);

-- What could not be deleted or sent, so that it is tried again after the others and Pavlo is
-- told once. "taken over" is the time of the first run with these tables.
CREATE TABLE IF NOT EXISTS state (
  what TEXT PRIMARY KEY,         -- message:<chat>:<id> | topic:<chat>:<id> | right:<chat> | telegram | files | unsent:<report> | <who> | taken over
  since INTEGER NOT NULL,        -- ms, the first time
  tried INTEGER NOT NULL,        -- ms, the last time
  told INTEGER                   -- when Pavlo was told, or null
);
