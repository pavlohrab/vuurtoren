# How Vuurtoren works

When you tap a word, Vuurtoren looks up its dictionary form so it can show what the word
means in that sentence. If you save a word, you can review it later. Practice can bring those
words back when you build a sentence or type a word. On Android you can also say a sentence
aloud if Dutch speech recognition is available.

## How it picks words for you

Vuurtoren estimates how likely you are to remember a word using your answers in the app and the
reviews on your flashcards. It can read your reviews from Anki if you use it. Vuurtoren's own
cards use FSRS, a method that uses your review history to decide when a card should come back.

While you read, the app marks a few words worth learning. It favours common words and ones that
come up again in the text. Tap a word for help, or switch to **Gloss** to see English next to
words you may not know. With **New words** set to **Auto**, the app uses lookups and answers to
fill-in-the-blank exercises to adjust how many words it marks.

## What runs on your device

On a computer, Vuurtoren can analyse and translate a text offline once the language data is
installed. On Android, bundled stories and texts prepared on another device can be read offline
once they're on the phone. See [On your phone](phones.md) if you want to add a new text there.

## Where AI comes in

With your own key, you can ask AI to write a story, explain a sentence or chat with you in Dutch.
See [Add your AI](ai.md) for what each feature sends to your provider.

The [website explanation](https://vuurtoren.app/how.html) links the studies behind the reading
and practice features. The [developer write-up](dev/algorithms.md) has the rules and examples.
