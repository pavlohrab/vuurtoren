import { Button, PageHead, Spinner } from "@app/ui";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { useServices } from "../../../services/context.js";
import { AnkiConnectionHelp } from "../../settings/AnkiSettings.js";

/** Is Anki reachable? With help for each problem, and a way on without it. */
export function ConnectAnki({ onNext, onWithout }: { onNext: () => void; onWithout: () => void }) {
  const services = useServices();
  const qc = useQueryClient();
  const status = useQuery({
    queryKey: ["onboarding", "ankiStatus"],
    queryFn: () => services.ankiStatus(),
  });
  const [denied, setDenied] = useState(false);
  const connect = useMutation({
    mutationFn: () => services.connectAnki(),
    onSuccess: (r) => {
      setDenied(r.denied);
      qc.setQueryData(["onboarding", "ankiStatus"], r.status);
    },
  });
  const connected = status.data?.connected === true;
  return (
    <>
      <PageHead
        title="Connect Anki"
        line="Vuurtoren reads your decks through AnkiConnect while Anki is open."
      />
      {status.data?.state === "not-allowed" && connect.isIdle ? (
        // The way by hand follows once Allow has been tried.
        <p role="alert">Anki is running, but this site is not allowed yet.</p>
      ) : status.data ? (
        <AnkiConnectionHelp
          status={status.data}
          denied={denied}
          allow="Press Allow Vuurtoren in Anki"
        />
      ) : (
        <p role="status">
          <Spinner label="Checking" /> Looking for Anki
        </p>
      )}
      {connect.isPending ? (
        <p className="k-hint">Switch to Anki: it asks whether to allow this site. Click Yes.</p>
      ) : null}
      {connected ? (
        <Button className="ob-go" variant="primary" size="lg" onClick={onNext}>
          Continue
        </Button>
      ) : (
        <>
          {status.data ? (
            <div className="ob-acts">
              <Button size="lg" busy={status.isFetching} onClick={() => void status.refetch()}>
                {status.isFetching ? <Spinner label="Checking" /> : null}
                Check the connection
              </Button>
              {status.data.state === "not-allowed" ? (
                <Button
                  variant="primary"
                  size="lg"
                  busy={connect.isPending}
                  onClick={() => connect.mutate()}
                >
                  {connect.isPending ? <Spinner label="Waiting for Anki" /> : null}
                  Allow Vuurtoren in Anki
                </Button>
              ) : null}
            </div>
          ) : null}
          <button type="button" className="k-link k-link--sm ob-link" onClick={onWithout}>
            Continue without Anki
          </button>
        </>
      )}
    </>
  );
}
