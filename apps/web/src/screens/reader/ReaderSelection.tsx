import { HighlightBar } from "./annotations/HighlightBar.js";
import { NotePop } from "./annotations/NotePop.js";
import { SelectionBar } from "./annotations/SelectionBar.js";
import { SelectionLayer } from "./annotations/SelectionLayer.js";
import { TranslatePop } from "./annotations/TranslatePop.js";
import type { useAnnotations } from "./annotations/useAnnotations.js";
import type { useReaderSelection } from "./useReaderSelection.js";

/** The selection's handles, its bar with Translate and Note, and a highlight's bar. */
export function ReaderSelection({
  textId,
  annotations,
  selection,
}: {
  textId: string;
  annotations: ReturnType<typeof useAnnotations>;
  selection: ReturnType<typeof useReaderSelection>;
}) {
  const {
    turnEl,
    sel,
    setSel,
    selDragging,
    setSelDragging,
    selAway,
    setSelAway,
    selBounds,
    setTranslateFor,
    translating,
    setNoteFor,
    notingSel,
    pairMarks,
    setPairMarks,
    trPaneId,
    notePaneId,
    trAround,
    trLit,
    selSents,
    sentenceText,
    colorsUnder,
    hlHeld,
    onSelBarSide,
    selHeld,
    hlOpen,
    hlSel,
    setNotingHl,
    notingOpenHl,
    hold,
    closeSel,
    closeHl,
    doneHl,
    highlightSel,
    noteSel,
    selArea,
    selStyle,
  } = selection;
  return (
    <>
      {sel && turnEl && selBounds ? (
        <SelectionLayer
          root={turnEl}
          sel={sel}
          bounds={selBounds}
          onChange={setSel}
          onDrag={setSelDragging}
          onClose={closeSel}
          area={selArea}
          onAway={setSelAway}
          quiet={translating && pairMarks.length > 0}
          {...(selStyle ? { style: selStyle } : {})}
        />
      ) : null}
      <SelectionBar
        root={turnEl}
        sel={hold.busy || selDragging ? null : sel}
        onColor={highlightSel}
        {...(selHeld !== undefined ? { held: selHeld } : {})}
        onNote={() => {
          setTranslateFor(null);
          setNoteFor(notingSel ? null : sel);
        }}
        noting={notingSel}
        onTranslate={() => {
          setNoteFor(null);
          setTranslateFor(translating ? null : sel);
        }}
        translating={translating}
        paneId={trPaneId}
        notePaneId={notePaneId}
        {...(trAround ? { around: trAround } : {})}
        onClose={closeSel}
        onSide={onSelBarSide}
        away={selAway}
        area={sel ? selArea() : null}
        {...(selStyle ? { style: selStyle } : {})}
      >
        {translating ? (
          <TranslatePop
            id={trPaneId}
            textId={textId}
            sents={selSents}
            sentenceText={sentenceText}
            {...(trLit ? { lit: trLit } : {})}
            colorsUnder={colorsUnder}
            onMarks={setPairMarks}
          />
        ) : notingSel ? (
          <NotePop id={notePaneId} onSave={noteSel} onClose={() => setNoteFor(null)} />
        ) : null}
      </SelectionBar>
      <HighlightBar
        root={turnEl}
        a={hold.busy || !hlOpen ? null : hlOpen.a}
        sel={hlSel}
        {...(hlHeld?.side ? { side: hlHeld.side } : {})}
        paneId={notePaneId}
        onColor={(c) => hlOpen && annotations.setColor(hlOpen.a, c)}
        onNote={() => setNotingHl(notingOpenHl ? null : hlHeld)}
        noting={notingOpenHl}
        onRemove={() => {
          if (!hlOpen) return;
          doneHl();
          annotations.remove([hlOpen.a], "You removed the highlight.");
        }}
        onClose={closeHl}
        area={hlOpen ? selArea() : null}
        {...(selStyle ? { style: selStyle } : {})}
      >
        {notingOpenHl && hlOpen ? (
          <NotePop
            id={notePaneId}
            a={hlOpen.a}
            onSave={(note) => {
              // Open until it is saved: what was typed stays when it could not be.
              void annotations.setNote(hlOpen.a, note).then((saved) => {
                if (saved) setNotingHl((cur) => (cur === hlHeld ? null : cur));
              });
            }}
            onClose={() => setNotingHl(null)}
          />
        ) : null}
      </HighlightBar>
    </>
  );
}
