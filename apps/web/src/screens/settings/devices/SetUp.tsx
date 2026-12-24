/** Set up sync on this device: a place, a passphrase and a name, then the first sync. */
import { ChevronRight } from "lucide-react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { type FormEvent, useEffect, useId, useRef, useState } from "react";
import { placeName } from "@app/db";
import { Button, Input, Radio, SectionHead, Skeleton, Spinner, useToast } from "@app/ui";
import { useServices } from "../../../services/context.js";
import { errorText } from "../../../services/errors.js";
import type { SetUpHow, SyncPlace, SyncStatus } from "../../../services/syncTypes.js";
import { useBackClose } from "../../../shell/backStack.js";
import "./devices.css";
import { AccountName, MakeOne, PassphraseField } from "./Secrets.js";

type Kind = SyncPlace["kind"];

/** A choice under Where: the server connected with a pairing code, a server, a folder or WebDAV. */
type Choice = "paired" | Kind;

const HOWS: { how: SetUpHow; title: string; sub: string }[] = [
  {
    how: "join",
    title: "Join your synced data",
    sub: "Get the data you synced before. You need its passphrase or recovery key.",
  },
  {
    how: "start",
    title: "Start syncing from this device",
    sub: "Start with the data on this device. You choose a passphrase and get a recovery key.",
  },
];

/** SY-R's button shows only with this device's flag set (until the three-device check). */
function replaceFlag(): boolean {
  try {
    return localStorage.getItem("vuurtoren.flags.replaceSync") === "1";
  } catch {
    return false;
  }
}

/** The places this device can choose. */
function choices(status: SyncStatus): { id: Choice; title: string; sub: string }[] {
  return [
    ...(status.paired
      ? [
          {
            id: "paired" as const,
            title: "Your Vuurtoren server",
            sub: `This device is connected to ${new URL(status.paired).host}.`,
          },
        ]
      : []),
    // A phone connected with a pairing code has its server: Change server starts over instead.
    ...(status.paired && status.scan
      ? []
      : [
          {
            id: "server" as const,
            // The connected server is Your Vuurtoren server, so this one is another.
            title: status.paired ? "Another Vuurtoren server" : "Your Vuurtoren server",
            sub: "A Vuurtoren server you run yourself.",
          },
        ]),
    ...(status.places.includes("folder")
      ? [
          {
            id: "folder" as const,
            title: "A folder you already sync",
            sub: "A folder that Syncthing, Dropbox or iCloud Drive keeps in sync.",
          },
        ]
      : []),
    ...(status.places.includes("webdav")
      ? [
          {
            id: "webdav" as const,
            title: "WebDAV",
            sub: "Nextcloud, ownCloud or a NAS.",
          },
        ]
      : []),
  ];
}

/**
 * Connected with a pairing code but not syncing yet: start over with another server. The
 * stored sync token is deleted, so this asks first.
 */
export function ChangeServer({ host }: { host: string }) {
  const services = useServices();
  const qc = useQueryClient();
  const [asking, setAsking] = useState(false);
  // The button and the question take each other's place, and hand on the focus.
  const button = useRef<HTMLButtonElement>(null);
  const question = useRef<HTMLDivElement>(null);
  const asked = useRef(false);
  useEffect(() => {
    if (asking) question.current?.focus();
    else if (asked.current) button.current?.focus();
    asked.current = asking;
  }, [asking]);
  const forget = useMutation({
    mutationFn: () => services.stopSync(),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["sync"] }),
  });
  if (!asking) {
    return (
      <div className="row">
        <Button ref={button} type="button" variant="ghost" onClick={() => setAsking(true)}>
          Change server…
        </Button>
      </div>
    );
  }
  return (
    <div
      ref={question}
      tabIndex={-1}
      className="stack sync-confirm"
      role="group"
      aria-label="Change server"
    >
      <p style={{ margin: 0 }}>
        Forget {host}? To sync with this server later, you will need to connect this device again.
      </p>
      <div className="row">
        <Button
          type="button"
          variant="primary"
          onClick={() => forget.mutate()}
          disabled={forget.isPending}
        >
          Forget and change server
        </Button>
        <Button type="button" variant="ghost" onClick={() => setAsking(false)}>
          Cancel
        </Button>
      </div>
      {forget.isError ? (
        <p role="alert" className="error-text" style={{ margin: 0 }}>
          {errorText(forget.error)}
        </p>
      ) : null}
    </div>
  );
}

