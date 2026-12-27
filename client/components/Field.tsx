import { clsx } from "clsx";
import { Check, ChevronDown } from "lucide-react";
import {
  Children,
  isValidElement,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type InputHTMLAttributes,
  type ReactElement,
  type ReactNode,
  type TextareaHTMLAttributes,
} from "react";
import { createPortal } from "react-dom";

export interface FieldProps {
  label: string;
  htmlFor?: string;
  hint?: string;
  error?: string | null;
  className?: string;
  children: ReactNode;
}

export function Field({ label, htmlFor, hint, error, className, children }: FieldProps) {
  return (
    <div className={clsx("flex flex-col gap-1.5", className)}>
      <label htmlFor={htmlFor} className="text-[12px] font-medium text-ink-soft">
        {label}
      </label>
      {children}
      {error ? (
        <p className="text-[12px] text-danger" role="alert">
          {error}
        </p>
      ) : hint ? (
        <p className="text-[12px] text-ink-muted">{hint}</p>
      ) : null}
    </div>
  );
}

export const controlClass =
  "w-full rounded-sm border border-line bg-surface px-2.5 py-1.5 text-sm text-ink placeholder:text-ink-faint disabled:cursor-not-allowed disabled:bg-surface-sunken disabled:text-ink-muted";

export function Input({ className, ...rest }: InputHTMLAttributes<HTMLInputElement>) {
  return <input className={clsx(controlClass, className)} {...rest} />;
}

export function TextArea({ className, ...rest }: TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return <textarea className={clsx(controlClass, "resize-none leading-snug", className)} {...rest} />;
}

export interface SelectOption<T extends string = string> {
  value: T;
  label: string;
  style?: CSSProperties;
  disabled?: boolean;
}

export interface SelectProps<T extends string = string> {
  id?: string;
  value?: T;
  options?: readonly SelectOption<T>[];
  children?: ReactNode;
  disabled?: boolean;
  size?: "sm" | "md";
  placeholder?: string;
  className?: string;
  style?: CSSProperties;
  "aria-label"?: string;
  onChange?: (event: { target: { value: T } }) => void;
  onValueChange?: (value: T) => void;
}

function optionText(node: ReactNode): string {
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(optionText).join("");
  if (isValidElement<{ children?: ReactNode }>(node)) return optionText(node.props.children);
  return "";
}

function optionsFromChildren<T extends string>(children: ReactNode): SelectOption<T>[] {
  const result: SelectOption<T>[] = [];
  for (const child of Children.toArray(children)) {
    if (!isValidElement<{ value?: unknown; disabled?: boolean; style?: CSSProperties; children?: ReactNode }>(child)) {
      continue;
    }
    const el = child as ReactElement<{
      value?: unknown;
      disabled?: boolean;
      style?: CSSProperties;
      children?: ReactNode;
    }>;
    if (el.type !== "option") continue;
    const label = optionText(el.props.children);
    const rawValue = el.props.value ?? label;
    result.push({
      value: String(rawValue) as T,
      label,
      style: el.props.style,
      disabled: el.props.disabled,
    });
  }
  return result;
}

