import { useEffect, useState, type ReactNode } from "react";
import { Plus, Trash2, X } from "lucide-react";
import { FLASHCARD_BACK_COLOR, FLASHCARD_COLORS, FLASHCARD_FRONT_COLOR } from "@shared/constants";
import type {
  Element,
  ElementPatch,
  FillGapsElement,
  Flashcard,
  FlashcardsElement,
  MatchPair,
  MatchingElement,
  QuizElement,
  QuizQuestion,
  ScrambleElement,
  ScrambleItem,
  TimerElement,
  WheelElement,
  WidgetElement,
} from "@shared/types";
import {
  fillGapsBlanks,
  fillGapsMaxAttempts,
  MAX_FILL_GAPS_ATTEMPTS,
  MIN_FILL_GAPS_ATTEMPTS,
  timerModeOf,
  type TimerMode,
} from "@shared/widgets";
import { Button } from "@/components/Button";
import { Radio, TextArea } from "@/components/Field";
import { emitWidgetControlLive } from "@/realtime/socket";
import { controlSpecs, useWidgetControl } from "@/widgets/widgetBase";
import {
  ColorPalettePanel,
  DraftInput,
  NumberField,
  PopoverSection,
  ReorderButtons,
  Segmented,
  SmallIconButton,
} from "./ToolbarPrimitives";

const TIMER_MODE_OPTIONS = [
  { value: "timer", label: "Timer" },
  { value: "stopwatch", label: "Stopwatch" },
] as const;

interface WidgetEditorProps<T extends Element> {
  element: T;
  disabled: boolean;
  controlDisabled: boolean;
  patch: (patch: ElementPatch, live?: boolean) => void;
}

function ListRow({ children }: { children: ReactNode }) {
  return <div className="flex items-start gap-1">{children}</div>;
}

export function WidgetControlsGrid({ element, disabled }: { element: WidgetElement; disabled: boolean }) {
  const { pending, run } = useWidgetControl(element.id);
  const specs = controlSpecs(element);
  if (specs.length === 0) return null;

  return (
    <div className="mt-3 flex flex-wrap gap-1 border-t border-line pt-2.5">
      {specs.map((control) => {
        const Icon = control.icon;
        return (
          <Button
            key={control.action.type}
            size="sm"
            title={control.label}
            icon={<Icon size={13} />}
            disabled={disabled || control.disabled || pending !== null}
            onClick={() => run(control.action)}
          >
            {control.label}
          </Button>
        );
      })}
    </div>
  );
}

