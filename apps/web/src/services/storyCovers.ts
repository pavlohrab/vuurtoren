/**
 * The cover of a bundled story is a drawing: one tile of the cover artwork (coverArtwork.ts),
 * found by its slug, so it is the same everywhere and on every device and nothing is stored for
 * it. No two stories of a level share one. `credits.json` credits the pictures in
 * `content/stories/covers`, which the reader names under the story.
 */
import credits from "../../../../content/stories/covers/credits.json";

/** A new story needs a line here; storyCovers.test.ts asks for it. */
const ART: Record<string, number> = {
  // A1
  "de-koe-op-de-toren": 28,
  "klaas-vaak": 26,
  "sint-maarten": 32,
  "de-dokter-uit-amsterdam": 45,
  "de-nieuwe-kleren-van-de-koning": 68,
  "de-zilveren-schaatsen": 38,
  "de-eerste-fiets": 0,
  "de-kaasmarkt": 29,
  "de-kat-van-iedereen": 12,
  "de-verkeerde-trein": 23,
  // A2
  "de-witte-wieven": 26,
  "het-vrouwtje-van-stavoren": 8,
  "jan-van-schaffelaar": 10,
  "de-kleine-johannes": 37,
  "de-steenhouwer": 25,
  "op-hoop-van-zegen": 53,
  "de-elfstedentocht": 11,
  "de-laatste-bakker": 3,
  "de-vuurtoren-van-texel": 5,
  "het-rijexamen": 7,
  // B1
  "de-boekenkist": 43,
  "de-kat-en-de-wieg": 55,
  "de-vliegende-hollander": 53,
  "de-jongen-en-de-dijk": 34,
  "het-pak-van-sjaalman": 3,
  "kees-de-jongen": 2,
  "de-vrijmarkt": 70,
  "de-zeehond": 47,
  "het-kamertje": 9,
  nachtdienst: 24,
  // B2
  "het-verdronken-land-van-saeftinghe": 11,
  "eline-vere": 42,
  "saidjah-en-adinda": 40,
  "de-tolk": 2,
  "het-huis-aan-de-wierde": 50,
};

/** A bundled story's drawing; undefined for another text. */
export function storyArt(slug: string | null | undefined): number | undefined {
  return slug ? ART[slug] : undefined;
}

export interface CoverPicture {
  imageUrl: string | null;
  artwork?: number;
  /** The chosen picture is still being read: show nothing in its place. */
  waiting?: true;
}

/**
 * The one choice of what is on a cover: the picture the person chose, else the story's drawing,
 * else the text's own artwork (without it, TextCover draws the title).
 */
export function coverPicture(
  /** The chosen picture's URL; null without one, undefined while it loads. */
  chosen: string | null | undefined,
  slug: string | null | undefined,
  own?: number,
): CoverPicture {
  if (chosen === undefined) return { imageUrl: null, waiting: true };
  if (chosen) return { imageUrl: chosen };
  const artwork = storyArt(slug) ?? own;
  return artwork === undefined ? { imageUrl: null } : { imageUrl: null, artwork };
}

export interface CoverCredit {
  work: string;
  author: string;
  licence: string;
  licence_url?: string;
  source_url?: string;
}

/** Where a story's cover comes from, for its credit line. */
export function storyCoverCredit(slug: string | null | undefined): CoverCredit | undefined {
  return slug ? (credits as Record<string, CoverCredit>)[slug] : undefined;
}
