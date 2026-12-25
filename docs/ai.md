# Add your AI

You can read, do your lessons and review your cards without an AI key. An AI key is a code from a
company such as Anthropic, OpenAI or Google that lets Vuurtoren use its AI on your account. You make
one on the company's website, and you pay the company for what you use. Add a key if you want these
features.

- **Talk** lets you chat in Dutch and get corrections. On a phone, it is under **More**.
- In the reader, press **Explain this sentence** on a word's **Sentence** tab, or **Simplify this
  part** in the menu.
- **English from AI** in **Settings → Reading** has your provider translate the texts you add.
- **Write a text with AI** under **Library → Add text** makes a new text about a topic you choose. On a
  phone it is the **AI** tab.
- Your lessons get the last stage, **Use**, where the AI checks a sentence you wrote yourself.
- **Use AI for extra practice sentences**, under **Practice options** on **Practice**, makes new
  example sentences.
- **Exam** can give feedback on your writing and speaking.

## Providers

Open **Settings → AI settings**, choose your provider and paste the key it gave you (it calls this
an API key). Choose a model, then press **Save key** and **Test connection**. For **Other
(OpenAI-compatible)** the key is optional.

| Provider                  | Address                                                   | Default model             |
| ------------------------- | --------------------------------------------------------- | ------------------------- |
| Anthropic                 | `https://api.anthropic.com`                               | `claude-sonnet-5-5`       |
| OpenAI                    | `https://api.openai.com/v1`                               | `gpt-6.2-sol`             |
| Google Gemini             | `https://generativelanguage.googleapis.com/v1beta/openai` | `gemini-2.5-flash`        |
| OpenRouter                | `https://openrouter.ai/api/v1`                            | `google/gemini-2.5-flash` |
| Groq                      | `https://api.groq.com/openai/v1`                          | `llama-3.3-70b-versatile` |
| DeepSeek                  | `https://api.deepseek.com/v1`                             | `deepseek-chat`           |
| Mistral                   | `https://api.mistral.ai/v1`                               | `mistral-small-latest`    |
| Ollama (local)            | `http://localhost:11434/v1`                               | `llama3.2`                |
| LM Studio (local)         | `http://localhost:1234/v1`                                | `local-model`             |
| Other (OpenAI-compatible) | any OpenAI-compatible address                             | your model                |

### Which model

For stories, the best Dutch came from `gpt-6.2-sol` and `claude-sonnet-5-5`. A short story
costs a few cents with either. `gpt-6-luna` is the cheapest, about $0.001 a
story; its Dutch is plainer and has more small mistakes, so keep **Check the Dutch** on with it.
Smaller and older models (such as `gpt-5-mini`) make more mistakes than the check can fix.

A long story (Long, about 1,500 words, or Extended, about 2,400) takes one to five minutes.

Ollama needs `OLLAMA_ORIGINS` set to Vuurtoren's address. LM Studio needs its local server and CORS
on.

Your provider sets the price. **Settings → AI settings** shows about how much you've used this month
on this device. Check your provider's account for the bill.

## Privacy

Requests go from your device straight to the provider. There is no Vuurtoren server in between. The
key is stored on this device only, so it's never in your data, your backups or on your server. If
you want, you can lock it with a passphrase too, under **Settings → AI settings → Advanced → Key
passphrase**.

What your provider receives depends on what you ask Vuurtoren to do. A story request can include
your topic, words to practice and a sample of the words you know. If you ask it to explain a
sentence, it gets the sentence. Simplifying a page sends that page's text. With **English from
AI** on, every sentence of each text you add goes to your provider once, with your key. Stories,
news, course units, texts you added before turning it on and texts added on your other devices
are never sent.
**Talk** sends your messages, and AI feedback in a lesson or in **Exam** sends the answer you want
checked. **Make the sentences better with AI** on **Add text** sends the photo of each page and
the text Vuurtoren read from it.

Conversations, stories and generated sentences are saved in your data, so your backups include
them.

## How generated text is checked

Vuurtoren checks a generated story or chat reply against the vocabulary it estimates you know.
If too many words are unfamiliar, or a practice word is missing, it asks the provider to rewrite
the text once. It checks that a generated example sentence contains the word you want to
practice.

