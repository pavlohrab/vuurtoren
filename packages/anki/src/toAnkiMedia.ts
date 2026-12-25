/** The learner's own pictures and sounds on their way to Anki (Move to Anki). */
import { type AnkiConnectClient, AnkiConnectError } from "./client.js";
import { NOTE_TYPE, PICTURE_FIELD } from "./note.js";

export interface MediaFile {
  name: string;
  /** Null when this device does not have the file. */
  bytes: () => Promise<Uint8Array | null>;
}

/** Anki said no to this one request. When it can't be reached, the whole move stops instead. */
function refusedOnly(e: unknown): void {
  const kind = e instanceof AnkiConnectError ? e.kind : "api";
  if (kind === "network" || kind === "timeout" || kind === "forbidden") throw e;
}

/** Where the tags go, the first one that shows: a "Vuurtoren Word" made earlier has no Picture. */
const PLACES = [PICTURE_FIELD, "Source", "SentenceTranslation", "Gloss"] as const;

/** The field of Vuurtoren's note type in Anki that shows pictures and sounds on the card. */
export async function mediaField(anki: AnkiConnectClient): Promise<string | null> {
  // Per card type: the fields on the front and those on the back.
  const cards = await anki
    .invoke<Record<string, string[][]>>("modelFieldsOnTemplates", { modelName: NOTE_TYPE })
    .catch(refusedOnly);
  const shown = new Set(Object.values(cards ?? {}).flat(2));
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
    } catch (e) {
      refusedOnly(e);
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
    } catch (e) {
      refusedOnly(e);
      return { name: filename, sent: false };
    }
  }
  return { name: own, sent: false };
}

/** Whether Anki has no file with this name. */
async function isFree(anki: AnkiConnectClient, filename: string): Promise<boolean> {
  const there = await anki
    .invoke<string | false>("retrieveMediaFile", { filename })
    .catch(refusedOnly);
  return there === false;
}

/**
 * Sends the files that the notes name (`refs`). `names` has the name of each file in Anki, or null
 * when Vuurtoren does not have the file and Anki can have another one with that name. `left` says
 * how many files stayed behind.
 */
export async function sendMedia(
  anki: AnkiConnectClient,
  refs: ReadonlySet<string>,
  files: readonly MediaFile[],
): Promise<{ names: Map<string, string | null>; left: number }> {
  const byName = new Map(files.map((f) => [f.name, f]));
  const names = new Map<string, string | null>();
  let left = 0;
  for (const name of refs) {
    const bytes = await byName
      .get(name)
      ?.bytes()
      .catch(() => null);
    const r = bytes
      ? await send(anki, name, bytes)
      : { name: (await isFree(anki, name)) ? name : null, sent: false };
    names.set(name, r.name);
    if (!r.sent) left++;
  }
  return { names, left };
}

/** A field with its tags naming the files as Anki has them. A tag whose file is null goes. */
export function renameMedia(html: string, names: ReadonlyMap<string, string | null>): string {
  let left = false;
  const out = html.replace(/<img\b[^>]*>|\[sound:[^\]]*\]/gi, (tag) => {
    // Only the name of the file, as `mediaRefs` finds it: alt and title can say the same.
    const [, before, ref] =
      /^(\[sound:\s*)([^\]]+)/i.exec(tag) ?? /^(<img[^>]+src=["']?)([^"'>]+)/i.exec(tag) ?? [];
    if (before === undefined || ref === undefined) return tag;
    const name = names.get(ref.trim());
    if (name === undefined) return tag;
    if (name !== null) return before + name + tag.slice(before.length + ref.length);
    left = true;
    return "";
  });
  return left ? out.trim() : out;
}
