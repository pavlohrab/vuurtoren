import { SettingsButton } from "../shell/SettingsButton.js";
import { SETTINGS_PLACES } from "../services/errors.js";
import { pct, plural } from "../format.js";
import { normalizeKey, splitMeaningKey } from "@app/core";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate, useSearch } from "@tanstack/react-router";
import { ArrowLeft, ChevronRight, MessagesSquare, SendHorizontal } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import {
  Button,
  EmptyState,
  Input,
  NoticeLine,
  PageHead,
  RowLink,
  SectionHead,
  Skeleton,
  Spinner,
  WordText,
  deckName,
  useNativeMode,
  useToast,
} from "@app/ui";
import { useServices } from "../services/context.js";
import { rememberPart } from "../services/todayFacts.js";
import type { ChatMessageView, ConversationView, NewWord } from "../services/aiTypes.js";
import { useDeckChoice } from "./useDeckChoice.js";
import { type WordInspectorHandle, useWordInspector } from "./useWordInspector.js";
import { sentenceWith } from "../sentence.js";
import { useNoMenus } from "../shell/pages.js";
import { usePageHeader } from "../shell/ShellContext.js";
import { hasMouse, useIsComputer } from "../shell/isComputer.js";
import { onScreenKeyboard } from "../platform/screenKeyboard.js";
import { savedPlace, useAIWaits } from "./useAIWaits.js";
import { readLastText } from "../lastText.js";
import { pickContinue } from "../textPages.js";
import "./converse.css";
import { errorText } from "../services/errors.js";

/** A suggested way to start a conversation. */
interface TalkStart {
  id: string;
  title: string;
  hint?: string;
  topic: string;
  words: string[];
}

/** A new word as it is looked up: without its article. */
const newKey = (w: NewWord) => normalizeKey(w.lemma.replace(/^(de|het|een)\s+/i, ""));

/** A message's text with every word opening the inspector; a new word is underlined. */
function Bubble({
  text,
  inspector,
  newWords = [],
}: {
  text: string;
  inspector: WordInspectorHandle;
  newWords?: NewWord[] | undefined;
}) {
  const fresh = new Map(newWords.map((w) => [newKey(w), w]));
  return (
    <div className="cv-bubble" lang="nl">
      <WordText
        text={text}
        selected={inspector.current}
        marked={new Set(fresh.keys())}
        onWord={(form, el) => {
          const w = fresh.get(normalizeKey(form));
          // The AI's English stands in where the card has none of its own.
          const about = w ? { key: newKey(w), meaning: w.gloss, form } : undefined;
          inspector.open(form, sentenceWith(text, form), el, about);
        }}
      />
    </div>
  );
}

