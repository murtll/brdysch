import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
  type RefObject,
} from "react";
import { createPortal } from "react-dom";
import { clsx } from "clsx";
import { ChevronDown, ChevronUp, Trash2 } from "lucide-react";
import { normalizeColor } from "@shared/color";
import { AlphaSlider } from "@/components/AlphaSlider";
export { RangeSlider } from "@/components/RangeSlider";
export { StrokeDashButtons } from "@/components/StrokeDashButtons";
import { ColorSwatch } from "@/components/ColorSwatch";
import { Field, Input, TextArea } from "@/components/Field";
import { useColorHistory } from "@/store/colorHistory";
import { placePopover } from "./toolbarPosition";

// ---------- Floating Bar Primitives ----------

export function ToolbarDivider() {
  return <span className="mx-1 h-5 w-px shrink-0 bg-line" aria-hidden />;
}

export interface ToolbarIconButtonProps {
  label: string;
  active?: boolean;
  disabled?: boolean;
  danger?: boolean;
  preserveFocus?: boolean;
  buttonRef?: RefObject<HTMLButtonElement | null>;
  onClick: () => void;
  children: ReactNode;
}

export function ToolbarIconButton({
  label,
  active = false,
  disabled = false,
  danger = false,
  preserveFocus = false,
  buttonRef,
  onClick,
  children,
}: ToolbarIconButtonProps) {
  return (
    <button
      ref={buttonRef}
      type="button"
      title={label}
      aria-label={label}
      aria-pressed={active}
      disabled={disabled}
      onMouseDown={(event) => {
        if (preserveFocus) event.preventDefault();
      }}
      onClick={onClick}
      className={clsx(
        "inline-flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-sm transition-colors",
        active
          ? "bg-accent-soft text-accent-ink"
          : danger
            ? "text-danger hover:bg-danger-soft"
            : "text-ink-soft hover:bg-surface-muted hover:text-ink",
        "disabled:cursor-not-allowed disabled:opacity-40",
      )}
    >
      {children}
    </button>
  );
}

export interface ToolbarDropdownButtonProps {
  label: string;
  title?: string;
  open?: boolean;
  active?: boolean;
  disabled?: boolean;
  preserveFocus?: boolean;
  buttonRef: RefObject<HTMLButtonElement | null>;
  onClick: () => void;
  leading?: ReactNode;
  children?: ReactNode;
  style?: CSSProperties;
  className?: string;
}

export function ToolbarDropdownButton({
  label,
  title,
  open = false,
  active = false,
  disabled = false,
  preserveFocus = false,
  buttonRef,
  onClick,
  leading,
  children,
  style,
  className,
}: ToolbarDropdownButtonProps) {
  return (
    <button
      ref={buttonRef}
      type="button"
      title={title ?? label}
      aria-label={label}
      aria-expanded={open}
      disabled={disabled}
      onMouseDown={(event) => {
        if (preserveFocus) event.preventDefault();
      }}
      onClick={onClick}
      style={style}
      className={clsx(
        "inline-flex h-8 shrink-0 cursor-pointer items-center gap-1.5 rounded-sm px-2 text-[13px] font-medium transition-colors",
        open || active
          ? "bg-accent-soft text-accent-ink"
          : "text-ink-soft hover:bg-surface-muted hover:text-ink",
        "disabled:cursor-not-allowed disabled:opacity-40",
        className,
      )}
    >
      {leading}
      {children}
      <ChevronDown size={13} className="shrink-0 opacity-70" aria-hidden />
    </button>
  );
}

export function ToolbarSwatchButton({
  label,
  color,
  noneSelected = false,
  ringOnly = false,
  open = false,
  disabled = false,
  preserveFocus = false,
  buttonRef,
  onClick,
}: {
  label: string;
  color: string;
  noneSelected?: boolean;
  /** Draws a hollow ring swatch (ideal for stroke colour). */
  ringOnly?: boolean;
  open?: boolean;
  disabled?: boolean;
  preserveFocus?: boolean;
  buttonRef: RefObject<HTMLButtonElement | null>;
  onClick: () => void;
}) {
  return (
    <button
      ref={buttonRef}
      type="button"
      title={label}
      aria-label={label}
      aria-expanded={open}
      disabled={disabled}
      onMouseDown={(event) => {
        if (preserveFocus) event.preventDefault();
      }}
      onClick={onClick}
      className={clsx(
        "inline-flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-sm transition-colors",
        open ? "bg-accent-soft" : "hover:bg-surface-muted",
        "disabled:cursor-not-allowed disabled:opacity-40",
      )}
    >
      {noneSelected ? (
        <span className="relative h-5 w-5 overflow-hidden rounded-xs border border-line-strong bg-surface">
          <span className="pointer-events-none absolute left-1/2 top-1/2 h-[1.5px] w-7 -translate-x-1/2 -translate-y-1/2 rotate-45 bg-danger" />
        </span>
      ) : ringOnly ? (
        <span
          className="h-5 w-5 rounded-xs border-[3px] bg-surface shadow-2xs"
          style={{ borderColor: normalizeColor(color) || color }}
        />
      ) : (
        <span className="h-5 w-5 overflow-hidden rounded-xs border border-line-strong shadow-2xs">
          <ColorSwatch color={color} className="h-full w-full" />
        </span>
      )}
    </button>
  );
}