export function Select<T extends string = string>({
  id,
  value,
  options,
  children,
  disabled = false,
  size = "md",
  placeholder = "Select…",
  className,
  style,
  "aria-label": ariaLabel,
  onChange,
  onValueChange,
}: SelectProps<T>) {
  const resolvedOptions = useMemo(
    () => (options !== undefined ? options : optionsFromChildren<T>(children)),
    [options, children],
  );
  const selectedIndex = resolvedOptions.findIndex((opt) => opt.value === value);
  const selected = selectedIndex >= 0 ? resolvedOptions[selectedIndex] : undefined;

  const [open, setOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState<number>(Math.max(0, selectedIndex));
  const [menuPos, setMenuPos] = useState<{
    left: number;
    top?: number;
    bottom?: number;
    minWidth: number;
    maxWidth: number;
  } | null>(null);

  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);

  const computePos = useCallback(() => {
    const rect = triggerRef.current?.getBoundingClientRect();
    if (!rect) return null;
    const pad = 8;
    const maxMenuH = 240;
    const spaceBelow = window.innerHeight - rect.bottom - pad;
    const spaceAbove = rect.top - pad;
    const openAbove = spaceBelow < Math.min(maxMenuH, 160) && spaceAbove > spaceBelow;
    const maxWidth = Math.max(120, window.innerWidth - pad * 2);
    const minWidth = Math.min(rect.width, maxWidth);
    const left = Math.max(pad, Math.min(rect.left, window.innerWidth - minWidth - pad));
    if (openAbove) {
      return { left, bottom: window.innerHeight - rect.top + 4, minWidth, maxWidth };
    }
    return { left, top: rect.bottom + 4, minWidth, maxWidth };
  }, []);

  const openMenu = useCallback(() => {
    if (disabled || resolvedOptions.length === 0) return;
    const pos = computePos();
    if (!pos) return;
    setMenuPos(pos);
    const firstEnabled =
      selectedIndex >= 0 && !resolvedOptions[selectedIndex]?.disabled
        ? selectedIndex
        : Math.max(0, resolvedOptions.findIndex((o) => !o.disabled));
    setActiveIndex(firstEnabled);
    setOpen(true);
  }, [computePos, disabled, resolvedOptions, selectedIndex]);

  const commitOption = useCallback(
    (opt: SelectOption<T>) => {
      if (opt.disabled) return;
      setOpen(false);
      if (opt.value !== value) {
        onValueChange?.(opt.value);
        onChange?.({ target: { value: opt.value } });
      }
      triggerRef.current?.focus();
    },
    [onChange, onValueChange, value],
  );

  useEffect(() => {
    if (!open) return;

    const findNextEnabled = (from: number, dir: 1 | -1): number => {
      if (resolvedOptions.length === 0) return -1;
      for (let step = 1; step <= resolvedOptions.length; step++) {
        const idx = (from + dir * step + resolvedOptions.length) % resolvedOptions.length;
        if (!resolvedOptions[idx]?.disabled) return idx;
      }
      return from;
    };

    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node | null;
      if (menuRef.current && target && menuRef.current.contains(target)) return;
      if (triggerRef.current && target && triggerRef.current.contains(target)) return;
      setOpen(false);
    };

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        setOpen(false);
        triggerRef.current?.focus();
        return;
      }
      if (event.key === "Tab") {
        setOpen(false);
        return;
      }
      if (event.key === "ArrowDown") {
        event.preventDefault();
        setActiveIndex((cur) => findNextEnabled(cur, 1));
        return;
      }
      if (event.key === "ArrowUp") {
        event.preventDefault();
        setActiveIndex((cur) => findNextEnabled(cur, -1));
        return;
      }
      if (event.key === "Home") {
        event.preventDefault();
        const idx = resolvedOptions.findIndex((o) => !o.disabled);
        if (idx >= 0) setActiveIndex(idx);
        return;
      }
      if (event.key === "End") {
        event.preventDefault();
        for (let i = resolvedOptions.length - 1; i >= 0; i--) {
          if (!resolvedOptions[i]?.disabled) {
            setActiveIndex(i);
            break;
          }
        }
        return;
      }
      if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        const opt = resolvedOptions[activeIndex];
        if (opt && !opt.disabled) commitOption(opt);
      }
    };

    const onResize = () => setOpen(false);
    const onScroll = (event: Event) => {
      const target = event.target as Node | null;
      if (menuRef.current && target && menuRef.current.contains(target)) return;
      setOpen(false);
    };

    window.addEventListener("pointerdown", onPointerDown, true);
    window.addEventListener("keydown", onKeyDown, true);
    window.addEventListener("resize", onResize);
    window.addEventListener("scroll", onScroll, true);
    return () => {
      window.removeEventListener("pointerdown", onPointerDown, true);
      window.removeEventListener("keydown", onKeyDown, true);
      window.removeEventListener("resize", onResize);
      window.removeEventListener("scroll", onScroll, true);
    };
  }, [activeIndex, commitOption, open, resolvedOptions]);

  useEffect(() => {
    if (!open || !menuRef.current) return;
    const item = menuRef.current.querySelector<HTMLElement>(`[data-option-index="${activeIndex}"]`);
    item?.scrollIntoView({ block: "nearest" });
  }, [activeIndex, open]);

  return (
    <>
      <button
        ref={triggerRef}
        id={id}
        type="button"
        role="combobox"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={ariaLabel}
        disabled={disabled}
        onClick={() => (open ? setOpen(false) : openMenu())}
        onKeyDown={(event) => {
          if (open) return;
          if (event.key === "ArrowDown" || event.key === "ArrowUp" || event.key === "Enter" || event.key === " ") {
            event.preventDefault();
            openMenu();
          }
        }}
        className={clsx(
          "flex w-full cursor-pointer items-center justify-between gap-2 rounded-sm border border-line bg-surface text-left text-ink transition-colors hover:border-line-strong disabled:cursor-not-allowed disabled:bg-surface-sunken disabled:text-ink-muted disabled:hover:border-line",
          size === "sm" ? "h-7 px-2 text-xs" : "px-2.5 py-1.5 text-sm",
          open && "border-accent",
          className,
        )}
        style={style}
      >
        <span className={clsx("min-w-0 flex-1 truncate", !selected && "text-ink-faint")} style={selected?.style}>
          {selected?.label ?? placeholder}
        </span>
        <ChevronDown
          size={size === "sm" ? 13 : 15}
          className={clsx("shrink-0 text-ink-muted transition-transform", open && "rotate-180")}
          aria-hidden
        />
      </button>

      {open && menuPos
        ? createPortal(
            <div
              ref={menuRef}
              role="listbox"
              aria-label={ariaLabel}
              className="fixed z-[70] max-h-60 overflow-y-auto rounded-sm border border-line bg-surface p-1 shadow-md"
              style={{
                left: menuPos.left,
                ...(menuPos.top !== undefined ? { top: menuPos.top } : {}),
                ...(menuPos.bottom !== undefined ? { bottom: menuPos.bottom } : {}),
                minWidth: menuPos.minWidth,
                maxWidth: menuPos.maxWidth,
              }}
              onPointerDown={(event) => event.stopPropagation()}
            >
              {resolvedOptions.map((opt, index) => {
                const isSelected = opt.value === value;
                const isActive = index === activeIndex;
                return (
                  <button
                    key={opt.value}
                    type="button"
                    role="option"
                    aria-selected={isSelected}
                    data-option-index={index}
                    disabled={opt.disabled}
                    onMouseEnter={() => {
                      if (!opt.disabled) setActiveIndex(index);
                    }}
                    onClick={() => commitOption(opt)}
                    className={clsx(
                      "flex w-full cursor-pointer items-center justify-between gap-2 rounded-xs px-2 py-1 text-left transition-colors",
                      size === "sm" ? "text-xs" : "text-[13px]",
                      isSelected
                        ? "bg-accent-soft font-medium text-accent-ink"
                        : isActive
                          ? "bg-surface-muted text-ink"
                          : "text-ink-soft hover:bg-surface-muted hover:text-ink",
                      opt.disabled && "cursor-not-allowed opacity-50",
                    )}
                    style={opt.style}
                  >
                    <span className="min-w-0 flex-1 truncate">{opt.label}</span>
                    {isSelected ? <Check size={13} className="shrink-0" aria-hidden /> : null}
                  </button>
                );
              })}
            </div>,
            document.body,
          )
        : null}
    </>
  );
}

