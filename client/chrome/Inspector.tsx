import { normalizeColor } from "@shared/color";
import {
  FLASHCARD_BACK_COLOR,
  FLASHCARD_COLORS,
  FLASHCARD_FRONT_COLOR,
  SHAPE_FILLS,
  STICKY_COLORS,
  STROKE_COLORS,
  TEXT_COLORS,
} from "@shared/constants";
import { elementVisibility, isElementLocked, isElementLockedForAll, isElementPinned, pinPatch, visibilityPatch } from "@shared/elements";
import { applyImageCropShapePatch, isImageCropped, resetImageCropPatch } from "@shared/imageCrop";
import { selectionGroupId } from "@shared/groups";
import { FONT_FAMILIES, type FontFamilyId } from "@shared/fonts";
import {
  hasWholeTextList,
  hasWholeTextStyle,
  readRichText,
  rebaseRichText,
  stripColorMarks,
  toggleWholeTextList,
  toggleWholeTextStyle,
  type TextListType,
  type TextStyle,
} from "@shared/richtext";
import { can } from "@shared/permissions";
import type {
  ArrowElement,
  AudioElement,
  FillGapsElement,
  Element,
  ElementPatch,
  ElementVisibility,
  Flashcard,
  FlashcardsElement,
  FreehandElement,
  ImageCropShape,
  ImageElement,
  MatchPair,
  MatchingElement,
  QuizElement,
  QuizQuestion,
  ScrambleElement,
  ScrambleItem,
  ShapeElement,
  StickyColor,
  StickyElement,
  TextElement,
  TimerElement,
  VideoElement,
  WheelElement,
  WidgetElement,
} from "@shared/types";
import type { StrokeDash } from "@shared/stroke";
import {
  fillGapsBlanks,
  fillGapsMaxAttempts,
  formatDuration,
  MAX_FILL_GAPS_ATTEMPTS,
  MIN_FILL_GAPS_ATTEMPTS,
  timerModeOf,
  type TimerMode,
} from "@shared/widgets";
import { clsx } from "clsx";
import {
  ArrowDownToLine,
  ArrowUpToLine,
  Circle,
  Crop,
  Diamond,
  Italic,
  Strikethrough,
  Underline,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Copy,
  Group,
  List,
  ListOrdered,
  Lock,
  LockOpen,
  Plus,
  RectangleHorizontal,
  RotateCcw,
  Square,
  Trash2,
  Ungroup,
  X,
} from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { AlphaSlider } from "@/components/AlphaSlider";
import { ColorSwatch } from "@/components/ColorSwatch";
import { Button } from "@/components/Button";
import { Field, Input, Radio, Select, TextArea } from "@/components/Field";
import { emitWidgetControlLive } from "@/realtime/socket";
import { selectSelectedElements, useBoardStore } from "@/store/boardStore";
import { useColorHistory } from "@/store/colorHistory";
import { useUiStore } from "@/store/uiStore";
import { controlSpecs, useWidgetControl } from "@/widgets/widgetBase";

const STICKY_ORDER: StickyColor[] = ["yellow", "green", "blue", "pink", "orange", "purple"];
const ALIGN_OPTIONS = [
  { value: "left", label: "Left" },
  { value: "center", label: "Center" },
  { value: "right", label: "Right" },
] as const;
const ARROWHEAD_OPTIONS = [
  { value: "end", label: "Arrow" },
  { value: "both", label: "Double" },
  { value: "none", label: "Line" },
] as const;
const VISIBILITY_OPTIONS: readonly { value: ElementVisibility; label: string }[] = [
  { value: "everyone", label: "Everyone" },
  { value: "teacher", label: "Teacher" },
  { value: "locked", label: "Locked" },
];
const STROKE_DASH_OPTIONS: readonly { value: StrokeDash; label: string }[] = [
  { value: "solid", label: "Solid" },
  { value: "dashed", label: "Dashed" },
  { value: "dotted", label: "Dotted" },
];
const TIMER_MODE_OPTIONS = [
  { value: "timer", label: "Timer" },
  { value: "stopwatch", label: "Stopwatch" },
] as const;
const SHAPE_OPTIONS = [
  { value: "rect", label: "Rectangle" },
  { value: "ellipse", label: "Ellipse" },
  { value: "triangle", label: "Triangle" },
  { value: "diamond", label: "Diamond" },
] as const;

// ---------- small field primitives ----------

function Section({ children }: { children: ReactNode }) {
  return (
    <h3 className="mb-1.5 mt-4 text-[11px] font-semibold uppercase tracking-wide text-ink-muted first:mt-0">
      {children}
    </h3>
  );
}

function NoColorSwatch({
  label,
  selected,
  disabled,
  onClick,
}: {
  label: string;
  selected: boolean;
  disabled: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      aria-label={`${label} none`}
      aria-pressed={selected}
      title="No colour"
      disabled={disabled}
      onClick={onClick}
      className={clsx(
        "relative h-6 w-6 cursor-pointer overflow-hidden rounded-xs border bg-surface",
        selected ? "border-ink ring-2 ring-accent" : "border-line",
        disabled && "cursor-not-allowed opacity-50",
      )}
    >
      <span className="pointer-events-none absolute left-1/2 top-1/2 h-[1.5px] w-8 -translate-x-1/2 -translate-y-1/2 rotate-45 bg-danger" />
    </button>
  );
}

