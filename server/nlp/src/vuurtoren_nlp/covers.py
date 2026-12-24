"""The cover that the app gives a text, for the website's ``today.json``.

The rule and the subjects are those of ``apps/web/src/services/coverArtwork.ts``. A test compares
the subjects of the two files.
"""

from __future__ import annotations

import unicodedata
from itertools import groupby

# Artwork sheets in row order. A number points to another tile with the same subject.
# A None tile is an abstract cover.
SHEETS: list[list[str | int | None]] = [
    [
        "fiets fietsen fietser fietstocht rijwiel wielrennen bicycle bike cycling",
        "boom bomen bos oerwoud eik dennenbos forest woods tree oak",
        (
            "stad steden grachtenpand grachtenhuizen stadscentrum brug bruggen huis huizen "
            "utrecht amsterdam rotterdam city town townhouse bridge"
        ),
        "brood broden bakker bakkerij koffie ontbijt coffee bakery bread breakfast",
        "brief brieven envelop enveloppe postbode ansichtkaart letter mail postcard envelope",
        "boot boten schip schepen zeilen zeilboot varen veerboot boat ship sailing ferry",
        "vos vossen vossenhol fox foxes",
        (
            "reis reizen reiziger vakantie koffer koffers luchthaven travel luggage "
            "suitcase holiday airport"
        ),
        None,
        None,
        None,
        None,
    ],
    [
        "kat katten poes poezen kitten kittens cat cats",
        "hond honden puppy puppies dog dogs",
        "vogel vogels vogelhuis zwaluw mus mussen duif uil bird birds swallow owl",
        "muziek muziekles gitaar piano cello viool orkest music guitar orchestra concert",
        "sport sporten voetbal voetballen doelpunt stadion football soccer match",
        (
            "ruimte planeet planeten astronaut raket maan sterren universum space planet "
            "rocket moon saturn"
        ),
        "tuin tuinen tuinieren bloem bloemen tulp tulpen garden gardening tulip flowers",
        (
            "weerbericht regen regenbui regenachtig regenachtige storm onweer wolken mist "
            "hagel weather thunder rain rainy stormy"
        ),
        (
            "school klas klaslokaal leraar docent leerling leerlingen classroom teacher "
            "students homework"
        ),
        "werk werken kantoor collega vergadering baan office colleague meeting job",
        "theater toneel toneelstuk acteur acteurs actrice podium theatre stage acting",
        "trein treinen spoor spoorweg perron station train trains railway platform",
    ],
    [
        (
            "gezondheid dokter arts ziekenhuis verpleegkundige medicijn patiënt patiënten "
            "gezondheidszorg healthcare hospital doctor medicine"
        ),
        "berg bergen bergtop alp alpen bergtocht klimmen mountain mountains summit",
        (
            "tovenaar tovenares magie magisch heks draak draken spreuk fantasy magic wizard "
            "witch dragon"
        ),
        (
            "mysterie raadsel detective speurder onderzoek aanwijzing verdwijning mystery "
            "clue disappearance"
        ),
        (
            "geschiedenis kasteel kastelen ridder ridders middeleeuwen archeologie history "
            "castle knight medieval"
        ),
        (
            "markt markten marktkraam winkel winkels boodschappen boodschappenlijst market "
            "shopping groceries shop"
        ),
        (
            "computer computers robot robots internet technologie chip programmeren "
            "technology robotics coding"
        ),
        "boek boeken bibliotheek boekwinkel boekenkast schrijver lezen library book books author",
        (
            "feest feesten verjaardag bruiloft slingers viering kerstfeest party birthday "
            "wedding celebration"
        ),
        (
            "vriend vriendschap vrienden vriendin helpen hulp buur buren friendship friends "
            "kindness neighbour"
        ),
        "strand zee duinen badplaats kust schelp zonnebaden beach coast seaside",
        "koken keuken recept recepten kookboek maaltijd pan soep cooking kitchen recipe soup",
    ],
    [
        (
            "dinosaurus dinosaurussen dino dinos fossiel fossielen prehistorie dinosaur "
            "dinosaurs prehistoric fossil"
        ),
        (
            "insect insecten kever kevers mier mieren spin spinnen vlinder libel insect "
            "beetle spider butterfly"
        ),
        "winter sneeuw sneeuwvlok vriezen schaatsen ijs sneeuwpop snow ice snowflake",
        (
            "onderwater duiken duiker koraal kwal kwallen octopus onderzeeër onderzeeer "
            "underwater diving jellyfish coral submarine"
        ),
        None,
        None,
        None,
        None,
        None,
        None,
        None,
        None,
    ],
    [
        0,
        1,
        2,
        3,
        4,
        5,
        7,
        12,
        15,
        17,
        23,
        26,
    ],
    [
        "schaken schaak schaakstuk schaakbord schaakmat chess",
        (
            "horloge horloges zakhorloge klok klokken klokkenmaker wekker pocketwatch "
            "timepiece stopwatch clock"
        ),
        (
            "schilder schilderen schilderij schilderijen schilders penseel palet "
            "schilderkunst painting painter paintbrush"
        ),
        (
            "fotografie fotograaf fotograferen camera fototoestel fotoalbum photograph "
            "photography photographer"
        ),
        "boerderij boer boeren boerin akker akkers tractor landbouw stal farm farming farmer barn",
        (
            "spook spoken spookhuis geest geesten geestverschijning griezelverhaal ghost "
            "haunted haunting"
        ),
        "vulkaan vulkanen lava magma vulkaanuitbarsting krater volcano volcanic eruption",
        (
            "vliegtuig vliegtuigen piloot piloten luchtvaart propeller zweefvliegtuig "
            "vliegtuigje airplane aviation aircraft pilot"
        ),
        None,
        None,
        None,
        None,
    ],
]


def _words(text: str) -> set[str]:
    normal = unicodedata.normalize("NFC", text.lower())
    return {"".join(run) for letters, run in groupby(normal, str.isalpha) if letters}


_TILES = [tile for sheet in SHEETS for tile in sheet]
_SUBJECTS = [(i, _words(t)) for i, t in enumerate(_TILES) if isinstance(t, str)]
_PATTERNS = [i for i, t in enumerate(_TILES) if t is None]


def _hash(text_id: str) -> int:
    value = 0
    for char in text_id:
        value = (value * 31 + ord(char)) & 0xFFFFFFFF
    return value


def cover_for(text_id: str, title: str, opening: str) -> int:
    """The number of the cover: its sheet times 12, plus its place on the sheet."""
    in_title = _words(title)
    in_body = _words(opening[:800])
    number = _hash(text_id)
    abstract = _PATTERNS[number % len(_PATTERNS)]
    scores = [
        (len(words & in_title) * (len(in_body) + 1) + len(words & in_body), tile)
        for tile, words in _SUBJECTS
    ]
    best = max(score for score, _ in scores)
    winners = [tile for score, tile in scores if score == best]
    # Two subjects that fit as well as each other give an abstract cover, as in the app.
    if best == 0 or len(winners) > 1:
        return abstract
    same = [winners[0], *(i for i, t in enumerate(_TILES) if t == winners[0])]
    return same[number % len(same)]