/** A screen that takes a form's place says so to a screen reader: its heading takes the focus. */
function focusHeading(el: HTMLElement | null) {
  const heading = el?.querySelector("h2");
  if (!heading) return;
  heading.tabIndex = -1;
  heading.focus();
}

/** Choose a place, a passphrase and this device's name; then the first sync. */
export function SetUp({
  status,
  onRecovery,
  needsChoice = false,
  page,
  places,
  active = page?.active ?? true,
}: {
  status: SyncStatus;
  onRecovery: (key: string) => void;
  /** Phones: Next waits until This device has a choice. */
  needsChoice?: boolean;
  /** The places it offers in Settings, where the others stand under Advanced. */
  places?: readonly Choice[] | undefined;
  /** False while it is out of sight. */
  active?: boolean;
  /** The page Start syncing from this device in Settings: its head is the page's. */
  page?: {
    /** False while the page is out of sight. */
    active: boolean;
    onBack: () => void;
    onJoin: () => void;
  };
}) {
  const services = useServices();
  const qc = useQueryClient();
  const toast = useToast();
  const own = useId();
  // The page's own form keeps its id (devices.css); the one under Advanced needs another.
  const heading = places && !places.includes("paired") ? own : "sync-h";
  const options = places ? choices(status).filter((c) => places.includes(c.id)) : choices(status);
  // The connected server, unless these places are others: then the steps begin with the first.
  const paired = !places || places.includes("paired") ? status.paired : null;
  // A server connected with a pairing code holds another device's data, unless it was empty when
  // this device paired (a new server, or after Start new sync).
  const [how, setHow] = useState<SetUpHow | null>(
    page ? "start" : paired ? (status.pairedEmpty ? "start" : "join") : null,
  );
  const [choice, setChoice] = useState<Choice>(options[0]!.id);
  const kind: Kind = choice === "paired" ? "server" : choice;
  const [fields, setFields] = useState<Record<string, string>>({});
  const [passphrase, setPassphrase] = useState("");
  const [show, setShow] = useState(false);
  // A passphrase does not outlive leaving the page.
  if (!active && passphrase) setPassphrase("");
  const [name, setName] = useState(status.deviceName);
  const [progress, setProgress] = useState<string | null>(null);
  const f = (k: string) => fields[k] ?? "";
  if (!active && f("password")) setFields((x) => ({ ...x, password: "" }));
  const set = (k: string) => (e: { target: { value: string } }) =>
    setFields((x) => ({ ...x, [k]: e.target.value }));

  const place = (): SyncPlace => {
    switch (kind) {
      case "server":
        return choice === "paired"
          ? { kind, url: status.paired!, token: "", kept: true }
          : { kind, url: f("url").trim(), token: f("token").trim() };
      case "webdav":
        return { kind, url: f("url").trim(), user: f("user").trim(), password: f("password") };
      case "folder":
        return { kind, path: f("path") };
    }
  };
  /** The chosen place in a few words, for "Connected to …". */
  const placeShort = (): string => {
    const p = place();
    if (p.kind === "folder") return p.path;
    try {
      return new URL(p.url).host;
    } catch {
      return p.url;
    }
  };
  const ready =
    how !== null &&
    passphrase.trim().length >= 8 &&
    (choice === "paired"
      ? true
      : kind === "server"
        ? /^https?:\/\/./.test(f("url").trim())
        : kind === "webdav"
          ? /^https?:\/\/./.test(f("url").trim()) && !!f("user").trim()
          : !!f("path"));

  // Replace the place's data with this device's library. Behind a flag until the three-device check
  // has passed (vuurtoren.flags.replaceSync = "1" in this device's storage).
  const canReplace = !!services.replaceSyncData && replaceFlag();
  const [confirmReplace, setConfirmReplace] = useState(false);
  const replace = useMutation({
    mutationFn: () => services.replaceSyncData!(place(), passphrase, name, setProgress),
    onSuccess: async (r) => {
      setPassphrase("");
      setConfirmReplace(false);
      if (r.recoveryKey) onRecovery(r.recoveryKey);
      toast(
        "Sync started again",
        `${
          place().kind === "folder"
            ? "The old data is kept as a backup in this folder."
            : "The old data is kept on the server."
        } Your other devices join again with the new passphrase.`,
      );
      await qc.invalidateQueries();
    },
  });
  const start = useMutation({
    mutationFn: () => services.setUpSync(place(), how!, passphrase, name, setProgress),
    onSuccess: async (r) => {
      setPassphrase("");
      if (r.recoveryKey) onRecovery(r.recoveryKey);
      toast(
        r.error ? "This device is connected" : r.created ? "Sync is on" : "This device is in sync",
        r.error
          ? "Sync hasn't finished yet."
          : r.created
            ? "Choose Join your synced data on your other devices, with the same passphrase."
            : "Your data from your other devices is here.",
        r.error
          ? {
              label: "Sync now",
              onAct: () => void services.syncNow(() => {}).finally(() => qc.invalidateQueries()),
            }
          : undefined,
      );
      await qc.invalidateQueries();
    },
    onError: () => document.getElementById(`${own}-pass`)?.focus(),
    // Whatever happened, show what is set up now.
    onSettled: () => qc.invalidateQueries({ queryKey: ["sync"] }),
  });
  /** Without its passphrase, Replace it has nothing to start with: back to the form. */
  const again = () => {
    setConfirmReplace(false);
    replace.reset();
    start.reset();
  };
  // The question does not wait for someone who left: its passphrase has gone.
  if (!active && confirmReplace && replace.isIdle) setConfirmReplace(false);
  const pick = useMutation({
    mutationFn: () => services.pickSyncFolder(),
    onSuccess: (path) => path && setFields((x) => ({ ...x, path })),
  });
  // One step at a time: this device and where, then the place's details, then the name and
  // passphrase. Next checks the step and says what is missing, under the field.
  const needsDetails = choice !== "paired";
  const steps: ("how" | "where" | "lock")[] = needsDetails
    ? ["how", "where", "lock"]
    : ["how", "lock"];
  // A connected server has its answers already: the passphrase comes first, the rest is Back.
  const [step, setStep] = useState<"how" | "where" | "lock">(paired ? "lock" : "how");
  const [tried, setTried] = useState<Record<string, boolean>>({});
  const at = Math.max(0, steps.indexOf(step));
  const first = !!paired && choice === "paired" && step === "lock";
  // Android Back goes one step back, like the step's own Back.
  const toFirst = !!paired && step === "how";
  useBackClose(toFirst || (at > 0 && !first), () => setStep(toFirst ? "lock" : steps[at - 1]!));
  const errors = {
    how: how === null ? "Choose Join your synced data or Start syncing from this device." : null,
    url:
      needsDetails && kind !== "folder" && !/^https?:\/\/./.test(f("url").trim())
        ? "Type an address that starts with https://."
        : null,
    token:
      needsDetails && kind === "server" && !f("token").trim()
        ? "Type your sync token, or connect with a pairing code instead."
        : null,
    user: kind === "webdav" && !f("user").trim() ? "Type your username on that server." : null,
    password:
      kind === "webdav" && !f("password") ? "Type the app password you made on that server." : null,
    path: kind === "folder" && !f("path") ? "Choose a folder." : null,
    passphrase: passphrase.trim().length < 8 ? "Type at least 8 characters." : null,
  };
  const stepOk = (st: string) =>
    st === "how"
      ? !errors.how
      : st === "where"
        ? !errors.url && !errors.token && !errors.user && !errors.password && !errors.path
        : !errors.passphrase;
  const err = (st: string, key: keyof typeof errors) => (tried[st] ? errors[key] : null);
  const next = () => {
    setTried((t) => ({ ...t, [step]: true }));
    if (stepOk(step)) setStep(steps[at + 1] ?? step);
  };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (step !== "lock") return next();
    setTried((t) => ({ ...t, lock: true }));
    if (ready && !start.isPending) start.mutate();
  };

  // Start on a place that already has sync data: its own screen with the two ways on, not an error
  // line under the form.
  const occupied =
    start.isError &&
    how === "start" &&
    /already holds Vuurtoren sync data|started sync data .* at the same moment/.test(
      errorText(start.error),
    );
  if (occupied && confirmReplace) {
    return (
      <section className="stack" aria-labelledby="sync-replace-h">
        <SectionHead id="sync-replace-h" title="Replace it with this device’s library?" />
        <p className="k-hint" style={{ margin: 0 }}>
          {place().kind === "folder"
            ? "The data in this folder"
            : `The data at ${placeHost(place())}`}{" "}
          moves aside as a backup and is not deleted. Your other devices join again with the new
          passphrase.
        </p>
        {replace.isPending ? <p className="k-hint">{progress ?? "Starting again…"}</p> : null}
        {replace.isError ? (
          <p className="error-text" role="alert">
            {errorText(replace.error)}
          </p>
        ) : null}
        <div className="row">
          <Button
            variant="primary"
            disabled={replace.isPending}
            onClick={() => (passphrase ? replace.mutate() : again())}
          >
            Replace it
          </Button>
          <Button disabled={replace.isPending} onClick={() => setConfirmReplace(false)}>
            Cancel
          </Button>
        </div>
      </section>
    );
  }
  if (occupied) {
    return (
      <section className="stack" aria-labelledby="sync-occupied-h" ref={focusHeading}>
        <SectionHead
          id="sync-occupied-h"
          title={`${placeName(kind, "This")} already has synced data.`}
        />
        <p className="k-hint" style={{ margin: 0 }}>
          Join this data with its passphrase, or choose another sync option.
        </p>
        <div className="row">
          <Button
            variant="primary"
            onClick={() => {
              start.reset();
              if (page) return page.onJoin();
              setHow("join");
              setPassphrase("");
              setStep("lock");
            }}
          >
            Join this data
          </Button>
          <Button
            onClick={() => {
              start.reset();
              if (page) return page.onBack();
              setStep(needsDetails ? "where" : "how");
            }}
          >
            Choose another sync option
          </Button>
        </div>
        {canReplace ? (
          <button
            type="button"
            className="link-button"
            onClick={() => (passphrase ? setConfirmReplace(true) : again())}
          >
            Replace it with this device&rsquo;s library
          </button>
        ) : null}
      </section>
    );
  }

  if (first && how === "join")
    return (
      <div className="dev-connect">
        <JoinSynced onDone={() => undefined} onBack={() => setStep("how")} />
        <ChangeServer host={new URL(status.paired!).host} />
      </div>
    );

  return (
    <form
      className="dev-connect"
      onSubmit={submit}
      {...(page
        ? { "aria-label": "Start syncing from this device" }
        : { "aria-labelledby": heading })}
      noValidate
    >
      {/* One heading per step, saying what this step is. */}
      {page ? null : (
        <SectionHead
          id={heading}
          title={
            step === "how"
              ? "Set up sync"
              : step === "where"
                ? "Where do you want to sync?"
                : how === "join"
                  ? "Join your synced data"
                  : "Start syncing from this device"
          }
        />
      )}
      {first ? (
        <Connected host={new URL(status.paired!).host} />
      ) : (
        <p className="k-hint" style={{ margin: 0 }}>
          Step {at + 1} of {steps.length}
          {step === "how"
            ? ". Sync keeps your words, texts, reviews and progress the same on every device."
            : null}
        </p>
      )}

      {step === "how" ? (
        <>
          <fieldset className="sync-kinds">
            <legend className="k-label">This device</legend>
            {HOWS.map((h) => (
              <label key={h.how} className="sync-kind">
                <Radio
                  name="sync-how"
                  checked={how === h.how}
                  onChange={() => {
                    setHow(h.how);
                    start.reset();
                  }}
                />
                <span>
                  <span className="sync-kind-title">{h.title}</span>
                  <span className="k-hint">{h.sub}</span>
                </span>
              </label>
            ))}
            {err("how", "how") ? (
              <span className="k-field-error" role="alert">
                {err("how", "how")}
              </span>
            ) : null}
          </fieldset>
          {options.length === 1 && choice === "paired" ? (
            <p className="sync-connected" role="status" style={{ margin: 0 }}>
              Connected to <strong>{new URL(status.paired!).host}</strong> with a pairing code.
            </p>
          ) : (
            <fieldset className="sync-kinds">
              <legend className="k-label">Where</legend>
              {options.map((k) => (
                <label key={k.id} className="sync-kind">
                  <Radio
                    name="sync-kind"
                    checked={choice === k.id}
                    onChange={() => setChoice(k.id)}
                  />
                  <span>
                    <span className="sync-kind-title">{k.title}</span>
                    <span className="k-hint">{k.sub}</span>
                  </span>
                </label>
              ))}
            </fieldset>
          )}
        </>
      ) : null}

      {step === "where" && kind === "server" ? (
        <>
          <Input
            label="Server address"
            placeholder="https://vuurtoren.example.org"
            value={f("url")}
            onChange={set("url")}
            error={err("where", "url")}
            autoFocus
          />
          <Input
            label="Sync token"
            placeholder="ksync_…"
            value={f("token")}
            onChange={set("token")}
            autoComplete="off"
            error={err("where", "token")}
          />
        </>
      ) : step === "where" && kind === "webdav" ? (
        <>
          <details className="k-disclosure sync-help">
            <summary>
              <ChevronRight size={16} className="k-disclosure-icon" aria-hidden />
              How to set it up with Nextcloud
            </summary>
            <div className="k-disclosure-body">
              <ol>
                <li>In Nextcloud Files, make a folder named Vuurtoren.</li>
                <li>
                  Copy the WebDAV address from Files → Files settings (bottom left) and add
                  /Vuurtoren to it.
                </li>
                <li>
                  Make an app password: Settings → Security → Devices &amp; sessions → Create new
                  app password. Use it here, not your main password.
                </li>
              </ol>
            </div>
          </details>
          <Input
            label="WebDAV address"
            placeholder="https://cloud.example.org/remote.php/dav/files/you/Vuurtoren"
            value={f("url")}
            onChange={set("url")}
            error={err("where", "url")}
            autoFocus
          />
          <Input
            label="Username"
            value={f("user")}
            onChange={set("user")}
            autoComplete="username"
            error={err("where", "user")}
          />
          <Input
            label="App password"
            type="password"
            value={f("password")}
            onChange={set("password")}
            autoComplete="off"
            error={err("where", "password")}
          />
        </>
      ) : step === "where" ? (
        <>
          <details className="k-disclosure sync-help">
            <summary>
              <ChevronRight size={16} className="k-disclosure-icon" aria-hidden />
              How to set it up with Syncthing
            </summary>
            <div className="k-disclosure-body">
              <ol>
                <li>Make a folder, for example ~/Sync/Vuurtoren.</li>
                <li>In Syncthing, share that folder with your other computers.</li>
                <li>Choose it here on each computer. Phones sync through your server or WebDAV.</li>
              </ol>
            </div>
          </details>
          <div className="row" style={{ alignItems: "center" }}>
            <Button type="button" onClick={() => pick.mutate()} disabled={pick.isPending}>
              Choose a folder
            </Button>
            <span className="k-hint">{f("path") || "No folder chosen"}</span>
          </div>
          {err("where", "path") ? (
            <span className="k-field-error" role="alert">
              {err("where", "path")}
            </span>
          ) : null}
        </>
      ) : null}

      {step === "lock" ? (
        <>
          {how === "join" && !first ? (
            <p className="k-hint" style={{ margin: 0 }}>
              Connected to {placeShort()}
            </p>
          ) : null}
          {/* A paired device gave its name when it connected, and the server lists it so. */}
          {choice === "paired" ? null : (
            <Input
              label="This device's name"
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
          )}
          <PassphraseField
            id={`${own}-pass`}
            label={how === "join" ? "Passphrase or recovery key" : "Passphrase"}
            value={passphrase}
            onChange={(e) => setPassphrase(e.target.value)}
            autoComplete={how === "join" ? "current-password" : "new-password"}
            autoFocus
            error={err("lock", "passphrase")}
            hint={
              how === "join"
                ? "Type the passphrase of this synced data, or its recovery key."
                : "Use at least 8 characters, for example a few words. Your other devices ask for this passphrase, so keep it safe."
            }
            shown={show}
            onShown={setShow}
            extra={
              how === "join" ? null : (
                <MakeOne
                  onMake={(p) => {
                    setPassphrase(p);
                    setShow(true);
                  }}
                />
              )
            }
          />
        </>
      ) : null}

      <div className="row">
        {at > 0 ? (
          <Button
            type="button"
            variant="ghost"
            onClick={() => (page ? page.onBack() : setStep(steps[at - 1]!))}
          >
            Back
          </Button>
        ) : null}
        {step === "lock" ? (
          <Button type="submit" variant="primary" disabled={start.isPending}>
            {start.isPending ? <Spinner label="Starting" /> : null}
            {how === "join" ? "Join and sync" : "Start syncing"}
          </Button>
        ) : (
          <Button
            type="submit"
            variant="primary"
            disabled={needsChoice && step === "how" && how === null}
          >
            Next
          </Button>
        )}
        {start.isPending && progress ? <span className="k-hint">{progress}</span> : null}
      </div>
      {start.isError ? (
        <p role="alert" className="error-text" style={{ margin: 0 }}>
          {errorText(start.error)}
        </p>
      ) : null}
      {paired ? <ChangeServer host={new URL(paired).host} /> : null}
    </form>
  );
}

