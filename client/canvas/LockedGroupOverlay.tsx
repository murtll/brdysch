import { Lock } from "lucide-react";
import { useMemo } from "react";
import { isElementLocked } from "@shared/elements";
import { collectGroups, elementsBounds, silhouetteBounds } from "@shared/groups";
import { can } from "@shared/permissions";
import type { Element, Id, Role } from "@shared/types";
import { useGestureStore } from "@/store/gestureStore";

interface LockedGroup {
  groupId: Id;
  members: Element[];
}

/** Locked groups on the board, recomputed only when the element map changes. */
function lockedGroupsOf(elements: readonly Element[]): LockedGroup[] {
  const out: LockedGroup[] = [];
  for (const group of collectGroups(elements)) {
    if (group.members.some((element) => isElementLocked(element))) {
      out.push({ groupId: group.groupId, members: group.members });
    }
  }
  return out;
}

/**
 * One marker per locked group: teachers see a lock badge above the group's top edge, students see
 * the dashed cover and centred lock label over the silhouette members.
 */
export function LockedGroupOverlay({ elements, role }: { elements: readonly Element[]; role: Role | null }) {
  const groups = useMemo(() => lockedGroupsOf(elements), [elements]);
  if (role === null || groups.length === 0) return null;
  return <LockedGroupMarkers groups={groups} teacher={can(role, "element:lock")} />;
}

function LockedGroupMarkers({ groups, teacher }: { groups: LockedGroup[]; teacher: boolean }) {
  // Subscribed only while a locked group exists: no per-frame work on boards without one.
  const rects = useGestureStore((s) => s.rects);

  return (
    <>
      {groups.map(({ groupId, members }) => {
        const live = rects
          ? members.map((element) => {
              const rect = rects[element.id];
              return rect ? { ...element, x: rect.x, y: rect.y, w: rect.w, h: rect.h } : element;
            })
          : members;
        const locked = live.filter((element) => isElementLocked(element));
        const bounds = elementsBounds(locked.map(silhouetteBounds));
        if (!bounds) return null;
        if (teacher) {
          return (
            <div
              key={groupId}
              data-locked-group-marker={groupId}
              className="pointer-events-none absolute z-10 flex -translate-x-1/2 -translate-y-full items-center gap-1 whitespace-nowrap rounded-pill border border-line bg-surface/90 px-2 py-0.5 text-[11px] font-medium text-ink-soft shadow-sm backdrop-blur-sm"
              style={{ left: bounds.x + bounds.w / 2, top: bounds.y - 4 }}
              title="Locked for students — unlock in the inspector"
            >
              <Lock size={11} className="text-ink-muted" aria-hidden />
              <span>Locked for students</span>
            </div>
          );
        }
        return (
          <div
            key={groupId}
            data-locked-group-cover={groupId}
            className="pointer-events-none absolute flex flex-col items-center justify-center gap-1 border border-dashed border-line-strong bg-surface/40 text-ink-muted"
            style={{ left: bounds.x, top: bounds.y, width: bounds.w, height: bounds.h }}
          >
            <Lock size={18} aria-hidden />
            <span className="text-[11px] font-medium uppercase tracking-wide">Locked</span>
          </div>
        );
      })}
    </>
  );
}