function QuizEditor({ element, disabled, controlDisabled, patch }: WidgetEditorProps<QuizElement>) {
  const [questions, setQuestions] = useState<QuizQuestion[]>(element.data.questions);
  useEffect(() => setQuestions(element.data.questions), [element.data.questions]);

  const commit = (next: QuizQuestion[]) => {
    setQuestions(next);
    void emitWidgetControlLive(element.id, { type: "quiz.setQuestions", questions: next });
  };
  const replace = (index: number, question: QuizQuestion) =>
    questions.map((item, position) => (position === index ? question : item));

  return (
    <>
      <PopoverSection>Title</PopoverSection>
      <DraftInput
        value={element.data.title}
        disabled={disabled}
        live
        onCommit={(title, live) => patch({ data: { title } }, live)}
      />
      <PopoverSection>Questions</PopoverSection>
      <div className="flex flex-col gap-2">
        {questions.map((question, index) => (
          <div key={question.id} className="rounded-sm border border-line p-2">
            <div className="flex items-center gap-1">
              <span className="text-[11px] font-semibold text-ink-muted">Q{index + 1}</span>
              <span className="ml-auto">
                <ReorderButtons
                  disabled={controlDisabled}
                  index={index}
                  count={questions.length}
                  removeDisabled={questions.length <= 1}
                  onMove={(from, to) => {
                    const next = [...questions];
                    const [moved] = next.splice(from, 1);
                    if (!moved) return;
                    next.splice(to, 0, moved);
                    commit(next);
                  }}
                  onRemove={() => commit(questions.filter((_, position) => position !== index))}
                />
              </span>
            </div>
            <div className="mt-1">
              <DraftInput
                value={question.prompt}
                disabled={controlDisabled}
                placeholder="Question prompt"
                onCommit={(prompt) => commit(replace(index, { ...question, prompt }))}
              />
            </div>
            <div className="mt-1 flex flex-col gap-1">
              {question.choices.map((choice, choiceIndex) => (
                <ListRow key={`${question.id}-${choiceIndex}`}>
                  <Radio
                    name={`correct-${question.id}`}
                    aria-label={`Choice ${choiceIndex + 1} is correct`}
                    checked={question.correctIndex === choiceIndex}
                    disabled={controlDisabled}
                    onChange={() => commit(replace(index, { ...question, correctIndex: choiceIndex }))}
                    className="mt-2"
                  />
                  <DraftInput
                    value={choice}
                    disabled={controlDisabled}
                    placeholder={`Choice ${choiceIndex + 1}`}
                    onCommit={(text) =>
                      commit(
                        replace(index, {
                          ...question,
                          choices: question.choices.map((item, position) => (position === choiceIndex ? text : item)),
                        }),
                      )
                    }
                  />
                  <SmallIconButton
                    label="Remove choice"
                    disabled={controlDisabled || question.choices.length <= 2}
                    onClick={() => {
                      const choices = question.choices.filter((_, position) => position !== choiceIndex);
                      commit(
                        replace(index, {
                          ...question,
                          choices,
                          correctIndex: Math.min(question.correctIndex, choices.length - 1),
                        }),
                      );
                    }}
                  >
                    <X size={12} />
                  </SmallIconButton>
                </ListRow>
              ))}
              <Button
                size="sm"
                variant="ghost"
                icon={<Plus size={13} />}
                disabled={controlDisabled || question.choices.length >= 6}
                onClick={() => commit(replace(index, { ...question, choices: [...question.choices, ""] }))}
              >
                Add choice
              </Button>
            </div>
          </div>
        ))}
        <Button
          size="sm"
          icon={<Plus size={13} />}
          disabled={controlDisabled}
          onClick={() =>
            commit([
              ...questions,
              { id: crypto.randomUUID(), prompt: "", choices: ["", ""], correctIndex: 0 },
            ])
          }
        >
          Add question
        </Button>
      </div>
      <WidgetControlsGrid element={element} disabled={controlDisabled} />
    </>
  );
}