function Swatches({
  label,
  colors,
  value,
  disabled,
  onChange,
  allowNone = false,
  noneSelected = false,
  onSelectNone,
}: {
  label: string;
  colors: readonly string[];
  value: string;
  disabled: boolean;
  onChange: (color: string) => void;
  allowNone?: boolean;
  noneSelected?: boolean;
  onSelectNone?: () => void;
}) {
  const recent = useColorHistory((s) => s.recent);
  const remember = useColorHistory((s) => s.remember);
  // A native colour picker streams `input` events while the cursor moves; only the final colour
  // (recorded when the picker closes / the input blurs) belongs in the recent-colours history.
  const pendingColor = useRef<string | null>(null);
  // Picking a palette colour always starts fully opaque; opacity is then adjusted with the slider.
  const pick = (color: string) => {
    onChange(color);
    remember(color);
  };
  const setAlpha = (next: string) => onChange(next);
  const rememberAlpha = (next: string) => remember(next);
  const opaque = value.length === 9 ? value.slice(0, 7) : value;
  return (
    <div className="flex flex-col gap-1.5">
      <div role="group" aria-label={label} className="flex flex-wrap items-center gap-1.5">
        {allowNone && onSelectNone ? (
          <NoColorSwatch
            label={label}
            selected={noneSelected}
            disabled={disabled}
            onClick={onSelectNone}
          />
        ) : null}
        {colors.map((color) => (
          <button
            key={color}
            type="button"
            aria-label={`${label} ${color}`}
            aria-pressed={!noneSelected && normalizeColor(value) === color}
            disabled={disabled}
            onClick={() => pick(color)}
            className={clsx(
              "h-6 w-6 cursor-pointer rounded-xs border",
              !noneSelected && normalizeColor(value) === color ? "border-ink ring-2 ring-accent" : "border-line",
              disabled && "cursor-not-allowed opacity-50",
            )}
            style={{ backgroundColor: color }}
          />
        ))}
        <label
          className={clsx(
            "relative h-6 w-6 overflow-hidden rounded-xs border border-dashed border-line-strong",
            disabled ? "cursor-not-allowed opacity-50" : "cursor-pointer",
          )}
          title="Custom colour"
        >
          <span className="pointer-events-none absolute inset-0 flex items-center justify-center text-[10px] text-ink-muted">
            +
          </span>
          <input
            type="color"
            aria-label={`Custom ${label}`}
            disabled={disabled}
            value={opaque}
            onChange={(event) => {
              const next = event.target.value;
              pendingColor.current = next;
              onChange(next);
            }}
            onBlur={() => {
              if (pendingColor.current !== null) {
                remember(pendingColor.current);
                pendingColor.current = null;
              }
            }}
            className="h-full w-full cursor-pointer opacity-0"
          />
        </label>
      </div>
      {normalizeColor(value) !== "" ? (
        <AlphaSlider color={value} disabled={disabled} onChange={setAlpha} onCommit={rememberAlpha} />
      ) : null}
      {recent.length > 0 ? (
        <div role="group" aria-label={`Recent ${label} colours`} className="flex items-center gap-1.5">
          <span className="text-[10px] uppercase tracking-wide text-ink-faint">Recent</span>
          {recent.map((color) => (
            <button
              key={color}
              type="button"
              aria-label={`Recent ${label} ${color}`}
              aria-pressed={!noneSelected && normalizeColor(value) === color}
              disabled={disabled}
              onClick={() => {
                remember(color);
                onChange(color);
              }}
              className={clsx(
                "h-5 w-5 cursor-pointer overflow-hidden rounded-xs border",
                !noneSelected && normalizeColor(value) === color ? "border-ink ring-2 ring-accent" : "border-line",
                disabled && "cursor-not-allowed opacity-50",
              )}
              title={color}
            >
              <ColorSwatch color={color} className="h-full w-full" />
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}

interface DraftInputProps {
  value: string;
  disabled: boolean;
  placeholder?: string;
  /** Commit keystrokes live so the board updates while typing, not only on blur. */
  live?: boolean;
  onCommit: (value: string, live?: boolean) => void;
}

function DraftInput({ value, disabled, placeholder, live = false, onCommit }: DraftInputProps) {
  const [draft, setDraft] = useState(value);
  const draftRef = useRef(value);
  const valueRef = useRef(value);
  const focusedRef = useRef(false);
  const commitRef = useRef(onCommit);
  commitRef.current = onCommit;
  valueRef.current = value;
  // Server/store echoes must not overwrite what the user is still typing.
  useEffect(() => {
    if (focusedRef.current) return;
    draftRef.current = value;
    setDraft(value);
  }, [value]);
  return (
    <Input
      value={draft}
      disabled={disabled}
      placeholder={placeholder}
      onFocus={() => {
        focusedRef.current = true;
      }}
      onChange={(event) => {
        const next = event.target.value;
        draftRef.current = next;
        setDraft(next);
        if (live) commitRef.current(next, true);
      }}
      onBlur={() => {
        focusedRef.current = false;
        if (draftRef.current !== valueRef.current) commitRef.current(draftRef.current);
      }}
      onKeyDown={(event) => {
        if (event.key === "Enter") {
          event.preventDefault();
          if (draftRef.current !== valueRef.current) commitRef.current(draftRef.current);
        }
      }}
    />
  );
}

interface DraftTextAreaProps {
  value: string;
  disabled: boolean;
  rows?: number;
  placeholder?: string;
  /** Commit keystrokes live (throttled) so the board updates while typing, not only on blur. */
  live?: boolean;
  onCommit: (value: string, live?: boolean) => void;
}

function DraftTextArea({ value, disabled, rows = 4, placeholder, live = false, onCommit }: DraftTextAreaProps) {
  const [draft, setDraft] = useState(value);
  const draftRef = useRef(value);
  const valueRef = useRef(value);
  const focusedRef = useRef(false);
  const commitRef = useRef(onCommit);
  commitRef.current = onCommit;
  valueRef.current = value;
  // Server/store echoes must not overwrite what the user is still typing.
  useEffect(() => {
    if (focusedRef.current) return;
    draftRef.current = value;
    setDraft(value);
  }, [value]);
  // Selecting another element unmounts the field before blur; flush the last keystrokes.
  useEffect(
    () => () => {
      if (draftRef.current !== valueRef.current) commitRef.current(draftRef.current);
    },
    [],
  );
  return (
    <TextArea
      rows={rows}
      value={draft}
      disabled={disabled}
      placeholder={placeholder}
      onFocus={() => {
        focusedRef.current = true;
      }}
      onChange={(event) => {
        const next = event.target.value;
        draftRef.current = next;
        setDraft(next);
        // Live commits on every keystroke; the store queue coalesces in-flight patches.
        if (live) onCommit(next, true);
      }}
      onBlur={() => {
        focusedRef.current = false;
        if (draftRef.current !== valueRef.current) onCommit(draftRef.current);
      }}
    />
  );
}

interface NumberFieldProps {
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  decimals?: number;
  disabled: boolean;
  /** `live` marks an intermediate change; the final value is committed non-live on blur. */
  onCommit: (value: number, live?: boolean) => void;
}

function roundDecimals(value: number, decimals: number): number {
  const factor = 10 ** decimals;
  return Math.round(value * factor) / factor;
}

function NumberField({ label, value, min, max, step = 1, decimals = 0, disabled, onCommit }: NumberFieldProps) {
  const [draft, setDraft] = useState(String(roundDecimals(value, decimals)));
  const focused = useRef(false);
  // Remember the last value sent so the echo and blur never send the same number twice.
  const lastSent = useRef(roundDecimals(value, decimals));
  useEffect(() => {
    if (focused.current) return;
    const rounded = roundDecimals(value, decimals);
    lastSent.current = rounded;
    setDraft(String(rounded));
  }, [value, decimals]);

  const commit = (raw: string, live: boolean): number | null => {
    const parsed = Number(raw);
    if (raw.trim() === "" || !Number.isFinite(parsed)) return null;
    const clamped = roundDecimals(Math.min(max, Math.max(min, parsed)), decimals);
    if (clamped === lastSent.current) return clamped;
    lastSent.current = clamped;
    onCommit(clamped, live);
    return clamped;
  };

  const stepBy = (delta: number) => {
    if (disabled) return;
    const parsed = Number(draft);
    const base = draft.trim() !== "" && Number.isFinite(parsed) ? parsed : value;
    const next = roundDecimals(Math.min(max, Math.max(min, base + delta)), decimals);
    const nextStr = String(next);
    setDraft(nextStr);
    commit(nextStr, false);
  };

  return (
    <Field label={label}>
      <div className="relative flex items-center">
        <Input
          type="number"
          value={draft}
          min={min}
          max={max}
          step={step}
          disabled={disabled}
          className="pr-8 [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
          onFocus={() => {
            focused.current = true;
          }}
          onChange={(event) => {
            const next = event.target.value;
            setDraft(next);
            // Keystrokes land here: settings apply to the board right away.
            commit(next, true);
          }}
          onBlur={() => {
            focused.current = false;
            const clamped = commit(draft, false);
            if (clamped === null) setDraft(String(roundDecimals(value, decimals)));
            else setDraft(String(clamped));
          }}
          onKeyDown={(event) => {
            if (event.key === "Enter") {
              event.preventDefault();
              event.currentTarget.blur();
            }
          }}
        />
        <div className="absolute inset-y-px right-px flex w-6 flex-col overflow-hidden rounded-r-[5px] border-l border-line">
          <button
            type="button"
            tabIndex={-1}
            aria-label={`Increase ${label}`}
            disabled={disabled}
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => stepBy(step)}
            className="flex flex-1 cursor-pointer items-center justify-center bg-surface text-ink-muted hover:bg-surface-muted hover:text-ink disabled:cursor-not-allowed disabled:bg-surface-sunken disabled:opacity-50"
          >
            <ChevronUp size={11} aria-hidden />
          </button>
          <button
            type="button"
            tabIndex={-1}
            aria-label={`Decrease ${label}`}
            disabled={disabled}
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => stepBy(-step)}
            className="flex flex-1 cursor-pointer items-center justify-center border-t border-line bg-surface text-ink-muted hover:bg-surface-muted hover:text-ink disabled:cursor-not-allowed disabled:bg-surface-sunken disabled:opacity-50"
          >
            <ChevronDown size={11} aria-hidden />
          </button>
        </div>
      </div>
    </Field>
  );
}

interface SegmentedProps<T extends string> {
  label: string;
  value: T | null;
  options: readonly { value: T; label: string }[];
  disabled: boolean;
  onChange: (value: T) => void;
}

function Segmented<T extends string>({ label, value, options, disabled, onChange }: SegmentedProps<T>) {
  return (
    <div>
      <span className="mb-1.5 block text-[12px] font-medium text-ink-soft">{label}</span>
      <div className="flex overflow-hidden rounded-sm border border-line">
        {options.map((option) => (
          <button
            key={option.value}
            type="button"
            aria-pressed={value === option.value}
            disabled={disabled}
            onClick={() => onChange(option.value)}
            className={clsx(
              "flex-1 cursor-pointer px-2 py-1 text-[12px]",
              value === option.value ? "bg-accent-soft text-accent-ink" : "bg-surface text-ink-soft hover:bg-surface-muted",
              disabled && "cursor-not-allowed opacity-60",
            )}
          >
            {option.label}
          </button>
        ))}
      </div>
    </div>
  );
}

function IconButton({
  label,
  disabled,
  onClick,
  children,
}: {
  label: string;
  disabled?: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      disabled={disabled}
      onClick={onClick}
      className="cursor-pointer rounded-xs p-1 text-ink-muted hover:bg-surface-muted hover:text-ink disabled:cursor-not-allowed disabled:opacity-40"
    >
      {children}
    </button>
  );
}

interface EditorProps<T extends Element> {
  element: T;
  disabled: boolean;
  /** `live` patches are intermediate keystroke updates; failures roll back silently. */
  patch: (patch: ElementPatch, live?: boolean) => void;
}

// ---------- per-kind editors ----------

const TEXT_STYLE_BUTTONS: { style: TextStyle; label: string; icon?: typeof Italic }[] = [
  { style: "bold", label: "Bold" },
  { style: "italic", label: "Italic", icon: Italic },
  { style: "underline", label: "Underline", icon: Underline },
  { style: "strike", label: "Strikethrough", icon: Strikethrough },
];

const TEXT_LIST_BUTTONS: { type: TextListType; label: string; icon: typeof List }[] = [
  { type: "bullet", label: "Bulleted list", icon: List },
  { type: "ordered", label: "Numbered list", icon: ListOrdered },
];

function WholeTextStyleRow({
  element,
  disabled,
  patch,
}: {
  element: StickyElement | TextElement | ShapeElement;
  disabled: boolean;
  patch: (patch: ElementPatch, live?: boolean) => void;
}) {
  const rich = readRichText(element.data);
  return (
    <div>
      <span className="mb-1.5 block text-[12px] font-medium text-ink-soft">Style</span>
      <div role="group" aria-label="Text style" className="flex flex-wrap gap-1">
        {TEXT_STYLE_BUTTONS.map(({ style, label, icon: Icon }) => {
          const active = hasWholeTextStyle(rich, style);
          return (
            <button
              key={style}
              type="button"
              title={label}
              aria-label={label}
              aria-pressed={active}
              disabled={disabled || rich.text.length === 0}
              onClick={() => {
                const next = toggleWholeTextStyle(rich, style);
                patch({ data: { text: next.text, marks: next.marks } });
              }}
              className={clsx(
                "flex h-7 w-7 cursor-pointer items-center justify-center rounded-xs border",
                active
                  ? "border-accent bg-accent-soft text-accent-ink"
                  : "border-line bg-surface text-ink-soft hover:bg-surface-muted",
                (disabled || rich.text.length === 0) && "cursor-not-allowed opacity-50",
              )}
            >
              {Icon ? (
                <Icon size={14} aria-hidden />
              ) : (
                <span
                  className="inline-flex items-center justify-center font-sans text-[14px] font-black leading-none select-none"
                  style={{ fontWeight: 900 }}
                  aria-hidden
                >
                  B
                </span>
              )}
            </button>
          );
        })}
        <span className="mx-0.5 h-7 w-px bg-line" aria-hidden />
        {TEXT_LIST_BUTTONS.map(({ type, label, icon: Icon }) => {
          const active = hasWholeTextList(rich, type);
          return (
            <button
              key={type}
              type="button"
              title={label}
              aria-label={label}
              aria-pressed={active}
              disabled={disabled}
              onClick={() => {
                const next = toggleWholeTextList(rich, type);
                patch({ data: { text: next.text, marks: next.marks, lists: next.lists ?? [] } });
              }}
              className={clsx(
                "flex h-7 w-7 cursor-pointer items-center justify-center rounded-xs border",
                active
                  ? "border-accent bg-accent-soft text-accent-ink"
                  : "border-line bg-surface text-ink-soft hover:bg-surface-muted",
                disabled && "cursor-not-allowed opacity-50",
              )}
            >
              <Icon size={14} aria-hidden />
            </button>
          );
        })}
      </div>
    </div>
  );
}

function patchRebasedRichText(
  element: StickyElement | TextElement | ShapeElement,
  text: string,
  patch: (patch: ElementPatch, live?: boolean) => void,
  live?: boolean,
): void {
  const next = rebaseRichText(readRichText(element.data), text);
  patch(
    {
      data: {
        text: next.text,
        marks: next.marks,
        ...(next.lists !== undefined
          ? { lists: next.lists }
          : element.data.lists !== undefined
            ? { lists: [] }
            : {}),
      },
    },
    live,
  );
}

function StickyEditor({ element, disabled, patch }: EditorProps<StickyElement>) {
  const fill = element.data.fill ?? STICKY_COLORS[element.data.color];
  return (
    <>
      <Section>Colour</Section>
      <Swatches
        label="Sticky colour"
        colors={STICKY_ORDER.map((color) => STICKY_COLORS[color])}
        value={fill}
        disabled={disabled}
        onChange={(next) => {
          // A preset click keeps the named colour (its alpha included); a custom pick stores hex only.
          const rgb = normalizeColor(next).slice(0, 7);
          const preset = STICKY_ORDER.find((color) => normalizeColor(STICKY_COLORS[color]) === rgb);
          if (preset !== undefined) patch({ data: { color: preset, fill: next } });
          else patch({ data: { fill: next } });
        }}
      />
      <Section>Text</Section>
      <DraftTextArea
        key={element.id}
        value={element.data.text}
        disabled={disabled}
        rows={5}
        placeholder="Write something…"
        live
        onCommit={(text, liveCommit) => patchRebasedRichText(element, text, patch, liveCommit)}
      />
      <div className="mt-3 flex flex-col gap-3">
        <Field label="Font">
          <Select
            value={element.data.fontFamily ?? "sans"}
            disabled={disabled}
            onChange={(event) => patch({ data: { fontFamily: event.target.value as FontFamilyId } })}
          >
            {FONT_FAMILIES.map((family) => (
              <option key={family.id} value={family.id} style={{ fontFamily: family.stack }}>
                {family.label}
              </option>
            ))}
          </Select>
        </Field>
        <WholeTextStyleRow element={element} disabled={disabled} patch={patch} />
        <NumberField
          label="Font size"
          value={element.data.fontSize ?? 16}
          min={1}
          max={96}
          disabled={disabled}
          onCommit={(fontSize, live) => patch({ data: { fontSize } }, live)}
        />
        <NumberField
          label="Line spacing"
          value={element.data.lineHeight ?? 1.375}
          min={1}
          max={4}
          step={0.05}
          decimals={2}
          disabled={disabled}
          onCommit={(lineHeight, live) => patch({ data: { lineHeight } }, live)}
        />
        <Segmented
          label="Align"
          value={element.data.align ?? "left"}
          options={ALIGN_OPTIONS}
          disabled={disabled}
          onChange={(align) => patch({ data: { align } })}
        />
        <div>
          <Section>Text colour</Section>
          <Swatches
            label="Sticky text colour"
            colors={TEXT_COLORS}
            value={element.data.textColor ?? "#111827"}
            disabled={disabled}
            onChange={(textColor) =>
              patch({ data: { textColor, marks: stripColorMarks(readRichText(element.data)) } })
            }
          />
        </div>
      </div>
    </>
  );
}

function TextEditor({ element, disabled, patch }: EditorProps<TextElement>) {
  return (
    <>
      <Section>Text</Section>
      <DraftTextArea
        key={element.id}
        value={element.data.text}
        disabled={disabled}
        rows={4}
        placeholder="Type your text…"
        live
        onCommit={(text, liveCommit) => patchRebasedRichText(element, text, patch, liveCommit)}
      />
      <div className="mt-3 flex flex-col gap-3">
        <Field label="Font">
          <Select
            value={element.data.fontFamily ?? "sans"}
            disabled={disabled}
            onChange={(event) => patch({ data: { fontFamily: event.target.value as FontFamilyId } })}
          >
            {FONT_FAMILIES.map((family) => (
              <option key={family.id} value={family.id} style={{ fontFamily: family.stack }}>
                {family.label}
              </option>
            ))}
          </Select>
        </Field>
        <WholeTextStyleRow element={element} disabled={disabled} patch={patch} />
        <NumberField
          label="Font size"
          value={element.data.fontSize}
          min={1}
          max={400}
          disabled={disabled}
          onCommit={(fontSize, live) => patch({ data: { fontSize } }, live)}
        />
        <NumberField
          label="Line spacing"
          value={element.data.lineHeight ?? 1.35}
          min={1}
          max={4}
          step={0.05}
          decimals={2}
          disabled={disabled}
          onCommit={(lineHeight, live) => patch({ data: { lineHeight } }, live)}
        />
        <Segmented
          label="Align"
          value={element.data.align}
          options={ALIGN_OPTIONS}
          disabled={disabled}
          onChange={(align) => patch({ data: { align } })}
        />
        <div>
          <NumberField
            label="Width"
            value={element.w}
            min={40}
            max={100000}
            disabled={disabled}
            onCommit={(w, live) => patch({ w }, live)}
          />
          <p className="mt-1 text-[11px] text-ink-faint">
            Set a width to wrap text here; height stays automatic.
          </p>
        </div>
        <div>
          <Section>Colour</Section>
          <Swatches
            label="Text colour"
            colors={TEXT_COLORS}
            value={element.data.color}
            disabled={disabled}
            onChange={(color) =>
              patch({ data: { color, marks: stripColorMarks(readRichText(element.data)) } })
            }
          />
        </div>
      </div>
    </>
  );
}

function ShapeEditor({ element, disabled, patch }: EditorProps<ShapeElement>) {
  return (
    <>
      <Field label="Shape">
        <Select
          value={element.data.shape}
          disabled={disabled}
          onChange={(event) => patch({ data: { shape: event.target.value } })}
        >
          {SHAPE_OPTIONS.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </Select>
      </Field>
      <div className="mt-3 flex flex-col gap-3">
        <div>
          <Section>Fill</Section>
          <Swatches
            label="Fill"
            colors={SHAPE_FILLS}
            value={element.data.fill}
            disabled={disabled}
            allowNone
            noneSelected={element.data.fillEnabled === false}
            onSelectNone={() => patch({ data: { fillEnabled: false } })}
            onChange={(fill) => patch({ data: { fill, fillEnabled: true } })}
          />
        </div>
        <div>
          <Section>Stroke</Section>
          <Swatches
            label="Stroke"
            colors={STROKE_COLORS}
            value={element.data.stroke}
            disabled={disabled}
            allowNone
            noneSelected={element.data.strokeEnabled === false}
            onSelectNone={() => patch({ data: { strokeEnabled: false } })}
            onChange={(stroke) => patch({ data: { stroke, strokeEnabled: true } })}
          />
        </div>
        <NumberField
          label="Stroke width"
          value={element.data.strokeWidth}
          min={0}
          max={8}
          disabled={disabled}
          onCommit={(strokeWidth, live) => patch({ data: { strokeWidth } }, live)}
        />
        {element.data.shape === "rect" ? (
          <NumberField
            label="Corner radius"
            value={element.data.radius ?? 0}
            min={0}
            max={200}
            disabled={disabled}
            onCommit={(radius, live) => patch({ data: { radius } }, live)}
          />
        ) : null}
        <Segmented
          label="Stroke style"
          value={element.data.strokeDash ?? "solid"}
          options={STROKE_DASH_OPTIONS}
          disabled={disabled}
          onChange={(strokeDash) => patch({ data: { strokeDash } })}
        />
        <div>
          <Section>Text</Section>
          <DraftTextArea
            key={element.id}
            value={element.data.text ?? ""}
            disabled={disabled}
            rows={3}
            placeholder="Double-click shape or start typing…"
            live
            onCommit={(text, liveCommit) => patchRebasedRichText(element, text, patch, liveCommit)}
          />
        </div>
        <Field label="Font">
          <Select
            value={element.data.fontFamily ?? "sans"}
            disabled={disabled}
            onChange={(event) => patch({ data: { fontFamily: event.target.value as FontFamilyId } })}
          >
            {FONT_FAMILIES.map((family) => (
              <option key={family.id} value={family.id} style={{ fontFamily: family.stack }}>
                {family.label}
              </option>
            ))}
          </Select>
        </Field>
        <WholeTextStyleRow element={element} disabled={disabled} patch={patch} />
        <NumberField
          label="Font size"
          value={element.data.fontSize ?? 16}
          min={1}
          max={96}
          disabled={disabled}
          onCommit={(fontSize, live) => patch({ data: { fontSize } }, live)}
        />
        <NumberField
          label="Line spacing"
          value={element.data.lineHeight ?? 1.35}
          min={1}
          max={4}
          step={0.05}
          decimals={2}
          disabled={disabled}
          onCommit={(lineHeight, live) => patch({ data: { lineHeight } }, live)}
        />
        <Segmented
          label="Align"
          value={element.data.align ?? "center"}
          options={ALIGN_OPTIONS}
          disabled={disabled}
          onChange={(align) => patch({ data: { align } })}
        />
        <div>
          <Section>Text colour</Section>
          <Swatches
            label="Shape text colour"
            colors={TEXT_COLORS}
            value={element.data.textColor ?? "#111827"}
            disabled={disabled}
            onChange={(textColor) =>
              patch({ data: { textColor, marks: stripColorMarks(readRichText(element.data)) } })
            }
          />
        </div>
      </div>
    </>
  );
}

function ArrowEditor({ element, disabled, patch }: EditorProps<ArrowElement>) {
  return (
    <>
      <Section>Stroke</Section>
      <Swatches
        label="Stroke"
        colors={STROKE_COLORS}
        value={element.data.stroke}
        disabled={disabled}
        onChange={(stroke) => patch({ data: { stroke } })}
      />
      <div className="mt-3 flex flex-col gap-3">
        <NumberField
          label="Stroke width"
          value={element.data.strokeWidth}
          min={1}
          max={8}
          disabled={disabled}
          onCommit={(strokeWidth, live) => patch({ data: { strokeWidth } }, live)}
        />
        <Segmented
          label="Arrow type"
          value={element.data.arrowhead}
          options={ARROWHEAD_OPTIONS}
          disabled={disabled}
          onChange={(arrowhead) => patch({ data: { arrowhead } })}
        />
        <Segmented
          label="Stroke style"
          value={element.data.strokeDash ?? "solid"}
          options={STROKE_DASH_OPTIONS}
          disabled={disabled}
          onChange={(strokeDash) => patch({ data: { strokeDash } })}
        />
      </div>
    </>
  );
}

function FreehandEditor({ element, disabled, patch }: EditorProps<FreehandElement>) {
  return (
    <>
      <Section>Stroke</Section>
      <Swatches
        label="Stroke"
        colors={STROKE_COLORS}
        value={element.data.stroke}
        disabled={disabled}
        onChange={(stroke) => patch({ data: { stroke } })}
      />
      <div className="mt-3">
        <NumberField
          label="Stroke width"
          value={element.data.strokeWidth}
          min={1}
          max={12}
          disabled={disabled}
          onCommit={(strokeWidth, live) => patch({ data: { strokeWidth } }, live)}
        />
        <Segmented
          label="Stroke style"
          value={element.data.strokeDash ?? "solid"}
          options={STROKE_DASH_OPTIONS}
          disabled={disabled}
          onChange={(strokeDash) => patch({ data: { strokeDash } })}
        />
      </div>
    </>
  );
}

function GeometryFields({ element, disabled, patch }: EditorProps<Element>) {
  const locked = disabled || isElementPinned(element);
  return (
    <div className="grid grid-cols-2 gap-2">
      <NumberField label="X" value={element.x} min={-100000} max={100000} disabled={locked} onCommit={(x, live) => patch({ x }, live)} />
      <NumberField label="Y" value={element.y} min={-100000} max={100000} disabled={locked} onCommit={(y, live) => patch({ y }, live)} />
      <NumberField label="Width" value={element.w} min={1} max={100000} disabled={locked} onCommit={(w, live) => patch({ w }, live)} />
      <NumberField label="Height" value={element.h} min={1} max={100000} disabled={locked} onCommit={(h, live) => patch({ h }, live)} />
    </div>
  );
}

function ReplaceButton({ elementId, kind }: { elementId: string; kind: "image" | "audio" | "video" }) {
  const openMediaDialog = useUiStore((s) => s.openMediaDialog);
  return (
    <Button size="sm" onClick={() => openMediaDialog(kind, "upload", elementId)}>
      Replace
    </Button>
  );
}

const CROP_SHAPE_OPTIONS: readonly { value: ImageCropShape; label: string; icon: typeof Square }[] = [
  { value: "rect", label: "Rectangle", icon: RectangleHorizontal },
  { value: "square", label: "Square", icon: Square },
  { value: "circle", label: "Circle", icon: Circle },
  { value: "diamond", label: "Diamond", icon: Diamond },
];

function ImageEditor({ element, disabled, patch }: EditorProps<ImageElement>) {
  const editingId = useBoardStore((s) => s.editingId);
  const setEditing = useBoardStore((s) => s.setEditing);
  const cropping = editingId === element.id;
  const cropLocked = disabled || isElementPinned(element) || !element.data.url;
  const activeShape = element.data.crop?.shape ?? "rect";
  const cropped = isImageCropped(element.data.crop);

  return (
    <>
      <Section>Crop</Section>
      <div className="flex flex-col gap-2">
        <div className="flex items-center gap-1.5">
          <Button
            size="sm"
            variant={cropping ? "primary" : "secondary"}
            icon={<Crop size={13} />}
            disabled={cropLocked}
            onClick={() => setEditing(cropping ? null : element.id)}
          >
            {cropping ? "Done" : "Crop"}
          </Button>
          {cropped ? (
            <Button
              size="sm"
              icon={<RotateCcw size={13} />}
              disabled={cropLocked}
              onClick={() => patch(resetImageCropPatch(element))}
            >
              Reset
            </Button>
          ) : null}
        </div>
        <div>
          <span className="mb-1.5 block text-[12px] font-medium text-ink-soft">Shape</span>
          <div role="group" aria-label="Crop shape" className="grid grid-cols-4 gap-1">
            {CROP_SHAPE_OPTIONS.map(({ value, label, icon: Icon }) => {
              const active = activeShape === value;
              return (
                <button
                  key={value}
                  type="button"
                  title={label}
                  aria-label={label}
                  aria-pressed={active}
                  disabled={cropLocked}
                  onClick={() => patch(applyImageCropShapePatch(element, value))}
                  className={clsx(
                    "flex h-7 cursor-pointer items-center justify-center rounded-xs border",
                    active
                      ? "border-accent bg-accent-soft text-accent-ink"
                      : "border-line bg-surface text-ink-soft hover:bg-surface-muted",
                    cropLocked && "cursor-not-allowed opacity-50",
                  )}
                >
                  <Icon size={14} aria-hidden />
                </button>
              );
            })}
          </div>
        </div>
      </div>
      <Section>Alt text</Section>
      <DraftInput
        value={element.data.alt}
        disabled={disabled}
        placeholder="Describe the image"
        live
        onCommit={(alt, live) => patch({ data: { alt } }, live)}
      />
      <Section>Geometry</Section>
      <GeometryFields element={element} disabled={disabled} patch={patch} />
      {disabled ? null : (
        <div className="mt-3">
          <ReplaceButton elementId={element.id} kind="image" />
        </div>
      )}
    </>
  );
}

function MediaEditor({ element, disabled, patch }: EditorProps<AudioElement | VideoElement>) {
  return (
    <>
      <Section>Title</Section>
      <DraftInput
        value={element.data.title}
        disabled={disabled}
        placeholder="Clip title"
        live
        onCommit={(title, live) => patch({ data: { title } }, live)}
      />
      <div className="mt-3">
        <Field label="Duration">
          <Input readOnly value={formatDuration(element.data.durationMs)} />
        </Field>
      </div>
      <Section>Geometry</Section>
      <GeometryFields element={element} disabled={disabled} patch={patch} />
      {disabled ? null : (
        <div className="mt-3">
          <ReplaceButton elementId={element.id} kind={element.kind === "audio" ? "audio" : "video"} />
        </div>
      )}
    </>
  );
}

// ---------- widget editors ----------

function ControlRow({ element, disabled }: { element: WidgetElement; disabled: boolean }) {
  const { pending, run } = useWidgetControl(element.id);
  const specs = controlSpecs(element);
  if (specs.length === 0) return null;

  return (
    <div className="mt-3 flex flex-wrap gap-1">
      {specs.map((control) => (
        <Button
          key={control.action.type}
          size="sm"
          title={control.label}
          disabled={disabled || control.disabled || pending !== null}
          onClick={() => run(control.action)}
        >
          {control.label}
        </Button>
      ))}
    </div>
  );
}

function ListRow({ children }: { children: ReactNode }) {
  return <div className="flex items-start gap-1">{children}</div>;
}

function ReorderButtons({
  disabled,
  index,
  count,
  onMove,
  onRemove,
  removeDisabled,
}: {
  disabled: boolean;
  index: number;
  count: number;
  onMove: (from: number, to: number) => void;
  onRemove: () => void;
  removeDisabled?: boolean;
}) {
  return (
    <div className="flex shrink-0 gap-0.5">
      <IconButton label="Move up" disabled={disabled || index === 0} onClick={() => onMove(index, index - 1)}>
        <ChevronUp size={13} />
      </IconButton>
      <IconButton label="Move down" disabled={disabled || index === count - 1} onClick={() => onMove(index, index + 1)}>
        <ChevronDown size={13} />
      </IconButton>
      <IconButton label="Remove" disabled={disabled || removeDisabled} onClick={onRemove}>
        <Trash2 size={13} />
      </IconButton>
    </div>
  );
}

function QuizEditor({
  element,
  disabled,
  controlDisabled,
  patch,
}: EditorProps<QuizElement> & { controlDisabled: boolean }) {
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
      <Section>Title</Section>
      <DraftInput
        value={element.data.title}
        disabled={disabled}
        live
        onCommit={(title, live) => patch({ data: { title } }, live)}
      />
      <Section>Questions</Section>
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
                  <IconButton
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
                  </IconButton>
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
      <ControlRow element={element} disabled={controlDisabled} />
    </>
  );
}

function FlashcardsEditor({
  element,
  disabled,
  controlDisabled,
  patch,
}: EditorProps<FlashcardsElement> & { controlDisabled: boolean }) {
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
      <Section>Title</Section>
      <DraftInput
        value={element.data.title}
        disabled={disabled}
        live
        onCommit={(title, live) => patch({ data: { title } }, live)}
      />
      <Section>Cards</Section>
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
      <Section>Card colours</Section>
      <div className="flex flex-col gap-2">
        <Swatches
          label="Front colour"
          colors={FLASHCARD_COLORS}
          value={element.data.frontColor ?? FLASHCARD_FRONT_COLOR}
          disabled={controlDisabled}
          onChange={(frontColor) => patch({ data: { frontColor } })}
        />
        <Swatches
          label="Back colour"
          colors={FLASHCARD_COLORS}
          value={element.data.backColor ?? FLASHCARD_BACK_COLOR}
          disabled={controlDisabled}
          onChange={(backColor) => patch({ data: { backColor } })}
        />
      </div>
      <ControlRow element={element} disabled={controlDisabled} />
    </>
  );
}

function WheelEditor({
  element,
  disabled,
  controlDisabled,
  patch,
}: EditorProps<WheelElement> & { controlDisabled: boolean }) {
  const [segments, setSegments] = useState<string[]>(element.data.segments);
  useEffect(() => setSegments(element.data.segments), [element.data.segments]);

  const commit = (next: string[]) => {
    setSegments(next);
    void emitWidgetControlLive(element.id, { type: "wheel.setSegments", segments: next });
  };

  return (
    <>
      <Section>Title</Section>
      <DraftInput
        value={element.data.title}
        disabled={disabled}
        live
        onCommit={(title, live) => patch({ data: { title } }, live)}
      />
      <Section>Segments</Section>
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
            <IconButton
              label="Remove segment"
              disabled={controlDisabled || segments.length <= 2}
              onClick={() => commit(segments.filter((_, position) => position !== index))}
            >
              <Trash2 size={13} />
            </IconButton>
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
      <ControlRow element={element} disabled={controlDisabled} />
    </>
  );
}

function MatchingEditor({
  element,
  disabled,
  controlDisabled,
  patch,
}: EditorProps<MatchingElement> & { controlDisabled: boolean }) {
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
      <Section>Title</Section>
      <DraftInput
        value={element.data.title}
        disabled={disabled}
        live
        onCommit={(title, live) => patch({ data: { title } }, live)}
      />
      <Section>Pairs</Section>
      <div className="flex flex-col gap-2">
        {pairs.map((pair, index) => (
          <div key={pair.id} className="rounded-sm border border-line p-2">
            <div className="flex items-center gap-1">
              <span className="text-[11px] font-semibold text-ink-muted">Pair {index + 1}</span>
              <span className="ml-auto">
                <IconButton
                  label="Remove pair"
                  disabled={controlDisabled || pairs.length <= 2}
                  onClick={() => commit(pairs.filter((_, position) => position !== index))}
                >
                  <Trash2 size={13} />
                </IconButton>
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
      <ControlRow element={element} disabled={controlDisabled} />
    </>
  );
}

function ScrambleEditor({
  element,
  disabled,
  controlDisabled,
  patch,
}: EditorProps<ScrambleElement> & { controlDisabled: boolean }) {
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
      <Section>Title</Section>
      <DraftInput
        value={element.data.title}
        disabled={disabled}
        live
        onCommit={(title, live) => patch({ data: { title } }, live)}
      />
      <Section>Items</Section>
      <div className="flex flex-col gap-2">
        {items.map((item, index) => (
          <div key={item.id} className="rounded-sm border border-line p-2">
            <div className="flex items-center gap-1">
              <span className="text-[11px] font-semibold text-ink-muted">Scramble</span>
              <span className="ml-auto">
                <IconButton
                  label="Remove item"
                  disabled={controlDisabled || items.length <= 1}
                  onClick={() => commit(items.filter((_, position) => position !== index))}
                >
                  <Trash2 size={13} />
                </IconButton>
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
      <ControlRow element={element} disabled={controlDisabled} />
    </>
  );
}

function FillGapsEditor({
  element,
  disabled,
  controlDisabled,
  patch,
}: EditorProps<FillGapsElement> & { controlDisabled: boolean }) {
  const [template, setTemplate] = useState(element.data.template);
  useEffect(() => setTemplate(element.data.template), [element.data.template]);
  const blanks = fillGapsBlanks(template);

  const commit = (next: string) => {
    setTemplate(next);
    void emitWidgetControlLive(element.id, { type: "fill-gaps.setTemplate", template: next });
  };

  return (
    <>
      <Section>Title</Section>
      <DraftInput
        value={element.data.title}
        disabled={disabled}
        live
        onCommit={(title, live) => patch({ data: { title } }, live)}
      />
      <Section>Template</Section>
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
      <ControlRow element={element} disabled={controlDisabled} />
    </>
  );
}

function TimerEditor({
  element,
  disabled,
  controlDisabled,
  patch,
}: EditorProps<TimerElement> & { controlDisabled: boolean }) {
  const mode = timerModeOf(element.data);
  return (
    <>
      <Section>Title</Section>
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
      <ControlRow element={element} disabled={controlDisabled} />
    </>
  );
}

function WidgetEditor({
  element,
  disabled,
  controlDisabled,
  patch,
}: { element: Element; disabled: boolean; controlDisabled: boolean; patch: (p: ElementPatch, live?: boolean) => void }) {
  switch (element.kind) {
    case "quiz":
      return <QuizEditor element={element} disabled={disabled} controlDisabled={controlDisabled} patch={patch} />;
    case "flashcards":
      return (
        <FlashcardsEditor element={element} disabled={disabled} controlDisabled={controlDisabled} patch={patch} />
      );
    case "wheel":
      return <WheelEditor element={element} disabled={disabled} controlDisabled={controlDisabled} patch={patch} />;
    case "matching":
      return (
        <MatchingEditor element={element} disabled={disabled} controlDisabled={controlDisabled} patch={patch} />
      );
    case "scramble":
      return (
        <ScrambleEditor element={element} disabled={disabled} controlDisabled={controlDisabled} patch={patch} />
      );
    case "fill-gaps":
      return <FillGapsEditor element={element} disabled={disabled} controlDisabled={controlDisabled} patch={patch} />;
    case "timer":
      return <TimerEditor element={element} disabled={disabled} controlDisabled={controlDisabled} patch={patch} />;
    default:
      return null;
  }
}

// Widget markup and answer keys are teacher-only: students only get the activity card itself.
const WIDGET_ONLY_RESPONDER: Record<string, true> = {
  quiz: true,
  flashcards: true,
  wheel: true,
  matching: true,
  scramble: true,
  "fill-gaps": true,
  timer: true,
};

function ElementEditor({
  element,
  disabled,
  controlDisabled,
  widgetsLocked,
  patch,
}: {
  element: Element;
  disabled: boolean;
  controlDisabled: boolean;
  widgetsLocked: boolean;
  patch: (p: ElementPatch, live?: boolean) => void;
}) {
  if (widgetsLocked && WIDGET_ONLY_RESPONDER[element.kind]) {
    return (
      <p className="rounded-sm bg-surface-sunken px-2 py-1.5 text-[12px] text-ink-muted">
        This activity is edited by the teacher.
      </p>
    );
  }
  switch (element.kind) {
    case "sticky":
      return <StickyEditor element={element} disabled={disabled} patch={patch} />;
    case "text":
      return <TextEditor element={element} disabled={disabled} patch={patch} />;
    case "shape":
      return <ShapeEditor element={element} disabled={disabled} patch={patch} />;
    case "arrow":
      return <ArrowEditor element={element} disabled={disabled} patch={patch} />;
    case "freehand":
      return <FreehandEditor element={element} disabled={disabled} patch={patch} />;
    case "image":
      return <ImageEditor element={element} disabled={disabled} patch={patch} />;
    case "audio":
    case "video":
      return <MediaEditor element={element} disabled={disabled} patch={patch} />;
    default:
      return <WidgetEditor element={element} disabled={disabled} controlDisabled={controlDisabled} patch={patch} />;
  }
}

// ---------- inspector shell ----------

export function Inspector() {
  const selected = useBoardStore(selectSelectedElements);
  const role = useBoardStore((s) => s.role);
  const connection = useBoardStore((s) => s.connection);
  const patchElement = useBoardStore((s) => s.patchElement);
  const deleteSelected = useBoardStore((s) => s.deleteSelected);
  const duplicateSelected = useBoardStore((s) => s.duplicateSelected);
  const bringToFront = useBoardStore((s) => s.bringToFront);
  const sendToBack = useBoardStore((s) => s.sendToBack);
  const groupSelected = useBoardStore((s) => s.groupSelected);
  const ungroupSelected = useBoardStore((s) => s.ungroupSelected);
  const focusedId = useBoardStore((s) => s.focusedId);
  const exitFocus = useBoardStore((s) => s.exitFocus);
  const elements = useBoardStore((s) => s.elements);
  const [collapsed, setCollapsed] = useState(false);

  if (selected.length === 0) return null;

  const online = connection === "online";
  const element = selected[0];
  const single = selected.length === 1;
  const focused = focusedId !== null && single && focusedId === element?.id;
  const groupId = selectionGroupId(selected) ?? (single && element?.groupId !== undefined ? element.groupId : null);
  const canLock = can(role, "element:lock");
  // Locking acts on the whole group, even when a single member is focused.
  const lockTargets =
    groupId === null
      ? selected
      : Object.values(elements).filter((item) => item.groupId === groupId);
  const visibilities = lockTargets.map((item) => elementVisibility(item));
  const sharedVisibility: ElementVisibility | null =
    visibilities.length > 0 && visibilities.every((v) => v === visibilities[0]) ? visibilities[0]! : null;
  const locked = lockTargets.length > 0 && lockTargets.every((item) => isElementLocked(item));
  const anyLockedForAll = lockTargets.some((item) => isElementLockedForAll(item));
  const allLockedForAll = lockTargets.length > 0 && lockTargets.every((item) => isElementLockedForAll(item));
  const pinned = lockTargets.length > 0 && lockTargets.every((item) => isElementPinned(item));
  const anyPinned = lockTargets.some((item) => isElementPinned(item));
  const blockedForMe = (locked && !canLock) || anyLockedForAll;
  const editable = can(role, "element:update") && online && !blockedForMe;
  const canDelete = can(role, "element:delete") && online && !blockedForMe && !anyPinned;
  const canCreate = can(role, "element:create") && online && !blockedForMe;
  const canControl = can(role, "widget:control");
  const controlDisabled = !(canControl && online) || blockedForMe;
  const setSelectionVisibility = (next: ElementVisibility) => {
    useBoardStore.getState().withHistoryBatch(() => {
      for (const item of lockTargets) patchElement(item.id, visibilityPatch(next));
    });
  };
  const pinSelection = (next: boolean) => {
    useBoardStore.getState().withHistoryBatch(() => {
      for (const item of lockTargets) patchElement(item.id, pinPatch(next));
    });
  };

  return (
    <aside
      aria-label="Inspector"
      className={clsx(
        "relative z-20 flex shrink-0 flex-col border-l border-line bg-surface",
        collapsed ? "w-9" : "w-[280px]",
      )}
    >
      <header className="flex h-9 items-center justify-between border-b border-line px-1.5">
        {collapsed ? null : (
          <h2 className="px-1 text-[11px] font-semibold uppercase tracking-wide text-ink-muted">Inspector</h2>
        )}
        <button
          type="button"
          aria-label={collapsed ? "Expand inspector" : "Collapse inspector"}
          aria-expanded={!collapsed}
          onClick={() => setCollapsed(!collapsed)}
          className="ml-auto cursor-pointer rounded-xs p-1 text-ink-muted hover:bg-surface-muted hover:text-ink"
        >
          {collapsed ? <ChevronLeft size={14} /> : <ChevronRight size={14} />}
        </button>
      </header>

      {collapsed ? null : (
        <div className="min-h-0 flex-1 overflow-y-auto px-3 py-3">
          {selected.length > 0 && locked && !canLock ? (
            <p className="mb-3 rounded-sm bg-warn-soft px-2 py-1.5 text-[12px] text-warn">
              {single ? "This fragment is locked by the teacher." : "This group is locked by the teacher."}
            </p>
          ) : null}
          {selected.length > 0 && anyPinned && !canLock ? (
            <p className="mb-3 rounded-sm bg-surface-sunken px-2 py-1.5 text-[12px] text-ink-muted">
              {groupId !== null ? "Group position is locked by the teacher." : "Position is locked by the teacher."}
            </p>
          ) : null}
          {focused ? (
            <div className="mb-3 rounded-sm bg-surface-sunken px-2 py-1.5 text-[12px] text-ink-muted">
              <p>Editing one element of the group.</p>
              <button
                type="button"
                onClick={exitFocus}
                className="mt-1 cursor-pointer font-medium text-accent hover:text-accent-hover"
              >
                Select whole group
              </button>
            </div>
          ) : null}
          {!single ? (
            <>
              <p className="text-[13px] font-medium text-ink">
                {groupId !== null ? `Group · ${selected.length} elements` : `${selected.length} elements`}
              </p>
              <p className="mt-1 text-[12px] text-ink-muted">
                {allLockedForAll
                  ? "Locked for everyone. Change visibility below to view or edit."
                  : groupId !== null
                    ? "Grouped elements select together."
                    : "Change one at a time to edit its properties."}
              </p>
            </>
          ) : element ? (
            <>
              <p className="text-[12px] font-medium capitalize text-ink-muted">{element.kind}</p>
              {allLockedForAll ? (
                <p className="mt-2 rounded-sm bg-surface-sunken px-2 py-1.5 text-[12px] text-ink-muted">
                  Locked for everyone. Change visibility below to view or edit.
                </p>
              ) : (
                <div className="mt-2">
                  <ElementEditor
                    element={element}
                    disabled={!editable}
                    controlDisabled={controlDisabled}
                    widgetsLocked={!canControl}
                    patch={(next, live) => patchElement(element.id, next, live ? { live: true } : undefined)}
                  />
                </div>
              )}
            </>
          ) : null}

          {canLock && element !== undefined ? (
            <>
              <div className="mt-4">
                <Segmented
                  label="Visibility"
                  value={sharedVisibility}
                  options={VISIBILITY_OPTIONS}
                  disabled={!online}
                  onChange={setSelectionVisibility}
                />
                <p className="mt-1 text-[11px] text-ink-faint">
                  {sharedVisibility === "everyone"
                    ? groupId !== null
                      ? "Every element in the group is visible to everyone."
                      : "Visible and interactive for everyone."
                    : sharedVisibility === "teacher"
                      ? groupId !== null
                        ? "Group is hidden from students. Teachers can view and edit."
                        : "Hidden from students. Teachers can view and edit."
                      : sharedVisibility === "locked"
                        ? groupId !== null
                          ? "Group is locked and hidden for everyone."
                          : "Locked and hidden for everyone. Teachers can select to unlock."
                        : "Mixed visibility across selected elements. Choose one to apply to all."}
                </p>
              </div>
              <Section>Position</Section>
              <Button
                size="sm"
                disabled={!online || blockedForMe}
                aria-pressed={pinned}
                icon={pinned ? <LockOpen size={13} /> : <Lock size={13} />}
                onClick={() => pinSelection(!pinned)}
              >
                {groupId !== null
                  ? pinned
                    ? "Unlock group position"
                    : "Lock group position"
                  : pinned
                    ? "Unlock position"
                    : "Lock position"}
              </Button>
              <p className="mt-1 text-[11px] text-ink-faint">
                {groupId !== null
                  ? "Prevents moving or resizing any element in the group."
                  : "Prevents accidental moving or resizing on the board."}
              </p>
            </>
          ) : null}

          {selected.length > 1 || groupId !== null ? (
            <>
              <Section>Group</Section>
              {groupId !== null ? (
                <Button
                  size="sm"
                  disabled={!editable}
                  icon={<Ungroup size={13} />}
                  onClick={ungroupSelected}
                >
                  Ungroup
                </Button>
              ) : (
                <Button
                  size="sm"
                  disabled={!editable}
                  icon={<Group size={13} />}
                  onClick={groupSelected}
                >
                  Group
                </Button>
              )}
            </>
          ) : null}

          <Section>Arrange</Section>
          <div className="flex flex-wrap gap-1">
            <Button
              size="sm"
              disabled={!editable}
              icon={<ArrowUpToLine size={13} />}
              onClick={() => bringToFront(selected.map((item) => item.id))}
            >
              Front
            </Button>
            <Button
              size="sm"
              disabled={!editable}
              icon={<ArrowDownToLine size={13} />}
              onClick={() => sendToBack(selected.map((item) => item.id))}
            >
              Back
            </Button>
            <Button
              size="sm"
              disabled={!canCreate}
              icon={<Copy size={13} />}
              onClick={duplicateSelected}
            >
              Duplicate
            </Button>
            <Button
              size="sm"
              variant="danger"
              disabled={!canDelete}
              icon={<Trash2 size={13} />}
              onClick={deleteSelected}
            >
              Delete
            </Button>
          </div>
          {online ? null : (
            <p className="mt-3 rounded-sm bg-warn-soft px-2 py-1.5 text-[12px] text-warn">
              Reconnecting — editing is disabled.
            </p>
          )}
        </div>
      )}
    </aside>
  );
}
