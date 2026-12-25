import { describe, expect, it } from "vitest";
import type { Role } from "../../shared/types";
import { applyRoleChange, revokeAccess, type TargetedSocket } from "./io";

interface FakeSocket extends TargetedSocket {
  data: { user: { id: string }; role?: Role };
  rooms: Set<string>;
  emitted: { event: string; payload: unknown }[];
  disconnectedWith: boolean | null;
}

function fakeSocket(id: string, role?: Role): FakeSocket {
  const socket: FakeSocket = {
    data: { user: { id }, ...(role === undefined ? {} : { role }) },
    rooms: new Set(),
    emitted: [],
    disconnectedWith: null,
    emit(event, payload) {
      socket.emitted.push({ event, payload });
    },
    join(room) {
      socket.rooms.add(room);
    },
    leave(room) {
      socket.rooms.delete(room);
    },
    disconnect(close) {
      socket.disconnectedWith = close ?? false;
    },
  };
  return socket;
}

const BOARD = "board-1";

describe("applyRoleChange", () => {
  it("moves only the target user's sockets to the new role room and announces it", async () => {
    const student = fakeSocket("u1", "student");
    student.rooms.add(`board:${BOARD}`);
    student.rooms.add(`board:${BOARD}:role:student`);
    const other = fakeSocket("u2", "student");
    other.rooms.add(`board:${BOARD}:role:student`);
    const bystander = fakeSocket("u2", "teacher");

    await applyRoleChange([student, other, bystander], BOARD, "u1", "teacher");

    expect(student.data.role).toBe("teacher");
    expect(student.rooms.has(`board:${BOARD}:role:student`)).toBe(false);
    expect(student.rooms.has(`board:${BOARD}:role:teacher`)).toBe(true);
    expect(student.emitted).toEqual([{ event: "board.role_changed", payload: { role: "teacher" } }]);
    expect(other.data.role).toBe("student");
    expect(other.emitted).toEqual([]);
    expect(bystander.data.role).toBe("teacher");
    expect(bystander.emitted).toEqual([]);
  });

  it("keeps the role room in place when the role is unchanged", async () => {
    const socket = fakeSocket("u1", "student");
    socket.rooms.add(`board:${BOARD}:role:student`);

    await applyRoleChange([socket], BOARD, "u1", "student");

    expect(socket.rooms.has(`board:${BOARD}:role:student`)).toBe(true);
    expect(socket.emitted).toHaveLength(1);
  });
});

describe("revokeAccess", () => {
  it("emits access_revoked, leaves the rooms and closes only the target user's sockets", async () => {
    const target = fakeSocket("u1", "student");
    target.rooms.add(`board:${BOARD}`);
    target.rooms.add(`board:${BOARD}:role:student`);
    const other = fakeSocket("u2", "student");
    other.rooms.add(`board:${BOARD}`);

    await revokeAccess([target, other], BOARD, "u1");

    expect(target.emitted).toEqual([{ event: "board.access_revoked", payload: {} }]);
    expect(target.rooms.has(`board:${BOARD}`)).toBe(false);
    expect(target.rooms.has(`board:${BOARD}:role:student`)).toBe(false);
    expect(target.disconnectedWith).toBe(true);
    expect(other.emitted).toEqual([]);
    expect(other.rooms.has(`board:${BOARD}`)).toBe(true);
    expect(other.disconnectedWith).toBeNull();
  });
});