function FlashcardsEditor({ element, disabled, controlDisabled, patch }: WidgetEditorProps<FlashcardsElement>) {
  const [cards, setCards] = useState<Flashcard[]>(element.data.cards);
  useEffect(() => setCards(element.data.cards), [element.data.cards]);

  const commit = (next: Flashcard[]) => {
    setCards(next);
    void emitWidgetControlLive(element.id, { type: "flashcards.setCards", cards: next });
  };
  const replace = (index: number, card: Flashcard) =>
    cards.map((item, position) => (position === index ? card : item));

  return (
    <>
      <PopoverSection>Title</PopoverSection>
      <DraftInput
        value={element.data.title}
        disabled={disabled}
        live
        onCommit={(title, live) => patch({ data: { title } }, live)}
      />
      <PopoverSection>Cards</PopoverSection>
      <div className="flex flex-col gap-2">
        {cards.map((card, index) => (
          <div key={card.id} className="rounded-sm border border-line p-2">
            <div className="flex items-center gap-1">
              <span className="text-[11px] font-semibold text-ink-muted">Card {index + 1}</span>
              <span className="ml-auto">
                <ReorderButtons
                  disabled={controlDisabled}
                  index={index}
                  count={cards.length}
                  removeDisabled={cards.length <= 1}
                  onMove={(from, to) => {
                    const next = [...cards];
                    const [moved] = next.splice(from, 1);
                    if (!moved) return;
                    next.splice(to, 0, moved);
                    commit(next);
                  }}
                  onRemove={() => commit(cards.filter((_, position) => position !== index))}
                />
              </span>
            </div>
            <div className="mt-1 flex flex-col gap-1">
              <DraftInput
                value={card.front}
                disabled={controlDisabled}
                placeholder="Front"
                onCommit={(front) => commit(replace(index, { ...card, front }))}
              />
              <DraftInput
                value={card.back}
                disabled={controlDisabled}
                placeholder="Back"
                onCommit={(back) => commit(replace(index, { ...card, back }))}
              />
            </div>
          </div>
        ))}
        <Button
          size="sm"
          icon={<Plus size={13} />}
          disabled={controlDisabled}
          onClick={() => commit([...cards, { id: crypto.randomUUID(), front: "", back: "" }])}
        >
          Add card
        </Button>
      </div>
      <PopoverSection>Front colour</PopoverSection>
      <ColorPalettePanel
        label="Front colour"
        colors={FLASHCARD_COLORS}
        value={element.data.frontColor ?? FLASHCARD_FRONT_COLOR}
        disabled={controlDisabled}
        onChange={(frontColor, isCommit) => patch({ data: { frontColor } }, !isCommit)}
      />
      <PopoverSection>Back colour</PopoverSection>
      <ColorPalettePanel
        label="Back colour"
        colors={FLASHCARD_COLORS}
        value={element.data.backColor ?? FLASHCARD_BACK_COLOR}
        disabled={controlDisabled}
        onChange={(backColor, isCommit) => patch({ data: { backColor } }, !isCommit)}
      />
      <WidgetControlsGrid element={element} disabled={controlDisabled} />
    </>
  );
}

function WheelEditor({ element, disabled, controlDisabled, patch }: WidgetEditorProps<WheelElement>) {
  const [segments, setSegments] = useState<string[]>(element.data.segments);
  useEffect(() => setSegments(element.data.segments), [element.data.segments]);

  const commit = (next: string[]) => {
    setSegments(next);
    void emitWidgetControlLive(element.id, { type: "wheel.setSegments", segments: next });
  };

  return (
    <>
      <PopoverSection>Title</PopoverSection>
      <DraftInput
        value={element.data.title}
        disabled={disabled}
        live
        onCommit={(title, live) => patch({ data: { title } }, live)}
      />
      <PopoverSection>Segments</PopoverSection>
      <div className="flex flex-col gap-1">
        {segments.map((segment, index) => (
          <ListRow key={`segment-${index}`}>
            <DraftInput
              value={segment}
              disabled={controlDisabled}
              placeholder={`Segment ${index + 1}`}
              onCommit={(text) =>
                commit(segments.map((item, position) => (position === index ? text : item)))
              }
            />
            <SmallIconButton
              label="Remove segment"
              disabled={controlDisabled || segments.length <= 2}
              onClick={() => commit(segments.filter((_, position) => position !== index))}
            >
              <Trash2 size={13} />
            </SmallIconButton>
          </ListRow>
        ))}
        <Button
          size="sm"
          icon={<Plus size={13} />}
          disabled={controlDisabled || segments.length >= 16}
          onClick={() => commit([...segments, ""])}
        >
          Add segment
        </Button>
      </div>
      <WidgetControlsGrid element={element} disabled={controlDisabled} />
    </>
  );
}

