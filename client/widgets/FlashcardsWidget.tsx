import { useEffect, useState } from "react";

import { can } from "@shared/permissions";
import type { FlashcardsElement } from "@shared/types";

import { emitWidgetControl } from "@/realtime/socket";
import { useBoardStore } from "@/store/boardStore";
import { useUiStore } from "@/store/uiStore";
import { WidgetFrame } from "@/widgets/WidgetFrame";

interface CardFaceProps {
  text: string;
  visible: boolean;
  caption: string;
}

function CardFace({ text, visible, caption }: CardFaceProps) {
  return (
    <div
      className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center gap-2 rounded-md border border-neutral-200 bg-neutral-50 px-4 text-center"
      style={{ opacity: visible ? 1 : 0, transition: "opacity 250ms ease-in-out" }}
      aria-hidden={!visible}
    >
      <span className="text-2xl leading-snug text-neutral-900">{text}</span>
      <span className="text-[10px] uppercase tracking-wider text-neutral-400">{caption}</span>
    </div>
  );
}

export function FlashcardsWidget({ element }: { element: FlashcardsElement }) {
  const data = element.data;
  const role = useBoardStore((s) => s.role);
  const connection = useBoardStore((s) => s.connection);
  const pushToast = useUiStore((s) => s.pushToast);
  const [flipping, setFlipping] = useState(false);
  const canFlip = can(role, "widget:control") || can(role, "widget:respond");
  const count = data.order.length;
  const position = count > 0 ? ((data.index % count) + count) % count : 0;
  const cardIndex = count > 0 ? data.order[position] : undefined;
  const card = cardIndex === undefined ? null : data.cards[cardIndex] ?? null;

  useEffect(() => {
    if (!flipping) return;
    setFlipping(false);
  }, [data.flipped, flipping]);

  // Clicking the card flips it for everyone; the server owns the shared flip state.
  const flip = () => {
    if (!canFlip || connection !== "online" || flipping) return;
    setFlipping(true);
    void emitWidgetControl(element.id, { type: "flashcards.flip" }).then((ack) => {
      if (!ack.ok) {
        setFlipping(false);
        pushToast("Could not flip the card", "error");
      }
    });
  };

  return (
    <WidgetFrame element={element}>
      <div className="flex min-h-0 flex-1 flex-col justify-center gap-2 overflow-hidden p-3">
        {card === null ? (
          <p className="text-sm text-neutral-500">No cards yet.</p>
        ) : (
          <>
            <button
              type="button"
              onClick={flip}
              disabled={!canFlip || connection !== "online"}
              title="Click to flip"
              aria-label="Flip card"
              className={[
                "relative min-h-[60%] flex-1 rounded-md text-left transition-shadow",
                canFlip && connection === "online" ? "cursor-pointer hover:shadow-sm" : "cursor-default",
              ].join(" ")}
            >
              <CardFace text={card.front} visible={!data.flipped} caption="Front" />
              <CardFace text={card.back} visible={data.flipped} caption="Back" />
            </button>
            <p className="shrink-0 text-center text-[11px] text-neutral-400">
              Card {position + 1}/{count} · click to flip
            </p>
          </>
        )}
      </div>
    </WidgetFrame>
  );
}
