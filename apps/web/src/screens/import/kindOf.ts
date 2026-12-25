import type { Draft } from "./draft.js";

/** What the one field of Add text on a computer holds: a single web address, or a text. */
export function kindOf(text: string): "url" | "paste" {
  const t = bare(text);
  if (!t || /\s/.test(t)) return "paste";
  return (WITH_SCHEME.test(t) || WWW.test(t) || WITH_PATH.test(t)) && siteOf(t) ? "url" : "paste";
}

/** Not "https://nos", which is still being typed. */
const WITH_SCHEME = /^https?:\/\/([^/?#.]+\.[^/?#]|[^/?#]+\/.)/i;
const WWW = /^www\.[^/?#.]+\.[^/?#]/i;
/**
 * Without https:// it needs www or a path, so that "huis.De" stays a text. Its last part is letters,
 * and not a word with a capital: "1.5/2" and "Ja.Nee/Misschien" are texts.
 */
const WITH_PATH = /^([\w-]+\.)+([a-z]{2,}|[A-Z]{2,}|xn--[\w-]+)(:\d+)?\//;

/** A link is often copied with the brackets around it. */
const bare = (text: string) => text.trim().replace(/^(?:\((\S*)\)|<(\S*)>|\[(\S*)\])$/, "$1$2$3");

/** The address to fetch: one typed without https:// gets it. */
export function asLink(text: string): string {
  const t = bare(text);
  return /^https?:\/\//i.test(t) ? t : `https://${t}`;
}

/** The site of a link, without www. Empty when it can't be an address. */
export function siteOf(text: string): string {
  try {
    return new URL(asLink(text)).hostname.replace(/^www\./, "");
  } catch {
    return "";
  }
}

/** What a dropped or chosen file is, by its type or its name. Null: Vuurtoren can't open it. */
export function fileKind({ name, type }: Pick<File, "name" | "type">): FileKind | null {
  if (type === "application/pdf" || /\.pdf$/i.test(name)) return "pdf";
  if (type.startsWith("image/") || /\.(jpe?g|png|webp|gif|bmp|tiff?|heic|heif|avif)$/i.test(name))
    return "image";
  return /\.(apkg|colpkg)$/i.test(name) ? "deck" : null;
}
export type FileKind = "pdf" | "image" | "deck";

export type FieldSlot = "content" | "url";
export type SheetPart =
  | { part: "field"; slot: FieldSlot }
  | { part: "file"; slot: "pdfFile" | "imageFile" }
  | { part: "story" };

/**
 * What the sheet shows of what was typed and chosen, which a narrow window has in five tabs.
 * `asked` is the tab in the address, `edited` the one that the field was last typed in, `behind`
 * what the field held when a file took its place.
 */
export function partOf(
  d: Pick<Draft, "content" | "url" | "pdfFile" | "imageFile">,
  asked: "paste" | "url" | "pdf" | "image" | "story",
  edited: FieldSlot | null,
  behind: FieldSlot = "content",
): SheetPart {
  if (asked === "story") return { part: "story" };
  const nothing = !d.content && !d.url && !edited;
  const pdf = { part: "file", slot: "pdfFile" } as const;
  const image = { part: "file", slot: "imageFile" } as const;
  const file = asked === "pdf" || asked === "image";
  if (d.pdfFile && asked === "pdf") return pdf;
  if (d.imageFile && (file || nothing)) return image;
  if (d.pdfFile && file) return pdf;
  if (d.pdfFile && nothing) return pdf;
  if (edited) return { part: "field", slot: edited };
  const first = asked === "url" || (file && behind === "url") ? "url" : "content";
  const other = first === "url" ? "content" : "url";
  return { part: "field", slot: !d[first] && d[other] ? other : first };
}
