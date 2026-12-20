import { Component, type ErrorInfo, type ReactNode } from "react";

export interface ErrorBoundaryProps {
  /** Name shown in the fallback so a broken subtree is identifiable. */
  label: string;
  /** Changing this retries rendering, e.g. after the element data is patched. */
  resetKey?: string | number;
  children: ReactNode;
}

interface ErrorBoundaryState {
  failed: boolean;
  resetKey?: string | number;
}

/** Contains a render crash to one subtree instead of blanking the whole board. */
export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = { failed: false };

  static getDerivedStateFromError(): Partial<ErrorBoundaryState> {
    return { failed: true };
  }

  static getDerivedStateFromProps(
    props: ErrorBoundaryProps,
    state: ErrorBoundaryState,
  ): Partial<ErrorBoundaryState> | null {
    return props.resetKey === state.resetKey ? null : { failed: false, resetKey: props.resetKey };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error(`Render failed for ${this.props.label}`, error, info.componentStack);
  }

  render(): ReactNode {
    if (this.state.failed) {
      return (
        <div
          role="alert"
          className="flex h-full w-full items-center justify-center rounded-sm border border-dashed border-danger bg-danger-soft px-2 text-center text-[11px] text-danger"
        >
          This element failed to render ({this.props.label}).
        </div>
      );
    }
    return this.props.children;
  }
}
