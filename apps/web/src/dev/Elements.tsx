/**
 * The element gallery (/elements): every shared part of 0.5.0 in each of its states, for review
 * and for the phone check. It is for us and is never in a release build (router.tsx).
 */
import {
  ArrowLeft,
  ArrowRight,
  BookText,
  Check,
  ClipboardCheck,
  GraduationCap,
  MoreHorizontal,
  Pencil,
  Plus,
  Search,
  Settings as SettingsIcon,
  Share2,
  Trash2,
  Volume2,
  VolumeX,
  X,
} from "lucide-react";
import {
  type CSSProperties,
  type ReactNode,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import {
  ArmedButton,
  Button,
  Checkbox,
  Radio,
  Chip,
  Count,
  Dialog,
  type Direction,
  DropdownMenu,
  EmptyState,
  Input,
  ItemMenu,
  type ItemMenuEntry,
  Lit,
  type Goal,
  Goals,
  Meter,
  NextUp,
  NoticeLine,
  Plate,
  RowLink,
  SectionHead,
  SettingRow,
  Slip,
  LessonFrame,
  LessonTop,
  type LessonTopProps,
  PageHead,
  PinnedBar,
  type Rate,
  RateButtons,
  ResultSheet,
  Select,
  SelectBar,
  Sheet,
  StepSlider,
  Switch,
  TextCover,
  WordCardFooter,
  wordCardState,
  Tabs,
  Textarea,
  useMotion,
  useSwipeCard,
  useToast,
} from "@app/ui";
import type { InspectorEntry } from "@app/core";
import "../audio/audio.css";
import { CoverArtwork } from "../screens/library/LibraryTextCover.js";
import { ErrorNotice } from "../shell/ErrorNotice.js";
import { Coasts } from "./Coasts.js";
import { WordCards } from "./WordCards.js";

const LONG = "verzekeringsmaatschappij";
const WORDS = ["wonen", LONG, "de buurman", "afspreken"];
/** Each answer with its color, as in Review (review.css). */
const ANSWERS: [Direction, string, string][] = [
  ["left", "Again", "var(--danger)"],
  ["down", "Hard", "#b7791f"],
  ["right", "Good", "var(--success)"],
  ["up", "Easy", "#2f6fa8"],
];

const line: CSSProperties = { display: "flex", flexWrap: "wrap", alignItems: "center", gap: 12 };
const column: CSSProperties = { display: "flex", flexDirection: "column", gap: 12 };
const settingRow: CSSProperties = {
  display: "flex",
  alignItems: "center",
  justifyContent: "space-between",
  gap: 12,
  minHeight: 44,
};
/** The words take the row, so a busy switch's spinner stays beside its switch. */
const rowLabel: CSSProperties = { flex: 1 };
const paper: CSSProperties = {
  display: "flex",
  flexDirection: "column",
  alignItems: "center",
  justifyContent: "center",
  gap: 8,
  height: 220,
  padding: 26,
  border: "2px solid var(--tower)",
  background: "var(--sheet)",
  overflowWrap: "anywhere",
  userSelect: "none",
};

function Part({ name, children }: { name: string; children: ReactNode }) {
  return (
    <section className="k-section" style={column}>
      <h2 className="k-section-title">{name}</h2>
      {children}
    </section>
  );
}

function Springs() {
  const [there, setThere] = useState(false);
  const moves = useMotion();
  return (
    <Part name="Springs">
      {(["sheet", "card", "pop"] as const).map((s) => (
        <div
          key={s}
          style={{
            width: 72,
            padding: "8px 0",
            textAlign: "center",
            border: "1px solid var(--line-strong)",
            background: "var(--sheet)",
            transform: there ? "translateX(180px)" : "none",
            transition: moves ? `transform var(--spring-${s}-d) var(--spring-${s})` : "none",
          }}
        >
          {s}
        </div>
      ))}
      <div style={line}>
        <Button onClick={() => setThere((t) => !t)}>Play the springs</Button>
      </div>
    </Part>
  );
}

/** A card on `useSwipeCard` that shows the next word after each answer. */
function useCard(axes: "x" | "xy", words = WORDS, onNext?: () => void) {
  const card = useRef<HTMLDivElement>(null);
  const [at, setAt] = useState(0);
  const [last, setLast] = useState("");
  const rising = useRef(false);
  const swipe = useSwipeCard({
    card,
    axes,
    enabled: true,
    riseOpacity: axes === "xy",
    // Inside an open frame, so that the thrown card keeps the frame's text and sizes.
    copyHost: () => document.querySelector<HTMLElement>(".k-lesson") ?? document.body,
    onDecide(dir, via) {
      rising.current = via !== "key";
      setLast(`${dir}, by ${via}`);
      setAt((n) => n + 1);
      onNext?.();
    },
  });
  const rise = useEffectEvent(() => swipe.rise());
  useLayoutEffect(() => {
    if (rising.current) rise();
    rising.current = false;
  }, [at]);
  return { card, swipe, at, word: words[at % words.length]!, last };
}

function SortCard() {
  const { card, swipe, word, last } = useCard("x");
  return (
    <Part name="Sort card">
      <div {...swipe.handlers}>
        <div ref={card} data-swipe-card="x" style={paper}>
          <span lang="nl" style={{ font: "500 28px/1.2 var(--font-reading)" }}>
            {word}
          </span>
          <span className="k-hint">Swipe right: I know it. Swipe left: Keep learning.</span>
        </div>
      </div>
      <div style={line}>
        <Button onClick={() => swipe.decide("left", "button")}>Keep learning</Button>
        <Button onClick={() => swipe.decide("right", "button")}>I know it</Button>
      </div>
      <p className="k-hint" role="status">
        {last ? `Sorted: ${last}` : "Nothing sorted yet"}
      </p>
    </Part>
  );
}

/** A grade button in the color of its answer. */
const rated = (rate: string) =>
  ({
    "--rate": rate,
    color: "var(--rate)",
    border: "1.5px solid color-mix(in srgb, var(--rate) 55%, var(--line-strong))",
  }) as CSSProperties;

function ReviewCard() {
  const { card, swipe, word, last } = useCard("xy");
  const leaning = ANSWERS.find(([d]) => d === swipe.leaning);
  return (
    <Part name="Review card">
      <div {...swipe.handlers} style={{ paddingTop: 24, touchAction: "pan-y" }}>
        <div
          ref={card}
          data-swipe-card="xy"
          style={
            {
              ...paper,
              "--edge": leaning?.[2] ?? "var(--tower)",
              border: "2px solid var(--edge)",
              boxShadow: leaning
                ? "0 0 0 4px color-mix(in srgb, var(--edge) 18%, transparent)"
                : "none",
            } as CSSProperties
          }
        >
          <span lang="nl" style={{ font: "500 28px/1.2 var(--font-reading)" }}>
            {word}
          </span>
          <span className="k-hint">{leaning?.[1] ?? "Swipe four ways"}</span>
        </div>
      </div>
      <div style={line}>
        {ANSWERS.map(([dir, label, rate]) => (
          <Button key={dir} style={rated(rate)} onClick={() => swipe.decide(dir, "button")}>
            {label}
          </Button>
        ))}
      </div>
      <p className="k-hint" role="status">
        {last ? `Answered: ${last}` : "No answer yet"}
      </p>
    </Part>
  );
}

/** What More leaves live: everything but the tab bar is inert. */
const allButTheTabs = () => [
  ...document.querySelectorAll(".shell > :not(.sidebar)"),
  ...[...document.body.children].filter((n) => !n.querySelector(".shell")),
];

const MORE: [string, ReactNode][] = [
  ["Grammar", <BookText key="g" size={18} />],
  ["Exam", <ClipboardCheck key="e" size={18} />],
  ["Courses", <GraduationCap key="c" size={18} />],
  ["Settings", <SettingsIcon key="s" size={18} />],
];

function MenuSheet() {
  const [open, setOpen] = useState(false);
  return (
    <Part name="Menu sheet">
      <div style={line}>
        <Button onClick={() => setOpen(true)}>Open the menu sheet</Button>
      </div>
      <Sheet
        kind="menu"
        live="tabs"
        aboveTabBar
        inertParts={allButTheTabs}
        open={open}
        onOpenChange={setOpen}
        label="Sample menu"
      >
        <ul className="k-list" data-look="0.5">
          {MORE.map(([label, icon]) => (
            <li key={label}>
              <RowLink icon={icon} label={label} end={null} onOpen={() => setOpen(false)} />
            </li>
          ))}
        </ul>
      </Sheet>
    </Part>
  );
}

const forty = Array.from({ length: 40 }, (_, i) => i + 1);

function DragSheet() {
  const [peek, setPeek] = useState(false);
  const [plain, setPlain] = useState(false);
  const [tapped, setTapped] = useState("");
  const [note, setNote] = useState("");
  const rows = (
    <ul className="k-list">
      {forty.map((n) => (
        <li key={n} className="k-row">
          <span className="k-row-main">
            <span className="k-row-title" lang="nl">
              Regel {n}
            </span>
          </span>
        </li>
      ))}
    </ul>
  );
  return (
    <Part name="Drag sheet">
      <p lang="nl" style={{ ...line, gap: 4, margin: 0, fontFamily: "var(--font-reading)" }}>
        {["De", "buurman", "woont", "naast", "de", LONG].map((w, i) => (
          <button key={i} type="button" className="k-btn k-btn--ghost" onClick={() => setTapped(w)}>
            {w}
          </button>
        ))}
      </p>
      <p className="k-hint" role="status">
        {tapped ? `Tapped: ${tapped}` : "The text stays live under the sheet's peek"}
      </p>
      <div style={line}>
        <Button onClick={() => setPeek(true)}>Open the card sheet</Button>
        <Button onClick={() => setPlain(true)}>Open a sheet without a peek</Button>
      </div>
      <Sheet
        kind="drag"
        live="page"
        aboveTabBar
        peek="min(300px, 50dvh)"
        open={peek}
        onOpenChange={setPeek}
        title={<span lang="nl">de {LONG}</span>}
      >
        <div data-look="0.5" style={column}>
          <div style={line}>
            <Button onClick={() => setPeek(false)}>Close</Button>
          </div>
          <Input
            label="A field in a sheet"
            value={note}
            onChange={(e) => setNote(e.target.value)}
          />
          {rows}
        </div>
      </Sheet>
      <Sheet kind="drag" open={plain} onOpenChange={setPlain} title="A long list">
        <div data-look="0.5">{rows}</div>
      </Sheet>
    </Part>
  );
}

const menuItems = (say: (what: string) => void) => [
  { label: "Rename", icon: <Pencil size={16} />, onSelect: () => say("Rename") },
  { label: "Share", icon: <Share2 size={16} />, onSelect: () => say("Share") },
  { label: "Delete", icon: <Trash2 size={16} />, onSelect: () => say("Delete"), danger: true },
];

function TextMenu({ name }: { name: string }) {
  const [picked, setPicked] = useState("");
  return (
    <span style={line}>
      <DropdownMenu
        align="end"
        items={menuItems(setPicked)}
        trigger={
          <Button variant="ghost" icon aria-label={name}>
            <MoreHorizontal size={18} />
          </Button>
        }
      />
      {picked ? (
        <span className="k-hint" role="status">
          {picked}
        </span>
      ) : null}
    </span>
  );
}

/** A menu that is a sheet on a phone, with each kind of row, and the bar of a selection. */
function ItemMenus() {
  const [grouped, setGrouped] = useState(false);
  const [source, setSource] = useState("all");
  const [chosen, setChosen] = useState(2);
  const items: ItemMenuEntry[] = [
    { label: "Edit details", icon: <Pencil size={16} aria-hidden />, onSelect: () => {} },
    { label: "Delete this text", icon: <Trash2 size={16} />, onSelect: () => {}, danger: true },
    { label: "Share", icon: <Share2 size={16} />, onSelect: () => {}, disabled: true },
    { label: "Group by level", checked: grouped, onChange: setGrouped },
    {
      label: "Source",
      value: source,
      options: [
        { value: "all", label: "All" },
        { value: "pdf", label: "PDF" },
      ],
      onPick: setSource,
    },
  ];
  return (
    <Part name="Menu as a sheet or a popover">
      <div style={line}>
        <ItemMenu
          label="Menu of Unit 3: Wonen"
          title={<span lang="nl">Unit 3: Wonen</span>}
          items={items}
          trigger={
            <Button variant="ghost" icon aria-label="Menu of Unit 3: Wonen">
              <MoreHorizontal size={18} />
            </Button>
          }
        />
        <Button variant="ghost" onClick={() => setChosen(2)}>
          Select two texts
        </Button>
      </div>
      {chosen ? (
        <SelectBar count={`${chosen} texts`} onCancel={() => setChosen(0)}>
          <Button variant="primary">Move to a shelf</Button>
        </SelectBar>
      ) : null}
    </Part>
  );
}

function Controls() {
  const [on, setOn] = useState(true);
  const [off, setOff] = useState(false);
  const [ticked, setTicked] = useState(true);
  const [clear, setClear] = useState(false);
  return (
    <Part name="Switch, Checkbox and Radio">
      <label style={settingRow}>
        <span className="k-control-label" style={rowLabel}>
          At rest
        </span>
        <Switch checked={off} onCheckedChange={setOff} />
      </label>
      <label style={settingRow}>
        <span className="k-control-label" style={rowLabel}>
          On
        </span>
        <Switch checked={on} onCheckedChange={setOn} />
      </label>
      <label style={settingRow}>
        {/* The reason stays outside the label's words, so it keeps its full strength. */}
        <span style={rowLabel}>
          <span className="k-control-label">Disabled</span>
          <span className="k-hint" id="switch-why" style={{ display: "block" }}>
            This needs the server.
          </span>
        </span>
        <Switch checked={false} onCheckedChange={setOff} disabled aria-describedby="switch-why" />
      </label>
      <label style={settingRow}>
        <span className="k-control-label" style={rowLabel}>
          Busy, with a long label that wraps onto a second line
        </span>
        <Switch checked onCheckedChange={setOn} busy />
      </label>
      <Checkbox checked={clear} onCheckedChange={setClear}>
        At rest
      </Checkbox>
      <Checkbox checked={ticked} onCheckedChange={setTicked}>
        <span lang="nl">{LONG}</span>
      </Checkbox>
      <Checkbox checked disabled onCheckedChange={setTicked}>
        Disabled
      </Checkbox>
      {[false, true].map((value) => (
        <label key={String(value)} className="k-check">
          <Radio name="elements-radio" checked={on === value} onChange={() => setOn(value)} />
          <span className="k-control-label">{value ? "The other choice" : "One choice"}</span>
        </label>
      ))}
    </Part>
  );
}

function Heads() {
  const back = (
    <a href="#elements">
      <ArrowLeft size={16} aria-hidden />
      Read
    </a>
  );
  return (
    <Part name="Page head">
      <PageHead
        focusOnOpen={false}
        back={back}
        title={<span lang="nl">Nederlands voor beginners</span>}
        line="With a back link, a line and an action."
        action={<TextMenu name="Menu of Nederlands voor beginners" />}
      />
      <PageHead focusOnOpen={false} title="Words" />
    </Part>
  );
}

function Counts() {
  const [n, setN] = useState(1240);
  const [run, setRun] = useState(0);
  return (
    <Part name="Count">
      <p style={{ font: "800 34px/1 var(--font-title)", margin: 0 }}>
        <Count key={run} value={n} from={0} delay={300} suffix=" words" />
      </p>
      <div style={line}>
        <Button onClick={() => setN((v) => v + 10)}>Add 10</Button>
        <Button onClick={() => setRun((r) => r + 1)}>Count again</Button>
      </div>
    </Part>
  );
}

function Buttons() {
  const toast = useToast();
  const variants = ["primary", "secondary", "ghost", "danger"] as const;
  return (
    <Part name="Buttons">
      {(["md", "lg"] as const).map((size) => (
        <div key={size} style={line}>
          {variants.map((v) => (
            <Button key={v} variant={v} size={size}>
              {v} {size}
            </Button>
          ))}
        </div>
      ))}
      <Button variant="primary" size="lg" className="k-btn--block">
        Continue
      </Button>
      <div style={line}>
        <Button variant="ghost" icon aria-label="Edit">
          <Pencil size={18} />
        </Button>
        <Button variant="primary" aria-disabled="true">
          Disabled
        </Button>
        <Button aria-disabled="true">Disabled</Button>
        <Button variant="primary" aria-busy="true">
          <span className="k-spinner" aria-hidden="true" />
          Saving
        </Button>
      </div>
      <div style={line}>
        {(
          [
            ["Play in a lesson", "var(--accent)"],
            ["Play on the word card", "var(--ink)"],
          ] as const
        ).map(([name, color]) => (
          <span key={name} style={line}>
            <Button variant="ghost" icon className="play-btn" aria-label={name} style={{ color }}>
              <Volume2 size={18} />
            </Button>
            <span className="k-hint">{name}</span>
          </span>
        ))}
        <span style={line}>
          <Button variant="ghost" icon className="play-btn" aria-label="Playing" data-playing>
            <Volume2 size={18} />
          </Button>
          <span className="k-hint">Playing</span>
        </span>
        <span style={line}>
          <Button
            variant="ghost"
            icon
            className="play-btn play-btn--none"
            aria-label="No recording"
            onClick={() =>
              toast(
                "No recording",
                "It has no recording, and this device has no Dutch voice to read it aloud.",
              )
            }
          >
            <VolumeX size={18} />
          </Button>
          <span className="k-hint">Without a voice</span>
        </span>
      </div>
    </Part>
  );
}

function Fields() {
  const [text, setText] = useState(`Ik woon bij de ${LONG}.`);
  return (
    <Part name="Fields">
      <Input label="Empty" placeholder="Your answer" hint="A line of help." />
      <Input label="Filled" lang="nl" value={text} onChange={(e) => setText(e.target.value)} />
      <Input label="Disabled" disabled value="Not now" readOnly />
      <label style={{ position: "relative", display: "block" }}>
        <Search
          size={16}
          aria-hidden
          style={{ position: "absolute", left: 12, top: 14, color: "var(--ink-muted)" }}
        />
        <input className="k-input" aria-label="Search topics" placeholder="Search topics" />
      </label>
      <Input label="With an error" error="Write an address." defaultValue="htp:/" />
      <Textarea label="A tall field" lang="nl" placeholder="Schrijf wat je hoort" />
    </Part>
  );
}

function Selects() {
  const [provider, setProvider] = useState("a");
  const [turn, setTurn] = useState("paper");
  return (
    <Part name="Select">
      <Select
        label="Provider"
        value={provider}
        onValueChange={setProvider}
        options={[
          { value: "a", label: "Anthropic" },
          { value: "o", label: "Ollama on this computer" },
        ]}
      />
      <Select
        label="Disabled"
        disabled
        value="a"
        onValueChange={setProvider}
        options={[{ value: "a", label: "Anthropic" }]}
      />
      <div style={settingRow}>
        <span id="page-turn">Page turn</span>
        <Select
          aria-labelledby="page-turn"
          value={turn}
          onValueChange={setTurn}
          options={[
            { value: "paper", label: "Paper" },
            { value: "slide", label: "Slide" },
            { value: "none", label: "None" },
          ]}
        />
      </div>
    </Part>
  );
}

function Chips() {
  const [shelf, setShelf] = useState("All");
  return (
    <Part name="Chips">
      <div style={line}>
        <Chip>New</Chip>
        <Chip tone="accent">In your words</Chip>
        <Chip tone="warm">Learning</Chip>
        <Chip tone="success">Known</Chip>
      </div>
      <div className="k-fchips">
        {["All", "News", "Stories for the bus and the train in the morning", "Mine"].map((name) => (
          <button
            key={name}
            type="button"
            className="k-fchip"
            aria-pressed={shelf === name}
            onClick={() => setShelf(name)}
          >
            <span className="k-fchip-t">{name}</span>
          </button>
        ))}
        <button type="button" className="k-fchip k-fchip--add">
          <Plus size={14} aria-hidden />
          <span className="k-fchip-t">New shelf</span>
        </button>
      </div>
    </Part>
  );
}

function TabRows() {
  const [view, setView] = useState("cards");
  const [source, setSource] = useState("paste");
  return (
    <Part name="Tabs">
      <Tabs
        aria-label="View"
        value={view}
        onValueChange={setView}
        items={[
          { value: "cards", label: "Cards" },
          { value: "list", label: "List" },
          { value: "level", label: "By level", count: 3 },
        ]}
      />
      <Tabs
        ruled
        aria-label="Source"
        value={source}
        onValueChange={setSource}
        items={[
          { value: "paste", label: "Paste", content: <p>Paste a text.</p> },
          { value: "web", label: "Web page", content: <p>A link.</p> },
          { value: "photo", label: "Photo or scan", content: <p>A photo.</p> },
        ]}
      />
    </Part>
  );
}

const GOALS: Goal[] = [
  { key: "words", name: "Words for A2", have: 1202, need: 1600, unit: "" },
  { key: "Grammar", name: "Grammar", have: 9, need: 17, unit: " topics" },
  { key: "Reading", name: "Reading", have: 2350, need: 5000, unit: " words" },
];
/** A goal that is done, one at zero and one with long numbers. */
const ENDS: Goal[] = [
  { ...GOALS[0]!, have: 1600, name: `Words for ${LONG}` },
  { ...GOALS[1]!, have: 0 },
  { ...GOALS[2]!, have: 123456, need: 1500000 },
];
const goalLink = () => <a href="#goals" />;

function GoalRows() {
  return (
    <Part name="Goals">
      <Goals goals={GOALS} link={goalLink} />
      <Goals goals={GOALS.slice(1)} link={goalLink} />
      <Goals goals={ENDS} link={goalLink} />
      <Goals waiting link={goalLink} />
      <div style={{ maxWidth: 760 }}>
        <Goals goals={[{ ...GOALS[0]!, started: 34 }, GOALS[1]!, GOALS[2]!]} link={goalLink} />
      </div>
      <div style={{ maxWidth: 446 }}>
        <Goals
          as="stack"
          goals={[{ ...GOALS[0]!, started: 34 }, GOALS[1]!, GOALS[2]!]}
          times={{ level: null, words: [2, 4], grammar: [1, 2], reading: [1, 1] }}
          link={goalLink}
        />
      </div>
    </Part>
  );
}

function Rows() {
  return (
    <Part name="Rows">
      <ul className="k-list">
        <li>
          <button type="button" className="k-row">
            <span className="k-row-main">
              <span className="k-row-title" lang="nl">
                De {LONG}
              </span>
              <span className="k-row-hint">A row with a line</span>
            </span>
            <ArrowRight size={16} className="k-row-go" aria-hidden />
          </button>
        </li>
        <li>
          <button type="button" className="k-row">
            <span className="k-row-main">
              <span className="k-row-title">A row with a status</span>
            </span>
            <span className="k-row-status">3 of 10</span>
            <ArrowRight size={16} className="k-row-go" aria-hidden />
          </button>
        </li>
        <li>
          <button type="button" className="k-row" aria-disabled="true">
            <span className="k-row-main">
              <span className="k-row-title">Talk about a text</span>
              <span className="k-row-hint">Talking needs a connection.</span>
            </span>
            <ArrowRight size={16} className="k-row-go" aria-hidden />
          </button>
        </li>
      </ul>
    </Part>
  );
}

function Toasts() {
  const toast = useToast();
  return (
    <Part name="Toast">
      <div style={line}>
        <Button onClick={() => toast("Saved to your words.")}>Show a toast</Button>
        <Button
          onClick={() =>
            toast(`Removed ${LONG} from your words.`, undefined, {
              label: "Undo",
              onAct: () => toast("Put back."),
            })
          }
        >
          Show a toast with Undo
        </Button>
      </div>
    </Part>
  );
}

function Links() {
  return (
    <Part name="Links">
      <div style={line}>
        <button type="button" className="k-link">
          All words <ArrowRight size={16} aria-hidden />
        </button>
        <button type="button" className="k-link k-link--sm">
          Undo
        </button>
        <button type="button" className="k-link k-link--danger">
          Delete this text
        </button>
        <button type="button" className="k-link" aria-disabled="true">
          Not now
        </button>
      </div>
    </Part>
  );
}

function Minutes() {
  const [minutes, setMinutes] = useState(20);
  return (
    <Part name="Slider">
      <p id="minutes" style={{ margin: 0 }}>
        Minutes a day, at most: <strong>{minutes}</strong>
      </p>
      <StepSlider
        aria-labelledby="minutes"
        steps={[5, 10, 15, 20, 30, 45]}
        value={minutes}
        onValueChange={setMinutes}
        valueText={(m) => `${m} minutes`}
      />
    </Part>
  );
}

function DeleteDialog() {
  const [open, setOpen] = useState(false);
  return (
    <Part name="Dialog">
      <div style={line}>
        <Button onClick={() => setOpen(true)}>Open the delete dialog</Button>
      </div>
      <Dialog
        open={open}
        onOpenChange={setOpen}
        alert
        look="0.5"
        title="Delete this text"
        description={`"Nederlands voor beginners" will be removed from Your texts.`}
      >
        <div className="k-dialog-actions">
          <Button variant="ghost" data-dialog-cancel="" onClick={() => setOpen(false)}>
            Cancel
          </Button>
          <Button variant="danger" onClick={() => setOpen(false)}>
            Delete
          </Button>
        </div>
      </Dialog>
    </Part>
  );
}

/** The frame of a lesson and of Review, each state over the whole window as in the app. */
const LESSONS = {
  task: "A task",
  right: "A right answer",
  wrong: "A wrong answer",
  unchecked: "An answer that nobody checked",
  question: "Review, a card",
  answer: "Review, the answer",
  many: "Review, 400 cards",
} as const;
type LessonState = keyof typeof LESSONS;

const COUNTS: Record<LessonState, NonNullable<LessonTopProps["counts"]>> = {
  task: { answered: 0, toRetry: 0, toGo: 10, unit: "exercise" },
  right: { answered: 9, toRetry: 0, toGo: 1, unit: "exercise" },
  wrong: { answered: 9, toRetry: 1, toGo: 1, unit: "exercise" },
  unchecked: { answered: 9, toRetry: 0, toGo: 1, unit: "exercise" },
  question: { answered: 0, toRetry: 0, toGo: 32, unit: "card" },
  answer: { answered: 6, toRetry: 11, toGo: 25, unit: "card" },
  many: { answered: 0, toRetry: 0, toGo: 400, unit: "card" },
};
const RATES: Rate[] = ["again", "hard", "good", "easy"];
const INTERVALS: Record<Rate, { interval: string }> = {
  again: { interval: "10 min", spoken: "10 minutes" },
  hard: { interval: "2 days" },
  good: { interval: "5 days" },
  easy: { interval: "11 days" },
};
const SHEETS = {
  right: ["Well done", null],
  wrong: ["Not quite. The answer is the canal.", "de gracht is the canal. The garden is de tuin."],
  unchecked: [
    "The AI could not check your sentence.",
    "If you go on, it will not count as right or wrong.",
  ],
} as const;
const choice: CSSProperties = {
  display: "flex",
  alignItems: "center",
  justifyContent: "space-between",
  minHeight: 56,
  padding: "8px 14px",
  boxSizing: "border-box",
  border: "1.5px solid var(--line-strong)",
  background: "var(--sheet)",
};
const chosen = (color: string): CSSProperties => ({
  borderColor: color,
  background: `color-mix(in srgb, ${color} 12%, var(--sheet))`,
});

function LessonWord({ children, size }: { children: string; size: number }) {
  return (
    <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
      <Button icon className="play-btn" aria-label={`Play ${children}`}>
        <Volume2 size={18} strokeWidth={1.5} aria-hidden />
      </Button>
      <span
        lang="nl"
        style={{ font: `500 ${size}px/1.2 var(--font-reading)`, overflowWrap: "anywhere" }}
      >
        {children}
      </span>
    </div>
  );
}

const FLING: Record<Rate, Direction> = { again: "left", hard: "down", good: "right", easy: "up" };
const REVIEWED = ["de afspraak", "verhuizen", LONG];

/** Check brings the result, and Show answer the answer: `arrivedAt` is the moment each shows. */
function LessonExample({ state: first, onLeave }: { state: LessonState; onLeave: () => void }) {
  const [{ state, arrivedAt }, setShown] = useState(() => ({
    state: first,
    arrivedAt: performance.now(),
  }));
  const show = (next: LessonState) => setShown({ state: next, arrivedAt: performance.now() });
  const task = useRef<HTMLHeadingElement>(null);
  useLayoutEffect(() => task.current?.focus({ preventScroll: true }), []);
  const { card: paperRef, swipe, at, word } = useCard("xy", REVIEWED, () => show("question"));
  const lean = RATES.find((rate) => FLING[rate] === swipe.leaning);
  const start = COUNTS[first];
  const card = start.unit === "card";
  const answered = state === "right" || state === "wrong";
  const done = card ? at : Number(state !== first);
  const counts = { ...start, answered: start.answered + done, toGo: start.toGo - done };
  const all = counts.answered + counts.toRetry + counts.toGo;
  const next = (label: string, key: string, onClick: () => void) => (
    <ArmedButton
      variant="primary"
      size="lg"
      className="k-btn--block"
      arrivedAt={arrivedAt}
      wait={200}
      aria-keyshortcuts={key}
      onClick={onClick}
    >
      {label}{" "}
      <kbd className="k-key" aria-hidden>
        {key}
      </kbd>
    </ArmedButton>
  );
  const sheet = state === "right" || state === "wrong" || state === "unchecked" ? state : null;
  return (
    <LessonFrame
      label={LESSONS[first]}
      {...(card
        ? { place: "center", held: state === "answer", swipe: swipe.handlers, contentKey: at }
        : { place: "task" })}
      onLeave={onLeave}
      top={
        <LessonTop
          close={card ? "Close Review" : "Close the lesson"}
          onClose={onLeave}
          share={counts.answered / all}
          barText={`${counts.answered} of ${all}`}
          counts={counts}
          {...(card
            ? { undo: { onUndo: () => {}, ready: counts.answered > 0, showKey: true } }
            : {})}
        />
      }
      bottom={
        <PinnedBar>
          {state === "answer" ? (
            <RateButtons
              rates={INTERVALS}
              onRate={(rate) => swipe.decide(FLING[rate], "button")}
              keys
              {...(lean ? { lean } : {})}
              arrivedAt={arrivedAt}
            />
          ) : card ? (
            next("Show answer", "Space", () => show("answer"))
          ) : (
            next("Check", "Enter", () => show("right"))
          )}
        </PinnedBar>
      }
      sheet={
        sheet ? (
          <ResultSheet
            tone={sheet === "unchecked" ? "none" : sheet}
            title={SHEETS[sheet][0]}
            arrivedAt={arrivedAt}
            actions={next("Continue", "Enter", onLeave)}
          >
            {SHEETS[sheet][1] ? <p style={{ marginTop: 4 }}>{SHEETS[sheet][1]}</p> : null}
            <p style={{ marginTop: 8, fontSize: 13 }}>
              Where you met it:{" "}
              <i lang="nl" style={{ fontFamily: "var(--font-reading)", fontSize: 14 }}>
                Ze woont in Utrecht, een mooie stad met veel grachten.
              </i>{" "}
              <span lang="nl">Een dag in Utrecht</span>
            </p>
          </ResultSheet>
        ) : undefined
      }
    >
      {card ? (
        <div
          ref={paperRef}
          data-swipe-card="xy"
          style={{
            padding: "26px 22px",
            border: `2px solid var(${lean ? `--rate-${lean}` : "--tower"})`,
            background: "var(--sheet)",
            boxShadow: "var(--chart-rule)",
            userSelect: "none",
          }}
        >
          <LessonWord size={28}>{word}</LessonWord>
          <p lang="nl" style={{ margin: "14px 0 0", font: "400 18px/1.5 var(--font-reading)" }}>
            Ik heb morgen een afspraak bij de dokter.
          </p>
          {state === "answer" ? (
            <div data-answer="">
              <p style={{ margin: "14px 0 0", fontWeight: 600 }}>the appointment</p>
              <p style={{ margin: "4px 0 0" }}>I have an appointment at the doctor's tomorrow.</p>
            </div>
          ) : null}
        </div>
      ) : (
        <>
          <h2
            ref={task}
            tabIndex={-1}
            data-task=""
            style={{ font: "600 17px/1.3 var(--font-display)" }}
          >
            Choose the meaning
          </h2>
          <div style={{ margin: "14px 0 18px" }}>
            <LessonWord size={24}>de gracht</LessonWord>
          </div>
          <div style={{ ...column, gap: 10 }}>
            {["the garden", "the canal", "the bridge", "the street"].map((text) => {
              const right = answered && text === "the canal";
              const wrong = state === "wrong" && text === "the garden";
              return (
                <div
                  key={text}
                  style={{
                    ...choice,
                    ...(right ? chosen("var(--success)") : wrong ? chosen("var(--danger)") : {}),
                  }}
                >
                  {text}
                  {right ? <Check size={20} color="var(--known-ink)" aria-hidden /> : null}
                  {wrong ? <X size={18} color="var(--danger)" aria-hidden /> : null}
                </div>
              );
            })}
          </div>
        </>
      )}
    </LessonFrame>
  );
}

function Lessons() {
  const [state, setState] = useState<LessonState | null>(null);
  const opener = useRef<HTMLButtonElement>(null);
  const leave = () => {
    setState(null);
    opener.current?.focus({ preventScroll: true });
  };
  return (
    <Part name="The frame of a lesson and of Review">
      <div style={line}>
        {(Object.keys(LESSONS) as LessonState[]).map((s) => (
          <Button
            key={s}
            onClick={(e) => {
              opener.current = e.currentTarget;
              setState(s);
            }}
          >
            {LESSONS[s]}
          </Button>
        ))}
      </div>
      {state ? <LessonExample state={state} onLeave={leave} /> : null}
    </Part>
  );
}

function LessonCounts() {
  const [answered, setAnswered] = useState(3);
  const [undone, setUndone] = useState(false);
  const counts = { answered, toRetry: answered % 3, toGo: 12 - answered, unit: "card" } as const;
  return (
    <Part name="The counts of a lesson and Review's four answers">
      <div>
        <LessonTop
          close="Close Review"
          onClose={() => setAnswered(0)}
          share={answered / (12 + counts.toRetry)}
          barText={`${answered} of 12`}
          counts={counts}
          undo={{
            onUndo: () => {
              setAnswered((n) => n - 1);
              setUndone(true);
            },
            ready: answered > 0 && !undone,
            showKey: false,
          }}
        />
      </div>
      <RateButtons
        rates={INTERVALS}
        onRate={() => {
          setAnswered((n) => (n + 1) % 13);
          setUndone(false);
        }}
        keys={false}
        lean="good"
        arrivedAt={0}
      />
    </Part>
  );
}

function Notices() {
  return (
    <Part name="Notices">
      <p className="k-notice" role="status">
        Anki is not reachable, so card status and adding cards don't work.
      </p>
      <ErrorNotice
        title="Your texts could not be loaded."
        error={null}
        role="status"
        settingsLink={false}
        onRetry={() => {}}
      />
      <EmptyState
        icon={<Search size={20} />}
        title="No texts of your own yet"
        description="Start with a story above."
        action={<Button>Add text</Button>}
      />
    </Part>
  );
}

const LONGEST = "arbeidsongeschiktheidsverzekering";

/** `word` lit where it stands in `sentence`. */
function lit(sentence: string, word: string) {
  const at = sentence.indexOf(word);
  return <Lit text={sentence} spans={[[at, at + word.length]]} />;
}

function NextThings() {
  return (
    <Part name="Next thing and lit words">
      <div>
        <NextUp
          name={
            <>
              <span lang="nl">Lezen</span>, set 2
            </>
          }
          state="Not started"
          line={lit("Wanneer kun je bellen voor een afspraak?", "afspraak")}
          action={
            <>
              <Button size="lg">Mock exam</Button>
              <Button variant="primary" size="lg">
                Practice
              </Button>
            </>
          }
        />
        <NextUp
          name="Unit 3 of 4, Wonen"
          state="4 of 12 words known"
          meter={<Meter value={33} />}
          line={lit(`Heeft Fatima een ${LONGEST}?`, LONGEST)}
          action={
            <Button variant="primary" size="lg">
              Continue with Wonen
            </Button>
          }
        />
        <NextUp
          name="At the bakery"
          state="With no sentence"
          action={
            <Button variant="primary" size="lg">
              Start
            </Button>
          }
        />
      </div>
    </Part>
  );
}

const WIDE = [
  ["Lezen", "65 minutes, about 25 questions", "Practiced, mock exam 76%", 76],
  ["Kennis van de Nederlandse Maatschappij", "45 minutes, about 40 questions", "Not started", 0],
  [LONGEST, "4 tasks", "Not started", 13],
] as const;

function WideRows() {
  return (
    <Part name="Wide rows">
      <ul className="k-list">
        {WIDE.map(([name, facts, state]) => (
          <li key={name}>
            <RowLink
              label={<span lang="nl">{name}</span>}
              cols={[facts, state]}
              onOpen={() => {}}
            />
          </li>
        ))}
      </ul>
      <ul className="k-list">
        {WIDE.map(([name, , , known]) => (
          <li key={name}>
            <RowLink
              icon={<Search size={18} strokeWidth={1.5} />}
              label={<span lang="nl">{name}</span>}
              line="With an icon, a line and a bar"
              cols={[<Meter key="bar" value={known} />, `${known}% known`]}
              link={<a href="#elements" />}
            />
          </li>
        ))}
      </ul>
    </Part>
  );
}

function PlateAndSlips() {
  const [opened, setOpened] = useState("");
  const [sounds, setSounds] = useState(true);
  return (
    <>
      <Part name="Plate">
        <Plate label="Today">
          <h3 style={{ font: "800 28px/1.05 var(--font-title)", margin: 0 }}>Flashcards</h3>
          <p style={{ color: "var(--ink-muted)", margin: "6px 0 16px" }}>10 cards that are due</p>
          <Button variant="primary" size="lg">
            Continue
          </Button>
        </Plate>
      </Part>
      <Part name="Slips">
        <div className="k-slips">
          <Slip
            title="Words you met while reading"
            big="30"
            words={["vers", "halen", "huren"]}
            onOpen={() => setOpened("Words you met while reading")}
          />
          <Slip
            title="Your mistakes this week"
            big="6"
            words={["de afspraak", "verhuizen", "het gesprek"]}
            missed
            onOpen={() => setOpened("Your mistakes this week")}
          />
          <Slip
            title="Adjective endings (the -e rule)"
            line="Grammar, 55% right"
            meter={55}
            onOpen={() => setOpened("Adjective endings (the -e rule)")}
          />
          <Slip title="Learn new words" big="10" words={[LONG]} busy onOpen={() => {}} />
          <Slip
            title="Words you met while reading, as a link"
            big="7"
            words={["vers", "vers", "halen"]}
            link={<a href="#elements" />}
          />
          <Slip
            title="Your mistakes with separable verbs this week"
            words={["de buurman"]}
            error={
              <NoticeLine tone="problem" action={{ label: "Try again", onAct: () => {} }}>
                The lesson could not be prepared.
              </NoticeLine>
            }
            onOpen={() => setOpened("Your mistakes with separable verbs this week")}
          />
        </div>
        <p className="k-hint" role="status">
          {opened ? `Opened: ${opened}` : "No slip opened yet"}
        </p>
      </Part>
      <Part name="Section head">
        <SectionHead
          title="Optional"
          id="head-link"
          action={
            <button type="button" className="k-link k-link--sm">
              All words <ArrowRight size={16} aria-hidden />
            </button>
          }
        />
        <SectionHead
          title="Your texts"
          id="head-menu"
          action={<TextMenu name="Menu of Your texts" />}
        />
      </Part>
      <Part name="Row link">
        <ul className="k-list">
          <li>
            <RowLink label="Grammar" onOpen={() => {}} />
          </li>
          <li>
            <RowLink
              icon={<BookText size={18} />}
              label="Courses"
              line="Unit 3 of 12"
              end="BETA"
              onOpen={() => {}}
            />
          </li>
          <li>
            <RowLink
              label="Exam, as a link"
              line={<span lang="nl">Lezen</span>}
              link={<a href="#elements" />}
            />
          </li>
          <li>
            <RowLink label="40 to practice today" end="Open Today" link={<a href="#elements" />} />
          </li>
          <li>
            <RowLink label="Busy" busy onOpen={() => {}} />
          </li>
          <li>
            <RowLink
              label="Disabled"
              line="Talk needs a connection to your AI provider."
              disabled
              onOpen={() => {}}
            />
          </li>
        </ul>
      </Part>
      <Part name="Setting row">
        <div>
          <SettingRow
            label="Sounds"
            line="A short sound after an answer."
            htmlFor="gallery-sounds"
            control={
              <Switch
                id="gallery-sounds"
                checked={sounds}
                onCheckedChange={setSounds}
                aria-describedby="gallery-sounds-line"
              />
            }
          />
          <SettingRow label="Reviews a day" control={<span>100</span>} />
          <SettingRow
            label="Disabled"
            line="This needs the server."
            htmlFor="gallery-off"
            control={
              <Switch
                id="gallery-off"
                checked={false}
                disabled
                onCheckedChange={() => {}}
                aria-describedby="gallery-off-line"
              />
            }
          />
        </div>
      </Part>
      <Part name="Meter">
        <div style={{ width: 300, maxWidth: "100%" }}>
          <Meter value={55} label="Adjective endings" />
        </div>
      </Part>
      <GoalRows />
      <Part name="Notice line">
        <div>
          <NoticeLine>Talk needs a connection to your AI provider.</NoticeLine>
          <NoticeLine action={{ label: "Open Your devices", onAct: () => {} }} onClose={() => {}}>
            Sync stopped at 10:42. What you do is saved on this phone.
          </NoticeLine>
          <NoticeLine tone="problem" action={{ label: "Try again", onAct: () => {} }}>
            The lesson could not be prepared.
          </NoticeLine>
        </div>
      </Part>
    </>
  );
}

/** A word for the card's footer: no card yet. */
const FOOTER_WORD: InspectorEntry = {
  textId: "gallery",
  tokenIndex: 1,
  surface: "woont",
  lemma: "wonen",
  key: "wonen",
  label: "new",
  state: "unknown",
  pKnown: 0.1,
  pos: "VERB",
  glosses: ["to live"],
  decks: [],
  inAnki: false,
  anki: {
    status: "absent",
    noteIds: [],
    cardIds: [],
    prioritized: false,
    markedKnown: false,
    overridden: false,
  },
  sentence: "Ze woont in Utrecht.",
  sentenceHighlight: [3, 8],
};
const footerCard = (
  status: InspectorEntry["anki"]["status"],
  more: Partial<InspectorEntry["anki"]> = {},
  state: InspectorEntry["state"] = "learning",
): InspectorEntry => ({
  ...FOOTER_WORD,
  state,
  anki: { ...FOOTER_WORD.anki, status, noteIds: [1], cardIds: [1], ...more },
});

type FooterCase = Partial<Parameters<typeof wordCardState>[0]>;
const FOOTERS: [string, FooterCase][] = [
  ["No card", { meaning: "to live", deck: "Core 2k" }],
  ["No meaning", {}],
  ["Anki, no card", { native: false, deck: "Core 2k" }],
  ["Just added", { canUndo: "added" }],
  ["Just marked known", { canUndo: "known" }],
  ["New card", { entry: footerCard("new", {}, "unknown") }],
  ["Suspended", { entry: footerCard("suspended", {}, "unknown") }],
  ["Learning", { entry: footerCard("review", { detail: "In review · due in 6 days" }) }],
  ["Known by you", { entry: footerCard("review", { markedKnown: true }, "known") }],
  [
    "Studied by its meanings",
    {
      entry: {
        ...FOOTER_WORD,
        studiedMeanings: [
          { gloss: "to live", key: "wonen~live", state: "learning" },
          { gloss: "to stay", key: "wonen~stay", state: "learning" },
        ],
      },
    },
  ],
  ["Met", { entry: { ...FOOTER_WORD, state: "seen" }, deck: "Core 2k" }],
  ["Ignored", { entry: { ...FOOTER_WORD, state: "ignored" } }],
  [
    "Set by hand, Anki",
    { native: false, entry: footerCard("review", { overridden: true }, "known") },
  ],
  ["Card not available", { entry: footerCard("unavailable") }],
  ["Busy", { busy: true, meaning: "to live", deck: "Core 2k" }],
  ["Loading", { entry: null }],
  ["Failed", { entry: null, error: new Error("database is locked") }],
  ["Failed, no connection", { entry: null, error: new Error("Failed to fetch") }],
];
const footerState = (p: FooterCase) =>
  wordCardState({
    entry: FOOTER_WORD,
    error: null,
    native: true,
    busy: false,
    canUndo: null,
    ...p,
  });

/** The foot of the word card: every state, and one that changes as you press. */
function CardFooters() {
  const [added, setAdded] = useState(false);
  return (
    <Part name="Word card footer">
      <p className="k-hint">Press the button to see the state change.</p>
      <div data-footer="Changes">
        <WordCardFooter
          state={footerState({ meaning: "to live", canUndo: added ? "added" : null })}
          stateKey="wonen"
          onAct={() => setAdded((v) => !v)}
        />
      </div>
      {FOOTERS.map(([name, p]) => (
        <div key={name} data-footer={name}>
          <p className="k-hint">{name}</p>
          <WordCardFooter state={footerState(p)} stateKey={name} onAct={() => {}} />
        </div>
      ))}
    </Part>
  );
}

function Covers() {
  const [unroll, setUnroll] = useState(0);
  return (
    <Part name="Covers">
      <div style={line}>
        <TextCover look="mounted" title="Een dag in Utrecht" kind="paste" progress={0.5} />
        <TextCover look="mounted" title={LONG.repeat(3)} kind="pdf" />
        <TextCover look="mounted" title="حكايات من هولندا" kind="url" progress={0.4} />
        <TextCover look="mounted" title="Unit 4: Werk" kind="course" finished />
        <TextCover
          look="mounted"
          title="Nieuwe brug in Rotterdam"
          kind="story"
          className="lib-illustrated-cover"
          progress={0.7}
        >
          <CoverArtwork artwork={27} />
        </TextCover>
        <TextCover
          key={unroll}
          look="mounted"
          title="De vuurtoren van Texel"
          kind="story"
          className="lib-illustrated-cover"
          finished
          band="unroll"
        >
          <CoverArtwork artwork={5} />
        </TextCover>
      </div>
      <div style={line}>
        <Button onClick={() => setUnroll((n) => n + 1)}>Unroll the band</Button>
      </div>
    </Part>
  );
}

export function Elements() {
  return (
    <div className="page page--list" data-gallery="elements" data-look="0.5" id="elements">
      <PageHead focusOnOpen={false} title="Elements" line="The shared parts of 0.5.0." />
      <div style={{ display: "flex", flexDirection: "column", gap: 32 }}>
        <Springs />
        <NextThings />
        <WideRows />
        <PlateAndSlips />
        <SortCard />
        <ReviewCard />
        <Lessons />
        <LessonCounts />
        <MenuSheet />
        <DragSheet />
        <Part name="Menu">
          <TextMenu name="Menu of the sample text" />
        </Part>
        <ItemMenus />
        <Controls />
        <Heads />
        <Counts />
        <Buttons />
        <Fields />
        <Selects />
        <Chips />
        <TabRows />
        <Rows />
        <Toasts />
        <Links />
        <Minutes />
        <DeleteDialog />
        <Notices />
        <CardFooters />
        <WordCards />
        <Coasts />
        <Covers />
        <Input label="A field at the end of the page" />
      </div>
    </div>
  );
}
