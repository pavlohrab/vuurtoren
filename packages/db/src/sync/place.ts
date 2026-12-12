/**
 * The place a device syncs through, as the user chose it in the setup list: their own server,
 * their computer (Connect a phone), a folder they already sync, or a WebDAV address. Messages
 * name it this way instead of one word for all four.
 */
export type PlaceKind = "server" | "computer" | "folder" | "webdav";

type Form = "the" | "this" | "in";

const NAMES: Record<PlaceKind, Record<Form, string>> = {
  server: { the: "your server", this: "this server", in: "on this server" },
  computer: { the: "your computer", this: "your computer", in: "on your computer" },
  folder: { the: "the folder", this: "this folder", in: "in this folder" },
  webdav: { the: "the WebDAV address", this: "this WebDAV address", in: "at this WebDAV address" },
};

/**
 * The place in a sentence: "the" names it ("Cannot reach your server"), "this" points at the
 * one being set up ("This server already holds…"), "in" places something there ("no data in
 * this folder"). A capital form ("The", "This") starts a sentence.
 */
export function placeName(kind: PlaceKind, form: Form | Capitalize<Form> = "the"): string {
  const name = NAMES[kind][form.toLowerCase() as Form];
  return form === form.toLowerCase() ? name : name[0]!.toUpperCase() + name.slice(1);
}
