import { Button, PageHead } from "@app/ui";
import { useState } from "react";
import { ConnectYourServer } from "../../settings/devices/Connect.js";
import type { StepProps } from "../unfinished.js";

/** A phone needs a computer or a server for new texts. Not now goes on without one. */
export function Server({ draft, set, next }: StepProps) {
  const [server, setServer] = useState<"none" | "paired" | "on">("none");
  const way = server === "none" ? draft.connect : undefined;
  return (
    <>
      {way === "computer" ? (
        <PageHead key="computer" title="Connect with a pairing code" />
      ) : way === "server" ? (
        <PageHead key="server" title="Use your own server" />
      ) : (
        <PageHead
          key="ways"
          title="Connect your phone"
          line="Your phone needs a computer or a server to read new texts."
        />
      )}
      <ConnectYourServer
        way={way}
        onWay={(connect) => set({ connect })}
        onState={(state) => {
          setServer(state);
          // Paired: Back leads to the question before it.
          if (state !== "none" && draft.connect) set({ connect: undefined });
        }}
      />
      <Button
        className="ob-go"
        variant={server === "on" ? "primary" : "secondary"}
        size="lg"
        onClick={next}
      >
        {server === "on" ? "Continue" : "Not now"}
      </Button>
    </>
  );
}
