"""Hand-labelled Dutch sentences for the grammar detectors (own sentences, no textbook text).

``CASES[topic] = (positives, negatives)``: every positive must produce a hit for ``topic``, no
negative may. Negatives are chosen to be tempting (same words, different construction).
"""

CASES: dict[str, tuple[list[str], list[str]]] = {
    "inversion": (
        [
            "Morgen ga ik naar school.",
            "Gisteren kocht hij een nieuwe fiets.",
            "Na het eten wassen wij af.",
            "Op zaterdag bezoekt zij haar oma.",
            "Daarom heb ik de brief niet gelezen.",
        ],
        [
            "Ik ga morgen naar school.",
            "Hij kocht gisteren een nieuwe fiets.",
            "Waar woon jij?",
            "Ik bel je morgen op.",
            "Er staat een kat op het dak.",
            "Dit is Toms fiets.",
            "Wat is de wereld toch klein!",
        ],
    ),
    "questions": (
        [
            "Waar woon jij?",
            "Wat wil je drinken?",
            "Heb jij honger?",
            "Waarom komt hij niet?",
            "Kunnen wij morgen afspreken?",
        ],
        [
            "Ik weet niet waar hij woont.",
            "Hij vroeg wat ik wilde drinken.",
            "Je hebt honger.",
            "Wij gaan morgen naar het strand.",
        ],
    ),
    "subordinate-clauses": (
        [
            "Ik blijf thuis omdat het regent.",
            "Ik denk dat hij morgen komt.",
            "Als ik moe ben, ga ik slapen.",
            "Zij zegt dat zij het boek heeft gelezen.",
            "Hij bleef thuis terwijl zijn vrouw naar het werk ging.",
        ],
        [
            "Hij komt morgen.",
            "Ik blijf thuis, want het regent.",
            "Hij is groter dan zijn broer.",
            "Wij eten en daarna gaan wij wandelen.",
        ],
    ),
    "separable-verbs": (
        [
            "Hij belt zijn moeder op.",
            "Zij kwam gisteren aan in Amsterdam.",
            "Ik sta elke dag om zeven uur op.",
            "Wij ruimen de kamer op.",
        ],
        [
            "Ik heb mijn moeder opgebeld.",
            "Hij loopt op straat.",
            "Zij is vandaag thuis.",
            "Zij wonen in Amsterdam.",
            "Hij wil zijn moeder opbellen.",
        ],
    ),
    "perfect-tense": (
        [
            "Gisteren heb ik de kinderen gezien.",
            "Zij zijn naar huis gegaan.",
            "Wij hebben de hele avond gewerkt.",
            "Hij is gisteren in Rotterdam aangekomen.",
            "Ik heb een boek gekocht.",
        ],
        [
            "Ik lees een boek.",
            "Het huis is gebouwd door een bekende architect.",
            "Hij heeft veel geld.",
            "Zij zijn erg blij.",
        ],
    ),
    "modal-verbs": (
        [
            "Ik wil morgen naar de markt gaan.",
            "Je moet nu naar bed gaan.",
            "Kunnen jullie ons helpen?",
            "Hij mag hier niet roken.",
            "Wij moeten dit werk vandaag afmaken.",
        ],
        [
            "Ik wil water.",
            "Ik ga morgen naar de markt.",
            "Hij kan het niet.",
            "Zij heeft veel geld.",
        ],
    ),
    "imperfect-tense": (
        [
            "Zij liep elke dag naar school.",
            "Hij vergat zijn tas.",
            "Wij woonden vroeger in Utrecht.",
            "Het was een mooie dag.",
        ],
        [
            "Zij loopt elke dag naar school.",
            "Hij heeft zijn tas vergeten.",
            "Wij wonen in Utrecht.",
            "Hij zal zijn tas vergeten.",
        ],
    ),
    "future": (
        [
            "Ik zal morgen komen.",
            "Wij gaan volgend jaar verhuizen.",
            "Het gaat regenen.",
            "Zij zullen de brief morgen sturen.",
        ],
        [
            "Ik ga naar huis.",
            "Hij komt morgen.",
            "Ik kan morgen komen.",
            "Wij zijn gisteren verhuisd.",
            "Hij ging naar huis.",
            "Ik zou graag koffie willen.",
        ],
    ),
    "reflexive-verbs": (
        [
            "Hij heeft zich gisteren verslapen.",
            "Wij wassen ons elke ochtend.",
            "Zij herinnert zich haar eerste dag nog goed.",
            "Ik wil me even omkleden.",
        ],
        [
            "Hij ziet haar elke dag.",
            "Ik zie je morgen.",
            "Hij geeft ons een boek.",
            "Jij kent mijn vader.",
            "Je zult je bananen eten.",
        ],
    ),
    "om-te-infinitive": (
        [
            "Hij vergat om zijn tas mee te nemen.",
            "Het is te laat om te gaan.",
            "Ik ga naar de winkel om brood te kopen.",
            "Zij leert Nederlands om hier te kunnen werken.",
        ],
        [
            "De les begint om negen uur.",
            "Ik probeer het huis te verkopen.",
            "Het is te groot.",
        ],
    ),
    "te-infinitive": (
        [
            "Ik probeer het huis te verkopen.",
            "Zij begint een brief te schrijven.",
            "Hij weigerde mij te helpen.",
            "Het is leuk jou te zien.",
        ],
        [
            "Het is te groot.",
            "Hij gaat om brood te kopen.",
            "Wij moeten dit werk afmaken.",
        ],
    ),
    "adjective-inflection": (
        [
            "Het is een mooie dag.",
            "Het meisje heeft een kleine hond.",
            "Wij wonen in een groot huis.",
            "De oude man loopt langzaam.",
        ],
        [
            "Het huis is groot.",
            "De dag was mooi.",
            "Hij is erg moe.",
        ],
    ),
    "comparison": (
        [
            "Hij is groter dan zijn broer.",
            "Dit is het mooiste huis van de straat.",
            "Zij loopt sneller dan ik.",
            "Deze tas is duurder dan die.",
        ],
        [
            "Hij is groot.",
            "Ik wil meer koffie.",
            "Dit is de eerste keer.",
            "Je zult jaloers zijn.",
            "Toronto heette vroeger Fort York.",
        ],
    ),
    "negation": (
        [
            "Ik ga niet naar huis.",
            "Ik heb geen tijd.",
            "Hij komt vandaag niet.",
            "Zij hebben geen auto.",
        ],
        [
            "Ik ga naar huis.",
            "Ik heb tijd.",
            "Hij is er.",
        ],
    ),
    "demonstratives": (
        [
            "Dit boek is mooi.",
            "Die tas is van mij.",
            "Ik wil deze appels kopen.",
            "Dat huis is te duur.",
        ],
        [
            "Ik denk dat hij komt.",
            "Het boek dat ik las, was dik.",
            "De man die daar staat, is mijn buurman.",
        ],
    ),
    "er": (
        [
            "Er staat een kat op het dak.",
            "Ik heb er twee.",
            "Ik denk er niet aan.",
            "Zij woont er al jaren.",
        ],
        [
            "Hij is groter dan zijn broer.",
            "Ik ga naar huis.",
            "Dat is mooier.",
        ],
    ),
    "relative-pronouns": (
        [
            "Het boek dat ik las, was erg dik.",
            "De man die daar staat, is mijn buurman.",
            "Dit is de vrouw die hier woont.",
            "Alles wat hij zegt, is waar.",
        ],
        [
            "Ik denk dat hij komt.",
            "Die man is mijn buurman.",
            "Ik weet waar hij woont.",
            "We boffen dat het weer zo mooi is.",
        ],
    ),
    "diminutives": (
        [
            "Het meisje heeft een hondje.",
            "Ik wil een koekje en een kopje thee.",
            "Zij kocht een boekje.",
            "Het kindje slaapt.",
        ],
        [
            "De hond slaapt.",
            "Ik drink koffie.",
            "De oranje auto staat hier.",
        ],
    ),
    "plural-nouns": (
        [
            "De kinderen spelen buiten.",
            "Ik heb twee katten.",
            "Hij leest de boeken.",
            "Wij kopen appels en peren.",
        ],
        [
            "Het kind speelt buiten.",
            "Ik heb een kat.",
            "Hij leest het boek.",
        ],
    ),
    "imperative": (
        [
            "Kom hier!",
            "Open het raam, alsjeblieft.",
            "Doe de deur dicht.",
            "Wees stil.",
        ],
        [
            "Ik open het raam.",
            "Kom jij morgen?",
            "Hij komt hier.",
            "Gisteren liep ik naar huis.",
        ],
    ),
    "indirect-speech": (
        [
            "Hij zei dat hij moe was.",
            "Zij vertelde dat zij naar Spanje ging.",
            "Ik denk dat het morgen regent.",
            "Hij vroeg of ik kwam.",
        ],
        [
            "Hij zei: ik ben moe.",
            "Ik blijf thuis omdat het regent.",
            "Het boek dat ik las, was dik.",
        ],
    ),
    "conjunctions": (
        [
            "Ik ben moe, maar ik blijf werken.",
            "Zij liep naar school en hij fietste naar zijn werk.",
            "Ik blijf thuis, want ik ben ziek.",
        ],
        [
            "Ik blijf thuis omdat ik ziek ben.",
            "Ik eet brood en kaas.",
            "Hij is arm maar gelukkig.",
        ],
    ),
    "past-perfect": (
        [
            "Hij had het boek al gelezen.",
            "Toen ik aankwam, was de trein al vertrokken.",
            "Wij hadden die film nog nooit gezien.",
            "Zij zei dat ze haar sleutels had verloren.",
        ],
        [
            "Hij heeft het boek gelezen.",
            "Hij had geen tijd.",
            "De winkel was gesloten.",
            "Ik had het moeten weten.",
        ],
    ),
    "conditional": (
        [
            "Ik zou graag een kopje koffie willen.",
            "Wat zou jij doen?",
            "Als ik rijk was, zou ik een boot kopen.",
            "Zij zei dat ze morgen zou komen.",
        ],
        [
            "Ik zal je morgen bellen.",
            "Ik wil graag koffie.",
            "Ik zou het anders gedaan hebben.",
        ],
    ),
    "conditional-perfect": (
        [
            "Ik zou het anders gedaan hebben.",
            "Zonder jou zouden we de weg niet hebben gevonden.",
            "Hij zou eerder gekomen zijn, maar de bus was te laat.",
        ],
        [
            "Ik zou graag komen.",
            "Ik heb het anders gedaan.",
            "Hij zal wel gekomen zijn.",
        ],
    ),
    "passive": (
        [
            "Het huis wordt volgend jaar verkocht.",
            "De brief werd gisteren verstuurd.",
            "Mijn fiets moet worden gerepareerd.",
            "Dit huis is in 1900 door mijn opa gebouwd.",
            "Het boek is door een bekende schrijver geschreven.",
        ],
        [
            "Hij wordt morgen dertig.",
            "Zij heeft de brief verstuurd.",
            "De winkel is gesloten.",
            "Er wordt vanavond gedanst.",
        ],
    ),
    "impersonal-passive": (
        [
            "Er wordt vanavond gedanst.",
            "Er werd die avond hard gelachen.",
            "In de keuken wordt gekookt.",
        ],
        [
            "Het huis wordt verkocht.",
            "Er moet nog meer gedaan worden.",
            "Er staat een kat op het dak.",
        ],
    ),
    "verb-clusters": (
        [
            "Zij heeft niet kunnen komen.",
            "Ik weet dat hij het had moeten doen.",
            "Ik heb hem zien vallen.",
            "Wij hebben lang moeten wachten.",
        ],
        [
            "Zij heeft niet gekund.",
            "Ik heb hem gezien.",
            "Hij heeft veel te doen.",
            "Wij moeten lang wachten.",
        ],
    ),
    "progressive": (
        [
            "Wij zijn aan het eten.",
            "Hij was de auto aan het wassen.",
            "Ik ben nog aan het lezen.",
            "Mijn broer is een nieuwe kast aan het bouwen.",
        ],
        [
            "Het eten is klaar.",
            "Ik denk aan het examen.",
            "Hij werkt aan het boek.",
            "Ik ben door het park gelopen.",
            "Hij is aan het werk.",
        ],
    ),
    "possessive-pronouns": (
        [
            "Dat is mijn fiets.",
            "Hij heeft haar boek gelezen.",
            "Onze buren zijn erg aardig.",
            "Is dit uw jas?",
        ],
        [
            "Ik zie haar morgen.",
            "Zij zijn erg blij.",
            "Die fiets is van mij.",
        ],
    ),
    "conditional-inversion": (
        [
            "Had je gebeld, dan was ik gekomen.",
            "Heb je vragen, dan kun je mij bellen.",
            "Komt hij niet, dan gaan wij alleen.",
        ],
        [
            "Had je gebeld?",
            "Als het regent, dan blijven we thuis.",
            "Heb geduld, het komt goed.",
        ],
    ),
    "pronominal-adverbs": (
        [
            "Daar heb ik niet aan gedacht.",
            "Waarmee schrijf je?",
            "Ik denk er vaak aan.",
            "Daar ben ik het niet mee eens.",
            "Hij praat er graag over.",
        ],
        [
            "Waarom kom je niet?",
            "Daarna gingen we naar huis.",
            "Ze zien er gelukkig uit.",
            "De bus komt eraan.",
            "Er staat een kat op het dak.",
        ],
    ),
    "position-verbs": (
        [
            "Het boek ligt op de tafel.",
            "Hij zit te lezen.",
            "De jas hangt aan de kapstok.",
            "Er staat een fiets voor de deur.",
        ],
        [
            "Het ligt aan jou.",
            "Hij staat op.",
            "Het huis staat in brand.",
            "Ik weet wie hier achter zit.",
        ],
    ),
    "laten": (
        [
            "Ik laat mijn fiets repareren.",
            "Laten we gaan.",
            "Ik heb hem laten gaan.",
            "Zij liet de hond buiten spelen.",
        ],
        [
            "Laat me met rust.",
            "Ik laat het licht aan.",
            "Hij verliet het huis.",
        ],
    ),
    "verbs-with-prepositions": (
        [
            "Ik wacht op de bus.",
            "Wij praten over het weer.",
            "Ik ben trots op jou.",
            "Zij houdt van muziek.",
            "Ik denk er vaak aan.",
        ],
        [
            "Ik wacht op het station.",
            "Hij denkt dat het regent.",
            "Zij houdt het boek vast.",
        ],
    ),
    "niet-position": (
        [
            "Het mes is niet scherp.",
            "Ik woon niet in Amsterdam.",
            "Ik zie de man niet.",
            "Ik begrijp dat woord niet.",
        ],
        [
            "Hij komt niet.",
            "Ik heb geen tijd.",
            "Daar ben ik het niet mee eens.",
        ],
    ),
    "inseparable-prefixes": (
        [
            "Zij heeft de rekening betaald.",
            "Ik begrijp het probleem.",
            "Wij hebben Maria gisteren ontmoet.",
            "Hij vertelt een verhaal.",
        ],
        [
            "Ik heb bepaalde rechten.",
            "Hij belt zijn moeder op.",
            "Ik geef haar een boek.",
        ],
    ),
    "modal-particles": (
        [
            "Kom maar binnen.",
            "Kun je even helpen?",
            "Kijk eens!",
            "Dat is goed, hoor.",
            "Je komt toch?",
        ],
        [
            "Hij is even groot als zijn broer.",
            "Ik heb maar twee euro.",
            "Hij kwam toch.",
            "Ik wil wel, maar ik kan niet.",
        ],
    ),
    "object-pronouns": (
        [
            "Ik zie hem morgen.",
            "Ik geef haar een boek.",
            "Zij wacht op mij.",
            "Ik bel hen morgen.",
        ],
        [
            "Zij wast zich.",
            "Ik voel mij moe.",
            "Ik was mijn haar.",
            "Hij leest haar boek.",
        ],
    ),
    "personal-pronouns": (
        [
            "Wij wonen in Utrecht.",
            "Hij werkt in een winkel.",
            "Morgen komen jullie bij ons eten.",
            "Ik lees graag.",
        ],
        [
            "Het is leuk om te zwemmen.",
            "Mijn moeder ziet hem morgen.",
            "Dat is haar fiets.",
            "Die man woont hier.",
        ],
    ),
    "numbers": (
        [
            "Ik heb drie katten.",
            "Hij woont op de tweede verdieping.",
            "Wij hebben twintig minuten gewacht.",
            "Er waren honderd mensen.",
        ],
        [
            "Ik heb 3 katten.",
            "Een man loopt.",
            "Ik heb een boek gekocht.",
            "Hij is de beste van de klas.",
        ],
    ),
    "dates-and-time": (
        [
            "De les begint om half vier.",
            "Op maandag werk ik thuis.",
            "In december is het koud.",
            "'s Avonds kijk ik televisie.",
            "Wij komen om kwart over twee.",
        ],
        [
            "Ik heb twee uur gewacht.",
            "Ik heb een maand gewacht.",
            "De trein vertrekt om 8 uur.",
            "Hij heeft een half brood gekocht.",
        ],
    ),
    "present-tense": (
        [
            "Mijn broer woont in Gent.",
            "Wij drinken elke dag koffie.",
            "Zij spreekt goed Nederlands.",
            "De kinderen spelen buiten.",
        ],
        [
            "Ik heb hem gezien.",
            "Kom maar binnen.",
            "Gisteren werkte hij thuis.",
            "Hij wil morgen komen.",
        ],
    ),
    "prepositions": (
        [
            "Het boek ligt op de tafel.",
            "Ik ga met haar naar de markt.",
            "Hij woont in Amsterdam.",
            "Wij wachten op de bus.",
        ],
        [
            "Ik bel je morgen op.",
            "Waar denk je aan?",
            "Daar ben ik blij mee.",
            "Hij komt morgen.",
        ],
    ),
    "indefinite-pronouns": (
        [
            "Iemand heeft mijn fiets gestolen.",
            "Niemand weet het antwoord.",
            "Ik heb niets gezien.",
            "Alle kinderen spelen buiten.",
            "Iedereen is welkom.",
        ],
        [
            "Hij is mijn vriend.",
            "Ik heb een boek gezien.",
            "De kinderen spelen buiten.",
        ],
    ),
    "adverbs": (
        [
            "Hij rijdt snel.",
            "Ik kom straks terug.",
            "Zij zingt mooi.",
            "Wij gaan vaak naar het strand.",
        ],
        [
            "Hij is snel.",
            "De auto is mooi.",
            "Dat is moeilijk te zeggen.",
            "Hij heeft een snelle auto.",
        ],
    ),
    "infinitive-as-noun": (
        [
            "Zwemmen is gezond.",
            "Het lezen van boeken kost tijd.",
            "Ik hou van koken.",
            "Hij is gestopt met roken.",
        ],
        [
            "Ik wil zwemmen.",
            "Ik ben aan het lezen.",
            "Hij gaat morgen koken.",
            "Het is leuk om te zwemmen.",
        ],
    ),
}