function MatchingEditor({ element, disabled, controlDisabled, patch }: WidgetEditorProps<MatchingElement>) {
  const [pairs, setPairs] = useState<MatchPair[]>(element.data.pairs);
  useEffect(() => setPairs(element.data.pairs), [element.data.pairs]);

  const commit = (next: MatchPair[]) => {
    setPairs(next);
    void emitWidgetControlLive(element.id, { type: "matching.setPairs", pairs: next });
  };
  const replace = (index: number, pair: MatchPair) =>
    pairs.map((item, position) => (position === index ? pair : item));

  return (
    <>
      <PopoverSection>Title</PopoverSection>
      <DraftInput
        value={element.data.title}
        disabled={disabled}
        live
        onCommit={(title, live) => patch({ data: { title } }, live)}
      />
      <PopoverSection>Pairs</PopoverSection>
      <div className="flex flex-col gap-2">
        {pairs.map((pair, index) => (
          <div key={pair.id} className="rounded-sm border border-line p-2">
            <div className="flex items-center gap-1">
              <span className="text-[11px] font-semibold text-ink-muted">Pair {index + 1}</span>
              <span className="ml-auto">
                <SmallIconButton
                  label="Remove pair"
                  disabled={controlDisabled || pairs.length <= 2}
                  onClick={() => commit(pairs.filter((_, position) => position !== index))}
                >
                  <Trash2 size={13} />
                </SmallIconButton>
              </span>
            </div>
            <div className="mt-1 flex flex-col gap-1">
              <DraftInput
                value={pair.left}
                disabled={controlDisabled}
                placeholder="Left"
                onCommit={(left) => commit(replace(index, { ...pair, left }))}
              />
              <DraftInput
                value={pair.right}
                disabled={controlDisabled}
                placeholder="Right"
                onCommit={(right) => commit(replace(index, { ...pair, right }))}
              />
            </div>
          </div>
        ))}
        <Button
          size="sm"
          icon={<Plus size={13} />}
          disabled={controlDisabled || pairs.length >= 12}
          onClick={() => commit([...pairs, { id: crypto.randomUUID(), left: "", right: "" }])}
        >
          Add pair
        </Button>
      </div>
      <WidgetControlsGrid element={element} disabled={controlDisabled} />
    </>
  );
}

function ScrambleEditor({ element, disabled, controlDisabled, patch }: WidgetEditorProps<ScrambleElement>) {
  const [items, setItems] = useState<ScrambleItem[]>(element.data.items);
  useEffect(() => setItems(element.data.items), [element.data.items]);

  const commit = (next: ScrambleItem[]) => {
    setItems(next);
    void emitWidgetControlLive(element.id, { type: "scramble.setItems", items: next });
  };
  const replace = (index: number, item: ScrambleItem) =>
    items.map((entry, position) => (position === index ? item : entry));

  return (
    <>
      <PopoverSection>Title</PopoverSection>
      <DraftInput
        value={element.data.title}
        disabled={disabled}
        live
        onCommit={(title, live) => patch({ data: { title } }, live)}
      />
      <PopoverSection>Items</PopoverSection>
      <div className="flex flex-col gap-2">
        {items.map((item, index) => (
          <div key={item.id} className="rounded-sm border border-line p-2">
            <div className="flex items-center gap-1">
              <span className="text-[11px] font-semibold text-ink-muted">Scramble</span>
              <span className="ml-auto">
                <SmallIconButton
                  label="Remove item"
                  disabled={controlDisabled || items.length <= 1}
                  onClick={() => commit(items.filter((_, position) => position !== index))}
                >
                  <Trash2 size={13} />
                </SmallIconButton>
              </span>
            </div>
            <div className="mt-1 flex flex-col gap-1">
              <DraftInput
                value={item.prompt}
                disabled={controlDisabled}
                placeholder="Words to unscramble (also the answer)"
                onCommit={(prompt) => commit(replace(index, { ...item, prompt }))}
              />
              <DraftInput
                value={item.answer}
                disabled={controlDisabled}
                placeholder="Answer (defaults to the unscrambled prompt)"
                onCommit={(answer) => commit(replace(index, { ...item, answer }))}
              />
            </div>
          </div>
        ))}
        <Button
          size="sm"
          icon={<Plus size={13} />}
          disabled={controlDisabled || items.length >= 20}
          onClick={() =>
            commit([...items, { id: crypto.randomUUID(), mode: "scramble", prompt: "", answer: "" }])
          }
        >
          Add item
        </Button>
      </div>
      <WidgetControlsGrid element={element} disabled={controlDisabled} />
    </>
  );
}

