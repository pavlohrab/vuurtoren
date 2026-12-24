/** The passphrase and the recovery key of the synced data: change, make, and show once. */
import { Dices } from "lucide-react";
import { useMutation } from "@tanstack/react-query";
import { useState } from "react";
import { Button, Input, Spinner, useToast } from "@app/ui";
import { useServices } from "../../../services/context.js";
import { errorText } from "../../../services/errors.js";
import { makePassphrase } from "../../../sync/passphrase.js";
import { CopyBlock } from "../shared.js";

/** The recovery key waiting to be saved: it stays across reloads of this tab until confirmed. */
const RECOVERY_KEY = "vuurtoren.sync.recovery";

export function readPending(): string | null {
  try {
    return sessionStorage.getItem(RECOVERY_KEY);
  } catch {
    return null;
  }
}

export function writePending(key: string | null): void {
  try {
    if (key) sessionStorage.setItem(RECOVERY_KEY, key);
    else sessionStorage.removeItem(RECOVERY_KEY);
  } catch {
    // Kept in the page only.
  }
}

/** A recovery key, shown once: it opens the synced data when the passphrase is forgotten. */
export function RecoveryKey({ value, onDone }: { value: string; onDone: () => void }) {
  return (
    <section className="stack sync-recovery" aria-labelledby="recovery-h" role="status">
      <h3 className="settings-h3" id="recovery-h">
        Your recovery key
      </h3>
      <p style={{ margin: 0 }}>
        Keep it in a password manager or on paper. You see it only once, and it opens your data if
        you forget the passphrase.
      </p>
      <CopyBlock label="Recovery key" text={value} />
      <div className="row">
        <Button onClick={onDone}>I have saved it</Button>
      </div>
    </section>
  );
}

/** Change the passphrase, or make a new recovery key, after proving the current one. */
export function Secrets({ onRecovery }: { onRecovery: (key: string) => void }) {
  const services = useServices();
  const toast = useToast();
  const [open, setOpen] = useState<"pass" | "key" | null>(null);
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  // A passphrase made for you is shown, so you can write it down.
  const [made, setMade] = useState(false);
  const change = useMutation({
    mutationFn: () => services.changeSyncPassphrase(current, next),
    onSuccess: () => {
      reset();
      toast("Passphrase changed", "Use the new one on new devices; your devices keep syncing.");
    },
  });
  const renew = useMutation({
    mutationFn: () => services.newSyncRecoveryKey(current),
    onSuccess: (key) => {
      reset();
      onRecovery(key);
    },
  });
  /** Close the form (or open another): its fields and the last error go. */
  const reset = (form: "pass" | "key" | null = null) => {
    setOpen(form);
    setCurrent("");
    setNext("");
    change.reset();
    renew.reset();
  };
  const busy = change.isPending || renew.isPending;
  const error = change.error ?? renew.error;
  return (
    <section className="stack" aria-labelledby="secrets-h">
      <h3 className="settings-h3" id="secrets-h">
        Passphrase and recovery key
      </h3>
      {open === null ? (
        <div className="row">
          <Button onClick={() => reset("pass")}>Change passphrase…</Button>
          <Button variant="ghost" onClick={() => reset("key")}>
            Make a new recovery key…
          </Button>
        </div>
      ) : (
        <form
          className="stack"
          onSubmit={(e) => {
            e.preventDefault();
            if (open === "pass") change.mutate();
            else renew.mutate();
          }}
        >
          <Input
            label="Current passphrase or recovery key"
            type="password"
            value={current}
            onChange={(e) => setCurrent(e.target.value)}
            autoComplete="current-password"
          />
          {open === "pass" ? (
            <>
              <Input
                label="New passphrase"
                type={made ? "text" : "password"}
                value={next}
                onChange={(e) => setNext(e.target.value)}
                autoComplete="new-password"
                hint="Use at least 8 characters. Your other devices keep syncing."
              />
              <MakeOne
                onMake={(p) => {
                  setNext(p);
                  setMade(true);
                }}
              />
            </>
          ) : (
            <p className="k-hint" style={{ margin: 0 }}>
              The old recovery key stops working.
            </p>
          )}
          <div className="row">
            <Button
              type="submit"
              variant="primary"
              disabled={busy || !current || (open === "pass" && next.trim().length < 8)}
            >
              {busy ? <Spinner label="Working" /> : null}
              {open === "pass" ? "Change passphrase" : "Make a new recovery key"}
            </Button>
            <Button type="button" variant="ghost" onClick={() => reset()}>
              Cancel
            </Button>
          </div>
        </form>
      )}
      {error ? (
        <p role="alert" className="error-text" style={{ margin: 0 }}>
          {errorText(error)}
        </p>
      ) : null}
    </section>
  );
}

/** A dice button: five easy words for a passphrase, shown, with a reminder to keep them. */
export function MakeOne({ onMake }: { onMake: (passphrase: string) => void }) {
  const [made, setMade] = useState(false);
  return (
    <div className="row" style={{ gap: 8, alignItems: "center" }}>
      <Button
        type="button"
        variant="ghost"
        size="sm"
        aria-label="Make a passphrase for me"
        title="Make a passphrase for me"
        onClick={() => {
          onMake(makePassphrase());
          setMade(true);
        }}
      >
        <Dices size={18} aria-hidden />
      </Button>
      {made ? <span className="k-hint">Write it down somewhere safe.</span> : null}
    </div>
  );
}
