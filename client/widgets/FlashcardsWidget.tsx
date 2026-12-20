import { useEffect, useState } from "react";

import { FLASHCARD_BACK_COLOR, FLASHCARD_FRONT_COLOR } from "@shared/constants";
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
  color: string;
  /** The back face starts rotated away so the deck reads front-first. */
  back?: boolean;
}

function CardFace({ text, visible, caption, color, back = false }: CardFaceProps) {
  return (
    <div
      className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center gap-2 rounded-md border border-neutral-300 px-4 text-center"
      style={{
        backgroundColor: color,
        backfaceVisibility: "hidden",
        WebkitBackfaceVisibility: "hidden",
        transform: back ? "rotateY(180deg)" : undefined,
      }}
      aria-hidden={!visible}
    >
      <span className="text-2xl leading-snug text-neutral-900">{text}</span>
      <span className="text-[10px] uppercase tracking-wider text-neutral-500">{caption}</span>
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
              style={{ perspective: "1200px" }}
            >
              <div
                className="absolute inset-0"
                style={{
                  transformStyle: "preserve-3d",
                  transform: data.flipped ? "rotateY(180deg)" : "rotateY(0deg)",
                  transition: "transform 450ms cubic-bezier(0.4, 0, 0.2, 1)",
                }}
              >
                <CardFace
                  text={card.front}
                  visible={!data.flipped}
                  caption="Front"
                  color={data.frontColor ?? FLASHCARD_FRONT_COLOR}
                />
                <CardFace
                  text={card.back}
                  visible={data.flipped}
                  caption="Back"
                  color={data.backColor ?? FLASHCARD_BACK_COLOR}
                  back
                />
              </div>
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