function FillGapsEditor({ element, disabled, controlDisabled, patch }: WidgetEditorProps<FillGapsElement>) {
  const [template, setTemplate] = useState(element.data.template);
  useEffect(() => setTemplate(element.data.template), [element.data.template]);
  const blanks = fillGapsBlanks(template);

  const commit = (next: string) => {
    setTemplate(next);
    void emitWidgetControlLive(element.id, { type: "fill-gaps.setTemplate", template: next });
  };

  return (
    <>
      <PopoverSection>Title</PopoverSection>
      <DraftInput
        value={element.data.title}
        disabled={disabled}
        live
        onCommit={(title, live) => patch({ data: { title } }, live)}
      />
      <PopoverSection>Template</PopoverSection>
      <TextArea
        rows={5}
        value={template}
        disabled={controlDisabled}
        placeholder="She ___ (go) to school every day."
        onChange={(event) => setTemplate(event.target.value)}
        onBlur={() => {
          if (template !== element.data.template) commit(template);
        }}
      />
      <p className="mt-1 text-[11px] text-ink-faint">
        Write ___ for a blank, optionally with the answer: ___(goes). {blanks.length} blank
        {blanks.length === 1 ? "" : "s"}.
      </p>
      <div className="mt-3">
        <NumberField
          label="Attempts per blank"
          value={fillGapsMaxAttempts(element.data)}
          min={MIN_FILL_GAPS_ATTEMPTS}
          max={MAX_FILL_GAPS_ATTEMPTS}
          disabled={controlDisabled}
          onCommit={(maxAttempts) =>
            void emitWidgetControlLive(element.id, { type: "fill-gaps.setMaxAttempts", maxAttempts })
          }
        />
      </div>
      <WidgetControlsGrid element={element} disabled={controlDisabled} />
    </>
  );
}

function TimerEditor({ element, disabled, controlDisabled, patch }: WidgetEditorProps<TimerElement>) {
  const mode = timerModeOf(element.data);
  return (
    <>
      <PopoverSection>Title</PopoverSection>
      <DraftInput
        value={element.data.title}
        disabled={disabled}
        live
        onCommit={(title, live) => patch({ data: { title } }, live)}
      />
      <div className="mt-3">
        <Segmented
          label="Mode"
          value={mode}
          options={TIMER_MODE_OPTIONS}
          disabled={controlDisabled}
          onChange={(next: TimerMode) =>
            void emitWidgetControlLive(element.id, { type: "timer.setMode", mode: next })
          }
        />
      </div>
      {mode === "timer" ? (
        <div className="mt-3">
          <NumberField
            label="Duration (seconds)"
            value={element.data.durationSec}
            min={5}
            max={3600}
            disabled={controlDisabled}
            onCommit={(durationSec) =>
              void emitWidgetControlLive(element.id, { type: "timer.setDuration", durationSec })
            }
          />
        </div>
      ) : null}
      <WidgetControlsGrid element={element} disabled={controlDisabled} />
    </>
  );
}

export function WidgetEditorContent({
  element,
  disabled,
  controlDisabled,
  patch,
}: {
  element: WidgetElement;
  disabled: boolean;
  controlDisabled: boolean;
  patch: (patch: ElementPatch, live?: boolean) => void;
}) {
  switch (element.kind) {
    case "quiz":
      return <QuizEditor element={element} disabled={disabled} controlDisabled={controlDisabled} patch={patch} />;
    case "flashcards":
      return <FlashcardsEditor element={element} disabled={disabled} controlDisabled={controlDisabled} patch={patch} />;
    case "wheel":
      return <WheelEditor element={element} disabled={disabled} controlDisabled={controlDisabled} patch={patch} />;
    case "matching":
      return <MatchingEditor element={element} disabled={disabled} controlDisabled={controlDisabled} patch={patch} />;
    case "scramble":
      return <ScrambleEditor element={element} disabled={disabled} controlDisabled={controlDisabled} patch={patch} />;
    case "fill-gaps":
      return <FillGapsEditor element={element} disabled={disabled} controlDisabled={controlDisabled} patch={patch} />;
    case "timer":
      return <TimerEditor element={element} disabled={disabled} controlDisabled={controlDisabled} patch={patch} />;
  }
}
