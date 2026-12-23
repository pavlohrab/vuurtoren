// The notes under Library's head: the update and support cards and the note to connect Anki.
import { useNavigate } from "@tanstack/react-router";
import { Button } from "@app/ui";
import { SupportCard } from "./SupportCard.js";
import { UpdateCard } from "./UpdateCard.js";

export function LibraryNotes({ needsAnki }: { needsAnki: boolean }) {
  const navigate = useNavigate();
  return (
    <>
      <UpdateCard />
      <SupportCard />

      {needsAnki ? (
        <div className="banner" role="note">
          <span>Connect Anki so Vuurtoren can adapt the text translations to your level.</span>
          <Button
            variant="secondary"
            onClick={() => void navigate({ to: "/settings", search: { section: "words" } })}
          >
            Connect Anki
          </Button>
        </div>
      ) : null}
    </>
  );
}
