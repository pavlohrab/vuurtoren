/**
 * What the feedback Worker decides, without Cloudflare: is a report valid, what Pavlo's Telegram
 * message says, and what the GitHub issue says. The handlers are in index.ts.
 */

/** What the app sends with each report (the `report` field, JSON). */
export interface Report {
  /** Made by the app, so a report sent twice (offline, then online) is stored once. */
  id: string;
  text: string;
  /** "26e (b7c1d68)" */
  version: string;
  /** "Android 15, Pixel 8" or "Linux AppImage" */
  device: string;
  /** "phone" | "computer" */
  kind: "phone" | "computer";
  /** The screen, as the app's path: "/read/t42". */
  screen: string;
  /** The last error messages, newest first, short. */
  errors: string[];
  /** Desktop "Point at it": the element's name. */
  picked?: string;
  /** A random id of this device: the sender's conversation, and where replies go. */
  replyTo?: string;
  /** The name the sender gave once (Settings → Data → Feedback), for their topic in Telegram. */
  name?: string;
}

export const LIMITS = {
  text: 8000,
  errors: 5,
  errorLength: 300,
  screenshotBytes: 3 * 1024 * 1024,
  voiceBytes: 2 * 1024 * 1024,
  logBytes: 512 * 1024,
  perHour: 20,
};

const ID = /^[a-z0-9-]{8,64}$/i;

const characters = new Intl.Segmenter("en");

/**
 * The first `max` code points, in whole characters: an emoji of several parts stays or goes as one.
 * Half an emoji that the app sent is left out, because Telegram refuses broken text.
 */
export function cut(text: string, max: number): string {
  let out = "";
  let left = max;
  for (const { segment } of characters.segment(text)) {
    left -= Array.from(segment).length;
    if (left < 0) break;
    out += segment;
  }
  return out.replace(/\p{Surrogate}/gu, "");
}

/** The report as sent, checked and trimmed; a reason when it can't be taken. */
export function readReport(raw: unknown): { report: Report } | { error: string } {
  if (!raw || typeof raw !== "object") return { error: "No report." };
  const r = raw as Record<string, unknown>;
  const str = (v: unknown, max: number) => (typeof v === "string" ? cut(v.trim(), max) : "");
  const id = str(r.id, 64);
  if (!ID.test(id)) return { error: "No report id." };
  const text = typeof r.text === "string" ? r.text.trim() : "";
  if (text.length > LIMITS.text) return { error: "Feedback can contain up to 8,000 characters." };
  const kind = r.kind === "computer" ? "computer" : "phone";
  const errors = Array.isArray(r.errors)
    ? r.errors
        .filter((e): e is string => typeof e === "string")
        .slice(0, LIMITS.errors)
        .map((e) => cut(e, LIMITS.errorLength))
    : [];
  const replyTo = str(r.replyTo, 64);
  const picked = str(r.picked, 200);
  const name = str(r.name, 60);
  return {
    report: {
      id,
      // Cut too: half an emoji goes.
      text: cut(text, LIMITS.text),
      version: str(r.version, 60) || "unknown",
      device: str(r.device, 120) || "unknown",
      kind,
      screen: str(r.screen, 200) || "/",
      errors,
      ...(picked ? { picked } : {}),
      ...(ID.test(replyTo) ? { replyTo } : {}),
      ...(name ? { name } : {}),
    },
  };
}

/** A report needs words, a voice note or a picture to be worth anything. */
export function hasContent(report: Report, files: { screenshot: boolean; voice: boolean }) {
  return report.text.length > 0 || files.voice || files.screenshot;
}