/** The place's host for the confirm ("vuurtoren.example"), or its address as typed. */
function placeHost(p: SyncPlace): string {
  if (!("url" in p)) return "this folder";
  try {
    return new URL(p.url).host;
  } catch {
    return p.url;
  }
}

export function Connected({ host }: { host: string }) {
  return (
    <div className="dev-server">
      <p style={{ margin: 0 }}>
        <b>Your Vuurtoren server</b>
      </p>
      <p className="k-hint" style={{ margin: 0 }}>
        This device is connected to {host}.
      </p>
    </div>
  );
}

/**
 * Join the data that another device started, on the server this device is connected to: the
 * passphrase or the recovery key. It makes no key of its own. The first visit uses it too.
 *
 * @public
 */
export function JoinSynced({
  onDone,
  onBack,
  page,
}: {
  onDone: () => void;
  onBack: () => void;
  /** On the page Join your synced data in Settings, whose head has the title and the line. */
  page?: { active: boolean };
}) {
  const services = useServices();
  const qc = useQueryClient();
  const toast = useToast();
  const { data: status } = useQuery({
    queryKey: ["sync", "status"],
    queryFn: () => services.syncStatus(),
  });
  const [passphrase, setPassphrase] = useState("");
  const [show, setShow] = useState(false);
  const [short, setShort] = useState(false);
  // A passphrase does not outlive leaving the page.
  if (page && !page.active && passphrase) setPassphrase("");
  const [progress, setProgress] = useState<string | null>(null);
  const field = useId();
  const join = useMutation({
    mutationFn: () =>
      services.setUpSync(
        { kind: "server", url: status!.paired!, token: "", kept: true },
        "join",
        passphrase,
        status!.deviceName,
        setProgress,
      ),
    onSuccess: async (r) => {
      setPassphrase("");
      toast(
        r.error ? "This device is connected" : "This device is in sync",
        r.error ? "Sync hasn't finished yet." : "Your data from your other devices is here.",
        r.error
          ? {
              label: "Sync now",
              onAct: () => void services.syncNow(() => {}).finally(() => qc.invalidateQueries()),
            }
          : undefined,
      );
      await qc.invalidateQueries();
      onDone();
    },
    onError: () => document.getElementById(field)?.focus(),
    onSettled: () => qc.invalidateQueries({ queryKey: ["sync"] }),
  });
  if (!status?.paired) return <Skeleton style={{ height: 120 }} />;
  const host = new URL(status.paired).host;
  const error = short ? "Type at least 8 characters." : join.error ? errorText(join.error) : null;
  return (
    <form
      className="dev-connect"
      {...(page ? { "aria-label": "Join your synced data" } : { "aria-labelledby": "sync-h" })}
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        if (join.isPending) return;
        const tooShort = passphrase.trim().length < 8;
        setShort(tooShort);
        if (tooShort) document.getElementById(field)?.focus();
        else join.mutate();
      }}
    >
      {page ? null : (
        <>
          <SectionHead id="sync-h" title="Join your synced data" />
          <p style={{ margin: 0 }}>Enter the passphrase you chose on your other device.</p>
        </>
      )}
      <Connected host={host} />
      <AccountName name={host} />
      <PassphraseField
        id={field}
        label="Passphrase or recovery key"
        value={passphrase}
        onChange={(e) => {
          setPassphrase(e.target.value);
          setShort(false);
          join.reset();
        }}
        autoComplete="current-password"
        autoFocus
        error={error}
        shown={show}
        onShown={setShow}
      />
      <div className="row">
        <Button type="button" variant="ghost" onClick={onBack}>
          Back
        </Button>
        <Button type="submit" variant="primary" disabled={join.isPending}>
          {join.isPending ? <Spinner label="Starting" /> : null}
          Join and sync
        </Button>
        {join.isPending && progress ? <span className="k-hint">{progress}</span> : null}
      </div>
    </form>
  );
}
