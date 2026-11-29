import type { TextSummary } from "@app/db";

// The four artwork sheets, in row order. A null tile is an abstract cover.
const SHEETS = [
  [
    "fiets fietsen fietser fietstocht rijwiel wielrennen bicycle bike cycling",
    "boom bomen bos oerwoud eik dennenbos forest woods tree oak",
    "stad steden grachtenpand grachtenhuizen stadscentrum brug bruggen huis huizen utrecht amsterdam rotterdam city town townhouse bridge",
    "brood broden bakker bakkerij koffie ontbijt coffee bakery bread breakfast",
    "brief brieven envelop enveloppe postbode ansichtkaart letter mail postcard envelope",
    "boot boten schip schepen zeilen zeilboot varen veerboot boat ship sailing ferry",
    "vos vossen vossenhol fox foxes",
    "reis reizen reiziger vakantie koffer koffers luchthaven travel luggage suitcase holiday airport",
    null,
    null,
    null,
    null,
  ],
  [
    "kat katten poes poezen kitten kittens cat cats",
    "hond honden puppy puppies dog dogs",
    "vogel vogels vogelhuis zwaluw mus mussen duif uil bird birds swallow owl",
    "muziek muziekles gitaar piano cello viool orkest music guitar orchestra concert",
    "sport sporten voetbal voetballen doelpunt stadion football soccer match",
    "ruimte planeet planeten astronaut raket maan sterren universum space planet rocket moon saturn",
    "tuin tuinen tuinieren bloem bloemen tulp tulpen garden gardening tulip flowers",
    "weer weerbericht regen regenbui regenachtig regenachtige storm onweer wolken mist hagel weather thunder rain rainy stormy",
    "school klas klaslokaal leraar docent leerling leerlingen classroom teacher students homework",
    "werk werken kantoor collega vergadering baan office colleague meeting job",
    "theater toneel toneelstuk acteur acteurs actrice podium theatre stage acting",
    "trein treinen spoor spoorweg perron station train trains railway platform",
  ],
  [
    "gezondheid dokter arts ziekenhuis verpleegkundige medicijn patiënt patiënten gezondheidszorg healthcare hospital doctor medicine",
    "berg bergen bergtop alp alpen bergtocht klimmen mountain mountains summit",
    "tovenaar tovenares magie magisch heks draak draken spreuk fantasy magic wizard witch dragon",
    "mysterie raadsel detective speurder onderzoek aanwijzing verdwijning mystery clue disappearance",
    "geschiedenis kasteel kastelen ridder ridders middeleeuwen archeologie history castle knight medieval",
    "markt markten marktkraam winkel winkels boodschappen boodschappenlijst market shopping groceries shop",
    "computer computers robot robots internet technologie chip programmeren technology robotics coding",
    "boek boeken bibliotheek boekwinkel boekenkast schrijver lezen library book books author",
    "feest feesten verjaardag bruiloft slingers viering kerstfeest party birthday wedding celebration",
    "vriend vriendschap vrienden vriendin helpen hulp buur buren friendship friends kindness neighbour",
    "strand zee duinen badplaats kust schelp zonnebaden beach coast seaside",
    "koken keuken recept recepten kookboek maaltijd pan soep cooking kitchen recipe soup",
  ],
  [
    "dinosaurus dinosaurussen dino dinos fossiel fossielen prehistorie dinosaur dinosaurs prehistoric fossil",
    "insect insecten kever kevers mier mieren spin spinnen vlinder libel insect beetle spider butterfly",
    "winter sneeuw sneeuwvlok vriezen schaatsen ijs sneeuwpop snow ice snowflake",
    "onderwater duiken duiker koraal kwal kwallen octopus onderzeeër onderzeeer underwater diving jellyfish coral submarine",
    null,
    null,
    null,
    null,
    null,
    null,
    null,
    null,
  ],
];

const wordsIn = (text: string): Set<string> =>
  new Set(
    text
      .toLowerCase()
      .normalize("NFC")
      .match(/\p{L}+/gu) ?? [],
  );
const subjects = SHEETS.flat().flatMap((words, tile) =>
  words === null ? [] : [{ tile, words: [...wordsIn(words)] }],
);
const patterns = SHEETS.flat().flatMap((words, tile) => (words === null ? [tile] : []));

function abstractCover(id: string): number {
  let hash = 0;
  for (const char of id) hash = (Math.imul(hash, 31) + char.charCodeAt(0)) >>> 0;
  return patterns[hash % patterns.length]!;
}

export function coverArtworkFor(
  text: Pick<TextSummary, "id" | "title" | "sourceKind" | "sourceRef">,
  opening = "",
): { coverArtwork?: number } {
  if (!["ai", "paste", "url", "pdf", "image"].includes(text.sourceKind)) return {};
  if (/^(story|course|talk):/.test(text.sourceRef ?? "")) return {};

  const title = wordsIn(text.title);
  const body = wordsIn(opening.slice(0, 800));
  const titleWeight = body.size + 1;
  let best = abstractCover(text.id);
  let bestScore = 0;
  let tied = false;

  for (const subject of subjects) {
    let score = 0;
    for (const word of subject.words) {
      if (title.has(word)) score += titleWeight;
      if (body.has(word)) score++;
    }
    if (score === bestScore && score > 0) tied = true;
    if (score > bestScore) {
      best = subject.tile;
      bestScore = score;
      tied = false;
    }
  }

  return { coverArtwork: tied ? abstractCover(text.id) : best };
}