// ---------- Portal Submenu Popover ----------

export function ToolbarPopover({
  anchorRef,
  open,
  onClose,
  label,
  preserveFocus = false,
  className,
  children,
}: {
  anchorRef: RefObject<HTMLElement | null>;
  open: boolean;
  onClose: () => void;
  label: string;
  /** Keeps contentEditable focus when clicking non-input elements inside the popover. */
  preserveFocus?: boolean;
  className?: string;
  children: ReactNode;
}) {
  const menuRef = useRef<HTMLDivElement | null>(null);
  const [pos, setPos] = useState<{ left: number; top: number; maxHeight: number } | null>(null);

  useLayoutEffect(() => {
    if (!open) {
      setPos(null);
      return;
    }
    const update = () => {
      const anchorEl = anchorRef.current;
      const menuEl = menuRef.current;
      if (!anchorEl || !menuEl) return;
      const anchorRect = anchorEl.getBoundingClientRect();
      const next = placePopover(
        anchorRect,
        { w: menuEl.offsetWidth || 220, h: menuEl.offsetHeight || 200 },
        { w: window.innerWidth, h: window.innerHeight },
      );
      setPos(next);
    };
    update();
    const ro = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(update);
    if (menuRef.current) ro?.observe(menuRef.current);
    window.addEventListener("resize", update);
    return () => {
      ro?.disconnect();
      window.removeEventListener("resize", update);
    };
  }, [open, anchorRef, children]);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node | null;
      if (!target) return;
      if (menuRef.current?.contains(target)) return;
      if (anchorRef.current?.contains(target)) return;
      onClose();
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.stopPropagation();
        onClose();
      }
    };
    window.addEventListener("pointerdown", onPointerDown, true);
    window.addEventListener("keydown", onKeyDown, true);
    return () => {
      window.removeEventListener("pointerdown", onPointerDown, true);
      window.removeEventListener("keydown", onKeyDown, true);
    };
  }, [open, anchorRef, onClose]);

  if (!open) return null;

  return createPortal(
    <div
      ref={menuRef}
      role="dialog"
      aria-label={label}
      data-toolbar-submenu="true"
      onPointerDown={(event) => event.stopPropagation()}
      onMouseDown={(event) => {
        if (!preserveFocus) return;
        const target = event.target as HTMLElement | null;
        if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.tagName === "SELECT")) {
          return;
        }
        event.preventDefault();
      }}
      onDoubleClick={(event) => event.stopPropagation()}
      className={clsx(
        "fixed z-[60] overflow-y-auto rounded-md border border-line bg-surface p-2.5 shadow-lg",
        className,
      )}
      style={{
        left: pos?.left ?? -9999,
        top: pos?.top ?? -9999,
        maxHeight: pos?.maxHeight ?? "70vh",
        visibility: pos ? "visible" : "hidden",
      }}
    >
      {children}
    </div>,
    document.body,
  );
}

// ---------- Colour Palette Panel ----------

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

