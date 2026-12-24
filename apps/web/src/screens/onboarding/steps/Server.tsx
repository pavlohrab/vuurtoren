import { Button, PageHead } from "@app/ui";
import { useState } from "react";
import { ConnectYourServer } from "../../settings/devices/Connect.js";

/** A phone needs a computer or a server for new texts. Not now goes on without one. */
export function Server({ onNext }: { onNext: () => void }) {
  const [server, setServer] = useState<"none" | "paired" | "on">("none");
  return (
    <>
      <PageHead
        title="Connect your phone"
        line="Your phone needs a computer or a server to read new texts."
      />
      <ConnectYourServer onState={setServer} />
      <Button
        className="ob-go"
        variant={server === "on" ? "primary" : "secondary"}
        size="lg"
        onClick={onNext}
      >
        {server === "on" ? "Continue" : "Not now"}
      </Button>
    </>
  );
}
