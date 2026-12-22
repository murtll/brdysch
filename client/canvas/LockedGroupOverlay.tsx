import { Lock } from "lucide-react";
import { useMemo } from "react";
import { isElementLocked } from "@shared/elements";
import { collectGroups, elementsBounds } from "@shared/groups";
import { can } from "@shared/permissions";
import type { Element, Id, Role } from "@shared/types";
import { useGestureStore } from "@/store/gestureStore";
import { LockedCover } from "@/elements/LockedCover";

/** Padding around a teacher's behind-content cover so the frame shows around the object. */
const TEACHER_COVER_PAD = 4;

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

function useGroupBounds(elements: readonly Element[], role: Role | null) {
  const groups = useMemo(() => lockedGroupsOf(elements), [elements]);
  // Subscribed only while a locked group exists: no per-frame work on boards without one.
  const rects = useGestureStore((s) => (role !== null && groups.length > 0 ? s.rects : null));
  return useMemo(
    () =>
      groups.flatMap(({ groupId, members }) => {
        const live = rects
          ? members.map((element) => {
              const rect = rects[element.id];
              return rect ? { ...element, x: rect.x, y: rect.y, w: rect.w, h: rect.h } : element;
            })
          : members;
        const bounds = elementsBounds(live);
        return bounds ? [{ groupId, bounds }] : [];
      }),
    [groups, rects],
  );
}

interface GroupCoverProps {
  elements: readonly Element[];
  role: Role | null;
  /** True for the layer painted behind elements (the teacher's non-blocking cover). */
  behind?: boolean;
}

/** One grey rectangle over each locked group: on top for students, behind content for teachers. */
export function LockedGroupCovers({ elements, role, behind = false }: GroupCoverProps) {
  const boxes = useGroupBounds(elements, role);
  if (role === null || boxes.length === 0) return null;
  const teacher = can(role, "element:lock");
  if (teacher !== behind) return null;
  const pad = behind ? TEACHER_COVER_PAD : 0;
  return (
    <>
      {boxes.map(({ groupId, bounds }) => (
        <LockedCover
          key={groupId}
          data-locked-group-cover={groupId}
          style={{
            left: bounds.x - pad,
            top: bounds.y - pad,
            width: bounds.w + pad * 2,
            height: bounds.h + pad * 2,
          }}
        />
      ))}
    </>
  );
}

/** Teacher-only lock badge above the group's top edge. */
export function LockedGroupBadges({ elements, role }: { elements: readonly Element[]; role: Role | null }) {
  const boxes = useGroupBounds(elements, role);
  if (role === null || !can(role, "element:lock") || boxes.length === 0) return null;
  return (
    <>
      {boxes.map(({ groupId, bounds }) => (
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
      ))}
    </>
  );
}
