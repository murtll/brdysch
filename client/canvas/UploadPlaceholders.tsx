import { useUploadPlaceholderStore } from "@/store/uploadPlaceholderStore";

export function UploadPlaceholders() {
  const items = useUploadPlaceholderStore((s) => s.items);
  const list = Object.values(items);
  if (list.length === 0) return null;

  return (
    <>
      {list.map((item) => {
        const pct = Math.round(item.progress * 100);
        return (
          <div
            key={item.id}
            role="status"
            aria-label={`Uploading ${item.label} ${pct}%`}
            className="pointer-events-none absolute overflow-hidden rounded-sm border border-dashed border-line-strong bg-surface/90 shadow-sm"
            style={{ left: item.x, top: item.y, width: item.w, height: item.h }}
          >
            {item.previewUrl ? (
              <img
                src={item.previewUrl}
                alt=""
                draggable={false}
                className="h-full w-full select-none object-contain opacity-30"
              />
            ) : null}
            <div className="absolute inset-0 flex flex-col items-center justify-center gap-1.5 px-3 text-center">
              <span className="text-[11px] font-medium text-ink-soft">
                {pct > 0 ? `Uploading ${pct}%` : "Uploading…"}
              </span>
              <div className="h-1.5 w-32 max-w-[80%] overflow-hidden rounded-xs bg-surface-muted">
                <div
                  className="h-full bg-accent transition-[width] duration-75"
                  style={{ width: `${Math.max(4, pct)}%` }}
                />
              </div>
            </div>
          </div>
        );
      })}
    </>
  );
}
