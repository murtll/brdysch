import { clsx } from "clsx";
import { Loader2 } from "lucide-react";

export interface SpinnerProps {
  size?: number;
  className?: string;
  label?: string;
}

export function Spinner({ size = 16, className, label }: SpinnerProps) {
  return (
    <span role="status" aria-label={label ?? "Loading"} className={clsx("inline-flex text-ink-muted", className)}>
      <Loader2 size={size} className="animate-spin" aria-hidden="true" />
    </span>
  );
}

export function FullPageSpinner({ label = "Loading" }: { label?: string }) {
  return (
    <div className="flex h-full w-full flex-col items-center justify-center gap-3 bg-surface-sunken">
      <Spinner size={28} label={label} />
      <p className="text-[13px] text-ink-muted">{label}</p>
    </div>
  );
}
