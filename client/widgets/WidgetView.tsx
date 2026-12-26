import type { WidgetElement } from "@shared/types";

import { FillGapsWidget } from "@/widgets/FillGapsWidget";
import { FlashcardsWidget } from "@/widgets/FlashcardsWidget";
import { MatchingWidget } from "@/widgets/MatchingWidget";
import { QuizWidget } from "@/widgets/QuizWidget";
import { ScrambleWidget } from "@/widgets/ScrambleWidget";
import { TimerWidget } from "@/widgets/TimerWidget";
import { VocabWidget } from "@/widgets/VocabWidget";
import { WheelWidget } from "@/widgets/WheelWidget";

export function WidgetView({ element }: { element: WidgetElement }) {
  switch (element.kind) {
    case "quiz":
      return <QuizWidget element={element} />;
    case "flashcards":
      return <FlashcardsWidget element={element} />;
    case "wheel":
      return <WheelWidget element={element} />;
    case "matching":
      return <MatchingWidget element={element} />;
    case "scramble":
      return <ScrambleWidget element={element} />;
    case "fill-gaps":
      return <FillGapsWidget element={element} />;
    case "timer":
      return <TimerWidget element={element} />;
    case "vocab":
      return <VocabWidget element={element} />;
  }
}