export interface CheckboxProps extends Omit<InputHTMLAttributes<HTMLInputElement>, "type"> {}

export function Checkbox({ className, checked, disabled, ...rest }: CheckboxProps) {
  return (
    <span className={clsx("relative inline-flex h-4 w-4 shrink-0 items-center justify-center", className)}>
      <input type="checkbox" checked={checked} disabled={disabled} className="peer sr-only" {...rest} />
      <span
        aria-hidden="true"
        className={clsx(
          "flex h-4 w-4 items-center justify-center rounded-xs border transition-colors",
          "peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-accent",
          checked
            ? "border-accent bg-accent text-white"
            : "border-line-strong bg-surface hover:border-ink-muted",
          disabled && "cursor-not-allowed opacity-50",
        )}
      >
        {checked ? <Check size={11} strokeWidth={2.75} /> : null}
      </span>
    </span>
  );
}

export interface RadioProps extends Omit<InputHTMLAttributes<HTMLInputElement>, "type"> {}

export function Radio({ className, checked, disabled, ...rest }: RadioProps) {
  return (
    <span className={clsx("relative inline-flex h-4 w-4 shrink-0 items-center justify-center", className)}>
      <input type="radio" checked={checked} disabled={disabled} className="peer sr-only" {...rest} />
      <span
        aria-hidden="true"
        className={clsx(
          "flex h-4 w-4 items-center justify-center rounded-full border transition-colors",
          "peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-accent",
          checked
            ? "border-accent bg-accent"
            : "border-line-strong bg-surface hover:border-ink-muted",
          disabled && "cursor-not-allowed opacity-50",
        )}
      >
        {checked ? <span className="h-1.5 w-1.5 rounded-full bg-white" /> : null}
      </span>
    </span>
  );
}
