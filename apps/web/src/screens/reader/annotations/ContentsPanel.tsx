/**
 * The Contents panel: a column on the left on a computer, a sheet on a phone. Search on top (when
 * there is one), then the tabs, which take the arrow keys. Closed, it is hidden and out of reach.
 */
import { Button, Tabs } from "@app/ui";
import { X } from "lucide-react";
import { type ReactNode, useState } from "react";

export interface ContentsPanelTab {
  id: "contents" | "highlights";
  label: string;
  panel: ReactNode;
}

export function ContentsPanel({
  open,
  onClose,
  tabs,
  search,
}: {
  open: boolean;
  onClose(): void;
  tabs: readonly ContentsPanelTab[];
  search?: ReactNode;
}) {
  const [tab, setTab] = useState(tabs[0]?.id ?? "contents");
  return (
    <aside
      className="contents-panel"
      aria-label="Contents"
      inert={!open}
      aria-hidden={!open}
      {...(open ? { "data-open": "" } : {})}
      onKeyDown={(e) => {
        if (e.key !== "Escape") return;
        e.stopPropagation();
        onClose();
      }}
    >
      <div className="contents-in">
        <div className="contents-grip" aria-hidden>
          <span className="sheet-grip-bar" />
        </div>
        <div className="contents-head">
          {search ?? <span className="contents-head-space" />}
          <Button variant="ghost" size="sm" icon aria-label="Close contents" onClick={onClose}>
            <X size={16} aria-hidden />
          </Button>
        </div>
        {/* Fills the rest of the panel, so the tab's panel scrolls inside it. */}
        <div className="contents-tabs">
          <Tabs
            aria-label="Contents"
            items={tabs.map((t) => ({ value: t.id, label: t.label, content: t.panel }))}
            value={tab}
            onValueChange={(v) => setTab(v as ContentsPanelTab["id"])}
          />
        </div>
      </div>
    </aside>
  );
}
