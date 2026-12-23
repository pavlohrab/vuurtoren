/** The lines above the card. Filled by Task 16; until then the ones Today had. */
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { ArrowRight } from "lucide-react";
import { useState } from "react";
import { iosBrowser } from "../../pwa/pwa.js";
import { IosInstall } from "../../pwa/PwaControls.js";
import { useServices } from "../../services/context.js";
import { readLocal, writeLocal } from "../../storage/local.js";
import { NewerSynced } from "../library/NewerSynced.js";
import "../library/libraryNotes.css";

export function TodayNotes() {
  return (
    <>
      <FinishSetup />
      <IosHint />
      <NewerSynced as="note" />
    </>
  );
}

/** The way back to setup, while there is no language profile. */
function FinishSetup() {
  const services = useServices();
  const profile = useQuery({
    queryKey: ["languageProfile"],
    queryFn: () => services.languageProfile(),
    staleTime: Infinity,
  });
  if (profile.data !== null) return null;
  return (
    <Link to="/welcome" className="today-setup">
      <span className="today-setup-title">Finish setting up</span>
      <span className="today-setup-hint">
        Two questions, and your first story is ready at your level.
      </span>
      <ArrowRight size={16} aria-hidden />
    </Link>
  );
}

const IOS_HINT = "vuurtoren.iosHint";

/** Once, on an iPhone or iPad in Safari: add it to the Home Screen (Settings has it too). */
function IosHint() {
  const [shown, setShown] = useState(() => iosBrowser() && readLocal(IOS_HINT) !== "done");
  if (!shown) return null;
  return (
    <IosInstall
      onDismiss={() => {
        writeLocal(IOS_HINT, "done");
        setShown(false);
      }}
    />
  );
}
