/**
 * What an import from Anki has that is not here yet (spec S66). New words go in as they are. A card
 * that is here, or that went into another one, gets the answers given in Anki since, and is on hold
 * or not as it is there.
 */
import type { CardSchedule } from "@app/core";
import { sameAnswerId } from "@app/core";
import { byCard, changesHold, importedHold } from "./cards-hold.js";
import { ankiKnowsAll } from "./cards-merge.js";
import type { VuurtorenRepository } from "./repository.js";
import type { AppEvent, ImportedHold, ImportedSchedule } from "./types.js";

type Added = Extract<AppEvent, { type: "NativeNotesAdded" }>;
type Brought = Extract<AppEvent, { type: "NativeReviewsAdded" }>;

/** A NativeReviewsAdded event ends at the card that takes it past this many answers. */
const REVIEWS_PER_EVENT = 5000;
/** Cards per event. */
const CARDS_PER_EVENT = 500;

/**
 * The events of an import without what is here already: first the new answers, then the new words.
 * Nothing when the file has nothing new.
 */
export async function newInImport(
  repo: Pick<
    VuurtorenRepository,
    "nativeCollection" | "nativeMerged" | "nativeCardReviews" | "nativeHolds"
  >,
  lang: string,
  events: readonly Added[],
): Promise<(Added | Brought)[]> {
  const col = await repo.nativeCollection(lang, [], { reviews: false });
  const { cards, notes } = await repo.nativeMerged(lang);
  const went = (into: ReadonlyMap<number, number[]>) =>
    new Map([...into].flatMap(([to, from]) => from.map((id): [number, number] => [id, to])));
  const cardMoves = went(cards);
  const noteMoves = went(notes);
  const schedules = new Map(col.cards.map((c) => [c.id, c.schedule]));
  const noteHere = new Set(col.notes.map((n) => n.id));
  /** The card here that a card of the file belongs to. */
  const here = (id: number) => cardMoves.get(id) ?? (schedules.has(id) ? id : undefined);

  const added: Added[] = [];
  for (const e of events) {
    const fresh = e.cards.filter((c) => here(c.id) === undefined);
    const newNotes = e.notes.filter((n) => !noteHere.has(n.id) && !noteMoves.has(n.id));
    if (!fresh.length && !newNotes.length) continue;
    const ids = new Set(fresh.map((c) => c.id));
    added.push({
      type: e.type,
      lang,
      origin: e.origin,
      notes: newNotes,
      cards: fresh,
      ...(e.reviews ? { reviews: e.reviews.filter((r) => ids.has(r.cardId)) } : {}),
    });
  }
  // The note types, decks and media stand in one event of the file, which can be left out.
  const withParts = events.filter((e) => e.notetypes ?? e.decks ?? e.media);
  if (added[0] && withParts.length)
    added[0] = {
      ...added[0],
      notetypes: withParts.flatMap((e) => e.notetypes ?? []),
      decks: withParts.flatMap((e) => e.decks ?? []),
      media: Object.assign({}, ...withParts.map((e) => e.media ?? {})) as Record<string, string>,
    };
  return [...(await newAnswers(repo, lang, events, here, schedules)), ...added];
}

async function newAnswers(
  repo: Pick<VuurtorenRepository, "nativeCardReviews" | "nativeHolds">,
  lang: string,
  events: readonly Added[],
  here: (id: number) => number | undefined,
  schedules: ReadonlyMap<number, CardSchedule | undefined>,
): Promise<Brought[]> {
  const out: Brought[] = [];
  let open: (Brought & { holds: ImportedHold[] }) | undefined;
  const holds = await repo.nativeHolds(lang);
  // A file from Anki without scheduling has every card new and none on hold: that says nothing.
  // Over the connection to Anki the real hold is always read.
  const told = events.some(
    (e) => e.origin === "anki" || e.cards.some((c) => c.schedule ?? c.suspended),
  );
  const inFile = byCard(events.flatMap((e) => (e.origin === "vuurtoren" ? [] : (e.reviews ?? []))));
  /** Card here → the cards of the file for it, which can stand in several events. */
  const files = new Map<number, { origin: Brought["origin"]; cards: Added["cards"] }>();
  for (const { origin, cards } of events) {
    if (origin === "vuurtoren") continue;
    for (const c of cards) {
      const stay = here(c.id);
      if (stay === undefined) continue;
      const file = files.get(stay);
      if (file) file.cards.push(c);
      else files.set(stay, { origin, cards: [c] });
    }
  }
  const list = [...files];
  for (let i = 0; i < list.length; i += CARDS_PER_EVENT) {
    const some = list.slice(i, i + CARDS_PER_EVENT);
    const held = byCard(
      await repo.nativeCardReviews(
        lang,
        some.map(([stay]) => stay),
      ),
    );
    for (const [stay, { origin, cards }] of some) {
      const own = held.get(stay) ?? [];
      const has = new Set(own.map(sameAnswerId));
      const brought = cards.map((card) => {
        const all = inFile.get(card.id) ?? [];
        const reviews = all.filter((r) => {
          const id = sameAnswerId(r);
          return !has.has(id) && !!has.add(id);
        });
        return { card, all, reviews };
      });
      const hold = holds.get(stay)!;
      const inAnki = brought.map(({ card, all }) => importedHold(card, all));
      // A change by hand in Anki is no answer.
      const answered = brought.some((b) => b.reviews.some((r) => r.rating !== 0));
      if (!answered && !(told && changesHold(hold, inAnki))) continue;
      if (!open || open.reviews.length >= REVIEWS_PER_EVENT || open.holds.length >= CARDS_PER_EVENT)
        out.push(
          (open = {
            type: "NativeReviewsAdded",
            lang,
            origin,
            reviews: [],
            schedules: [],
            holds: [],
          }),
        );
      open.holds.push(...inAnki);
      if (!answered) continue;
      const now = schedules.get(stay);
      const before: ImportedSchedule["before"] = now
        ? {
            lastReview: now.lastReview,
            due: now.due,
            stability: now.stability,
            answers: own.length,
          }
        : null;
      const alone = brought.filter((b) => b.all.length).length === 1;
      for (const { card, all, reviews } of brought) {
        if (!reviews.length) continue;
        open.reviews.push(...reviews);
        if (card.schedule)
          open.schedules.push({
            card: card.id,
            schedule: card.schedule,
            ...(alone && ankiKnowsAll(now, own, all) ? { before } : {}),
          });
      }
    }
  }
  return out;
}