/** The screen's name from its path: "/read/t42" → "Read". */
export function screenName(path: string): string {
  const first = path.split(/[/?#]/).filter(Boolean)[0] ?? "";
  const names: Record<string, string> = {
    "": "Home",
    read: "Read",
    words: "Words",
    practice: "Practice",
    review: "Review",
    exam: "Exam",
    talk: "Talk",
    settings: "Settings",
    courses: "Courses",
    grammar: "Grammar",
    progress: "Progress",
    import: "Add text",
  };
  return names[first] ?? first;
}

/** The only names of a screen that a public issue can hold. The app has the same list. */
const SCREENS = [
  "Today",
  "Library",
  "Words",
  "Practice",
  "More",
  "Lesson",
  "Review",
  "Progress",
  "Your route",
  "Reader",
  "Add text",
  "Grammar",
  "Exam",
  "Courses",
  "Talk",
  "Settings",
  "First visit",
  "Other",
];

/** Paths that older apps send, by their first part. The reader has its own rule. */
const PATHS = new Map([
  ["", "Today"],
  ["home", "Today"],
  ["library", "Today"],
  ["words", "Words"],
  ["practice", "Practice"],
  ["review", "Review"],
  ["progress", "Progress"],
  ["import", "Add text"],
  ["grammar", "Grammar"],
  ["exam", "Exam"],
  ["courses", "Courses"],
  ["talk", "Talk"],
  ["converse", "Talk"],
  ["settings", "Settings"],
  ["welcome", "First visit"],
  ["intro", "First visit"],
]);

/** The screen in a public issue. A path can hold a person's words, so no part of it comes back. */
export function issueScreen(screen: string): string {
  if (SCREENS.includes(screen)) return screen;
  if (!screen.startsWith("/")) return "Other";
  const [first = "", second, third] = screen.split(/[?#]/)[0]!.split("/").filter(Boolean);
  if (first === "read" && second) return third === "words" ? "Words" : "Reader";
  return PATHS.get(first) ?? "Other";
}

/**
 * A quote that is never closed runs to the end: a long error is cut off before its last mark. A
 * straight " after a space or before a letter does not close, so that a loose one (5" screen) can't
 * turn the pairs round.
 */
const QUOTED =
  /"(?:\\[\s\S]|[^"\\]|(?<=\s)"(?!\.\.\.)|"(?=[\p{L}\p{N}]))*(?:"|\\?$)|“[^”]*(?:”|$)|„[^”“]*(?:[”“]|$)|«[^»]*(?:»|$)|‘[\s\S]*?(?:’(?!\p{L})|$)|`[^`]*(?:`|$)/gu;
const CLOSING: Record<string, string> = { '"': '"', "“": "”", "„": "”“", "«": "»", "‘": "’", "`": "`" };

/** What follows /home/, /Users/, /media/, /Volumes/ or C:\ can hold an account name or a book title, up to ": ". */
const PATH = /(\/home\/|\/Users\/|\/media\/|\/Volumes\/|(?<![a-z])[a-z]:[\\/])(?:(?!: ).)+/gi;

/** An error without what it quotes, an address without its path, and a path without its names. */
export function withoutQuoted(error: string): string {
  return (
    error
      .replace(QUOTED, (quoted) => {
        const open = quoted[0]!;
        const last = quoted.at(-1)!;
        return quoted.length > 1 && CLOSING[open]!.includes(last) ? `${open}…${last}` : `${open}…`;
      })
      // A file's address first: its path can have a space.
      .replace(/\bfile:\/\/(?:(?!: ).)*/gi, "…")
      .replace(/\b[a-z][a-z0-9+.-]*:\/\/[^\s"'<>`]*/gi, (address) => {
        try {
          return new URL(address).host || "…";
        } catch {
          return "…";
        }
      })
      // An address without a scheme loses what follows its question mark.
      .replace(
        /((?:\/|\b[\w-]+\.[a-z]{2,})[^\s?"'<>`]*)\?(?!\.)(?:(?!:\s)[^\s"'<>`)])+/gi,
        "$1",
      )
      .replace(PATH, "$1…")
  );
}

/** The first line of Pavlo's message: "Phone · 26e · Read". */
export function headline(report: Report): string {
  const kind = report.kind === "computer" ? "Computer" : "Phone";
  const version = report.version.split(" ")[0];
  return `${kind} · ${version} · ${screenName(report.screen)}`;
}

/** The complete report, also used for a text attachment when too long for Telegram. */
export function message(report: Report, transcript: string | null): string {
  const lines = [headline(report), ""];
  if (report.text) lines.push(report.text, "");
  if (transcript) lines.push(`🎙 ${transcript}`, "");
  if (report.picked) lines.push(`Pointed at: ${report.picked}`);
  lines.push(report.device);
  lines.push(report.errors.length ? `Last error: ${report.errors[0]}` : "No errors");
  if (report.replyTo) lines.push("Write in this topic (or reply here) to answer.");
  return lines.join("\n");
}

/** A title for the issue: the first sentence or line of the text, short. */
export function issueTitle(report: Report, transcript: string | null): string {
  const source =
    report.text ||
    transcript ||
    `Feedback from ${headline({ ...report, screen: issueScreen(report.screen) })}`;
  const first = source.split(/\n|(?<=[.!?])\s/)[0]!.trim();
  return Array.from(first).length > 80 ? `${cut(first, 77)}…` : first;
}

/**
 * A code block that nothing inside can close. GitHub shows it as written: an @name notifies
 * nobody, and a link or HTML stays text.
 */
function codeBlock(text: string): string {
  const longest = Math.max(2, ...(text.match(/`+/g) ?? []).map((ticks) => ticks.length));
  const fence = "`".repeat(longest + 1);
  return `${fence}\n${text}\n${fence}`;
}

/**
 * The issue's body: the words, then the facts. No name, no email, no picture, no address and
 * nothing the person pointed at.
 */
export function issueBody(report: Report, transcript: string | null): string {
  const parts: string[] = [];
  if (report.text) parts.push(codeBlock(report.text));
  if (transcript) parts.push(`Voice note:\n${codeBlock(transcript)}`);
  const facts = [
    `Version: ${report.version}`,
    `Device: ${report.device}`,
    `Screen: ${issueScreen(report.screen)}`,
    `Errors: ${report.errors.length ? report.errors.map(withoutQuoted).join(" | ") : "none"}`,
  ];
  parts.push(codeBlock(facts.join("\n")));
  parts.push("_From a sender, through the feedback button._");
  return parts.join("\n\n");
}

/** The exact issue, as Pavlo reads it before it is public. */
export function issuePreview(report: Report, transcript: string | null): string {
  return `${issueTitle(report, transcript)}\n\n${issueBody(report, transcript)}`;
}

/**
 * The platform from the device line the app sends ("Android 15, Pixel 8", "Linux, desktop app").
 * @public Used by the tests.
 */
export function platform(device: string): "android" | "windows" | "macos" | "linux" | null {
  if (/android/i.test(device)) return "android";
  if (/windows/i.test(device)) return "windows";
  if (/macos|mac os/i.test(device)) return "macos";
  if (/linux/i.test(device)) return "linux";
  return null;
}

/** Labels for the issue: who sent it, desktop or phone, and the platform. */
export function issueLabels(report: Report): string[] {
  const where = platform(report.device);
  return ["from a sender", report.kind === "computer" ? "desktop" : "phone", ...(where ? [where] : [])];
}

/** 24 hex characters that stand for a text. */
export async function shortHash(text: string): Promise<string> {
  const data = new TextEncoder().encode(text);
  const sum = new Uint8Array(await crypto.subtle.digest("SHA-256", data));
  return [...sum.slice(0, 12)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** A short hash of the sender's address for the hourly limit (never the address itself). */
export function addressHash(ip: string, salt: string): Promise<string> {
  return shortHash(`${salt}:${ip}`);
}

// --- the website's contact form (about.html) ---

export interface Contact {
  name: string;
  email: string;
  message: string;
}

const EMAIL = /^[^\s@]{1,64}@[^\s@]{1,190}\.[^\s@]{2,24}$/;

export const isEmail = (text: string) => EMAIL.test(text);

/** The form as sent; `website` is the hidden field only bots fill in (then: drop, quietly). */
export function readContact(
  raw: unknown,
): { contact: Contact } | { error: string } | { bot: true } {
  if (!raw || typeof raw !== "object") return { error: "Nothing was sent." };
  const r = raw as Record<string, unknown>;
  const str = (v: unknown, max: number) => (typeof v === "string" ? cut(v.trim(), max) : "");
  if (str(r.website, 200)) return { bot: true };
  const email = str(r.email, 254);
  const message = str(r.message, 4000);
  if (!EMAIL.test(email)) return { error: "Write your email address, so Pavlo can answer." };
  if (message.length < 2) return { error: "Write a message first." };
  return { contact: { name: str(r.name, 100), email, message } };
}

const contactFrom = (c: Contact) => `✉️ From the website: ${c.name ? `${c.name} <${c.email}>` : c.email}`;

/** Pavlo's Telegram message for a contact form. */
export function contactMessage(c: Contact): string {
  return `${contactFrom(c)}\n\n${c.message}\n\nAnswer by email.`;
}

/** Under the file, when the message is too long for Telegram. */
export function contactCaption(c: Contact): string {
  return `${contactFrom(c)}\n\nThe full message is in the file.\n\nAnswer by email.`;
}

/** The pages that may send the form. */
export const CONTACT_ORIGINS = ["https://vuurtoren.app", "https://www.vuurtoren.app"];

/** The Telegram topic of a sender: their name if they gave one, else "Sender", and the device. */
export function topicTitle(report: Report): string {
  return cut(`${report.name || "Sender"} · ${report.device}`, 120);
}