/** One partner message with its glosses and new words. */
function PartnerMessage({ m, inspector }: { m: ChatMessageView; inspector: WordInspectorHandle }) {
  const glosses = Object.entries(m.glosses ?? {});
  const unknownWithout = (m.unknown ?? []).filter((u) => !(m.glosses ?? {})[u]);
  // A new word that the answer has in another form, or not at all, keeps a button of its own.
  const said = new Set((m.text.match(/[\p{L}'’-]+/gu) ?? []).map(normalizeKey));
  const elsewhere = (m.newWords ?? []).filter((w) => !said.has(newKey(w)));
  return (
    <div className="cv-msg">
      <Bubble text={m.text} inspector={inspector} newWords={m.newWords} />
      <div className="cv-meta">
        {m.rewritten ? <span>Simplified once to fit your vocabulary</span> : null}
        {m.parseFailed ? <span>The AI&rsquo;s reply could not be read. Try again.</span> : null}
        {glosses.map(([w, g]) => (
          <span key={w}>
            <b>{w}</b>: {g}
          </span>
        ))}
        {unknownWithout.length ? <span>Not sure of: {unknownWithout.join(", ")}</span> : null}
        {elsewhere.map((w) => (
          <button
            type="button"
            className="cv-new-word"
            lang="nl"
            key={w.lemma}
            onClick={(e) =>
              inspector.open(newKey(w), w.example || undefined, e.currentTarget, {
                key: newKey(w),
                meaning: w.gloss,
                form: newKey(w),
              })
            }
          >
            {w.lemma}
          </button>
        ))}
      </div>
    </div>
  );
}

function UserMessage({ m, inspector }: { m: ChatMessageView; inspector: WordInspectorHandle }) {
  return (
    <div className="cv-msg cv-msg--user">
      <Bubble text={m.text} inspector={inspector} />
      {m.corrected ? (
        <div className="cv-fix cv-fix--whole" role="note">
          <span>Better:</span>{" "}
          <span lang="nl">
            <ins>{m.corrected}</ins>
          </span>
        </div>
      ) : null}
      {(m.corrections ?? []).map((c, i) => (
        <div className="cv-fix" key={i} role="note">
          <span lang="nl">
            <del>{c.original}</del> <ins>{c.corrected}</ins>
          </span>
          {c.explanation ? <span>{c.explanation}</span> : null}
        </div>
      ))}
    </div>
  );
}

/** A topic as a title: sentence case ("ordering coffee" → "Ordering coffee"). */
export function topicTitle(topic: string): string {
  const t = topic.trim();
  return t ? t[0]!.toLocaleUpperCase() + t.slice(1) : "Conversation";
}

/** A conversation as a reading text: one paragraph per turn, as a Dutch dialogue (— …). */
export function conversationText(c: ConversationView): string {
  return c.messages
    .map((m) => m.text.trim())
    .filter(Boolean)
    .map((t) => `— ${t}`)
    .join("\n\n");
}

/** The share of the talk's words the person knows: each reply counts by its length. */
export function knownShare(messages: readonly ChatMessageView[]): number | null {
  let known = 0;
  let words = 0;
  for (const m of messages) {
    if (m.role !== "assistant" || m.coverage === null || m.coverage === undefined) continue;
    const n = m.text.split(/\s+/).filter(Boolean).length;
    known += m.coverage * n;
    words += n;
  }
  return words ? known / words : null;
}

/** A conversation has no tab bar; a computer keeps its sidebar. */
function NoTabs() {
  useNoMenus();
  return null;
}

/** Talk (route /talk): talk with a partner who keeps to words you know (needs an AI provider in Settings). */
export function Converse() {
  const services = useServices();
  const navigate = useNavigate();
  // Seeds from Practice, Words, a course unit or a text: /talk?words=a,b&topic=…
  const seed: { words?: string; topic?: string } = useSearch({ from: "/talk" });
  const qc = useQueryClient();
  const toast = useToast();
  const status = useQuery({ queryKey: ["ai-status"], queryFn: () => services.aiStatus() });
  const past = useQuery({
    queryKey: ["conversations"],
    queryFn: () => services.listConversations(),
  });
  const suggested = useQuery({
    queryKey: ["ai-targets"],
    queryFn: () => services.suggestTargetWords(),
  });
  const [conv, setConv] = useState<ConversationView | null>(null);
  const [topic, setTopic] = useState(seed.topic ?? "");
  const [targets, setTargets] = useState<string | null>(
    seed.words
      ? // The link names a meaning by its key, and a person reads and says the word.
        [...new Set(seed.words.split(",").map((w) => splitMeaningKey(w.trim()).lemma))]
          .filter(Boolean)
          .join(", ")
      : null,
  );
  const [savedAs, setSavedAs] = useState<{ conv: string; textId: string } | null>(null);
  // By talk: what is typed, what still waits for its reply, and why the last one failed.
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [waiting, setWaiting] = useState<Record<string, string | undefined>>({});
  const [failed, setFailed] = useState<Record<string, unknown>>({});
  const draft = conv ? (drafts[conv.id] ?? "") : "";
  const pending = conv ? (waiting[conv.id] ?? null) : null;
  const error = conv ? failed[conv.id] : undefined;
  const setDraft = (id: string, text: string) => setDrafts((d) => ({ ...d, [id]: text }));
  const [added, setAdded] = useState<Set<string>>(new Set());
  const endRef = useRef<HTMLDivElement>(null);
  const field = useRef<HTMLTextAreaElement>(null);
  // A word added or marked known on its card is not one of the new words any more; Undo there
  // makes it one again.
  const inspector = useWordInspector("converse", (act, key) => {
    if (act !== "add" && act !== "know" && act !== "undo") return;
    const { lemma } = splitMeaningKey(key);
    setAdded((s) => {
      const next = new Set(s);
      if (act === "undo") next.delete(lemma);
      else next.add(lemma);
      return next;
    });
  });
  const native = useNativeMode();
  const waits = useAIWaits();
  const computer = useIsComputer(false);
  usePageHeader(conv ? topicTitle(conv.topic) : "Talk");

  useEffect(() => rememberPart({ kind: "talk" }), []);
  useEffect(() => {
    endRef.current?.scrollIntoView?.({ block: "end" });
  }, [conv?.messages.length, pending]);
  // A talk opens ready to type in. Without a mouse the focus would bring up the screen's keyboard.
  const talkId = conv?.id;
  useEffect(() => {
    if (talkId && hasMouse()) field.current?.focus({ preventScroll: true });
  }, [talkId]);
  // The phone's keyboard takes half the window: the newest message stays in sight.
  useEffect(() => onScreenKeyboard(() => endRef.current?.scrollIntoView?.({ block: "end" })), []);

  const texts = useQuery({ queryKey: ["texts"], queryFn: () => services.listTexts() });
  const [starting, setStarting] = useState<string | null>(null);
  const start = useMutation({
    mutationFn: (opts: { topic: string; targetWords: string[] }) =>
      services.startConversation(opts),
    onSuccess: async (c) => {
      // A talk that the person opened meanwhile stays open.
      setConv((cur) => cur ?? c);
      await qc.invalidateQueries({ queryKey: ["conversations"] });
    },
  });
  const send = useMutation({
    mutationFn: ({ id, text }: { id: string; text: string }) =>
      services.sendConversationMessage(id, text),
    onMutate: ({ id, text }) => {
      setWaiting((w) => ({ ...w, [id]: text }));
      setFailed((f) => ({ ...f, [id]: undefined }));
      // The box empties at once; a failed send puts the message back.
      setDraft(id, "");
    },
    // Into its own talk only: another one that is open meanwhile stays as it is.
    onSuccess: (c) => setConv((cur) => (cur?.id === c.id ? c : cur)),
    onError: (e, { id, text }) => {
      setFailed((f) => ({ ...f, [id]: e }));
      setDrafts((d) => ({ ...d, [id]: d[id] || text }));
    },
    onSettled: (_c, _e, { id }) => setWaiting((w) => ({ ...w, [id]: undefined })),
  });
  const save = useMutation({
    mutationFn: (c: ConversationView) =>
      services.importText({
        kind: "talk",
        title: `Talk: ${topicTitle(c.topic)}`,
        content: conversationText(c),
        ref: `talk:${c.id}`,
      }),
    onSuccess: async (textId, c) => {
      setSavedAs({ conv: c.id, textId });
      toast("Saved to Your texts", "Read it again later, with its new words underlined.");
      await qc.invalidateQueries({ queryKey: ["texts"] });
    },
    onError: (e) => toast("Could not save the conversation", errorText(e)),
  });
  const deckChoice = useDeckChoice("converse");
  const add = useMutation({
    mutationFn: (w: NewWord) =>
      services.addConversationWord(w, deckChoice.chosen ? { deck: deckChoice.chosen } : undefined),
    onSuccess: (r, w) => {
      setAdded((s) => new Set(s).add(newKey(w)));
      toast(native ? "Added to your words" : "Added to Anki", deckName(r.deck));
    },
    onError: (e) =>
      toast(native ? "Could not add the word" : "Could not add to Anki", errorText(e)),
  });

  const fresh = conv
    ? [
        ...new Map(
          conv.messages
            .flatMap((m) => m.newWords ?? [])
            .filter((w) => !added.has(newKey(w)))
            .map((w) => [w.lemma, w]),
        ).values(),
      ]
    : [];
  const addAll = async () => {
    // One after another; a failure says so itself and the rest still go.
    for (const w of fresh) await add.mutateAsync(w).catch(() => undefined);
  };
  const submit = () => {
    if (conv && draft.trim() && pending === null && !waits)
      send.mutate({ id: conv.id, text: draft.trim() });
  };
  const waitLine = waits ? (
    <NoticeLine>
      Talk needs a connection to your AI provider. Your earlier talks are saved {savedPlace()}.
    </NoticeLine>
  ) : null;

  if (!status.data) {
    return (
      <div className="page page--list talk" data-look="0.5">
        <Skeleton style={{ height: 160 }} />
      </div>
    );
  }
  if (!status.data.configured) {
    return (
      <div className="page page--list talk" data-look="0.5">
        <PageHead title="Talk" />
        <EmptyState
          icon={<MessagesSquare size={20} />}
          title="Talk in Dutch"
          description={
            status.data.locked
              ? "Your API key is locked. Unlock it to start talking."
              : "Talk with a partner who keeps to words you know, with gentle corrections. Add an AI provider and your own key first."
          }
          action={<SettingsButton go={SETTINGS_PLACES.ai} primary />}
        />
      </div>
    );
  }

  if (!conv) {
    const words = suggested.data ?? [];
    const reading = texts.data ? pickContinue(texts.data, readLastText()) : null;
    const starts: TalkStart[] = [
      ...(reading
        ? [
            {
              id: "text",
              title: "Talk about what you read",
              hint: reading.text.title,
              topic: reading.text.title,
              words: words.slice(0, 5),
            },
          ]
        : []),
      ...(words.length
        ? [
            {
              id: "words",
              title: "Talk with your new words",
              hint: words.slice(0, 5).join(", "),
              topic: "my week",
              words: words.slice(0, 5),
            },
          ]
        : []),
      {
        id: "everyday",
        title: "At the bakery",
        hint: "A short everyday scene",
        topic: "at the bakery",
        words: [],
      },
    ];
    const seeded = Boolean(seed.topic || seed.words);
    return (
      <div className="page page--list talk" data-look="0.5">
        <PageHead title="Talk" line="Practice a conversation in Dutch with AI." />
        {waitLine}
        <div className="cv-start">
          <ul className="k-list cv-starts" aria-label="Ways to start">
            {starts.map((s) => (
              <li key={s.id}>
                <RowLink
                  label={s.title}
                  line={
                    s.hint ? <span lang={s.id === "everyday" ? "en" : "nl"}>{s.hint}</span> : null
                  }
                  disabled={waits || start.isPending}
                  busy={start.isPending && starting === s.id}
                  onOpen={() => {
                    setStarting(s.id);
                    start.mutate({ topic: s.topic, targetWords: s.words });
                  }}
                />
              </li>
            ))}
          </ul>
          <details className="k-disclosure cv-own" open={seeded || undefined}>
            <summary>
              <ChevronRight size={16} className="k-disclosure-icon" aria-hidden />
              Your own topic
            </summary>
            <form
              className="stack k-disclosure-body"
              onSubmit={(e) => {
                e.preventDefault();
                if (waits) return;
                setStarting("own");
                start.mutate({
                  topic: topic.trim() || "everyday life",
                  targetWords: (targets ?? words.join(", "))
                    .split(/[,\n]/)
                    .map((w) => w.trim())
                    .filter(Boolean),
                });
              }}
            >
              <Input
                label="Topic"
                value={topic}
                placeholder="Ordering coffee, my weekend, …"
                onChange={(e) => setTopic(e.target.value)}
              />
              <Input
                label="Words to practice"
                value={targets ?? words.join(", ")}

                onChange={(e) => setTargets(e.target.value)}
              />
              <div className="row">
                <Button type="submit" variant="primary" disabled={waits || start.isPending}>
                  {start.isPending && starting === "own" ? <Spinner label="Starting" /> : null}
                  Start conversation
                </Button>
              </div>
            </form>
          </details>
          {start.isError ? (
            <p role="alert" className="error-text" style={{ margin: 0 }}>
              {errorText(start.error)}
            </p>
          ) : null}
        </div>
        {/* Only once there is one: an empty list said nothing useful. */}
        {past.data && past.data.length > 0 ? (
          <section className="cv-past" aria-labelledby="cv-past-h">
            <SectionHead title="Your earlier talks" id="cv-past-h" />
            <ul className="k-list">
              {past.data.map((c) => (
                <li key={c.id}>
                  <RowLink
                    label={topicTitle(c.topic)}
                    line={
                      <>
                        <span>{plural(c.messages, "message")}</span>
                        <span className="cv-past-preview" lang="nl">
                          {c.preview}
                        </span>
                      </>
                    }
                    onOpen={async () => {
                      const v = await services.getConversation(c.id);
                      if (v) setConv(v);
                    }}
                  />
                </li>
              ))}
            </ul>
          </section>
        ) : null}
      </div>
    );
  }

  const share = knownShare(conv.messages);
  return (
    <div className="page page--list talk cv-page" data-look="0.5">
      {computer ? null : <NoTabs />}
      <PageHead
        title={topicTitle(conv.topic)}
        line={share === null ? undefined : `You know ${pct(share)} of the words in this talk.`}
        back={
          <button type="button" className="k-back" onClick={() => setConv(null)}>
            <ArrowLeft size={16} aria-hidden /> Talk
          </button>
        }
      />
      {conv.targetWords.length ? (
        <p className="k-hint cv-practicing">
          Practicing <span lang="nl">{conv.targetWords.join(", ")}</span>
        </p>
      ) : null}
      <div className="cv-list" aria-live="polite">
        {conv.messages.map((m) =>
          m.role === "assistant" ? (
            <PartnerMessage key={m.id} m={m} inspector={inspector} />
          ) : (
            <UserMessage key={m.id} m={m} inspector={inspector} />
          ),
        )}
        {pending ? (
          <div className="cv-msg cv-msg--user">
            {/* Read out once, when the talk has it. */}
            <div className="cv-bubble" lang="nl" aria-hidden="true">
              {pending}
            </div>
            <Spinner label="Waiting for the reply" />
          </div>
        ) : null}
      </div>
      <div className="cv-links">
        {savedAs?.conv === conv.id ? (
          <button
            type="button"
            className="k-link k-link--sm"
            onClick={() =>
              void navigate({ to: "/read/$textId", params: { textId: savedAs.textId } })
            }
          >
            Read it now
          </button>
        ) : (
          <button
            type="button"
            className="k-link k-link--sm"
            disabled={save.isPending || conv.messages.length === 0}
            onClick={() => save.mutate(conv)}
          >
            {save.isPending ? "Saving…" : "Save to my texts"}
          </button>
        )}
        {fresh.length ? (
          <button
            type="button"
            className="k-link k-link--sm"
            disabled={add.isPending}
            onClick={() => void addAll()}
          >
            Add the new words
          </button>
        ) : null}
        <button type="button" className="k-link k-link--sm" onClick={() => setConv(null)}>
          New
        </button>
      </div>
      {waitLine}
      {inspector.portal}
      <form
        className="cv-compose"
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        <textarea
          ref={field}
          className="k-input cv-field"
          aria-label="Your message"
          rows={1}
          value={draft}
          lang="nl"
          dir="auto"
          placeholder="Schrijf in het Nederlands…"
          onChange={(e) => setDraft(conv.id, e.target.value)}
          onKeyDown={(e) => {
            if (e.key !== "Enter" || e.shiftKey || e.nativeEvent.isComposing) return;
            e.preventDefault();
            submit();
          }}
        />
        <Button
          type="submit"
          variant="primary"
          icon
          className="cv-send"
          aria-label="Send"
          busy={pending !== null}
          disabled={waits || !draft.trim()}
        >
          <SendHorizontal size={20} aria-hidden />
        </Button>
        {error !== undefined ? (
          <p role="alert" className="error-text" style={{ margin: 0 }}>
            {errorText(error)} Your message is still in the box.
          </p>
        ) : null}
      </form>
      {/* After the field, which lies over the foot of the window: scrolled to here, the newest
          message stands above it. */}
      <div ref={endRef} />
    </div>
  );
}
