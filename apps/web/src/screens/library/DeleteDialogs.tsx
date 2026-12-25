// Library's two questions: delete this text, and delete this shelf.
import { Button, Dialog } from "@app/ui";
import type { Shelf } from "../../services/libraryTypes.js";
import type { TextListItem } from "../../services/types.js";

export function DeleteDialogs({
  text,
  onCloseText,
  onDeleteText,
  shelf,
  onCloseShelf,
  onDeleteShelf,
}: {
  /** The text asked about, or null while nothing is asked. */
  text: TextListItem | null;
  onCloseText: () => void;
  onDeleteText: (id: string) => void;
  shelf: Shelf | null;
  onCloseShelf: () => void;
  onDeleteShelf: (id: string) => void;
}) {
  return (
    <>
      <Dialog
        open={text !== null}
        onOpenChange={(o) => {
          if (!o) onCloseText();
        }}
        alert
        look="0.5"
        title="Delete this text?"
        description={
          text ? (
            <>
              “<span lang="nl">{text.title}</span>” leaves your Library. The words you saved from it
              stay in Words.
            </>
          ) : undefined
        }
      >
        <div className="k-dialog-actions">
          <Button variant="ghost" data-dialog-cancel="" onClick={onCloseText}>
            Cancel
          </Button>
          <Button
            variant="danger"
            onClick={() => {
              if (text) onDeleteText(text.id);
              onCloseText();
            }}
          >
            Delete
          </Button>
        </div>
      </Dialog>

      <Dialog
        open={shelf !== null}
        onOpenChange={(o) => {
          if (!o) onCloseShelf();
        }}
        alert
        look="0.5"
        title="Delete this shelf?"
        description={shelf ? `“${shelf.name}” will be removed. Its texts stay in Your texts.` : ""}
      >
        <div className="k-dialog-actions">
          <Button variant="ghost" data-dialog-cancel="" onClick={onCloseShelf}>
            Cancel
          </Button>
          <Button
            variant="danger"
            onClick={() => {
              if (shelf) onDeleteShelf(shelf.id);
              onCloseShelf();
            }}
          >
            Delete shelf
          </Button>
        </div>
      </Dialog>
    </>
  );
}
