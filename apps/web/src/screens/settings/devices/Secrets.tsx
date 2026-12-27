/** The passphrase and the recovery key of the synced data: change, make, and show once. */
import { ArrowLeft } from "lucide-react";
import { useMutation } from "@tanstack/react-query";
import {
  type ComponentProps,
  type ReactNode,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import {
  Button,
  Checkbox,
  Input,
  PageHead,
  PageSheet,
  SectionHead,
  Spinner,
  useToast,
} from "@app/ui";
import { useServices } from "../../../services/context.js";
import { errorText } from "../../../services/errors.js";
import { useBackClose } from "../../../shell/backStack.js";
import { useIsComputer } from "../../../shell/isComputer.js";
import { makePassphrase } from "../../../sync/passphrase.js";
import { CopyBlock } from "../shared.js";

/** The recovery key waiting to be saved: it stays across reloads of this tab until confirmed. */
const RECOVERY_KEY = "vuurtoren.sync.recovery";

function readPending(): string | null {
  try {
    return sessionStorage.getItem(RECOVERY_KEY);
  } catch {
    return null;
  }
}

function writePending(key: string | null): void {
  try {
    if (key) sessionStorage.setItem(RECOVERY_KEY, key);
    else sessionStorage.removeItem(RECOVERY_KEY);
  } catch {
    // Kept in the page only.
  }
}

/** The recovery key to show until it is saved, and how to set or end it. */
export function useRecoveryKey() {
  const [recovery, setState] = useState<string | null>(readPending);
  const setRecovery = (key: string | null) => {
    writePending(key);
    setState(key);
  };
  return { recovery, setRecovery };
}

const KEEP_IT =
  "Keep it in a password manager or on paper. You see it only once, and it opens your data if you forget the passphrase.";

/** A recovery key, shown once: it opens the synced data when the passphrase is forgotten. In a step of the welcome. */
export function RecoveryKey({ value, onDone }: { value: string; onDone: () => void }) {
  return (
    <section className="stack sync-recovery" aria-labelledby="recovery-h" role="status">
      <h3 className="settings-h3" id="recovery-h">
        Your recovery key
      </h3>
      <p style={{ margin: 0 }}>{KEEP_IT}</p>
      <CopyBlock label="Recovery key" text={value} />
      <div className="row">
        <Button onClick={onDone}>I have saved it</Button>
      </div>
    </section>
  );
}

/**
 * A page of its own inside Your devices: its head takes the place of the page's (devices.css). With
 * `onBack` it has a way back, which Android's Back takes too.
 */
export function OwnPage({
  title,
  line,
  onBack,
  hidden = false,
  children,
}: {
  title: string;
  line?: string | undefined;
  onBack?: () => void;
  /** Kept with what was typed, out of sight. */
  hidden?: boolean;
  children: ReactNode;
}) {
  const page = useRef<HTMLDivElement>(null);
  const wasHidden = useRef(false);
  useBackClose(!!onBack && !hidden, () => onBack?.());
  // It opens from far down the page.
  useLayoutEffect(() => {
    if (!hidden) page.current?.scrollIntoView?.({ block: "start" });
    // Its head takes the focus when it first opens. Shown again, it does so too.
    if (!hidden && wasHidden.current) page.current?.querySelector("h1")?.focus();
    wasHidden.current = hidden;
  }, [hidden]);
  // On a computer it stands beside the list, under the sheet of Settings.
  const Head = useIsComputer(false) ? PageHead : PageSheet;
  return (
    <div className="dev-own-page" ref={page} hidden={hidden}>
      <Head
        title={title}
        line={line}
        back={
          onBack ? (
            <button type="button" className="dev-back" onClick={onBack}>
              <ArrowLeft size={16} aria-hidden /> Your devices
            </button>
          ) : undefined
        }
      />
      {children}
    </div>
  );
}

/** The new recovery key in Settings: nothing else shows until it is saved. */
export function RecoveryKeyPage({ value, onDone }: { value: string; onDone: () => void }) {
  const [copied, setCopied] = useState(false);
  return (
    <OwnPage title="Your recovery key" line={KEEP_IT}>
      <p className="dev-key" role="group" aria-label="Recovery key">
        {value}
      </p>
      <div className="row dev-acts">
        <Button
          onClick={() => void navigator.clipboard?.writeText(value).then(() => setCopied(true))}
        >
          {copied ? "Copied" : "Copy"}
        </Button>
        <Button variant="primary" onClick={onDone}>
          I have saved it
        </Button>
      </div>
    </OwnPage>
  );
}

/** For a password manager: which account the passphrase under it belongs to. */
export function AccountName({ name }: { name: string }) {
  return <input type="text" autoComplete="username" value={name} readOnly hidden />;
}

/** A passphrase, which can be shown. */
export function PassphraseField({
  shown,
  onShown,
  extra,
  ...field
}: Omit<ComponentProps<typeof Input>, "type"> & {
  shown: boolean;
  onShown: (on: boolean) => void;
  /** Between the field and Show the passphrase. */
  extra?: ReactNode;
}) {
  return (
    <div className="dev-pass">
      <Input type={shown ? "text" : "password"} spellCheck={false} {...field} />
      {extra}
      <Checkbox checked={shown} onCheckedChange={onShown}>
        Show the passphrase
      </Checkbox>
    </div>
  );
}

/** Change the passphrase, or make a new recovery key, after proving the current one. */
export function SecretsPage({
  account,
  waits,
  onBack,
  onRecovery,
}: {
  account: string;
  /** Why nothing can change now, as a line; null when it can. */
  waits: ReactNode;
  onBack: () => void;
  onRecovery: (key: string) => void;
}) {
  const services = useServices();
  const toast = useToast();
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [shown, setShown] = useState({ current: false, next: false });
  // A change can end after the person has left: then nothing may move them.
  const here = useRef(true);
  useEffect(() => {
    here.current = true;
    return () => {
      here.current = false;
    };
  }, []);
  // The button that was pressed was off meanwhile, so it no longer has the focus.
  const currentField = useId();
  const onError = () => {
    if (here.current) document.getElementById(currentField)?.focus();
  };
  const change = useMutation({
    mutationFn: () => services.changeSyncPassphrase(current, next),
    onError,
    onSuccess: () => {
      toast("Passphrase changed", "Use the new one on new devices; your devices keep syncing.");
      if (here.current) onBack();
    },
  });
  const renew = useMutation({
    mutationFn: () => services.newSyncRecoveryKey(current),
    onError,
    onSuccess: (key) => {
      const stays = here.current;
      onRecovery(key);
      if (stays) onBack();
    },
  });
  const off = change.isPending || renew.isPending || !!waits || !current;
  const failed = (error: Error | null) =>
    error ? (
      <p role="alert" className="error-text">
        {errorText(error)}
      </p>
    ) : null;
  const changeOff = off || next.trim().length < 8;
  return (
    <OwnPage title="Passphrase and recovery key" onBack={onBack}>
      {waits}
      <form
        className="dev-form"
        onSubmit={(e) => {
          e.preventDefault();
          if (changeOff) return;
          renew.reset();
          change.mutate();
        }}
      >
        <AccountName name={account} />
        <PassphraseField
          id={currentField}
          label="Current passphrase or recovery key"
          value={current}
          onChange={(e) => setCurrent(e.target.value)}
          autoComplete="current-password"
          shown={shown.current}
          onShown={(on) => setShown((s) => ({ ...s, current: on }))}
        />
        <section className="dev-part" aria-labelledby="dev-pass-h">
          <SectionHead id="dev-pass-h" title="Passphrase" />
          <PassphraseField
            label="New passphrase"
            value={next}
            onChange={(e) => setNext(e.target.value)}
            autoComplete="new-password"
            hint="Use at least 8 characters. Your other devices keep syncing."
            shown={shown.next}
            onShown={(on) => setShown((s) => ({ ...s, next: on }))}
            extra={
              <MakeOne
                onMake={(p) => {
                  setNext(p);
                  setShown((s) => ({ ...s, next: true }));
                }}
              />
            }
          />
          <Button type="submit" variant="primary" disabled={changeOff}>
            {change.isPending ? <Spinner label="Working" /> : null}
            Change passphrase
          </Button>
          {failed(change.error)}
        </section>
        <section className="dev-part" aria-labelledby="dev-key-h">
          <SectionHead id="dev-key-h" title="Recovery key" />
          <p className="k-hint">You get a new recovery key, and the old one stops working.</p>
          <Button
            disabled={off}
            onClick={() => {
              change.reset();
              renew.mutate();
            }}
          >
            {renew.isPending ? <Spinner label="Working" /> : null}
            Make a new recovery key
          </Button>
          {failed(renew.error)}
        </section>
      </form>
    </OwnPage>
  );
}

/** Five easy words for a passphrase, shown, with a reminder to keep them. */
export function MakeOne({ onMake }: { onMake: (passphrase: string) => void }) {
  const [made, setMade] = useState(false);
  return (
    <div className="dev-made">
      <button
        type="button"
        className="k-link k-link--sm"
        onClick={() => {
          onMake(makePassphrase());
          setMade(true);
        }}
      >
        Make a passphrase for me
      </button>
      {made ? <p className="k-hint">Write it down somewhere safe.</p> : null}
    </div>
  );
}
