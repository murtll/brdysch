import { assignableRoles } from "@shared/permissions";
import type { Invite, InviteRole, MemberSummary } from "@shared/types";
import { Copy, Link2, Send, Trash2 } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { describeApiError } from "@/api/client";
import { createInvite, listInvites, revokeInvite } from "@/api/invites";
import { addMember, changeMemberRole, listMembers, removeMember } from "@/api/members";
import { Avatar } from "@/components/Avatar";
import { Button } from "@/components/Button";
import { Field, Input, Select } from "@/components/Field";
import { Modal } from "@/components/Modal";
import { Spinner } from "@/components/Spinner";
import { copyText } from "@/lib/clipboard";
import { formatExpiry } from "@/lib/format";
import { useBoardStore } from "@/store/boardStore";
import { useUiStore } from "@/store/uiStore";

const ROLE_LABEL: Record<InviteRole, string> = { teacher: "Teacher", student: "Student" };

const EXPIRY_OPTIONS: { label: string; hours: number | null }[] = [
  { label: "Never", hours: null },
  { label: "1 hour", hours: 1 },
  { label: "24 hours", hours: 24 },
  { label: "7 days", hours: 168 },
];

export function ShareDialog() {
  const open = useUiStore((s) => s.shareDialogOpen);
  const setOpen = useUiStore((s) => s.setShareDialogOpen);
  const pushToast = useUiStore((s) => s.pushToast);
  const board = useBoardStore((s) => s.board);
  const boardId = board?.id ?? null;

  const [members, setMembers] = useState<MemberSummary[] | null>(null);
  const [invites, setInvites] = useState<Invite[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const [memberEmail, setMemberEmail] = useState("");
  const [memberRole, setMemberRole] = useState<InviteRole>("student");
  const [inviteRole, setInviteRole] = useState<InviteRole>("student");
  const [inviteHours, setInviteHours] = useState<number | null>(null);
  const [linkUrls, setLinkUrls] = useState<Record<string, string>>({});

  const roles = assignableRoles();

  const refresh = useCallback(async () => {
    if (!boardId) return;
    setError(null);
    try {
      const [nextMembers, nextInvites] = await Promise.all([listMembers(boardId), listInvites(boardId)]);
      setMembers(nextMembers);
      setInvites(nextInvites);
    } catch (err) {
      setError(describeApiError(err));
      setMembers([]);
      setInvites([]);
    }
  }, [boardId]);

  useEffect(() => {
    if (!open || !boardId) return;
    setMembers(null);
    setInvites(null);
    setActionError(null);
    setMemberEmail("");
    void refresh();
  }, [open, boardId, refresh]);

  const close = () => setOpen(false);

  const add = async () => {
    if (!boardId) return;
    const email = memberEmail.trim();
    if (email.length === 0) return;
    setBusy(true);
    setActionError(null);
    try {
      await addMember(boardId, email, memberRole);
      setMemberEmail("");
      await refresh();
    } catch (err) {
      setActionError(describeApiError(err));
    } finally {
      setBusy(false);
    }
  };

  const changeRole = async (userId: string, role: InviteRole) => {
    if (!boardId) return;
    setActionError(null);
    try {
      await changeMemberRole(boardId, userId, role);
      await refresh();
    } catch (err) {
      setActionError(describeApiError(err));
    }
  };

  const remove = async (userId: string) => {
    if (!boardId) return;
    setActionError(null);
    try {
      await removeMember(boardId, userId);
      await refresh();
    } catch (err) {
      setActionError(describeApiError(err));
    }
  };

  const createLink = async () => {
    if (!boardId) return;
    setBusy(true);
    setActionError(null);
    try {
      const created = await createInvite(boardId, {
        role: inviteRole,
        ...(inviteHours === null ? {} : { expiresInHours: inviteHours }),
      });
      const url = new URL(created.url, window.location.origin).toString();
      setLinkUrls((previous) => ({ ...previous, [created.invite.id]: url }));
      await refresh();
    } catch (err) {
      setActionError(describeApiError(err));
    } finally {
      setBusy(false);
    }
  };

  const revoke = async (inviteId: string) => {
    if (!boardId) return;
    setActionError(null);
    try {
      await revokeInvite(boardId, inviteId);
      await refresh();
    } catch (err) {
      setActionError(describeApiError(err));
    }
  };

  const copyLink = async (url: string) => {
    const copied = await copyText(url);
    pushToast(copied ? "Invite link copied" : "Could not copy the link", copied ? "info" : "error");
  };

  const activeInvites = (invites ?? []).filter((invite) => {
    if (invite.revoked || invite.uses >= invite.maxUses) return false;
    return invite.expiresAt === null || invite.expiresAt > Date.now();
  });

  return (
    <Modal
      open={open}
      onClose={close}
      title="Share board"
      description={board?.title}
      width="md"
    >
      {error ? (
        <p role="alert" className="mb-3 rounded-sm border border-danger/30 bg-danger-soft px-3 py-2 text-[13px] text-danger">
          {error}
        </p>
      ) : null}
      {actionError ? (
        <p role="alert" className="mb-3 rounded-sm border border-warn/30 bg-warn-soft px-3 py-2 text-[13px] text-warn">
          {actionError}
        </p>
      ) : null}

      <section aria-label="Members">
        <h3 className="mb-2 text-[11px] font-semibold uppercase tracking-wide text-ink-muted">People with access</h3>
        {members === null ? (
          <div className="flex h-12 items-center gap-2 text-[13px] text-ink-muted">
            <Spinner size={14} /> Loading members…
          </div>
        ) : members.length === 0 ? (
          <p className="rounded-sm bg-surface-sunken px-3 py-2 text-[13px] text-ink-muted">Only you have access</p>
        ) : (
          <ul className="flex flex-col divide-y divide-line">
            {members.map((member) => (
              <li key={member.userId} className="flex items-center gap-2 py-2">
                <Avatar name={member.name} src={member.avatarUrl} colorKey={member.userId} size="sm" />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-[13px] font-medium text-ink">{member.name}</p>
                  <p className="truncate text-[12px] text-ink-muted">{member.email}</p>
                </div>
                {member.userId === board?.ownerId ? (
                  <span className="rounded-pill bg-accent-soft px-2 py-0.5 text-[11px] font-medium text-accent-ink">
                    Owner
                  </span>
                ) : (
                  <>
                    <div className="w-28 shrink-0">
                      <Select
                        aria-label={`Role for ${member.name}`}
                        value={member.role}
                        onChange={(event) => void changeRole(member.userId, event.target.value as InviteRole)}
                      >
                        {roles.map((role) => (
                          <option key={role} value={role}>
                            {ROLE_LABEL[role]}
                          </option>
                        ))}
                      </Select>
                    </div>
                    <Button
                      size="icon"
                      variant="ghost"
                      aria-label={`Remove ${member.name}`}
                      onClick={() => void remove(member.userId)}
                    >
                      <Trash2 size={14} />
                    </Button>
                  </>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>

      <section aria-label="Invite by email" className="mt-5">
        <h3 className="mb-2 text-[11px] font-semibold uppercase tracking-wide text-ink-muted">Invite by email</h3>
        <form
          className="flex items-end gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            void add();
          }}
        >
          <div className="flex-1">
            <Field label="Email" htmlFor="invite-email">
              <Input
                id="invite-email"
                type="email"
                value={memberEmail}
                placeholder="student@example.com"
                onChange={(event) => setMemberEmail(event.target.value)}
              />
            </Field>
          </div>
          <Field label="Role" htmlFor="invite-email-role">
            <Select
              id="invite-email-role"
              value={memberRole}
              onChange={(event) => setMemberRole(event.target.value as InviteRole)}
            >
              {roles.map((role) => (
                <option key={role} value={role}>
                  {ROLE_LABEL[role]}
                </option>
              ))}
            </Select>
          </Field>
          <Button
            type="submit"
            variant="primary"
            icon={<Send size={14} />}
            disabled={busy || memberEmail.trim().length === 0}
          >
            Add
          </Button>
        </form>
      </section>

      <section aria-label="Invite link" className="mt-5">
        <h3 className="mb-2 text-[11px] font-semibold uppercase tracking-wide text-ink-muted">Create invite link</h3>
        <div className="flex items-end gap-2">
          <Field label="Role" htmlFor="invite-link-role">
            <Select
              id="invite-link-role"
              value={inviteRole}
              onChange={(event) => setInviteRole(event.target.value as InviteRole)}
            >
              {roles.map((role) => (
                <option key={role} value={role}>
                  {ROLE_LABEL[role]}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Expires" htmlFor="invite-link-expiry">
            <Select
              id="invite-link-expiry"
              value={inviteHours === null ? "never" : String(inviteHours)}
              onChange={(event) =>
                setInviteHours(event.target.value === "never" ? null : Number(event.target.value))
              }
            >
              {EXPIRY_OPTIONS.map((option) => (
                <option key={option.label} value={option.hours === null ? "never" : String(option.hours)}>
                  {option.label}
                </option>
              ))}
            </Select>
          </Field>
          <Button variant="primary" icon={<Link2 size={14} />} disabled={busy} onClick={() => void createLink()}>
            Create
          </Button>
        </div>

        {invites === null ? (
          <div className="mt-3 flex h-8 items-center gap-2 text-[13px] text-ink-muted">
            <Spinner size={13} /> Loading links…
          </div>
        ) : activeInvites.length === 0 ? (
          <p className="mt-3 text-[12px] text-ink-muted">No active invite links.</p>
        ) : (
          <div className="mt-4">
            <h4 className="mb-1.5 text-[11px] font-semibold uppercase tracking-wide text-ink-muted">
              Active invite links
            </h4>
            <ul className="flex flex-col divide-y divide-line">
              {activeInvites.map((invite) => {
                const url = invite.url
                  ? new URL(invite.url, window.location.origin).toString()
                  : (linkUrls[invite.id] ?? null);
                return (
                  <li key={invite.id} className="flex flex-col gap-1.5 py-2.5 text-[12px]">
                    <div className="flex items-center gap-2">
                      <span className="rounded-sm bg-surface-muted px-2 py-0.5 font-medium text-ink-soft">
                        {ROLE_LABEL[invite.role]}
                      </span>
                      {invite.email ? <span className="truncate text-ink-soft">{invite.email}</span> : null}
                      <span className="text-ink-muted">
                        {invite.uses}/{invite.maxUses} used
                      </span>
                      <span className="text-ink-muted">·</span>
                      <span className="text-ink-muted">Expires {formatExpiry(invite.expiresAt)}</span>
                      <span className="ml-auto flex items-center gap-1">
                        <Button size="sm" variant="ghost" onClick={() => void revoke(invite.id)}>
                          Revoke
                        </Button>
                      </span>
                    </div>
                    {url ? (
                      <div className="flex items-center gap-2">
                        <Input
                          readOnly
                          value={url}
                          aria-label={`${ROLE_LABEL[invite.role]} invite link`}
                          onFocus={(event) => event.target.select()}
                        />
                        <Button
                          size="sm"
                          icon={<Copy size={13} />}
                          aria-label={`Copy ${ROLE_LABEL[invite.role].toLowerCase()} invite link`}
                          onClick={() => void copyLink(url)}
                        >
                          Copy
                        </Button>
                      </div>
                    ) : null}
                  </li>
                );
              })}
            </ul>
          </div>
        )}
      </section>
    </Modal>
  );
}
