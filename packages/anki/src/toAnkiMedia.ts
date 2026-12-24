/** The learner's own pictures and sounds on their way to Anki (Move to Anki). */
import { mediaRefs } from "./apkg/convert.js";
import type { AnkiConnectClient } from "./client.js";
import { NOTE_TYPE, PICTURE_FIELD } from "./note.js";

export interface MediaFile {
  name: string;
  /** Null when this device does not have the file. */
  bytes: () => Promise<Uint8Array | null>;
}

/** Where the tags go, the first one that shows: a "Vuurtoren Word" made earlier has no Picture. */
const PLACES = [PICTURE_FIELD, "Source", "SentenceTranslation", "Gloss"] as const;

/** The field of Vuurtoren's note type in Anki that shows pictures and sounds on the card. */
export async function mediaField(anki: AnkiConnectClient): Promise<string | null> {
  // Per card type: the fields on the front and those on the back.
  const cards = await anki
    .invoke<Record<string, string[][]>>("modelFieldsOnTemplates", { modelName: NOTE_TYPE })
    .catch(() => ({}));
  const shown = new Set(Object.values(cards).flat(2));
  return PLACES.find((f) => shown.has(f)) ?? null;
}

function toBase64(bytes: Uint8Array): string {
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000)
    s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

/** `fiets.jpg` → `fiets-1a2b3c4d.jpg`: the same for the same content (FNV-1a). */
function nameByContent(name: string, bytes: Uint8Array): string {
  let h = 0x811c9dc5;
  for (const b of bytes) h = Math.imul(h ^ b, 0x01000193);
  const dot = name.lastIndexOf(".");
  const end = dot > 0 ? dot : name.length;
  return `${name.slice(0, end)}-${(h >>> 0).toString(16).padStart(8, "0")}${name.slice(end)}`;
}

/** Sends one file, unless Anki has it. A file of Anki's with the same name is never replaced. */
async function send(
  anki: AnkiConnectClient,
  name: string,
  bytes: Uint8Array,
): Promise<{ name: string; sent: boolean }> {
  const data = toBase64(bytes);
  const own = nameByContent(name, bytes);
  for (const filename of [name, own]) {
    try {
      const there = await anki.invoke<string | false>("retrieveMediaFile", { filename });
      if (there === data) return { name: filename, sent: true };
      if (there !== false) continue;
    } catch {
      // Whether Anki has another file with this name is not known.
      continue;
    }
    try {
      const stored = await anki.invoke<string | null>("storeMediaFile", {
        filename,
        data,
        deleteExisting: false,
      });
      return { name: stored || filename, sent: true };
    } catch {
      return { name: filename, sent: false };
    }
  }
  return { name: own, sent: false };
}

/**
 * Sends the files that the notes name (`refs`). `names` has the name of each file in Anki, and `left`
 * says how many files stayed behind.
 */
export async function sendMedia(
  anki: AnkiConnectClient,
  refs: ReadonlySet<string>,
  files: readonly MediaFile[],
): Promise<{ names: Map<string, string>; left: number }> {
  const byName = new Map(files.map((f) => [f.name, f]));
  const names = new Map<string, string>();
  let left = 0;
  for (const name of refs) {
    const bytes = await byName
      .get(name)
      ?.bytes()
      .catch(() => null);
    const r = bytes ? await send(anki, name, bytes) : { name, sent: false };
    names.set(name, r.name);
    if (!r.sent) left++;
  }
  return { names, left };
}

/** A field with its tags naming the files as Anki has them. */
export function renameMedia(html: string, names: ReadonlyMap<string, string>): string {
  return html.replace(/<img\b[^>]*>|\[sound:[^\]]*\]/gi, (tag) =>
    mediaRefs(tag).reduce((t, ref) => t.replace(ref, () => names.get(ref) ?? ref), tag),
  );
}
