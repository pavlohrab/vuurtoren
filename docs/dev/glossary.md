# Glossary

One name for each thing the app, the docs and the site talk about. Read it before you write a
label, a hint, an error or a doc page, and add a new name here before it goes into the text.

**Use** is the exact spelling. **Not** lists the other names we found, so it is also the list to
grep for. **Where** says which screens and pages use the name. Place names (tabs, menus, buttons)
must match the screen letter for letter. Rows marked _developer_ are for the code and the
developer docs only, and their names stay out of the app.

When two names exist, keep the older one unless Pavlo chooses otherwise, and never add a third.

## Words and cards

| Thing                                               | Use                                                                                                                                                                                                  | Not                                                                                      | Where                                                  |
| --------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------- | ------------------------------------------------------ |
| Put a word first among your new cards               | **Learn next**; on the word details **Learn &lt;word&gt;** (or **Learn “meaning”**); **Unsuspend & learn next**; toast **Marked to learn next**; hint **Puts this word first among your new cards.** | Study first, Study first in Anki, move to the front of the queue, prioritize, daily plan | Word details, Words from this text, course unit, Words |
| Everything about one word: meaning, forms, sentence | **Word details** (the button **Open word details**)                                                                                                                                                  | word card, dictionary card, Its card                                                     | reader, Words, tour                                    |
| A card you review                                   | **card**, **flashcard** (only for these)                                                                                                                                                             | card for the word details                                                                | Words, Settings → Your words                           |
| The ready lists of common Dutch words, 500 each     | **Common words** (heading); **levels** in text; **common-word levels** when it needs a noun; **500 per level**                                                                                       | Starter words, starter levels, level decks, 500 to a level                               | Settings → Your words, Words, Convert Anki             |
| Words you know                                      | **Known words**; about a text **Words you know in your texts**                                                                                                                                       | Familiar words                                                                           | Progress                                               |
| Words in progress                                   | **words you're learning**; in the first person **Words I'm learning**                                                                                                                                | shaky words, My learning words                                                           | Aa, Write a story                                      |
| New cards a day                                     | **New per day** (table), **New words a day** (the setting)                                                                                                                                           | New a day                                                                                | Settings → Your words                                  |
| New words met in a text that have no decision yet   | **Still to sort**, **No new words to sort**, **Sort →**                                                                                                                                              | Not chosen yet, Nothing to decide, Decide                                                | end of a text, Words                                   |
| Where a word's state comes from                     | **Follow your practice here** (your own cards), **Follow your Anki card** (Anki)                                                                                                                     | Use the card's state, Use Anki's state                                                   | Word details                                           |
| Base form of a word                                 | **base form**                                                                                                                                                                                        | lemma (_developer_ name)                                                                 | course packs, errors                                   |

## Reading