**Check the Dutch** (on by default, in **Story options** under **Add text → Write a text with AI**) sends the story to
the provider once more to fix what reads wrong. Vuurtoren keeps those fixes unless they make the
story harder than your level or drop a practice word.

When you write your own sentence in a lesson, the provider checks whether you used the word
correctly. Vuurtoren uses that result when it schedules the next exercise. If the check fails, or no
answer comes within 30 seconds, Vuurtoren says why. You can press **Check** again or **Continue**,
and a sentence you go on from does not count as right or wrong.

## When the AI doesn't answer

| Vuurtoren says                                        | What to do                                                                                           |
| ----------------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| Your AI provider did not accept your API key.         | Enter the key again in **Settings → AI settings** and press **Save key**.                            |
| Your API key is locked.                               | Enter your passphrase under **Unlock saved key** in **Settings → AI settings** and press **Unlock**. |
| … you have no credit left or have reached your limit. | Check your account on the provider's website.                                                        |
| Vuurtoren can't reach your AI provider.               | Check your internet connection. For Ollama or LM Studio, check that it is running.                   |
| Your AI provider can't find the AI model …            | Choose another one under **Model** in **Settings → AI settings**.                                    |

## Use Vuurtoren from Claude

If you use Claude Code or Claude Desktop, Claude can call Vuurtoren's tools over MCP, under your
own Claude plan. You don't need an API key for this, and Vuurtoren never asks for your Claude login.

The MCP server (`apps/mcp`) runs on your computer and opens the desktop app's data file, so this
needs the desktop app. **Settings → AI settings → Use with Claude on your computer** shows the
commands with your data file filled in.

1. Build the MCP server once: `pnpm install && pnpm build` in a copy of this repository.
2. Add it to Claude Code:

   ```sh
   claude mcp add vuurtoren --env VUURTOREN_DB="/home/anna/Documents/Vuurtoren/vuurtoren.sqlite" \
     -- node /path/to/vuurtoren/apps/mcp/dist/main.js
   ```

   For Claude Desktop, copy the JSON shown in Settings into `claude_desktop_config.json`.

3. Ask, for example: "Write me an A2 story with my words to learn about cycling and save it to
   Vuurtoren."

| Tool                       | Does                                                                                                          |
| -------------------------- | ------------------------------------------------------------------------------------------------------------- |
| `get_known_words`          | words you know, are learning or have seen                                                                     |
| `get_words_to_learn`       | the reader's "to learn" words of your recent texts, with a sentence                                           |
| `check_coverage`           | share of a text you know, and the unknown words                                                               |
| `list_texts`, `get_text`   | Your texts                                                                                                    |
| `list_courses`, `get_unit` | your courses, a unit's words, grammar and texts                                                               |
| `get_grammar_topic`        | Vuurtoren's grammar pages                                                                                     |
| `save_text`                | saves a story or exercise to Your texts                                                                       |
| `suggest_words_for_anki`   | puts the words in **Words** under **Suggested by Claude**; you press **Add to my words** (or **Add to Anki**) |
| `add_to_anki`              | adds a card right away                                                                                        |

What Claude saves goes into the data file, and the desktop app shows it and syncs it to your other
devices.

| Variable              | Meaning                                                                                                                                                                        |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `VUURTOREN_DB`        | the desktop app's data file (default: where the app keeps it)                                                                                                                  |
| `VUURTOREN_NLP_URL`   | language server for `check_coverage` and `save_text`, e.g. `https://vuurtoren.example.com/nlp`                                                                                 |
| `VUURTOREN_NLP_TOKEN` | A token the server accepts for `/nlp/`. Leave it empty when sign-in is off. Otherwise add `VUURTOREN_TOKEN` to the `api` environment in `compose.yml` and use that value here. |
| `VUURTOREN_ANKI_URL`  | AnkiConnect (default `http://127.0.0.1:8765`)                                                                                                                                  |
| `VUURTOREN_ANKI_KEY`  | the AnkiConnect API key, if you set one                                                                                                                                        |
| `VUURTOREN_DECK`      | deck override; by default the language profile decides                                                                                                                         |
