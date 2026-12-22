import { describe, expect, it } from "vitest";
import type { Role } from "./types";
import {
  type BoardAction,
  ROLE_RANK,
  assignableRoles,
  can,
  isInvitableRole,
  roleAtLeast,
} from "./permissions";

const ROLES: Role[] = ["teacher", "student"];

const ACTIONS: BoardAction[] = [
  "board:read",
  "board:rename",
  "board:delete",
  "board:duplicate",
  "board:share",
  "board:style",
  "member:manage",
  "invite:manage",
  "element:create",
  "element:update",
  "element:delete",
  "element:lock",
  "upload:create",
  "widget:control",
  "widget:respond",
];

// [teacher, student] per action.
const MATRIX: Record<BoardAction, [boolean, boolean]> = {
  "board:read": [true, true],
  "board:rename": [true, false],
  "board:delete": [true, false],
  "board:duplicate": [true, false],
  "board:share": [true, false],
  "board:style": [true, false],
  "member:manage": [true, false],
  "invite:manage": [true, false],
  "element:create": [true, true],
  "element:update": [true, true],
  "element:delete": [true, true],
  "element:lock": [true, false],
  "upload:create": [true, true],
  "widget:control": [true, false],
  "widget:respond": [true, true],
};

describe("permissions matrix", () => {
  it("covers every action", () => {
    expect(Object.keys(MATRIX).sort()).toEqual([...ACTIONS].sort());
  });

  for (const action of ACTIONS) {
    it(`matches the matrix for ${action}`, () => {
      const expected = MATRIX[action];
      ROLES.forEach((role, index) => {
        expect(can(role, action)).toBe(expected[index]);
      });
    });
  }

  it("teacher passes everything, including using widgets like a student", () => {
    const granted = ACTIONS.filter((action) => can("teacher", action));
    expect(granted).toEqual(ACTIONS);
  });

  it("student edits the board but cannot administer it or control widgets", () => {
    const denied = ACTIONS.filter((action) => !can("student", action));
    expect(denied).toEqual([
      "board:rename",
      "board:delete",
      "board:duplicate",
      "board:share",
  "board:style",
      "member:manage",
      "invite:manage",
      "element:lock",
      "widget:control",
    ]);
    expect(can("student", "element:create")).toBe(true);
    expect(can("student", "element:update")).toBe(true);
    expect(can("student", "element:delete")).toBe(true);
    expect(can("student", "upload:create")).toBe(true);
    expect(can("student", "element:lock")).toBe(false);
    expect(can("student", "widget:respond")).toBe(true);
  });

  it("a null role fails every action", () => {
    for (const action of ACTIONS) expect(can(null, action)).toBe(false);
  });
});

describe("roleAtLeast", () => {
  it("ranks student < teacher", () => {
    expect(ROLE_RANK).toEqual({ student: 0, teacher: 1 });
    expect(roleAtLeast("teacher", "teacher")).toBe(true);
    expect(roleAtLeast("teacher", "student")).toBe(true);
    expect(roleAtLeast("student", "teacher")).toBe(false);
    expect(roleAtLeast("student", "student")).toBe(true);
  });

  it("a null role is below every rank", () => {
    for (const min of ROLES) expect(roleAtLeast(null, min)).toBe(false);
  });
});

describe("roles", () => {
  it("assignableRoles lists both invitable roles", () => {
    expect(assignableRoles().sort()).toEqual(["student", "teacher"]);
  });

  it("assignableRoles returns a fresh array each call", () => {
    const first = assignableRoles();
    first.push("student");
    expect(assignableRoles().sort()).toEqual(["student", "teacher"]);
  });

  it("isInvitableRole accepts only teacher and student", () => {
    expect(isInvitableRole("teacher")).toBe(true);
    expect(isInvitableRole("student")).toBe(true);
    expect(isInvitableRole("owner")).toBe(false);
    expect(isInvitableRole("editor")).toBe(false);
    expect(isInvitableRole("viewer")).toBe(false);
    expect(isInvitableRole("")).toBe(false);
    expect(isInvitableRole(undefined)).toBe(false);
    expect(isInvitableRole(null)).toBe(false);
    expect(isInvitableRole(1)).toBe(false);
  });
});