| Thing                                 | Use                                                                                                                  | Not                          | Where                        |
| ------------------------------------- | -------------------------------------------------------------------------------------------------------------------- | ---------------------------- | ---------------------------- |
| The texts on Read                     | **library** (**Back to library**, Pavlo's choice)                                                                    |                              | reader, end of a text        |
| Reading modes                         | **Read**, **Cloze mode**, **Gloss mode**, **Side by side**; where Cloze or Gloss appears bare, its menu line once    |                              | reader, Settings → Reading   |
| Turn pages or scroll                  | **Book** or **Scroll** (Pages); the animation is **Page turn**                                                       | Turn, Turn style             | Aa                           |
| The reader with less on screen        | **Focus mode**; the key **Open the selected word**                                                                   | the word under the focus     | reader, keyboard shortcuts   |
| Marking one grammar topic in the text | **Highlight grammar** (menu), **Highlight this** (button), **Highlighting: X** (the chip), **Turn highlighting off** | Grammar focus, Focus on this | reader menu, Sentence tab    |
| A clause inside another               | **Inner clause**                                                                                                     | Clause inside                | Sentence tab                 |
| The app tour                          | **Show the tour**                                                                                                    | Show the tour again          | Settings → Reading, the menu |

## Practice, courses and AI

| Thing                                    | Use                                        | Not                                             | Where                      |
| ---------------------------------------- | ------------------------------------------ | ----------------------------------------------- | -------------------------- |
| Several right answers                    | **5 right in a row**                       | On a roll                                       | Practice                   |
| A right answer with a missing accent     | **Check the accent marks:**                | Mind the accents                                | Practice, course exercises |
| Generated course exercises               | **exercises**; **left out after checking** | items, dropped by the checks, passed the checks | course unit                |
| A free-text course exercise              | **Free writing**                           | Open task                                       | course unit                |
| Course pack modes                        | **Full**, **Structure only**               | full, structure                                 | course import errors       |
| Words a text recognizer may have misread | **marked**                                 | flagged                                         | course import              |
| The AI docs page                         | **Add your AI**                            | AI (optional, your own key), AI as link text    | docs, site                 |
| The AI that answers                      | **AI provider**; **the AI's reply**        | the provider, unexpected format, expected form  | Talk, Practice, errors     |
| Practice as a word                       | **practice** (noun and verb)               | practise                                        | everywhere                 |

## Anki

| Thing                               | Use                                                          | Not          | Where                                           |
| ----------------------------------- | ------------------------------------------------------------ | ------------ | ----------------------------------------------- |
| Copy Anki decks into Vuurtoren once | **Move** (**Move them into Vuurtoren**, **Move your decks**) | Bring        | first start, Settings → Your words, guide, site |
| Anki refuses this site              | **Anki blocked this site.**                                  | Anki said no | Settings → Your words                           |

## Servers, sync and devices

| Thing                                                     | Use                                                                                                                          | Not                                                                   | Where                                       |
| --------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------- | ------------------------------------------- |
| The server that analyzes and translates texts             | **the server that prepares texts**; "language server" only in Settings → Data → Advanced                                     | language server in errors, banners and hints                          | errors, Practice, import, guide             |
| The same, in the code                                     | **language server**, NLP server (_developer_)                                                                                |                                                                       | developer docs, self-hosting                |
| Where advanced settings live                              | **Settings → Data → Advanced**                                                                                               | Settings, Advanced                                                    | errors, Anki and server hints               |
| Reading text from scanned pages                           | **text recognition**, **scanned PDF**                                                                                        | OCR, text layer, OCR job                                              | import, errors                              |
| The ways devices can sync, as a list                      | **sync option** (your computer, your own server, WebDAV, a folder you already sync); table head **Sync through**             | sync folder for the list                                              | guide                                       |
| The place a sync option keeps the encrypted files         | **sync folder** (still in the app's sync errors; Pavlo decides whether it changes)                                           |                                                                       | Settings → Your devices, errors             |
| First and later devices                                   | **Start syncing from this device**, **Join your synced data**; while it runs **Setting up sync**                             | Start new sync data, Join existing sync data, Starting your sync data | Settings → Your devices, guide              |
| Code that links a device to your server                   | **Pairing code**; the button that shows it, on the server's **Your devices** page and on a computer, is **Show the QR code** | Show a code, Show a QR code, Add a device (as the button)             | Settings → Your devices, server page, guide |
| Link a phone to this computer or to the server you are on | **Connect a phone**                                                                                                          | Add a phone                                                           | Settings → Your devices, guide              |
| Server login                                              | **user name and password**; the password **isn't saved**                                                                     | sign-in, kept                                                         | Settings → Your devices, guide              |
| Desktop app versus a browser                              | **the Vuurtoren desktop app**, **a browser**                                                                                 | the app (when it means the desktop app)                               | sync errors                                 |
| Another tab holds the data                                | **Use Vuurtoren in this tab**                                                                                                | Use here instead, Use here again                                      | start screens                               |
| A server error with a status                              | **The server returned an error (N). Try again later.**; for downloads **download server**                                    | The server answered N, data host                                      | errors                                      |
| Tuning the review schedule                                | **Learning from your reviews…**, **Updating your schedule…**, **standard settings**; numbers under **Technical details**     | training, your cards' memory, FSRS defaults, parameters               | Settings → Your words                       |
| Word-level data the desktop app downloads                 | **word-level download**; **This version has no … to download.**                                                              | levels download, This build names no … pack                           | desktop errors                              |

## Site and roadmap

| Thing                     | Use                          | Not                          | Where         |
| ------------------------- | ---------------------------- | ---------------------------- | ------------- |
| A planned reading feature | **English with Dutch words** | Weave reading, Dutch islands | roadmap, site |
| The code's license        | **license**                  | licence                      | site, README  |
