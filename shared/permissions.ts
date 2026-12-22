// Role → action matrix (§19). Single source of truth for REST gates, socket gates and UI affordances.

import type { InviteRole, Role } from "./types";

export type { Role } from "./types";

export type BoardAction =
  | "board:read"
  | "board:rename"
  | "board:delete"
  | "board:duplicate"
  | "board:share"
  | "board:style"
  | "member:manage"
  | "invite:manage"
  | "element:create"
  | "element:update"
  | "element:delete"
  | "element:lock"
  | "upload:create"
  | "widget:control"
  | "widget:respond";

export const ROLE_RANK: Record<Role, number> = { student: 0, teacher: 1 };

interface Grants {
  teacher: boolean;
  student: boolean;
}

const GRANTS: Record<BoardAction, Grants> = {
  "board:read": { teacher: true, student: true },
  "board:rename": { teacher: true, student: false },
  "board:delete": { teacher: true, student: false },
  "board:duplicate": { teacher: true, student: false },
  "board:share": { teacher: true, student: false },
  "board:style": { teacher: true, student: false },
  "member:manage": { teacher: true, student: false },
  "invite:manage": { teacher: true, student: false },
  "element:create": { teacher: true, student: true },
  "element:update": { teacher: true, student: true },
  "element:delete": { teacher: true, student: true },
  // Locking hides a fragment from students until the teacher unlocks it.
  "element:lock": { teacher: true, student: false },
  "upload:create": { teacher: true, student: true },
  "widget:control": { teacher: true, student: false },
  // Everyone on the board, teachers included, uses the widget itself.
  "widget:respond": { teacher: true, student: true },
};

const ASSIGNABLE: readonly InviteRole[] = ["student", "teacher"];

export function can(role: Role | null, action: BoardAction): boolean {
  return role !== null && GRANTS[action][role];
}

export function roleAtLeast(role: Role | null, min: Role): boolean {
  return role !== null && ROLE_RANK[role] >= ROLE_RANK[min];
}

export function assignableRoles(): InviteRole[] {
  return [...ASSIGNABLE];
}

export function isInvitableRole(value: unknown): value is InviteRole {
  return value === "student" || value === "teacher";
}