export function ColorPalettePanel({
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
  onChange: (color: string, commit: boolean) => void;
  allowNone?: boolean;
  noneSelected?: boolean;
  onSelectNone?: () => void;
}) {
  const recent = useColorHistory((s) => s.recent);
  const remember = useColorHistory((s) => s.remember);
  const pendingColor = useRef<string | null>(null);
  const pick = (color: string) => {
    onChange(color, true);
    remember(color);
  };
  const normalizedValue = normalizeColor(value);
  const opaque = (normalizedValue.length >= 7 ? normalizedValue.slice(0, 7) : "") || "#000000";

  return (
    <div className="flex flex-col gap-2">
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
          <span className="pointer-events-none absolute inset-0 flex items-center justify-center text-[11px] text-ink-muted">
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
              onChange(next, false);
            }}
            onBlur={() => {
              if (pendingColor.current !== null) {
                remember(pendingColor.current);
                onChange(pendingColor.current, true);
                pendingColor.current = null;
              }
            }}
            className="h-full w-full cursor-pointer opacity-0"
          />
        </label>
      </div>
      {normalizeColor(value) !== "" && !noneSelected ? (
        <AlphaSlider
          color={value}
          disabled={disabled}
          onChange={(next) => onChange(next, false)}
          onCommit={(next) => {
            remember(next);
            onChange(next, true);
          }}
        />
      ) : null}
      {recent.length > 0 ? (
        <div role="group" aria-label={`Recent ${label} colours`} className="flex flex-wrap items-center gap-1.5">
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
                onChange(color, true);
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

// ---------- Form Primitives (reused in popovers) ----------

export function PopoverSection({ children }: { children: ReactNode }) {
  return (
    <h3 className="mb-1.5 mt-3 text-[11px] font-semibold uppercase tracking-wide text-ink-muted first:mt-0">
      {children}
    </h3>
  );
}

export function PopoverMenuItem({
  icon,
  label,
  shortcut,
  active = false,
  disabled = false,
  danger = false,
  trailing,
  onClick,
}: {
  icon?: ReactNode;
  label: string;
  shortcut?: string;
  active?: boolean;
  disabled?: boolean;
  danger?: boolean;
  trailing?: ReactNode;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      aria-pressed={active || undefined}
      disabled={disabled}
      onClick={onClick}
      className={clsx(
        "flex w-full cursor-pointer items-center gap-2 rounded-xs px-2 py-1.5 text-left text-[13px]",
        active
          ? "bg-accent-soft text-accent-ink"
          : danger
            ? "text-danger hover:bg-danger-soft"
            : "text-ink-soft hover:bg-surface-muted hover:text-ink",
        "disabled:cursor-not-allowed disabled:opacity-40",
      )}
    >
      {icon ? <span className="shrink-0">{icon}</span> : null}
      <span className="flex-1">{label}</span>
      {shortcut ? <span className="text-[11px] text-ink-faint">{shortcut}</span> : null}
      {trailing}
    </button>
  );
}

export interface DraftInputProps {
  value: string;
  disabled: boolean;
  placeholder?: string;
  live?: boolean;
  onCommit: (value: string, live?: boolean) => void;
}

export function DraftInput({ value, disabled, placeholder, live = false, onCommit }: DraftInputProps) {
  const [draft, setDraft] = useState(value);
  const draftRef = useRef(value);
  const valueRef = useRef(value);
  const focusedRef = useRef(false);
  const commitRef = useRef(onCommit);
  commitRef.current = onCommit;
  valueRef.current = value;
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

export interface DraftTextAreaProps {
  value: string;
  disabled: boolean;
  rows?: number;
  placeholder?: string;
  live?: boolean;
  onCommit: (value: string, live?: boolean) => void;
}

export function DraftTextArea({ value, disabled, rows = 4, placeholder, live = false, onCommit }: DraftTextAreaProps) {
  const [draft, setDraft] = useState(value);
  const draftRef = useRef(value);
  const valueRef = useRef(value);
  const focusedRef = useRef(false);
  const commitRef = useRef(onCommit);
  commitRef.current = onCommit;
  valueRef.current = value;
  useEffect(() => {
    if (focusedRef.current) return;
    draftRef.current = value;
    setDraft(value);
  }, [value]);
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
        if (live) onCommit(next, true);
      }}
      onBlur={() => {
        focusedRef.current = false;
        if (draftRef.current !== valueRef.current) onCommit(draftRef.current);
      }}
    />
  );
}

function roundDecimals(value: number, decimals: number): number {
  const factor = 10 ** decimals;
  return Math.round(value * factor) / factor;
}

export interface NumberFieldProps {
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  decimals?: number;
  disabled: boolean;
  onCommit: (value: number, live?: boolean) => void;
}

export function NumberField({ label, value, min, max, step = 1, decimals = 0, disabled, onCommit }: NumberFieldProps) {
  const [draft, setDraft] = useState(String(roundDecimals(value, decimals)));
  const focused = useRef(false);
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

export function Segmented<T extends string>({
  label,
  value,
  options,
  disabled,
  onChange,
}: {
  label: string;
  value: T | null;
  options: readonly { value: T; label: string }[];
  disabled: boolean;
  onChange: (value: T) => void;
}) {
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

export function SmallIconButton({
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

export function ReorderButtons({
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
      <SmallIconButton label="Move up" disabled={disabled || index === 0} onClick={() => onMove(index, index - 1)}>
        <ChevronUp size={13} />
      </SmallIconButton>
      <SmallIconButton
        label="Move down"
        disabled={disabled || index === count - 1}
        onClick={() => onMove(index, index + 1)}
      >
        <ChevronDown size={13} />
      </SmallIconButton>
      <SmallIconButton label="Remove" disabled={disabled || removeDisabled} onClick={onRemove}>
        <Trash2 size={13} />
      </SmallIconButton>
    </div>
  );
}

